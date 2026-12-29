"""Private, on-device collaboration adapter. The LAN board never instantiates this class."""
import datetime
import http.client
from endpoint import endpoint
import json
import os
from pathlib import Path
import secrets
import shutil
import ssl
import subprocess
import sys
import tempfile
import threading
import time

import deepseek_api
import desktop_setup
import client_setup
import ownership
import harness_direct
import references
from sessions import Sessions
from streams import invoke, check_local, client_env, MAX_REPLY, Stopped
import hashlib
from relay_mcp import CLIENTS, session_path, TOOLS, valid_args

NAMES={'zcode':'ZCode','codex':'Codex','claude':'Claude Code','deepseek':'DeepSeek Harness',deepseek_api.CLIENT:'DeepSeek API'}
ROUTES={'api':'API 直连','cli':'本机直连','mcp':'MCP'}
HOME=Path(__file__).resolve().parent
def compact(data):
    return json.dumps(data,ensure_ascii=False,indent=2)
def timestamp():
    return datetime.datetime.now(datetime.timezone.utc).isoformat(timespec='seconds')
def required(obj,k,limit=256):
    v=obj.get(k)
    if not isinstance(v,str) or not v.strip() or len(v)>limit:raise ValueError('输入为空或过长')
    return v.strip()
def codex_store_binary():
    """Query the current user's registered Codex package, without running it."""
    if os.name!='nt':return None
    import ctypes as ct
    try:
        api=ct.WinDLL('kernel32')
        find=api.GetPackagesByPackageFamily
        path_for=api.GetPackagePathByFullName
        uint,wide=ct.c_uint32,ct.c_wchar_p
        find.argtypes=[wide,ct.POINTER(uint),ct.POINTER(wide),ct.POINTER(uint),wide]
        path_for.argtypes=[wide,ct.POINTER(uint),wide]
        family='OpenAI.Codex_2p2nqsd0c76g0'
        count,chars=uint(),uint()
        insufficient_buffer=122
        if find(family,ct.byref(count),None,ct.byref(chars),None)!=insufficient_buffer:return None
        if not (0<count.value<=128 and 0<chars.value<=65536):return None
        names=(wide*count.value)()
        buf=ct.create_unicode_buffer(chars.value)
        if find(family,ct.byref(count),names,ct.byref(chars),buf)!=0:return None
        for package in names[:count.value]:
            length=uint()
            if not package or path_for(package,ct.byref(length),None)!=insufficient_buffer:continue
            if not 0<length.value<=32768:continue
            path=ct.create_unicode_buffer(length.value)
            if path_for(package,ct.byref(length),path)!=0:continue
            exe=Path(path.value)/'app'/'resources'/'codex.exe'
            if exe.is_absolute() and exe.is_file():return str(exe)
    except (AttributeError,OSError,ValueError):
        return None

def locate(name):
    # Never run shell launchers. In particular, do not let a .cmd file interpret arguments.
    if name not in ('codex','claude'):return None
    override=os.environ.get('RELAY_'+name.upper()+'_PATH')
    if override:
        path=Path(override)
        if path.is_absolute() and path.is_file() and (os.name!='nt' or path.suffix.lower()=='.exe'):
            return [str(path)]
        return None
    binary=shutil.which(name+'.exe' if os.name=='nt' else name)
    if binary and Path(binary).is_absolute():return [binary]
    if os.name=='nt' and name=='claude':
        exe=Path.home()/'.local'/'bin'/'claude.exe'
        if exe.is_file():return [str(exe)]
        node,shim=shutil.which('node.exe'),shutil.which('claude.cmd')
        if node and shim:
            js=Path(shim).parent/'node_modules'/'@anthropic-ai'/'claude-code'/'cli.js'
            if js.is_file():return [node,str(js)]
    if name=='codex' and os.name=='nt':
        registered=codex_store_binary()
        if registered:return [registered]
        # Windows Store app directories often allow lookup, but not enumeration.
        try:
            base=Path(os.environ.get('ProgramFiles',r'C:\Program Files'))/'WindowsApps'
            for exe in sorted(base.glob('OpenAI.Codex_*_x64__2p2nqsd0c76g0/app/resources/codex.exe'),reverse=True):
                if exe.is_file():return [str(exe)]
        except OSError:pass
        hint=HOME/'codex-location.txt'
        if hint.is_file():
            p=Path(os.path.expandvars(hint.read_text(encoding='utf-8-sig').strip()))
            if p.is_absolute() and p.name.lower()=='codex.exe' and p.is_file():return [str(p)]
        shim=shutil.which('codex.cmd')
        node=shutil.which('node.exe')
        if shim and node:
            js=Path(shim).parent/'node_modules'/'@openai'/'codex'/'bin'/'codex.js'
            if js.is_file():return [node,str(js)]
    return None

