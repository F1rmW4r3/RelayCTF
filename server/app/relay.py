"""RelayCTF. Python 3.10+ with the standard library only."""
import accounts
import batches
import ownership
import transfers
import management
from live import LiveBoard
import base64
import hashlib
from imports import plan
import contextlib
import datetime as dt
import json
import secrets
import sqlite3
from relay_version import VERSION

from assistant_local import answer, inspect_file, parse_table, distribution
import csv

FILE_LIMIT = transfers.MAX_FILE
INLINE_LIMIT = 16*1024**2
TEXT_EXT = ('.csv','.md','.txt','.log','.json','.tsv')
CATS = ["Web","Pwn","Reverse","Crypto","Misc","其他","Mobile","IoT","Blockchain","AI","OSINT","Forensics","Hardware","待确认"]
STATES = ['待认领','进行中','待复核','已完成']
KINDS = ['笔记','已确认','待核实']
def uid():
    return secrets.token_hex(8)
def now():
    return dt.datetime.now(dt.timezone.utc).isoformat(timespec='seconds')
def log(by,body,**rest):
    return {'by':by,'body':body,'time':now(),**rest}
def field(o,k,limit,empty=False):
    val=o.get(k,'')
    if not isinstance(val,str) or len(val)>limit or (not empty and not val.strip()):
        raise ValueError(f'{k} 输入为空或过长，上限 {limit} 字')
    return val.strip()
def one(o,k,domain):
    v=o.get(k)
    if v not in domain:raise ValueError('请选择有效的分类、状态或类型')
    return v
def task(name,cat,title,desc,pts,owner='',status='待认领'):
    return dict(id=uid(),title=title,category=cat,desc=desc,points=pts,owner=owner,owners=[owner] if owner else [],status=status,
                reviewers=[],notes=[],chat=[],events=[log(name,'创建了题目')],files=[],version=1)

def store_file(db,t,who,name,size,body,section="problem"):
    key=uid()
    group=transfers.group(t,section)
    if len(group)>=10:raise ValueError('每个模块最多 10 个附件')
    if any(f['name']==name for f in group):raise ValueError('已有同名附件，请先改名')
    if body is not None:
        if not isinstance(body,str) or len(body.encode())>131072 or '\x00' in body:
            raise ValueError('请使用 128 KiB 以内的 UTF-8 文本')
        db.execute('INSERT INTO files VALUES (?,?,?)',(key,t['id'],body))
    t['files'].insert(0,dict(id=key,name=name,size=size,section=section,by=who,readable=body is not None))
    t['events'].append(log(who,'上传'+transfers.SECTIONS[section]+' · '+name))
    if body is not None and section=='problem':
        msg=inspect_file(name,body)+'\n\n来源 · '+name
        t['chat'].append(log('本地助手',msg,kind='bot',sourceFile=key,chart=distribution(name,body)))
def get_files(db,t):
    texts=dict(db.execute('SELECT id, body FROM files WHERE task=?',(t['id'],)))
    return [dict(f,text=texts.get(f['id'])) for f in t['files']]
def empty_contest(name):
    return {'team': name, 'people': [], 'tasks': []}


class Conflict(ValueError):pass


def summary(db,cid,b):
    done=[t for t in b['tasks'] if t['status']=='已完成']
    db.execute('INSERT OR REPLACE INTO contests VALUES(?,?,?,?,?,?)',
               (cid,b['team'],len(b['tasks']),len(done),sum(int(t['points']) for t in done),bool(b.get('archived'))))


def catalog(db):
    return [dict(zip(('id','name','total','done','score','archived'), row)) for row in
            db.execute('SELECT * FROM contests ORDER BY archived,id DESC')]


