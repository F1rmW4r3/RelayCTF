"""Opt-in, per-client installation of one local, user-scoped MCP entry.

Keep unrelated bytes intact. Reversal receipts contain the changed MCP fragment
and digests only, never a second copy of a personal configuration.
"""
from dataclasses import dataclass
import json
import os
from pathlib import Path
import re
import shutil
import secrets
import time
import sys
import desktop_setup as fs

CLIENTS=('codex','claude','zcode')
KEY='relay_notes'
ROOT=Path(__file__).resolve().parent


@dataclass(frozen=True)
class Plan(fs.Plan):
    client:str=''
    port:int=0


def profile(c):
    if c=='zcode':return Path.home()/'.zcode/cli/config.json'
    if c=='codex':return Path(os.environ.get('CODEX_HOME') or Path.home()/'.codex')/'config.toml'
    if c=='claude':return Path(os.environ.get('CLAUDE_CONFIG_DIR') or Path.home())/'.claude.json'
    raise ValueError('未知客户端')


def found_zcode():
    # Presence only. ZCode is an MCP client here, never a CLI model runner.
    if (Path.home()/'.zcode/cli').is_dir() or shutil.which('zcode'):return True
    paths=[Path.home()/'Applications/ZCode.app',Path('/Applications/ZCode.app')]
    if os.name=='nt':
        paths.extend(p/'ZCode/ZCode.exe' for p in
                     [Path.home()/'AppData/Local/Programs',Path(os.environ.get('ProgramFiles','C:/Program Files')),
                      Path('D:/APPS'),Path('C:/APPS')])
    return any(p.exists() for p in paths)


def server(c,port):
    if c not in CLIENTS or type(port)!=int or not 1<=port<=65535:raise ValueError('客户端或端口无效')
    return {**({'type':'stdio'} if c=='claude' else {}),
            'command':str(Path(sys.executable).resolve()),
            'args':['-B',str(ROOT/'relay_mcp.py'),'--client',c,'--port',str(port)]}


def toml(entry):
    return '[mcp_servers.relay_notes]\ncommand = '+json.dumps(entry['command'],ensure_ascii=False)+'\nargs = '+json.dumps(entry['args'],ensure_ascii=False)


def snippet(c,port):
    data=server(c,port)
    return toml(data) if c=='codex' else json.dumps({'mcpServers':{KEY:data}},ensure_ascii=False,indent=2)


def generated(c,entry):
    if not isinstance(entry,dict) or entry.keys()!=server(c,1).keys():return False
    if c=='claude' and entry['type']!='stdio':return False
    cmd,args=entry['command'],entry['args']
    if not isinstance(cmd,str) or not Path(cmd).is_absolute():return False
    if not re.fullmatch(r'python(?:w|[0-9.]*)?(?:\.exe)?',Path(cmd).name,re.I):return False
    return (isinstance(args,list) and len(args)==6 and all(isinstance(x,str) for x in args)
            and args[0]=='-B' and args[2:5]==['--client',c,'--port']
            and Path(args[1]).is_absolute() and Path(args[1]).name=='relay_mcp.py'
            and not any(ord(ch)<32 for ch in cmd+args[1])
            and re.fullmatch('[1-9][0-9]{0,4}',args[-1]) and int(args[-1])<=65535)


def unique(pairs):
    data=dict(pairs)
    if len(data)!=len(pairs):raise ValueError(fs.UNSAFE)
    return data


def child(text,pos,key):
    """Find a JSON object's direct child, skipping nested values and quoted keys."""
    decoder=json.JSONDecoder()
    skip=lambda i:re.compile(r'\s*').match(text,i).end()
    if text[pos]!='{':raise ValueError(fs.UNSAFE)
    i=skip(pos+1)
    while text[i]!='}':
        name,i=decoder.raw_decode(text,i)
        start=skip(skip(i)+1)
        _,end=decoder.raw_decode(text,start)
        if name==key:return start,end
        i=skip(end)
        if text[i]==',':i=skip(i+1)
    return None


def parse(c,text):
    if c=='codex':
        import tomllib
        return tomllib.loads(text)
    return json.loads(text,object_pairs_hook=unique)


def parents(c):
    return {'codex':('mcp_servers',),'claude':('mcpServers',),'zcode':('mcp','servers')}[c]


def servers(c,doc):
    for key in parents(c):
        if not isinstance(doc,dict):raise ValueError(fs.UNSAFE)
        doc=doc.get(key,{})
    if not isinstance(doc,dict):raise ValueError(fs.UNSAFE)
    return doc


def patch_json(c,text,doc,entry):
    keys=parents(c)+(KEY,)
    pos=len(text)-len(text.lstrip())
    for i,name in enumerate(keys):
        found=child(text,pos,name)
        if found is None:
            for k in reversed(keys[i+1:]):entry={k:entry}
            addition=json.dumps({name:entry},ensure_ascii=False)[1:-1]+(',' if doc else '')
            return pos+1,pos+1,addition
        start,end=found
        if name==KEY:return start,end,json.dumps(entry,ensure_ascii=False)
        pos,doc=start,doc[name]
    raise ValueError(fs.UNSAFE)