def configuration(client,port):
    if client=='deepseek':
        from harness import overlay
        return overlay(port)
    return client_setup.snippet(client,port)


def probe(client,port):
    # Exercise the actual stdio process, not a model. No workspace data is requested.
    messages=[{'jsonrpc':'2.0','id':1,'method':'initialize','params':{'protocolVersion':'2025-11-25','capabilities':{},'clientInfo':{'name':'RelayCheck','version':'1'}}},
              {'jsonrpc':'2.0','method':'notifications/initialized'},
              {'jsonrpc':'2.0','id':2,'method':'tools/list'}]
    try:
        r=subprocess.run([sys.executable,'-B',str(HOME/'relay_mcp.py'),'--port',str(port),'--client',client],
                         input=b''.join(json.dumps(m).encode()+b'\n' for m in messages),capture_output=True,
                         timeout=8,creationflags=getattr(subprocess,'CREATE_NO_WINDOW',0),env=client_env())
        replies=[json.loads(line) for line in r.stdout.splitlines()]
        if r.returncode or replies[0]['result']['serverInfo']['name']!='relay-team-notes' or replies[1]['result']['tools']!=TOOLS:
            raise ValueError('MCP 检查未通过。')
    except (OSError,subprocess.TimeoutExpired,KeyError,IndexError):
        raise ValueError('无法启动本机 MCP 进程。请检查解压目录。') from None
    return {'text':f'本机自检成功，已完成握手并发现 {len(TOOLS)} 个工具。未调用模型。'}

def view(t):
    return {'题名':t['title'],'类型':t['category'],'负责人':ownership.label(t),'状态':t['status']}
def record(sender,body,kind,via):
    return {'by':sender,'body':body,'time':timestamp(),'kind':kind,'via':via}

class TeamClient:
    """Team API client. Login occurs in the local browser. TLS is always verified."""
    protected=True

    def __init__(self,address,ca=None):
        self.ip,self.port,public_https=endpoint(address)
        if public_https and ca:
            raise ValueError('公网测试使用系统信任的 HTTPS 证书，无需指定证书文件。')
        self.context=ssl.create_default_context(cafile=ca)
        from relay_version import VERSION
        info=self.dispatch({'op':'info'})
        if info.get('protected') is not True or info.get('version') not in (VERSION,'0.6.0','0.6.1','0.6.2','0.7.0','0.8.0','0.9.0','0.10.0'):
            raise ValueError('请连接同版本的团队服务器。')
        self.catalog_supported=info.get('version')==VERSION

    def dispatch(self,obj,token='',peer=None):
        from accounts import LoginRequired, Denied, Throttled
        if (obj.get('op') in ('batchAdd','materials') or 'materials' in obj) and not self.catalog_supported:
            raise ValueError('导入题单或资料需要将团队主机升级至 v0.13.0。')
        c=http.client.HTTPSConnection(self.ip,self.port,timeout=30,context=self.context)
        try:
            c.request('POST','/api',json.dumps(obj,ensure_ascii=False).encode(),
                      {'Content-Type':'application/json','X-Relay-Session':token})
            res=c.getresponse()
            raw=res.read(26*1024**2)
            result=json.loads(raw)
            if res.status==200:return result
            from relay import Conflict
            exc={401:LoginRequired,403:Denied,409:Conflict,429:Throttled}.get(res.status,ValueError)
            raise exc(result.get('error','未能连接团队工作区'))
        except ssl.SSLCertVerificationError:
            raise ValueError('证书验证失败，请核对网址、服务器证书和系统时间。') from None
        except TimeoutError:
            raise ValueError('连接团队站点超时，请确认网站已上线且可从浏览器访问。') from None
        except ConnectionRefusedError:
            raise ValueError('连接被拒绝，请队长检查 HTTPS 服务是否运行。') from None
        except (OSError,http.client.HTTPException,json.JSONDecodeError):
            raise ValueError('无法连接团队工作区。请检查 HTTPS 地址及证书信任。') from None
        finally:c.close()


