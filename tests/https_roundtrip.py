import http.client as httpclient
import contextlib, json, os, re, secrets, socket, ssl, sqlite3, subprocess, sys, tempfile, threading, time
from pathlib import Path
from unittest.mock import patch
from concurrent.futures import ThreadPoolExecutor
BASE=Path(__file__).resolve().parents[1]
app=BASE/'server'
client=BASE/'client'
sys.path[:0]=[str(app/'app'),str(client),str(next((app/'vendor').glob('*.whl')))]
from waitress import create_server
from cloud import TeamSite
from backup import backup
from personal import TeamClient
from endpoint import endpoint
host='93.184.216.34'
for url in ['http://team.example.test','https://team.example.test/test','https://user@team.example.test','https://127.0.0.1/','https://1.2.3.4:8443','https://team.example.test:50']:
    try:endpoint(url)
    except ValueError:pass
    else:raise AssertionError(url)
assert endpoint('https://10.0.0.1:8765/')==('10.0.0.1',8765,False)
assert endpoint('https://'+host+'/')==(host,443,True)
with tempfile.TemporaryDirectory() as d:
 root=Path(d)
 env={**os.environ,'HOME':d,'XDG_DATA_HOME':d,'XDG_CONFIG_HOME':d}
 cert=root/'cert.pem';key=root/'key.pem'
 subprocess.run(['openssl','req','-x509','-newkey','rsa:2048','-nodes','-days','1','-subj','/CN='+host,'-addext','subjectAltName=IP:'+host,'-keyout',str(key),'-out',str(cert)],check=True,stderr=subprocess.DEVNULL)
 site=TeamSite(host,root,root)
 backend=create_server(site,unix_socket=str(root/'board.sock'),unix_socket_perms='660',threads=8,expose_tracebacks=False)
 worker=threading.Thread(target=backend.run,daemon=True);worker.start()
 with contextlib.closing(socket.socket()) as free:
    free.bind(('127.0.0.1',0));port=free.getsockname()[1]
 pem=root/'site.pem'
 pem.write_bytes(cert.read_bytes()+key.read_bytes())
 hp=Path(os.environ.get('HAPROXY','/usr/sbin/haproxy'))
 config=(app/'system/haproxy.cfg').read_text().replace('    user haproxy','').replace('    group haproxy','').replace('0.0.0.0:443',f'127.0.0.1:{port}').replace('/etc/relayctf-ip/site.pem',str(pem)).replace('/run/relayctf-ip/board.sock',str(root/'board.sock'))
 (root/'proxy.cfg').write_text(config)
 subprocess.run([hp,'-c','-q','-f','/dev/stdin'],input=config.encode(),check=True)
 assert (root/'board.sock').stat().st_mode & 0o777 == 0o660
 caddy=subprocess.Popen([hp,'-db','-f',root/'proxy.cfg'],env=env,cwd=d,stderr=subprocess.PIPE)
 try:
    real=socket.create_connection
    def local(address,*args,**kwargs):
        assert address==(host,443),address
        return real(('127.0.0.1',port),timeout=30)
    ctx=ssl.create_default_context(cafile=str(cert))
    def http(path='/',body=None,token='',origin='https://'+host,status=200):
        c=httpclient.HTTPSConnection(host,context=ctx,timeout=30)
        headers={'Origin':origin,'Content-Type':'application/json','X-Relay-Session':token}
        c.request('GET' if body is None else 'POST',path,None if body is None else json.dumps(body).encode(),headers)
        r=c.getresponse();raw=r.read();c.close()
        assert r.status==status,(r.status,status,path,body.get('op') if body else None,raw[:80])
        return raw
    def api(op,token='',status=200,**kw):
        return json.loads(http('/api',dict(op=op,**kw),token,status=status))
    with patch('socket.create_connection',side_effect=local):
        for i in range(60):
            if caddy.poll() is not None: raise ValueError(caddy.stderr.read()[-550:])
            try: index=http().decode();break
            except ConnectionRefusedError:time.sleep(.1)
        assert 'IP 临时测试' in index
        for path in re.findall('(?:href|src)="([^"]+\\.(?:js|css)\\?[^"]+)"',index):
            assert http('/'+path)
        print('real HAProxy HTTPS + Waitress, index and static files OK')
        assert api('info')['first']
        http('/desk',{},status=404);http('/bridge',{},status=404)
        http('/api',{'op':'info'},origin='https://other.example.test',status=403)
        api('read',status=401)
        creds={'name':'TeamAdmin','password':secrets.token_urlsafe(16)}
        code=(root/'initial-code').read_text().strip()
        leader=api('bootstrap',code=code,**creds)['token']
        assert not (root/'initial-code').exists()
        state=api('read',leader)
        assert not state['contests'] and not state['tasks']
        api('newContest',leader,name='验证工作区')
        invite=api('invite',leader,role='队员')['code']
        pw=secrets.token_urlsafe(16)
        member=api('register',code=invite,name='Member',password=pw)['token']
        state=api('read',member)
        online=api('watch',member,rev=state['rev'])['online']
        with ThreadPoolExecutor(max_workers=1) as pool:
            watcher=pool.submit(api,'watch',member,rev=state['rev'],online=online)
            time.sleep(.2)
            task=api('create',leader,title='验证题目',points='10',category='Misc')['tasks'][0]
            assert watcher.result(5)['tasks'][0]['title']=='验证题目'
        with patch.dict(os.environ,{'SSL_CERT_FILE':str(cert)}):
            team=TeamClient('https://'+host+'/')
            assert team.dispatch({'op':'read'},member)['tasks'][0]['id']==task['id']
        print('auth + two users + invite + live updates + desktop HTTPS trust OK')
        import base64,hashlib
        n=512 if '--large' in sys.argv else 18
        size=n*1024**2
        tid=task['id']
        api('uploadStart',member,status=400,id=tid,size=512*1024**2+1,section='wp',name='limit.bin')
        begin=api('uploadStart',member,id=tid,size=size,section='wp',name='test.bin')
        key=begin['upload']
        step=begin['partSize']
        total=hashlib.sha256()
        for index in range(size//step):
            data=bytes([index%256])*step
            total.update(data)
            assert api('uploadPart',member,upload=key,part=index,data=base64.b64encode(data).decode())['received']==(index+1)*step
        assert not api('read',leader)['tasks'][0]['files']
        t=api('addFiles',member,id=tid,section='wp',materials=[dict(name='test.bin',upload=key)])['tasks'][0]
        f=t['files'][0]
        assert f['section']=='wp' and f['id']==key and f['sha256']==total.hexdigest()
        api('adminOverview',member,status=403)
        api('deleteFile',member,id=tid,file=key,version=t['version'])
        api('downloadPart',leader,file=key,part=0,status=400)
        recycle=api('adminOverview',leader,view='trash')['rows']
        assert len(recycle)==1 and recycle[0]['actor']=='Member'
        api('restore',leader,entry=recycle[0]['id'])
        print('team deletion, download blocked, audit and restoration OK')
        read=hashlib.sha256()
        for index in range(size//step):
            part=api('downloadPart',leader,file=key,part=index)
            raw=base64.b64decode(part['data'])
            assert hashlib.sha256(raw).hexdigest()==part['sha256']
            read.update(raw)
        assert read.hexdigest()==total.hexdigest()
        print(f'{n} MiB HTTPS upload + independent download + checksums OK')
        t=api('review',member,id=tid,reviewed=True)['tasks'][0]
        assert t['reviewers']==['Member']
        t=api('reviewers',leader,id=tid,reviewers=['Member','TeamAdmin'],version=t['version'])['tasks'][0]
        assert t['reviewers']==['Member','TeamAdmin'] and t['status']=='待认领'
        with (root/'copy.db').open('wb') as f:backup(root/'team.sqlite3',f)
        with sqlite3.connect(root/'copy.db') as db:assert db.execute('select sum(length(body)) from file_parts').fetchone()==(size,)
        with sqlite3.connect(root/'copy.db') as db:assert db.execute('select count(*) from users').fetchone()==(2,)
        assert not TeamSite(host,root,root).board.dispatch({'op':'info'})['first']
        print('verified SQLite backup, persistence and no second initialization OK')
 finally:
    caddy.terminate();caddy.wait(timeout=8)
    backend.close()