def transform(c,raw,port):
    prefix=b'\xef\xbb\xbf' if raw and raw.startswith(b'\xef\xbb\xbf') else b''
    text=(raw or b'')[len(prefix):].decode('utf8')
    if c!='codex' and raw is None:text='{}\n'
    doc=parse(c,text)
    entries=servers(c,doc)
    replacing=KEY in entries
    target=server(c,port)
    if entries.get(KEY)==target:return 'matched',None,None
    if KEY in entries and not generated(c,entries[KEY]):return 'conflict',None,None
    if any(k!=KEY and (k=='relay-notes' or isinstance(v,dict) and
            isinstance(v.get('args'),list) and any(isinstance(x,str) and Path(x).name=='relay_mcp.py'
                                                   for x in v['args'])) for k,v in entries.items()):
        return 'conflict',None,None
    if c=='codex':
        newline='\r\n' if '\r\n' in text else '\n'
        ins=toml(target).replace('\n',newline)
        if KEY in entries:
            old=toml(entries[KEY]).replace('\n',newline)
            if text.count(old)!=1:return 'conflict',None,None
            start=text.index(old)
            end=start+len(old)
        else:
            start=end=len(text)
            ins=(newline if text else '')+ins+newline
    else:
        start,end,ins=patch_json(c,text,doc,target)
    updated=text[:start]+ins+text[end:]
    # Check the complete parsed tree against the one permitted change.
    full=doc
    node=full
    for k in parents(c):node=node.setdefault(k,{})
    node[KEY]=target
    if parse(c,updated)!=full:raise ValueError(fs.UNSAFE)
    data=prefix+updated.encode('utf8')
    if len(data)>fs.LIMIT:raise ValueError(fs.UNSAFE)
    delta={'pos':len(prefix)+len(text[:start].encode('utf8')),'size':len(ins.encode('utf8')),
           'prior':text[start:end]}
    return ('different' if replacing else 'missing'),data,delta


def restore_source(c,p,raw,port):
    folder=p.parent/fs.STORE
    fs.check_path(folder)
    if not folder.is_dir():return None
    prefix=c+'-'+fs.digest(raw)[:12]+'-'
    names=sorted(f.name for f in folder.iterdir() if f.name.startswith(prefix)
                 and re.fullmatch(r'[0-9]{20}-[a-f0-9]{12}\.json',f.name[len(prefix):])
                 and not (folder/(f.name+'.restored')).exists())
    if not names:return None
    name=names[-1]
    record=fs.read(folder/name,65536)
    if not record:return None
    d=json.loads(record)
    if d['after']!=fs.digest(raw):return None
    i,n=d['pos'],d['size']
    if not (type(i)==type(n)==int and i>=0 and n>0 and i+n<=len(raw)):return None
    old=None if d['before']=='-' else raw[:i]+d['prior'].encode('utf8')+raw[i+n:]
    if fs.digest(old)!=d['before']:return None
    status,new,delta=transform(c,old,port)
    if status not in ('different','missing') or new!=raw or delta!={k:d[k] for k in delta}:return None
    return name,old


def inspect(c,port):
    try:
        p=profile(c)
        if not p.is_absolute() or not p.parent.is_dir():return fs.Plan('no_profile'),None,None
        fs.validate_parent(p)
        raw=fs.read(p)
        if c=='zcode':
            # Adding the first native MCP disables the entire .agents fallback.
            other=p.parent.parent.parent/'.agents/mcp.json'
            if other.exists() and not servers(c,parse(c,(raw or b'{}').decode('utf-8-sig'))):
                return fs.Plan('fallback'),None,None
        status,new,delta=transform(c,raw,port)
        if status=='matched':
            try:undo=restore_source(c,p,raw,port)
            except (KeyError,ValueError,OSError,RecursionError,TypeError,AttributeError):undo=None
            if undo:
                name,old=undo
                return Plan(status,'restore',p,fs.digest(raw),name,old is not None,c,port),old,None
        if status in ('missing','different'):
            return Plan(status,'install' if status=='missing' else 'update',p,fs.digest(raw),'',raw is not None,c,port),new,delta
        return fs.Plan(status),None,None
    except (ValueError,OSError,RecursionError,TypeError,ImportError,IndexError):
        return fs.Plan('unknown'),None,None


def plan(c,port):
    return inspect(c,port)[0]


def apply(c,port,expected):
    if expected.operation not in ('install','update','restore') or expected.target!=profile(c):
        raise ValueError(fs.CHANGED)
    with fs.SERIAL,fs.writer_guard(expected.target) as folder:
        actual,new,delta=inspect(c,port)
        if actual!=expected:raise ValueError(fs.CHANGED)
        prior=fs.read(actual.target)
        if fs.digest(prior)!=actual.revision:raise ValueError(fs.CHANGED)
        name=actual.backup
        if delta:
            name=f'{c}-{fs.digest(new)[:12]}-{time.time_ns():020d}-{secrets.token_hex(6)}.json'
            receipt=json.dumps(dict(delta,before=fs.digest(prior),after=fs.digest(new))).encode()
            if len(receipt)>65536:raise ValueError(fs.UNSAFE)
            fs.private_file(folder/name,receipt)
            if fs.read(folder/name,65536)!=receipt:raise ValueError(fs.CHANGED)
        fs.commit(actual.target,prior,new)
        if fs.read(actual.target)!=new:raise ValueError(fs.CHANGED)
        if actual.operation=='restore':
            fs.private_file(folder/(name+'.restored'),b'1')
        return {'operation':actual.operation,'backup':fs.STORE+'/'+name,'existed':actual.existed}