def make_scope(t,p):
    # Rebuild the selection on the server from this task. Never trust browser-supplied text or paths.
    ids=p.get('items')
    if not isinstance(ids,list) or len(ids)>50 or not all(isinstance(i,str) for i in ids) or len(ids)!=len(set(ids)):
        raise ValueError('请一次选择不超过 50 项，避免重复。')
    if type(p.get('version'))!=int or p['version']!=t['version']:
        raise ValueError('这道题已有更新，请刷新后重新选择。')
    mode=p.get('mode')
    summary={'title':t['title'],'mode':mode,'items':ids,'version':t['version']}
    if mode=='notes' and not ids:
        return {'summary':summary}
    if mode!='picked' or not ids:
        raise ValueError('请先勾选要共享的资料。')
    want=set(ids)
    indexed=references.note_index(t)
    nums=[i for i in indexed if 'n'+str(i) in want]
    notes=[indexed[i] for i in nums]
    files=[{'名称':f['name'],'字节数':f['size']} for f in t['files'] if 'f'+f['id'] in want]
    desc='desc' in want and bool(t['desc'])
    progress='progress' in want
    if len(notes)+len(files)+int(desc)+int(progress)!=len(want):
        raise ValueError('勾选内容不属于这道题或已变更。')
    data={'题名':t['title'],'版本':t['version'],'范围':'仅本次勾选的资料'}
    if desc:data['题面']=t['desc']
    if progress:data.update(view(t))
    if files:data['附件清单']=files
    if notes:data['共享笔记']=[references.record(i,n) for i,n in zip(nums,notes)]
    if len(compact(data))>48000:raise ValueError('所选内容超过 48000 字符，请减少勾选项。')
    return {'summary':summary,'data':data,'numbers':nums,'notes':notes}


def read_scope(scope,t,name,args):
    # No fallback to the full-task tools for a restricted grant.
    frozen=scope['summary']['mode']=='picked'
    if frozen:
        present={'n'+str(i) for i in references.note_index(t)}
        present.update('f'+f['id'] for f in t['files'])
        if any(k.startswith(('n','f')) and k not in present for k in scope['summary']['items']):
            raise ValueError('所选资料已被删除，请重新勾选。')
        if name=='relay_context':return scope['data']
    if name in ('relay_notes','relay_context'):
        if frozen:
            title=scope['summary']['title']
            rows=references.search(scope['notes'],numbers=scope['numbers'],**args)
        else:
            title=t['title']
            rows=references.search(t['notes'],**args)
        return {'题名':title,'共享笔记':rows.pop('记录'),**rows}
    if frozen and name=='relay_statement' and '题面' in scope['data']:
        return {k:scope['data'][k] for k in ('题名','题面')}
    if frozen and name=='relay_progress' and 'progress' in scope['summary']['items']:
        return {k:scope['data'][k] for k in ('题名','类型','负责人','状态')}
    raise ValueError('当前授权仅允许读取指定资料。请使用 relay_context。')


