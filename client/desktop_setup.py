"""Local, opt-in maintenance of the single RelayCTF entry in the Harness profile."""
import contextlib
from dataclasses import dataclass
import datetime
import hashlib
import json
import os
from pathlib import Path
import re
import secrets
import stat
import tempfile
import threading

import harness


LIMIT=1048576
STORE='.relayctf-backups'
SERIAL=threading.Lock()
CHANGED='桌面配置已有变化，请点「重新检测」核对后再操作。'
UNSAFE='配置路径或格式需要手动核对，未自动写入。'


@dataclass(frozen=True)
class Plan:
    status:str
    operation:str=''
    target:Path|None=None
    revision:str=''
    backup:str=''
    existed:bool=True


def digest(data):
    return '-' if data is None else hashlib.sha256(data).hexdigest()


def check_path(p):
    # Fail closed for soft links and Windows reparse points, including junctions.
    try:st=p.lstat()
    except FileNotFoundError:return
    if stat.S_ISLNK(st.st_mode) or getattr(st,'st_file_attributes',0)&0x400:
        raise ValueError(UNSAFE)


def read(p,limit=LIMIT):
    check_path(p)
    try:st=p.stat()
    except FileNotFoundError:return None
    if not stat.S_ISREG(st.st_mode) or st.st_nlink!=1 or st.st_size>limit:
        raise ValueError(UNSAFE)
    with p.open('rb') as f:data=f.read(limit+1)
    if len(data)>limit:raise ValueError(UNSAFE)
    return data


def validate_parent(p):
    for folder in (p.parent.parent.parent,p.parent.parent,p.parent):
        check_path(folder)
    if not p.parent.is_dir():raise ValueError(UNSAFE)


def contains_entry(text):
    meaningful='\n'.join(line for line in text.splitlines() if not line.lstrip().startswith('#'))
    return bool(re.search(r'(?i)\brelay[-_]notes\b|relay_mcp\.py',meaningful))


def old_format(block):
    """Recognize only the exact generated stanza with different command/path/port."""
    lines=block.split('\n')
    expected=harness.overlay(18765).split('\n')
    if len(lines)!=len(expected) or lines[:-2]!=expected[:-2]:return False
    try:
        command=json.loads(lines[-2].removeprefix('        command: '))
        args=json.loads(lines[-1].removeprefix('        args: '))
    except (ValueError,RecursionError):return False
    if not isinstance(command,str) or not Path(command).is_absolute():return False
    if not isinstance(args,list) or len(args)!=6 or not all(isinstance(a,str) for a in args):return False
    if args[0]!='-B' or args[2:5]!=['--client','deepseek','--port']:return False
    if not Path(args[1]).is_absolute() or Path(args[1]).name!='relay_mcp.py':return False
    if not re.fullmatch(r'[1-9][0-9]{0,4}',args[5]) or int(args[5])>65535:return False
    if any(ord(ch)<32 for ch in command+args[1]):return False
    if not re.fullmatch(r'python(?:w|[0-9.]*)?(?:\.exe)?',Path(command).name,re.I):return False
    return (lines[-2]=='        command: '+json.dumps(command,ensure_ascii=False) and
            lines[-1]=='        args: '+json.dumps(args,ensure_ascii=False))


def transform(raw,port):
    """Only append a new entry or replace the interior of a known managed entry."""
    data=raw if raw is not None else b''
    text=data.decode('utf8')
    begin,end=harness.BEGIN,harness.END
    if begin not in text and end not in text:
        if contains_entry(text):return 'manual',None
        updated=harness.change(data,port,False)
        if len(updated)>LIMIT:raise ValueError(UNSAFE)
        return 'missing',updated
    if text.count(begin)!=1 or text.count(end)!=1:return 'conflict',None
    match=re.search('(?m)^'+re.escape(begin)+r'(\r?\n)(.*?)\1'+re.escape(end)+r'(?=\r?$)',text,re.S)
    if not match or contains_entry(text[:match.start()]+text[match.end():]):return 'conflict',None
    newline=match[1]
    block=match[2].replace(newline,'\n')
    ours=harness.overlay(port)
    if block==ours:return 'matched',None
    if not old_format(block):return 'conflict',None
    updated=(text[:match.start(2)]+ours.replace('\n',newline)+text[match.end(2):]).encode('utf8')
    if len(updated)>LIMIT:raise ValueError(UNSAFE)
    return 'different',updated


