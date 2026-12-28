"""Regression checks using temporary profiles, fictional records and local stdio only."""
import http.client
import json
from pathlib import Path
import secrets
import subprocess
import sys
import tempfile
import threading
import unittest
from unittest.mock import patch

import client_setup as setup
import desktop_setup as fs
from relay import Board,make_server
from relay_mcp import CLIENTS
from personal import configuration


@unittest.skipIf(sys.version_info < (3,11),'TOML integration needs Python 3.11')
class ConfigTests(unittest.TestCase):
    def setUp(self):
        temp=tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root=Path(temp.name)/'用户 文件夹'
        self.files={'zcode':self.root/'.zcode/cli/config.json','claude':self.root/'.claude.json',
                    'codex':self.root/'.codex/config.toml'}
        for f in self.files.values():f.parent.mkdir(parents=True,exist_ok=True)
        stub=patch.object(setup,'profile',side_effect=self.files.__getitem__)
        stub.start()
        self.addCleanup(stub.stop)

    def step(self,c,op,port=18765):
        plan=setup.plan(c,port)
        self.assertEqual(plan.operation,op,(c,plan.status))
        result=setup.apply(c,port,plan)
        self.assertEqual(result['operation'],op)
        self.assertNotIn('fictional-private',str(result))
        return result

    def test_install_update_restore_without_copying_other_settings(self):
        for c,orig in {
          'zcode':'{"model":"fictional-private","mcp": {"servers": {"other":{"command":"keep"}}}, "α": "保留"}\r\n',
          'codex':'# comment\r\nmodel = "fictional-private"\r\n[mcp_servers.other]\r\ncommand="keep"\r\n',
          'claude':'{"projects":{"temp":{"mcpServers":{}}},"mcpServers":{"other": { "command":"keep" }}, "test":"fictional-private"}\n'
        }.items():
            with self.subTest(c=c):
                path=self.files[c]
                path.write_bytes(orig.encode())
                self.step(c,'install')
                before=path.read_bytes()
                self.assertEqual(setup.servers(c,setup.parse(c,before.decode()))['other']['command'],'keep')
                self.assertIn(b'fictional-private',before)
                self.step(c,'update',24000)
                updated=setup.servers(c,setup.parse(c,path.read_text(encoding='utf8')))
                self.assertEqual(updated['relay_notes'],setup.server(c,24000))
                for entry in (path.parent/fs.STORE).glob('*.json'):
                    self.assertNotIn('fictional-private',entry.read_text(encoding='utf8'))
                self.step(c,'restore',24000)
                self.assertEqual(path.read_bytes(),before)
                self.step(c,'restore')
                self.assertEqual(path.read_bytes(),orig.encode())

    def test_round_trip_between_ports(self):
        for c in setup.CLIENTS:
            self.step(c,'install')
            self.step(c,'update',24500)
            self.step(c,'update',18765)
            self.step(c,'restore',18765)
            self.step(c,'restore',24500)
            self.step(c,'restore',18765)
            self.assertFalse(self.files[c].exists())

    def test_new_file_restore(self):
        for c,path in self.files.items():
            self.step(c,'install')
            self.assertTrue(path.is_file())
            self.step(c,'restore')
            self.assertFalse(path.exists())

    def test_duplicate_unrecognized_and_custom_entries_preserved(self):
        for c,raw in [('zcode','{"mcp":{"servers": {"relay_notes":{"command":"manual"}}}}'),
                      ('claude','{"mcpServers":{},"mcpServers":{}}'),
                      ('codex','[mcp_servers.relay_notes]\ncommand="manual"'),
                      ('zcode','{"mcp": 9}'),('claude','{"mcpServers":[] }'),('codex','not toml')]:
            self.files[c].write_bytes(raw.encode())
            self.assertFalse(setup.plan(c,18765).operation)
            self.assertEqual(self.files[c].read_bytes(),raw.encode())

    def test_zcode_shared_fallback_kept(self):
        alt=self.root/'.agents/mcp.json'
        alt.parent.mkdir()
        alt.write_text('{"mcpServers":{"other":{}}}',encoding='utf8')
        self.assertEqual(setup.plan('zcode',18765).status,'fallback')
        self.assertFalse(self.files['zcode'].exists())

    def test_preview_change_wrong_client_wrong_port(self):
        plan=setup.plan('zcode',18765)
        with self.assertRaises(ValueError):setup.apply('claude',18765,plan)
        with self.assertRaises(ValueError):setup.apply('zcode',18766,plan)
        orig=b'{"model":"kept"}'
        self.files['zcode'].write_bytes(orig)
        with self.assertRaises(ValueError):setup.apply('zcode',18765,plan)
        self.assertEqual(self.files['zcode'].read_bytes(),orig)

    def test_no_undo_after_external_edits_or_bad_receipt(self):
        c='claude'
        self.files[c].write_bytes(b'{}')
        result=self.step(c,'install')
        current=self.files[c].read_bytes()
        undo=setup.plan(c,18765)
        self.files[c].write_bytes(current+b'\n')
        with self.assertRaises(ValueError):setup.apply(c,18765,undo)
        self.assertEqual(setup.plan(c,18765).operation,'')
        self.files[c].write_bytes(current)
        (self.files[c].parent/result['backup']).write_bytes(b'{"pos":0}')
        self.assertFalse(setup.plan(c,18765).operation)

    def test_other_mcp_scopes_left_alone(self):
        for c in ('zcode','claude'):
            orig=b'{"nested":{"mcpServers":{"relay_notes":{"command":"keep"}}},"some":"other"}'
            self.files[c].write_bytes(orig)
            self.step(c,'install')
            obj=json.loads(self.files[c].read_bytes())
            self.assertEqual(obj['nested'],json.loads(orig)['nested'])
            self.assertEqual(setup.servers(c,obj)['relay_notes']['args'][3],c)
            self.step(c,'restore')
            self.assertEqual(self.files[c].read_bytes(),orig)