class Personal(Sessions):
    def __init__(self,board,port,token='',user_id=''):
        self.token=token
        self.contests={}
        self.codex_models=set()
        self.closed=False
        self.port=port
        self.board=board
        identity=f'{board.ip}:{board.port}' if isinstance(board,TeamClient) else str(Path(board.path).resolve())
        tag=hashlib.sha256((identity+user_id).encode()).hexdigest()[:16]
        super().__init__(session_path(port).parent/('history-'+tag+'.sqlite3'))
        self.access={c:secrets.token_urlsafe(32) for c in CLIENTS}
        self.paths={c:locate(c) if c!='deepseek' else harness_direct.locate() for c in CLIENTS}
        self.statements=set()
        self.links={}
        self.scopes={}
        self.grant_ids={}
        self.calls={}
        self.diagnostic=threading.Lock()
        self.desktop_plans={}
        self.snapshot=session_path(port)
        self.snapshot.parent.mkdir(mode=0o700,exist_ok=True)
        fd,tmp=tempfile.mkstemp(dir=self.snapshot.parent)
        with os.fdopen(fd,'w',encoding='utf8') as out:json.dump(self.access,out)
        os.replace(tmp,self.snapshot)
    def close(self):
        with self.lock:
            self.closed=True
            self.desktop_plans.clear()
            self.links.clear()
            self.scopes.clear()
            self.grant_ids.clear()
            self.statements.clear()
            self.previews.clear()
            self.inbox.clear()
            for stop in self.running.values():stop.set()
            self.running.clear()
            self.notify()
        try:
            if json.loads(self.snapshot.read_text(encoding='utf8'))==self.access:self.snapshot.unlink()
        except (OSError,ValueError):pass
    def get_task(self,tid):
        t=self.board.dispatch({'op':'task','contest':self.contests.get(tid,1),'id':tid},self.token)
        if not t:raise ValueError('请先选择一个有效题目。')
        return t
    def sharing(self,c):
        return {'linked':self.links.get(c,''),'statement':c in self.statements,
                'scope':self.scopes[c]['summary'] if c in self.scopes else None,
                'grantId':self.grant_ids.get(c,''),'seen':self.calls.get(c,'')}
    def state(self,tid):
        info={}
        for c in NAMES:
            room=self.active(c,tid)
            info[c]={'cli':bool(self.paths.get(c)),**self.sharing(c),
                     'pending':self.pending(room),
                     'sid':room[2],'sessions':self.session_info(c,tid),'partial':self.parts.get(room,''),
                     'saved':room in self.saved,'stopping':room in self.running and self.running[room].is_set(),
                     'running':room in self.running,'messages':self.rooms.get(room,[])[:]}
        info[deepseek_api.CLIENT].update(configured=deepseek_api.configured(),model=deepseek_api.MODEL)
        info['deepseek'].update(configured=deepseek_api.configured(),model=harness_direct.MODEL)
        return {'rev':self.revision,'clients':info,'joined':isinstance(self.board,TeamClient)}
    def run(self,room,packet,stop,key=None,model=None):
        c=room[0]
        started=time.monotonic()
        stats={}
        def emit(text):
            self.update_text(room,stop,text)
        try:
            if c=='deepseek':
                value=harness_direct.complete(self.paths[c],packet,key,emit,stop)
                via='Harness 直连'
                stats['model']=harness_direct.MODEL
            elif c==deepseek_api.CLIENT:
                value=deepseek_api.complete(packet,key,emit,stop,stats=stats)
                via=ROUTES['api']
                stats['model']=deepseek_api.MODEL
            else:
                value=invoke(self.paths[c],c,packet,emit,stop,model=model,stats=stats)
                via=ROUTES['cli']
            reply=record(NAMES[c],value,'bot',via)
        except Stopped:
            stop.set()
        except Exception as e:
            reply=record('连接提示',str(e) if isinstance(e,ValueError) else '本次调用未完成。','error',NAMES[c])
        with self.lock:
            if self.running.get(room) is not stop:return
            if stop.is_set():
                reply=record(NAMES[c],self.parts.get(room) or '已停止，本次未收到正文。','stopped','已停止')
            reply.update(stats)
            reply['seconds']=round(time.monotonic()-started,1)
            self.running.pop(room,None)
            self.parts.pop(room,None)
            self.message(room,reply)
    def plan_desktop(self,tid,c):
        plan=desktop_setup.plan(self.port) if c=='deepseek' else client_setup.plan(c,self.port)
        info={'status':plan.status,'operation':plan.operation,'existed':plan.existed}
        if plan.operation and tid:
            ticket=secrets.token_urlsafe(22)
            if len(self.desktop_plans)>=12:self.desktop_plans.pop(next(iter(self.desktop_plans)))
            self.desktop_plans[ticket]=(tid,plan,time.monotonic(),self.grant_ids.get(c),c)
            info['ticket']=ticket
        return info

    def change_desktop(self,p,tid):
        c=p.get('client')
        if (c not in CLIENTS or (c=='deepseek')!=(p['action']=='harnessSetup')
            or not tid or set(p)-{'action','client','tid','contest','sid','ticket','operation'}):
            raise ValueError('请从对应客户端的本机接入设置操作。')
        ticket=required(p,'ticket',64)
        item=self.desktop_plans.pop(ticket,None)
        if not item or item[4]!=c or item[0]!=tid or item[1].operation!=p.get('operation') or time.monotonic()-item[2]>600:
            raise ValueError('接入设置已失效，请重新检测。')
        if item[3]!=self.grant_ids.get(c):
            raise ValueError('本题授权已发生变化，请重新检测。')
        try:
            result=desktop_setup.apply(self.port,item[1]) if c=='deepseek' else client_setup.apply(c,self.port,item[1])
        except OSError:
            raise ValueError('无法更新配置，请退出对应客户端并检查配置目录权限。') from None
        self.desktop_plans.clear()
        if result['operation']=='restore':
            self.revoke_client(c)
        else:
            self.calls.pop(c,None)
            self.notify()
        return result

    def revoke_client(self,c):
        self.links.pop(c,None)
        self.scopes.pop(c,None)
        self.grant_ids.pop(c,None)
        self.statements.discard(c)
        for k,item in list(self.previews.items()):
            if item[0][0]==c and item[1]=='mcp':del self.previews[k]
        self.inbox.pop(c,None)
        self.calls.pop(c,None)
        self.notify()

    def desk(self,p):
        action=p.get('action')
        c=p.get('client')
        tid=p.get('tid','')
        if not isinstance(tid,str) or len(tid)>24:raise ValueError('无效题目')
        contest=p.get('contest',1)
        if type(contest) is not int or contest<1:raise ValueError('无效比赛')
        if action=='checkHarness' and c=='deepseek':
            if not self.diagnostic.acquire(blocking=False):
                raise ValueError('本机收发测试正在进行中')
            try:
                from harness_check import check
                return {'text':check()}
            except (OSError,subprocess.TimeoutExpired,http.client.HTTPException):
                raise ValueError('无法完成本机收发。请检查 Node.js 版本及 Harness 安装位置。') from None
            finally:self.diagnostic.release()
        if action=='diagnose' and c=='zcode':return probe(c,self.port)
        if action=='diagnose' and c in CLIENTS:
            try:
                catalog={} if c=='codex' else None
                report=check_local(c,self.paths[c],catalog)
                if c=='deepseek':report=harness_direct.diagnose(self.paths[c])+' '+report
                if catalog and 'models' in catalog:
                    with self.lock:
                        self.codex_models={m['id'] for m in catalog['models']}
                    return {'text':report,**catalog}
                return {'text':report}
            except (OSError,subprocess.TimeoutExpired):return {'text':'本机检测超时或客户端无法启动。'}
            except (KeyError,TypeError,AttributeError):return {'text':'客户端没有提供可识别的模型列表。'}
        with self.lock:
            if self.closed:raise ValueError('请重新登录本机账号')
            if tid:
                if tid in self.contests and self.contests[tid]!=contest:
                    raise ValueError('该题不属于当前比赛')
                if tid not in self.contests:
                    self.contests[tid]=contest
                    try:self.get_task(tid)
                    except Exception:
                        del self.contests[tid]
                        raise
            if action=='connections':
                # Local-only inventory. No login, executable launch, model call or grant.
                from harness import desktop_status
                for name in CLIENTS:
                    if not self.paths.get(name):
                        path=harness_direct.locate() if name=='deepseek' else locate(name)
                        if path:
                            self.paths[name]=path
                            self.notify()
                return {'port':self.port,'desktop':desktop_status(self.port),
                        'available':{k:client_setup.found_zcode() if k=='zcode' else bool(self.paths.get(k)) for k in CLIENTS},
                        'keyReady':deepseek_api.configured(),'windows':os.name=='nt'}
            if action=='sharing':
                return {'rev':self.revision,'sharing':self.sharing(c if c in CLIENTS else 'deepseek'),
                        'grants':{name:self.sharing(name) for name in CLIENTS}}
            if action=='state':
                if p.get('rev')==self.revision:return {'same':True}
                return self.state(tid)
            if c not in NAMES:raise ValueError('请选择客户端')
            if c==deepseek_api.CLIENT and action in ('probe','config','enable','revoke','cancel'):
                raise ValueError('DeepSeek API 仅支持直连。MCP 请使用 DeepSeek Harness。')
            if action=='probe':return probe(c,self.port)
            if action=='config':
                result={'text':configuration(c,self.port),'port':self.port}
                result['setup']=self.plan_desktop(tid,c)
                return result
            if action in ('harnessSetup','clientSetup'):return self.change_desktop(p,tid)
            if c=='zcode' and action in ('preview','send'):
                raise ValueError('请在 ZCode 中直接提问。')
            room=self.active(c,tid)
            if p.get('sid',room[2])!=room[2]:
                raise ValueError('当前会话已变更，请确认最新会话。')
            if action in ('new','rename','switch','save','delete','clear'):
                self.get_task(tid)
                self.manage(p,room)
                return self.state(tid)
            if action=='stop':
                self.stop(room)
                return self.state(tid)
            if action in ('enable','share','revoke') and (
                    'expectedGrant' in p and p['expectedGrant']!=self.grant_ids.get(c,'')):
                raise ValueError('其他窗口已更改共享范围，请核对当前资料后重试。')
            if action=='share':
                if c not in CLIENTS or not tid or p.get('expectedGrant')!=self.grant_ids.get(c,''):
                    raise ValueError('请先刷新本机授权状态。')
                scope=make_scope(self.get_task(tid),p)
                self.revoke_client(c)
                self.links[c]=tid
                self.grant_ids[c]=secrets.token_hex(10)
                self.scopes[c]=scope
                self.notify()
                return self.state(tid)
            if action=='enable':
                self.get_task(tid)
                if 'expectedLink' in p and p['expectedLink']!=self.links.get(c,''):
                    raise ValueError('其他窗口已更改授权。请重新打开接入设置。')
                allow_statement=p.get('statement') is True
                if c in self.scopes or self.links.get(c)!=tid or allow_statement!=(c in self.statements):
                    self.scopes.pop(c,None)
                    self.grant_ids[c]=secrets.token_hex(10)
                    self.inbox.pop(c,None)
                    self.calls.pop(c,None)
                    self.previews={k:v for k,v in self.previews.items() if v[0][0]!=c or v[1]!='mcp'}
                if allow_statement:self.statements.add(c)
                else:self.statements.discard(c)
                self.links[c]=tid
                self.notify()
                return self.state(tid)
            if action=='revoke':
                if 'expectedLink' in p and p['expectedLink']!=self.links.get(c,''):
                    raise ValueError('其他窗口已更改授权。请重新打开接入设置。')
                self.revoke_client(c)
                return self.state(tid)
            if action=='cancel':
                if self.pending(room):self.inbox.pop(c,None)
                self.notify()
                return self.state(tid)
            if action=='preview':
                task=self.get_task(tid)
                route=p.get('route')
                if route not in ROUTES or (route=='api')!=(c==deepseek_api.CLIENT):
                    raise ValueError('无效通道')
                model=p.get('model')
                if model is not None and (c!='codex' or route!='cli' or model not in self.codex_models):
                    raise ValueError('请在接入设置中重新检测并选择可用的 Codex 模型。')
                if route=='cli' and not self.paths[c]:raise ValueError('未检测到可直连的客户端。请配置 MCP 转接。')
                if route=='mcp' and c in self.scopes:raise ValueError('此授权仅供客户端读取，请直接在客户端提问。')
                if route=='mcp' and self.links.get(c)!=tid:raise ValueError('先点「协作助手 → 接入设置」，授权该客户端读取本题。')
                packet={'协作摘要':view(task),**references.packet(task,required(p,'body',800),p,self.rooms.get(room,[]))}
                if p.get('attachment'):
                    f=next((f for f in task['files'] if f['id']==p['attachment'] and f['readable']),None)
                    if not f:raise ValueError('仅可附带本题已共享的文本')
                    doc=self.board.dispatch({'op':'inspect','contest':contest,'file':f['id']},self.token)
                    text=doc['text']
                    packet['文本附件']={'名称':f['name'],'范围':'完整原文' if len(text)<=4000 else f'前 4000 字，共 {len(text)} 字',
                                        '内容':text[:4000]}
                if p.get('example') is True:
                    raise ValueError('旧版试聊功能已移除，请刷新工作台。')
                token=secrets.token_urlsafe(20)
                if len(self.previews)>=12:self.previews.pop(next(iter(self.previews)))
                self.previews[token]=(room,route,time.monotonic(),packet,model)
                return {'packet':packet,'ticket':token,'route':route,'model':model}
            if action=='send':
                ticket=required(p,'ticket',60)
                item=self.previews.get(ticket)
                if not item or item[0]!=room or time.monotonic()-item[2]>180:
                    raise ValueError('发送预览已过期，请重新确认。')
                _,route,_,packet,model=item
                key=deepseek_api.key_for_request(p.get('apiKey')) if route=='api' or (c=='deepseek' and route=='cli') else None
                if room in self.running or self.pending(room) or (route=='mcp' and c in self.inbox):raise ValueError('还有一条待答消息，请先完成或撤回。')
                if route=='mcp':
                    if self.links.get(c)!=tid:raise ValueError('授权已变更，请重新授权。')
                    self.inbox[c]={'room':room,'request_id':secrets.token_hex(9),'资料':packet}
                else:
                    if self.running:raise ValueError('本机正有一个请求进行中。')
                    stop=self.running[room]=threading.Event()
                del self.previews[ticket]
                question=record('我',packet['整理要求'],'user',ROUTES[route])
                sources=[]
                if '题面' in packet:sources.append('题面')
                if '文本附件' in packet:
                    doc=packet['文本附件']
                    sources.append(doc['名称']+'（'+doc['范围']+'）')
                if packet['共享笔记']:sources.append(f"{len(packet['共享笔记'])} 条笔记")
                if packet.get('活动记录'):sources.append(f"{len(packet['活动记录'])} 条活动")
                if packet['近期对话']:sources.append(f"{len(packet['近期对话'])} 条对话")
                question['sources']=sources
                self.message(room,question)
                if route!='mcp':threading.Thread(target=self.run,args=(room,packet,stop,key,model),daemon=True).start()
                return self.state(tid)
            raise ValueError('未知面板操作')
    def bridge(self,p,pair):
        c=p.get('client')
        if c not in CLIENTS or not secrets.compare_digest(self.access[c],pair):raise ValueError('未配对')
        name=p.get('method')
        a=p.get('args',{})
        definition=next((tool for tool in TOOLS if tool['name']==name),None)
        if not definition or not valid_args(definition,a):raise ValueError('工具或参数不可用')
        with self.lock:
            tid=self.links.get(c)
            if not tid:raise ValueError('请在本机网页点「协作助手 → 接入设置」，为该客户端授权一题。')
            task=self.get_task(tid)
            def success(result):
                self.calls[c]=timestamp()
                self.notify()
                return result
            if c in self.scopes:
                return success(read_scope(self.scopes[c],task,name,a))
            if name=='relay_context':
                latest=references.search(task['notes'])
                data={**view(task),'共享笔记':latest['记录'],'还有更早记录':latest['还有更早记录']}
                if c in self.statements:data['题面']=task['desc']
                return success(data)
            if name=='relay_progress':return success(view(task))
            if name in ('relay_notes','relay_activity'):
                is_notes=name=='relay_notes'
                rows=references.search(task['notes' if is_notes else 'events'],**a)
                rows['共享笔记' if is_notes else '活动记录']=rows.pop('记录')
                return success({**view(task),**rows})
            if name=='relay_statement':
                if c not in self.statements:raise ValueError('未授权读取题面，请在「协作助手 → 接入设置」中单独勾选。')
                return success({**view(task),'题面':task['desc']})
            if name=='relay_question':return success({k:v for k,v in self.inbox.get(c,{'说明':'暂无待答交接问题。'}).items() if k!='room'})
            if name=='relay_reply':
                ticket=required(a,'request_id',32)
                if self.inbox.get(c,{}).get('request_id')!=ticket:raise ValueError('问题已关闭，或授权已经变更。')
            text=required(a,'text',MAX_REPLY)
            room=self.inbox.pop(c)['room'] if name=='relay_reply' else self.active(c,tid)
            self.message(room,record(NAMES[c],text,'bot','MCP 答复' if name=='relay_reply' else 'MCP 草稿'))
            return success({'状态':'已交给本机用户审阅，未发布到团队。'})