def upload(db,t,who,p,raw=None,section="problem"):
    name=field(p,'name',130)
    transfers.validate(name,section)
    if 'data' not in p:
        size=p.get('size')
        if type(size) is not int or not 0<=size<=FILE_LIMIT:raise ValueError('单个附件上限为 512 MiB')
        if p.get('text') is not None and not name.lower().endswith(TEXT_EXT):
            raise ValueError('请按二进制文件上传')
        return store_file(db,t,who,name,size,p.get('text'),section)
    if not isinstance(p['data'],str):raise ValueError('文件数据格式无效')
    if raw is None:raw=base64.b64decode(p['data'],validate=True)
    if len(raw)>INLINE_LIMIT:raise ValueError('请使用新版工作台分块上传')
    text=None
    if len(raw)<=131072 and name.lower().endswith(TEXT_EXT) and b'\0' not in raw:
        try:text=raw.decode('utf-8')
        except UnicodeError:pass
    store_file(db,t,who,name,len(raw),text,section)
    item=t['files'][0]
    item.update(stored=True,sha256=hashlib.sha256(raw).hexdigest())
    if text is None:
        db.execute('INSERT INTO blobs VALUES(?,?)',(item['id'],raw))


def upload_many(db,t,who,p,member):
    files=p.get('materials',[])
    section=p.get('section','problem')
    if section not in transfers.SECTIONS:raise ValueError('请选择附件模块')
    if not isinstance(files,list) or len(files)>10:raise ValueError('一次最多选择 10 个附件')
    existing={f['name']:f for f in transfers.group(t,section)}
    total=0
    for item in files:
        if not isinstance(item,dict):raise ValueError('附件格式无效')
        name=field(item,'name',130)
        transfers.validate(name,section)
        if set(item)=={'name','upload'} and isinstance(item['upload'],str):
            key=item['upload']
            target='' if p['op']=='create' else t['id']
            meta=transfers.finish(db,key,member,p.get('contest',1),target,section,name,existing.get(name))
            if not meta:continue
            if len(existing)>=10:raise ValueError('每个模块最多 10 个附件')
            t['files'].insert(0,dict(meta,by=who))
            t['events'].append(log(who,'上传'+transfers.SECTIONS[section]+' · '+name))
        elif set(item)=={'name','data'} and isinstance(item['data'],str):
            raw=base64.b64decode(item['data'],validate=True)
            total+=len(raw)
            if total>INLINE_LIMIT:raise ValueError('请使用新版工作台分块上传')
            if name in existing:
                if existing[name].get('sha256')==hashlib.sha256(raw).hexdigest():continue
                raise ValueError(f'本模块已有不同内容的同名附件「{name}」，请改名')
            upload(db,t,who,item,raw,section)
        else:raise ValueError('请提供附件名称和文件内容')
        existing[name]=t['files'][0]


def attachment(db,b,key,download,part=None):
    f=next((f for t in b['tasks'] for f in t['files'] if f['id']==key),None)
    if not f:raise ValueError('此场比赛中没有该附件')
    if part is not None:return transfers.download(db,f,part)
    if f.get('partSize'):raise ValueError('请使用新版工作台下载大附件')
    table='files' if f['readable'] else 'blobs'
    row=db.execute('SELECT body FROM '+table+' WHERE id=?',(key,)).fetchone()
    if not row:raise ValueError('此附件仅登记了名称与大小')
    raw=row[0]
    if download:
        data=raw.encode() if isinstance(raw,str) else raw
        return dict(name=f['name'],data=base64.b64encode(data).decode(),sha256=hashlib.sha256(data).hexdigest())
    if not f['readable']:raise ValueError('二进制文件只提供下载')
    result={'text':raw}
    if f['name'].lower().endswith('.csv'):
        try:
            head,rows=parse_table(raw)
            if 1<len(head)<=12:
                result.update({'rows':[head]+rows[:20],'count':len(rows)})
        except (ValueError,csv.Error):pass
    return result


