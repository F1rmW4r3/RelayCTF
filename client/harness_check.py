"""Exercise real installed DSH tools end to end against a disposable RelayCTF board."""
import http.client
import json
from pathlib import Path
import secrets
import shutil
import subprocess
import tempfile
import threading

from harness import command_info, ROOT
from relay import Board, make_server
from streams import client_env, NO_WINDOW

SUCCESS = '本机 Harness 插件收发通过。已用临时题目验证 8 个工具、勾选资料、实时笔记和撤销授权，未调用模型。'


def check():
    node = shutil.which('node')
    if not node:
        raise ValueError('本机收发测试需要 Node.js。')
    with tempfile.TemporaryDirectory() as folder:
        board = Board(Path(folder)/'temporary.sqlite3')
        with make_server(board) as server:
            worker = threading.Thread(target=server.serve_forever, args=(0.1,), daemon=True)
            worker.start()
            try:
                run_check(server, node)
            finally:
                server.shutdown()
                worker.join()
                if getattr(server,'personal',None):
                    server.personal.close()
    return SUCCESS


def run_check(server, node):
    port = server.server_port
    board = server.board
    title = '接力自检-' + secrets.token_hex(8)
    session = ''
    def post(path, data):
        conn = http.client.HTTPConnection('127.0.0.1',port, timeout=5)
        try:
            conn.request('POST',path,json.dumps(data).encode(),{
                'Content-Type':'application/json','X-Relay-Session':session,
                'Origin':f'http://127.0.0.1:{port}','X-Relay-UI':'1'})
            res = conn.getresponse()
            if res.status != 200:
                raise ValueError('临时工作台未完成本地请求')
            return json.loads(res.read())
        finally:
            conn.close()

    session=post('/api',dict(op='bootstrap',code=board.access.bootstrap,
                          name='小林',password=secrets.token_urlsafe(16)))['token']
    code=post('/api',dict(op='invite',role='队员'))['code']
    other=board.dispatch(dict(op='register',code=code,name='阿乔',password=secrets.token_urlsafe(16)))['token']
    post('/api',dict(op='newContest',name='临时联调'))
    task=post('/api',dict(op='create',category='Misc',title=title,desc='核对图书目录',points='1',claim=True))['tasks'][0]
    tid=task['id']
    board.dispatch(dict(op='claim',id=tid),other)
    post('/api',dict(op='note',id=tid,kind='笔记',body='图书已入库'))

    def desk(action, **fields):
        return post('/desk',dict(action=action,client='deepseek',tid=tid,**fields))
    desk('enable',statement=True)
    ticket=desk('preview',route='mcp',body='请核对交接')['ticket']
    desk('send',ticket=ticket)

    with subprocess.Popen([node,str(ROOT/'harness_roundtrip.mjs')], stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,stderr=subprocess.DEVNULL,env=client_env(),
            text=True,encoding='utf8',creationflags=NO_WINDOW) as child:
        timer=threading.Timer(16,child.kill)
        timer.start()
        try:
            child.stdin.write(json.dumps(dict(title=title,**command_info(port)))+'\n')
            child.stdin.flush()
            if child.stdout.readline().strip()!='REPLIES_READY':
                raise ValueError('未完成插件收发，请检查本机 Harness 组件和 Node.js 版本。')
            state=desk('state')['clients']['deepseek']
            if (state['pending'] or not state['seen'] or
                [m['body'] for m in state['messages'][-2:]]!=['已收到入库记录','下一步核对书架编号'] or
                len(post('/api',dict(op='task',id=tid))['notes'])!=1):
                raise ValueError('回传消息未正确进入私人会话。')
            post('/api',dict(op='note',id=tid,kind='待核实',body='归还日期待核实'))
            current=post('/api',dict(op='task',id=tid))
            grant=desk('share',mode='picked',items=['n2'],version=current['version'],
                       expectedGrant=state['grantId'])['clients']['deepseek']
            child.stdin.write('PICKED\n')
            child.stdin.flush()
            if child.stdout.readline().strip()!='PICKED_OK':
                raise ValueError('插件未能确认只读勾选资料。')
            desk('share',mode='notes',items=[],version=current['version'],expectedGrant=grant['grantId'])
            post('/api',dict(op='note',id=tid,kind='笔记',body='新书架已登记'))
            child.stdin.write('LIVE\n')
            child.stdin.flush()
            if child.stdout.readline().strip()!='LIVE_OK':
                raise ValueError('插件未能确认实时笔记。')
            desk('revoke')
            child.stdin.write('REVOKED\n')
            child.stdin.flush()
            if child.stdout.readline().strip()!='CHECK_OK' or child.wait(timeout=5):
                raise ValueError('未能确认撤销授权生效。')
        finally:
            timer.cancel()
            if child.poll() is None:
                child.kill()


if __name__=='__main__':
    print(check())
