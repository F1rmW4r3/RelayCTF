"""Exercise the shipped web UI over loopback with an isolated, temporary SQLite database."""
from pathlib import Path
import os, secrets, sys, tempfile, threading, subprocess

base=Path(__file__).resolve().parents[1]
sys.path.insert(0,str(base/'client'))
import relay

with tempfile.TemporaryDirectory() as tmp:
    db=relay.Board(Path(tmp)/'team.sqlite3')
    password=secrets.token_urlsafe(15)
    token=db.dispatch(dict(op='bootstrap',name='测试队长',password=password,code=db.access.bootstrap))['token']
    code=db.dispatch(dict(op='invite',role='队员'),token)['code']
    db.dispatch(dict(op='register',name='队员小林',password=secrets.token_urlsafe(16),code=code))
    db.dispatch(dict(op='newContest',name='协作测试'),token)
    db.dispatch(dict(op='create',title='数据整理',points='100',desc='汇总本周的数据，提交处理结果和复核记录。',category='Misc',claim=True),token)
    if '--client' not in sys.argv:relay.BASE=base/'server'/'app'
    with relay.make_server(db) as server:
        server.local=False  # Keep the desktop pairing adapter off during the web UI test.
        bg=threading.Thread(target=server.serve_forever,daemon=True);bg.start()
        try:
            env=dict(os.environ,RELAY_TEST_PORT=str(server.server_port),RELAY_TEST_PASSWORD=password)
            subprocess.run(['node',str(base/'tests/browser.cjs')],env=env,check=True,timeout=110)
        finally:
            server.shutdown()