class Board:
    protected=True

    def __init__(self,path):
        self.path=path
        self.access=accounts.Access()
        self.live=LiveBoard()
        with self.connect() as db:
            db.executescript("""
                CREATE TABLE IF NOT EXISTS catalog_links (
                    contest INTEGER NOT NULL,category TEXT NOT NULL,name TEXT NOT NULL,tid TEXT NOT NULL,
                    PRIMARY KEY(contest,category,name));
                CREATE TABLE IF NOT EXISTS board (id INTEGER PRIMARY KEY, body TEXT NOT NULL);
                CREATE TABLE IF NOT EXISTS files (id TEXT PRIMARY KEY, task TEXT, body TEXT NOT NULL);
                CREATE TABLE IF NOT EXISTS blobs (id TEXT PRIMARY KEY, body BLOB NOT NULL);
                CREATE TABLE IF NOT EXISTS contests (id INTEGER PRIMARY KEY, name TEXT, total INTEGER,
                                                    done INTEGER, score INTEGER, archived INTEGER);
                CREATE TABLE IF NOT EXISTS meta (rev INTEGER, demo INTEGER);
            """)
            accounts.setup(db)
            transfers.setup(db)
            management.setup(db)
            db.execute('BEGIN IMMEDIATE')
            if not db.execute('SELECT 1 FROM meta').fetchone():
                old=db.execute('SELECT body FROM board WHERE id=1').fetchone()
                rev=1
                if old:
                    b=json.loads(old[0])
                    if b.get('demo'):
                        raise ValueError('请选择正式团队数据库')
                    rev=b['rev']
                    summary(db,1,b)
                db.execute('INSERT INTO meta VALUES (?,0)',(rev,))
            if db.execute('SELECT demo FROM meta').fetchone()[0]:
                raise ValueError('请选择正式团队数据库')

    @contextlib.contextmanager
    def connect(self):
        with contextlib.closing(sqlite3.connect(self.path,timeout=8)) as db:
            with db:yield db

    def read(self,rev=''):
        # Used only by trusted local Python code and legacy tests, never dispatch HTTP here.
        return self._board({'op':'read','rev':rev},None)

    def inspect(self,key):
        return self._board({'op':'inspect','file':key},None)

    def mutate(self,p):
        result=self._board(p,None)
        self.live.changed()
        return result

    def dispatch(self,p,token='',peer='local'):
        op=p.get('op')
        if op=='info':
            with self.connect() as db:
                return {'protected':self.protected,'first':self.protected and not db.execute('SELECT 1 FROM users').fetchone()}
        if self.protected and op in ('login','register','bootstrap'):
            with self.connect() as db:
                result=self.access.authenticate(db,p,peer)
            if op!='login':self.live.changed()
            return result
        if op=='watch':return self.live.watch(self,p,token)
        result=self._board(p,token)
        if op=='batchAdd' and not (result['added'] or result['updated']):return result
        if op not in ('read','task','inspect','download','downloadPart','plan','identity','adminOverview')+transfers.WRITES:
            # Notify only after the transaction has committed.
            self.live.changed(logout=token if op=='logout' else None,
                              forget=p.get('name') if op=='member' else None)
        return result

    def _board(self,p,token):
        op=field(p,'op',24)
        cid=p.get('contest',1)
        if type(cid) is not int or cid<1 or cid>2**31:raise ValueError('无效的比赛编号')
        readonly=op in ('read','inspect','download','downloadPart','plan','identity','task','adminOverview')
        with self.connect() as db:
            db.execute('BEGIN' if readonly else 'BEGIN IMMEDIATE')
            user=accounts.identity(db,token) if token is not None else None
            if op in ('adminOverview','restore'):
                if not user:raise accounts.Denied('此操作需要队长权限')
                accounts.require_admin(user)
                if op=='adminOverview':return management.overview(db,p,catalog(db),self.path)
            if user:
                if op=='identity':return user
                if op in ('logout','password','invite','member','revokeInvites'):
                    result=accounts.account_action(db,user,token,p)
                    management.account_record(db,now(),user['name'],p)
                    return result
                if op in ('rename','newContest','archive','plan','import','batchAdd'):
                    accounts.require_admin(user)
                if op=='join' or (not readonly and user['role']==accounts.GUEST):
                    raise accounts.Denied('此账号没有写入权限')
            rev=db.execute('SELECT rev FROM meta').fetchone()[0]
            if op=='read' and str(rev)==str(p.get('rev','')):
                if db.execute('SELECT 1 FROM contests WHERE id=?',(cid,)).fetchone() or not catalog(db):
                    return {'same':True}
            if op=='newContest':
                name=field(p,'name',40)
                if db.execute('SELECT 1 FROM contests WHERE name=?',(name,)).fetchone():
                    raise ValueError('已经存在同名比赛')
                if db.execute('SELECT count(*) FROM contests').fetchone()[0]>=100:
                    raise ValueError('每个数据库最多 100 场比赛')
                b=empty_contest(name)
                if not user:
                    b['people']=[field(p,'who',24)]
                cid=db.execute("INSERT INTO board(body) VALUES('{}')").lastrowid
            else:
                record=db.execute('SELECT body FROM board WHERE id=?',(cid,)).fetchone()
                if record:
                    b=json.loads(record[0])
                    # Lazy upgrade: reads never rewrite a previous installation's data.
                    for item in b['tasks']:
                        item.setdefault('reviewers',[])
                        management.number_notes(item)
                        for f in item['files']:f.setdefault('section','problem')
                        if 'owners' not in item:ownership.put(item,ownership.names(item))
                elif op=='read' and cid==1 and not catalog(db):
                    # No contest exists yet. Show the roster without persisting a placeholder.
                    b=empty_contest('')
                else:
                    raise ValueError('比赛不存在')
            if op=='task':
                return next((t for t in b['tasks'] if t['id']==p.get('id')),None)
            if op in ('inspect','download','downloadPart'):
                return attachment(db,b,field(p,'file',24),op=='download',p.get('part',-1) if op=='downloadPart' else None)
            if op=='plan':return plan(p.get('source'),b['tasks'],CATS)
            if user:
                roster=accounts.roster(db)
                b['people']=[u['name'] for u in roster if not u['disabled'] and u['role']!=accounts.GUEST]
            changed=not readonly
            if not readonly:
                if b.get('archived') and op not in ('archive','newContest'):
                    raise accounts.Denied('比赛已归档，恢复后才能修改')
                who=user['name'] if user else field(p,'who',24)
                member=user['uid'] if user else who
                if op in transfers.WRITES:return transfers.stage(db,p,member,cid,b['tasks'])
                if op=='restore':
                    management.restore(db,b,p,cid,who,log,now())
                elif op=='archive':
                    if type(p.get('archived')) is not bool:raise ValueError('请选择归档状态')
                    b['archived']=p['archived']
                elif op=='batchAdd':
                    if not user or not record:raise ValueError('请先登录并创建比赛。')
                    batch_result=batches.append(db,cid,p.get('rows'),b,CATS,who,task,log)
                    changed=bool(batch_result['added'] or batch_result['updated'])
                elif op=='import':
                    if p.get('rev')!=rev:raise Conflict('比赛数据已更新，请重新预览')
                    batch=plan(p.get('source'),b['tasks'],CATS)
                    b['tasks'][:0]=[task(who,i['category'],i['title'],i['desc'],i['pts']) for i in batch['items']]
                elif op=='rename':
                    name=field(p,'name',40)
                    if db.execute('SELECT 1 FROM contests WHERE name=? AND id<>?',(name,cid)).fetchone():
                        raise ValueError('已经存在同名比赛')
                    b['team']=name
                elif op!='newContest':
                    changed=self.change(db,b,p,who,op,member) is not False
            if changed:
                if op in ('newContest','rename','archive'):
                    action='新建比赛' if op=='newContest' else '比赛改名' if op=='rename' else '归档比赛' if b['archived'] else '恢复比赛'
                    management.record(db,now(),who,cid,action,b['team'])
                rev+=1
                b['rev']=rev
                enc=json.dumps(b,ensure_ascii=False)
                if len(enc.encode())>8*1024**2:raise ValueError('记录超过 8 MiB，请另开工作区')
                db.execute('UPDATE board SET body=? WHERE id=?',(enc,cid))
                db.execute('UPDATE meta SET rev=?',(rev,))
                summary(db,cid,b)
            if op=='batchAdd':return dict(batch_result,rev=rev)
            b.update(rev=rev,contest=cid,contests=catalog(db))
            if user:b.update(user=user,roster=roster)
            return b

    @staticmethod
    def change(db,b,p,who,op,member):
        if who not in b['people']:
            if len(b['people'])>=60: raise ValueError('当前工作区最多 60 位成员')
            b['people'].append(who)
        t=next((v for v in b['tasks'] if v['id']==p.get('id')),None)
        if op=='join':pass
        elif op=='create':
            pts=field(p,'points',6)
            if not pts.isdecimal():raise ValueError('分值需为整数')
            if len(b['tasks'])>=200:raise ValueError('工作区已达 200 题')
            t=task(who,one(p,'category',CATS),field(p,'title',64),field(p,'desc',4000,True),pts)
            if p.get('quick') and any(batches.identity(v['category'],v['title'])==batches.identity(t['category'],t['title']) for v in b['tasks']):
                raise ValueError('该分类已有同名题目，请在资料归属中选择已有题目')
            if p.get('claim') or p.get('solved') is True:
                ownership.put(t,[who])
                t['status']='已完成' if p.get('solved') is True else '进行中'
                if t['status']=='已完成':t['events'].append(log(who,'标记为已完成'))
            if 'materials' in p:upload_many(db,t,who,p,member)
            batches.merge_labels(t,p,CATS)
            batches.pending_files(t,p)
            if 'handoff' in p:
                management.handoff(t,p['handoff'],who,b['people'],log)
                management.record(db,now(),who,p.get('contest',1),'安排交接',t['title']+' / '+t['events'][-1]['body'])
            initial=field(p,'initialNote',4000,True)
            if initial:management.add_note(t,log(who,initial,kind='笔记'),log)
            b['tasks'].insert(0,t)
        else:
            if not t:raise ValueError('该题不存在，请刷新')
            if op in ('assign','reviewers','moveFile','status','edit','materials','handoff','deliver')+management.REMOVALS and (type(p.get('version')) is not int or p['version']!=t['version']):
                raise Conflict('队友刚刚更新了这道题，请确认最新状态后再操作。')
            if op in management.REMOVALS:
                return management.remove(db,b,t,p,p.get('contest',1),who,log,now())
            if op in ('handoff','deliver'):
                changed=False
                if op=='deliver':
                    if p.get('solved') is True and t['status']!='已完成':
                        if not ownership.names(t):ownership.put(t,[who])
                        t['status']='已完成'
                        t['events'].append(log(who,'标记为已完成'))
                        changed=True
                    count=len(t['files'])
                    upload_many(db,t,who,p,member)
                    changed=changed or len(t['files'])!=count
                    batches.pending_files(t,{})
                    initial=field(p,'initialNote',4000,True)
                    if initial:
                        management.add_note(t,log(who,initial,kind='笔记'),log)
                        changed=True
                if op=='handoff' or 'handoff' in p:
                    if management.handoff(t,p.get('handoff'),who,b['people'],log):
                        management.record(db,now(),who,p.get('contest',1),'更新交接',t['title']+' / '+t['events'][-1]['body'])
                        changed=True
                if not changed:return False
            elif op in ('assign','claim'):
                previous=ownership.names(t)
                if op=='claim':
                    # BEGIN IMMEDIATE serializes additive joins. Never trust a supplied name.
                    if who in previous:return False
                    requested=previous+[who]
                elif 'owners' in p and 'owner' not in p:
                    requested=p['owners']
                elif 'owner' in p and 'owners' not in p:
                    # A pre-upgrade client must not replace other participants.
                    owner=field(p,'owner',24,True)
                    if not owner and len(previous)>1:
                        raise Conflict('已有多人认领，请刷新工作台后管理认领人')
                    if owner in previous:return False
                    requested=previous+[owner] if owner else []
                else:raise ValueError('请指定认领人')
                event=ownership.assign(t,requested,b['people'])
                if not event:return False
                if op=='claim':event='加入了协作' if previous else '认领了题目'
                t['events'].append(log(who,event))
            elif op in ('reviewers','review'):
                if op=='review':
                    previous=t.get('reviewers',[])
                    checked=p.get('reviewed')
                    if type(checked) is not bool:raise ValueError('请选择复核状态')
                    if checked==(who in previous):return False
                    requested=previous+[who] if checked else [x for x in previous if x!=who]
                else:requested=p.get('reviewers')
                event=ownership.review(t,requested,b['people'])
                if not event:return False
                t['events'].append(log(who,event))
            elif op=='moveFile':
                item=next((f for f in t['files'] if f['id']==p.get('file')),None)
                if not item:raise ValueError('附件不存在')
                dest=one(p,'section',transfers.SECTIONS)
                if item['section']==dest:return False
                group=transfers.group(t,dest)
                if len(group)>=10:raise ValueError('目标模块已有 10 个附件')
                if any(f['name']==item['name'] for f in group):raise ValueError('目标模块已有同名附件')
                management.detach_final(t,item,who,log)
                item['section']=dest
                batches.pending_files(t,{})
                t['events'].append(log(who,'将「'+item['name']+'」移至'+transfers.SECTIONS[dest]))
            elif op=='addFiles':
                previous=len(t['files'])
                upload_many(db,t,who,p,member)
                if previous==len(t['files']):return False
                batches.pending_files(t,{})
            elif op=='status':
                status=one(p,'status',STATES)
                event=''
                if status=='待认领':
                    if len(ownership.names(t))>1 and p.get('clearOwners') is not True:
                        raise ValueError('请确认移除所有认领人')
                    event=ownership.assign(t,[],b['people'])
                    if event:t['events'].append(log(who,event))
                elif not ownership.names(t):ownership.put(t,[who])
                t['status']=status
                if not event:t['events'].append(log(who,'更新为'+status))
            elif op=='materials':
                name=field(p,'title',64)
                cat=one(p,'category',CATS)
                points=field(p,'points',6)
                if not points.isascii() or not points.isdecimal():raise ValueError('分值需为非负整数')
                desc=field(p,'desc',4000,True)
                old_key=batches.identity(t['category'],t['title'])
                new_key=batches.identity(cat,name)
                if new_key!=old_key and any(v['id']!=t['id'] and batches.identity(v['category'],v['title'])==new_key for v in b['tasks']):
                    raise ValueError('该分类已有同名题目，请核对目标题目')
                previous=len(t['files'])
                upload_many(db,t,who,p,member)
                changed=[]
                if batches.merge_labels(t,p,CATS):changed.append('补充题目标签')
                if batches.pending_files(t,p):changed.append('更新待补附件清单')
                if cat!=t['category']:changed.append('修正分类为 '+cat)
                if points!=t['points']:changed.append('分值更新为 '+points+' pts')
                if name!=t['title'] or desc!=t['desc']:changed.append('更新题面')
                if not changed and previous==len(t['files']):return False
                if changed:t['events'].append(log(who,'、'.join(changed)))
                t.update(title=name,category=cat,points=points,desc=desc)
            elif op=='edit':
                t['title']=field(p,'title',64)
                t['desc']=field(p,'desc',4000,True)
                t['events'].append(log(who,'更新了题面'))
            elif op=='note':
                note=log(who,field(p,'body',4000),kind=one(p,'kind',KINDS))
                management.add_note(t,note,log)
            elif op=='ask':
                q=field(p,'body',800)
                a=answer(t,get_files(db,t),q,p.get('focus'))
                t['chat'].extend([log(who,q,kind='user'),log('本地助手',a,kind='bot')])
            elif op=='file':
                upload(db,t,who,p,section=p.get("section","problem"))
                batches.pending_files(t,{})
            else:raise ValueError('未知操作')
            t['version']+=1