def undo_source(p,current,port):
    """Allow restore only when both files match and replaying setup produces exactly current."""
    directory=p.parent/STORE
    check_path(directory)
    if not directory.is_dir():return None
    names=[child.name for child in directory.iterdir() if re.fullmatch(r'\d{8}-\d{12}-[a-f0-9]{8}',child.name)]
    fingerprint=digest(current)
    for name in sorted(names,reverse=True):
        root=directory/name
        check_path(root)
        if (root/'restored').exists():continue
        meta=json.loads(read(root/'receipt.json',1024) or b'{}')
        if not isinstance(meta,dict) or meta.get('after')!=fingerprint:continue
        old=read(root/'cordis.patch.yml.bak')
        if meta.get('before')!=digest(old):return None
        op,new=transform(old,port)
        if op not in ('missing','different') or new!=current:return None
        return root.name,old
    return None


def inspect(port):
    try:
        p=harness.profile()
        if not p.parent.is_dir():return Plan('no_profile'),None
        validate_parent(p)
        raw=read(p)
        status,updated=transform(raw,port)
        if status=='matched':
            try:undo=undo_source(p,raw,port)
            except (OSError,ValueError,RecursionError):undo=None
            if undo:
                ident,original=undo
                return Plan(status,'restore',p,digest(raw),ident,original is not None),original
        if status in ('missing','different'):
            return Plan(status,'install' if status=='missing' else 'update',p,digest(raw),'',raw is not None),updated
        return Plan(status),None
    except (ValueError,OSError,RecursionError):
        return Plan('unknown'),None


def plan(port):
    return inspect(port)[0]


def private_file(path,data):
    fd=os.open(path,os.O_WRONLY|os.O_CREAT|os.O_EXCL|getattr(os,'O_BINARY',0),0o600)
    with os.fdopen(fd,'wb') as f:
        f.write(data)
        f.flush()
        os.fsync(f.fileno())


def backup(folder,old,new):
    name=datetime.datetime.now(datetime.timezone.utc).strftime('%Y%m%d-%H%M%S%f')+'-'+secrets.token_hex(4)
    root=folder/name
    root.mkdir(mode=0o700)
    if old is not None:private_file(root/'cordis.patch.yml.bak',old)
    meta=json.dumps({'before':digest(old),'after':digest(new)}).encode()
    private_file(root/'receipt.json',meta)
    if read(root/'cordis.patch.yml.bak')!=old or read(root/'receipt.json')!=meta:
        raise ValueError('备份校验失败，未写入配置。')
    return name


@contextlib.contextmanager
def writer_guard(p):
    validate_parent(p)
    folder=p.parent/STORE
    check_path(folder)
    folder.mkdir(mode=0o700,exist_ok=True)
    check_path(folder)
    lock=folder/'write.lock'
    check_path(lock)
    try:private_file(lock,b'1')
    except FileExistsError:raise ValueError('已有配置更新在进行。请稍后重新检测。') from None
    try:yield folder
    finally:lock.unlink(missing_ok=True)


def commit(p,prior,new):
    validate_parent(p)
    if new is None:
        if read(p)!=prior:raise ValueError(CHANGED)
        p.unlink()
        return
    fd,name=tempfile.mkstemp(dir=p.parent,prefix='.relay-',suffix='.tmp')
    temp=Path(name)
    try:
        with os.fdopen(fd,'wb') as f:
            f.write(new)
            f.flush()
            os.fsync(f.fileno())
        if read(p)!=prior:raise ValueError(CHANGED)
        os.replace(temp,p)
    finally:temp.unlink(missing_ok=True)


def apply(port,expected):
    """Port, action, target and revision all come from a server-side plan."""
    if expected.operation not in ('install','update','restore') or expected.target!=harness.profile():
        raise ValueError(CHANGED)
    with SERIAL,writer_guard(expected.target) as folder:
        actual,desired=inspect(port)
        if expected!=actual:raise ValueError(CHANGED)
        prior=read(actual.target)
        if digest(prior)!=actual.revision:raise ValueError(CHANGED)
        ident=actual.backup or backup(folder,prior,desired)
        commit(actual.target,prior,desired)
        if read(actual.target)!=desired:
            raise ValueError('写入后配置发生变化，请保留备份并重新检测。')
        if actual.operation=='restore':
            with contextlib.suppress(OSError):
                private_file(folder/ident/'restored',b'1')
        return {'operation':actual.operation,'backup':STORE+'/'+ident,'existed':actual.existed}
