"""Private sessions. Only explicitly saved threads survive a local restart."""
from pathlib import Path
import json
import sqlite3
import contextlib
import secrets
import threading
from collections import defaultdict

class Sessions:
    def __init__(self,store):
        self.db=Path(store)
        self.index=defaultdict(lambda:{'main':'默认会话'})
        self.current={}
        self.rooms={}
        self.saved=set()
        self.lock=threading.RLock()
        self.changed=threading.Condition(self.lock)
        self.revision=1
        self.running={}
        self.parts={}
        self.previews={}
        self.inbox={}
        if self.db.exists():
            with contextlib.closing(sqlite3.connect(self.db)) as db:
                self.schema(db)
                for c,tid,sid,title,body in db.execute('select agent,task,sid,title,body from conversations'):
                    room=(c,tid,sid)
                    self.index[(c,tid)][sid]=title
                    self.saved.add(room)
                    self.rooms[room]=json.loads(body)
                    self.current[(c,tid)]=sid

    @staticmethod
    def schema(db):
        db.execute('create table if not exists conversations (agent text, task text, sid text, title text, body text, primary key(agent,task,sid))')

    def persist(self,room,remove=False):
        if room not in self.saved and not remove:return
        with contextlib.closing(sqlite3.connect(self.db,timeout=3)) as db:
            with db:
                self.schema(db)
                if remove:db.execute('delete from conversations where agent=? and task=? and sid=?',room)
                else:
                    vals=(*room,self.index[room[:2]][room[2]],json.dumps(self.rooms.get(room,[]),ensure_ascii=False))
                    db.execute('insert or replace into conversations values(?,?,?,?,?)',vals)

    def notify(self):
        self.revision+=1
        self.changed.notify_all()
    def active(self,c,tid):
        return (c,tid,self.current.get((c,tid),'main'))
    def session_info(self,c,tid):
        return [{'id':sid,'name':name,'saved':(c,tid,sid) in self.saved,
                 'busy':(c,tid,sid) in self.running or self.pending((c,tid,sid))}
                for sid,name in self.index[(c,tid)].items()]
    def pending(self,room):
        return self.inbox.get(room[0],{}).get('room')==room
    def message(self,room,*entries):
        self.rooms[room]=(self.rooms.get(room,[])+list(entries))[-32:]
        try:self.persist(room)
        except (OSError,sqlite3.Error):
            self.saved.discard(room)
            self.rooms[room].append({'kind':'error','by':'本机','body':'本机保存失败，当前消息仅保存在内存。','time':entries[-1]['time'],'via':'保存失败'})
        self.notify()
    def manage(self,p,room):
        key=room[:2]
        sid=room[2]
        group=self.index[key]
        action=p['action']
        if action in ('new','rename'):
            title=p.get('name')
            if not isinstance(title,str) or not 1<=len(title.strip())<=40:raise ValueError('会话名需在 1 到 40 字之间。')
            title=title.strip()
            if any(s!=sid or action=='new' for s,label in group.items() if label==title):raise ValueError('已经存在同名会话。')
            if action=='new':
                if len(group)>=24:raise ValueError('该题每个客户端最多 24 条会话。')
                sid=secrets.token_hex(8)
                self.current[key]=sid
            group[sid]=title
            if action=='rename':self.persist(room)
        elif action=='switch':
            target=p.get('target')
            if not isinstance(target,str) or target not in group:raise ValueError('会话不存在，请刷新。')
            self.current[key]=target
        elif action=='save':
            if p.get('keep') is True:
                self.saved.add(room)
                try:self.persist(room)
                except Exception:
                    self.saved.discard(room)
                    raise
            elif p.get('keep') is False:
                if room in self.saved:self.persist(room,True)
                self.saved.discard(room)
            else:raise ValueError('请选择保存方式。')
        elif action in ('clear','delete'):
            if room in self.running or self.pending(room):raise ValueError('请先停止生成或撤回待答问题。')
            if action=='delete':
                if sid=='main':raise ValueError('默认会话只能清空。')
                if room in self.saved:self.persist(room,True)
                group.pop(sid,None)
                self.saved.discard(room)
                self.current[key]='main'
            self.rooms.pop(room,None)
            if action=='clear':self.persist(room)
        else:raise ValueError('未知会话操作。')
        for k,item in list(self.previews.items()):
            if item[0][:2]==key:del self.previews[k]
        self.notify()
    def stop(self,room):
        job=self.running.get(room)
        if not job:raise ValueError('该会话当前没有生成任务。')
        job.set()
        self.notify()
    def update_text(self,room,job,txt):
        with self.lock:
            if job is self.running.get(room) and not job.is_set():
                self.parts[room]=txt
                self.notify()
    def updates(self,p):
        """One browser subscribes only to its current conversation."""
        room=(p.get('client'),p.get('tid'),p.get('sid'))
        last=-1
        if not all(isinstance(x,str) for x in room):return
        for _ in range(1800):
            with self.lock:
                if last==self.revision:
                    self.changed.wait_for(lambda:last!=self.revision,timeout=8)
                last=self.revision
                busy=room in self.running
                frame={'running':busy,'rev':last,'partial':self.parts.get(room,'')}
            yield frame
            if not busy:return
