"""Authenticated revision notifications. No open DB transaction while a client waits."""
import threading
import time
from accounts import digest

WAIT_SECONDS=15
ACTIVE_SECONDS=45
CHECK_DB=2


def delta(state, versions, base):
    if not isinstance(versions,dict) or len(versions)>200 or type(base)!=int or state['rev']<=base:
        return state
    if any(not isinstance(k,str) or type(v)!=int or v<1 for k,v in versions.items()):
        return state
    tasks=state['tasks']
    return {**state, 'base':base, 'order':[t['id'] for t in tasks],
            'tasks':[t for t in tasks if versions.get(t['id'])!=t['version']]}


class LiveBoard:
    def __init__(self):
        self.cv=threading.Condition()
        self.sequence=0
        self.sessions={}
        self.online=[]
        self.limit=threading.BoundedSemaphore(144)

    def changed(self, *, logout=None, forget=None):
        with self.cv:
            if logout is not None:self.sessions.pop(digest(logout),None)
            if forget is not None:
                self.sessions={k:p for k,p in self.sessions.items() if p[0]!=forget}
            self.sequence+=1
            self.cv.notify_all()

    def snapshot(self, token=None, name=None):
        with self.cv:
            now=time.monotonic()
            if token is not None:
                self.sessions[digest(token)]=(name,now)
            self.sessions={k:p for k,p in self.sessions.items() if now-p[1]<ACTIVE_SECONDS}
            names=sorted({v[0] for v in self.sessions.values()})
            if names!=self.online:
                self.online=names
                self.changed()
            return self.sequence,list(names)

    def watch(self,board,p,token):
        user=board._board({'op':'identity'},token)
        if not user:raise ValueError('请登录后再连接')
        if not self.limit.acquire(blocking=False):raise ValueError('同步连接繁忙，请稍后重试')
        try:
            self.snapshot(token,user['name'])
            end=time.monotonic()+WAIT_SECONDS
            base=p.get('rev')
            request={'op':'read','rev':base,'contest':p.get('contest',1)}
            while True:
                seq,online=self.snapshot()
                state=board._board(request,token)
                if not state.get('same'):
                    return dict(delta(state,p.get('versions'),base),online=online)
                remaining=end-time.monotonic()
                if remaining<=0 or p.get('online')!=online:
                    return {'same':True,'online':online}
                # A generation check closes the gap between the read and sleeping.
                # The bounded recheck observes writes from another local process.
                with self.cv:
                    self.cv.wait_for(lambda:self.sequence!=seq,min(remaining,CHECK_DB))
        finally:
            self.limit.release()