class HarnessCompatibility(unittest.TestCase):
    def test_both_native_backends_keep_execution_tools_disabled(self):
        import harness_direct
        ids='headless-runner llm-deepseek agent-default-model system-prompt tool-fs tools session-persistence-jsonl tool-bash tool-pwsh tool-registry-ptc tool-jobs'
        common=''.join('- id: '+i+'\n' for i in ids.split())
        for backend in ('tool-registry-native','tool-executor-native'):
            patch_text=harness_direct.overlay(common+'- id: '+backend+'\n')
            self.assertNotIn('- id: '+backend+'\n  disabled: true',patch_text)
            for key in ('tool-fs','tool-bash','tool-pwsh','tool-jobs','tool-registry-ptc'):
                self.assertIn('- id: '+key+'\n  disabled: true',patch_text)
        with self.assertRaises(ValueError):harness_direct.overlay(common)


class FourClients(unittest.TestCase):
    def setUp(self):
        tmp=tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root=Path(tmp.name)
        board=Board(self.root/'books.sqlite3')
        self.server=make_server(board)
        self.addCleanup(self.server.server_close)
        self.port=self.server.server_port
        thread=threading.Thread(target=self.server.serve_forever,args=(.05,),daemon=True)
        thread.start()
        self.addCleanup(thread.join,2)
        self.addCleanup(self.server.shutdown)
        self.token=''
        self.token=self.post('/api',op='bootstrap',name='书库',code=board.access.bootstrap,password=secrets.token_urlsafe(16))['token']
        self.addCleanup(self.server.personal.close)
        self.post('/api',op='newContest',name='临时团队')
        self.tid=self.post('/api',op='create',title='目录',desc='不开放的描述',category='Misc',points='2')['tasks'][0]['id']
        for i in range(1,5):
            self.post('/api',op='note',id=self.tid,kind='笔记',body='书架'+str(i))
        self.version=self.post('/api',op='task',id=self.tid)['version']

    def post(self,url,status=200,**fields):
        conn=http.client.HTTPConnection('127.0.0.1',self.port,timeout=10)
        try:
            conn.request('POST',url,json.dumps(fields).encode(),{
                'Content-Type':'application/json','Origin':f'http://127.0.0.1:{self.port}',
                'X-Relay-UI':'1','X-Relay-Session':self.token})
            r=conn.getresponse()
            result=json.loads(r.read())
            self.assertEqual(r.status,status,result)
            return result
        finally:conn.close()

    def desk(self,c,action,**fields):
        return self.post('/desk',client=c,action=action,tid=self.tid,**fields)

    def mcp(self,c,denied=False):
        text=configuration(c,self.port)
        if c=='codex' and sys.version_info>=(3,11):
            entry=setup.servers(c,setup.parse(c,text))['relay_notes']
        elif c=='deepseek':
            from harness import command_info
            entry=command_info(self.port)
        elif c=='codex':entry=setup.server(c,self.port)
        else:entry=json.loads(text)['mcpServers']['relay_notes']
        self.assertEqual(entry['args'][3],c)
        req=[dict(method='initialize',params={'protocolVersion':'2025-11-25'}),
             dict(method='tools/list'),dict(method='tools/call',params={'name':'relay_context','arguments':{}})]
        payload=b''.join(json.dumps(dict(x,jsonrpc='2.0',id=i+1)).encode()+b'\n' for i,x in enumerate(req))
        r=subprocess.run([entry['command'],*entry['args']],input=payload,capture_output=True,
                         creationflags=getattr(subprocess,'CREATE_NO_WINDOW',0),timeout=15,check=True)
        messages=[json.loads(x)['result'] for x in r.stdout.splitlines()]
        self.assertIn('relay_context',[x['name'] for x in messages[1]['tools']])
        self.assertEqual(messages[2]['isError'],denied)
        if not denied:return json.loads(messages[2]['content'][0]['text'])

    def test_four_separate_readers_over_real_stdio_and_http(self):
        self.assertEqual(set(CLIENTS),{'zcode','codex','claude','deepseek'})
        for i,c in enumerate(CLIENTS,1):
            self.desk(c,'share',mode='picked',items=['n'+str(i)],version=self.version,expectedGrant='')
        for i,c in enumerate(CLIENTS,1):
            data=self.mcp(c)
            self.assertEqual([n['记录'] for n in data['共享笔记']],['书架'+str(i)])
            self.assertNotIn('题面',data)
        grants=self.desk('codex','sharing')['grants']
        self.assertTrue(all(info['seen'] for info in grants.values()))
        self.assertEqual(len({v['grantId'] for v in grants.values()}),4)
        self.desk('zcode','revoke',expectedGrant=grants['zcode']['grantId'])
        self.mcp('zcode',denied=True)
        self.assertEqual(self.mcp('claude')['共享笔记'][0]['编号'],2)
        self.assertEqual(self.desk('codex','sharing')['grants']['codex'],grants['codex'])
        self.assertEqual(self.server.personal.inbox,{})
        self.assertFalse(self.server.personal.running)

    def test_live_scope_all_four_and_no_zcode_direct_route(self):
        for c in CLIENTS:
            self.desk(c,'share',mode='notes',items=[],version=self.version,expectedGrant='')
        self.post('/api',op='note',id=self.tid,kind='笔记',body='新增图书')
        for c in CLIENTS:
            self.assertEqual(self.mcp(c)['共享笔记'][-1]['记录'],'新增图书')
        for route in ('cli','mcp','api'):
            self.desk('zcode','preview',route=route,body='测试',status=400)

    def test_server_owns_paths_tickets_and_consent(self):
        files={c:self.root/c/'config.json' for c in setup.CLIENTS}
        for path in files.values():path.parent.mkdir()
        with patch.object(setup,'profile',side_effect=files.__getitem__):
            def prepare(c):
                plan=self.desk(c,'config')['setup']
                return {'operation':plan['operation'],'ticket':plan['ticket']}
            item=prepare('zcode')
            self.desk('zcode','clientSetup',status=400,path='not-accepted',**item)
            self.desk('claude','clientSetup',status=400,**item)
            self.assertFalse(any(p.exists() for p in files.values()))
            item=prepare('zcode')
            self.desk('zcode','clientSetup',**item)
            self.desk('zcode','clientSetup',status=400,**item)
            self.mcp('zcode',denied=True)
            previous=prepare('zcode')
            for c in ('zcode','codex'):
                self.desk(c,'share',mode='notes',items=[],version=self.version,expectedGrant='')
            self.desk('zcode','clientSetup',status=400,**previous)
            self.desk('zcode','clientSetup',**prepare('zcode'))
            self.assertFalse(files['zcode'].exists())
            self.mcp('zcode',denied=True)
            self.assertEqual(len(self.mcp('codex')['共享笔记']),4)


if __name__=='__main__':unittest.main()
