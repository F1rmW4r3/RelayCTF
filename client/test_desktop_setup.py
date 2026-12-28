"""Tests use synthetic profiles and a local server. Never write to an installed desktop."""
import http.client
import json
import os
from pathlib import Path
import secrets
import tempfile
import threading
import unittest
from unittest.mock import patch

import desktop_setup as setup
import harness
from relay import Board, make_server


ORIGINAL=(b'\xef\xbb\xbf# Local preferences\r\n- id: agent-default-model\r\n'
          b'  config:\r\n    model: my-test-model\r\n- id: custom-plugin\r\n'
          b'  config:\r\n    value: never-send-this-test-setting')


class Isolated(unittest.TestCase):
    def setUp(self):
        tmp=tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root=Path(tmp.name).resolve()
        self.profile=self.root/'profiles'/'desktop'/'cordis.patch.yml'
        self.profile.parent.mkdir(parents=True)
        scope=patch.dict(os.environ,{'DSH_HOME':str(self.root)})
        scope.start()
        self.addCleanup(scope.stop)
        self.assertEqual(self.profile,harness.profile())
        self.profile.write_bytes(ORIGINAL)

    def write(self,op,port=18765):
        preview=setup.plan(port)
        self.assertEqual(preview.operation,op)
        result=setup.apply(port,preview)
        self.assertEqual(result['operation'],op)
        return self.profile.parent/result['backup']


class ProfileTests(Isolated):
    def test_add_preserves_private_settings_and_undo(self):
        self.assertEqual(setup.plan(18765).operation,'install')
        self.assertFalse((self.profile.parent/setup.STORE).exists())
        backup=self.write('install')
        self.assertEqual((backup/'cordis.patch.yml.bak').read_bytes(),ORIGINAL)
        self.assertTrue(self.profile.read_bytes().startswith(ORIGINAL))
        self.assertEqual(self.profile.read_bytes().count(b'relay_mcp.py'),1)
        self.assertEqual(setup.plan(18765).status,'matched')
        self.write('restore')
        self.assertEqual(self.profile.read_bytes(),ORIGINAL)

    def test_migrate_and_undo_in_order(self):
        self.write('install')
        last=self.profile.read_bytes()
        self.write('update',23741)
        self.assertEqual(harness.desktop_status(23741),'matched')
        self.assertIn(ORIGINAL,self.profile.read_bytes())
        self.assertEqual(self.profile.read_bytes().count(b'relay_mcp.py'),1)
        self.write('restore',23741)
        self.assertEqual(last,self.profile.read_bytes())
        self.write('restore')
        self.assertEqual(ORIGINAL,self.profile.read_bytes())

    def test_new_project_path(self):
        with patch.object(harness,'ROOT',self.root/'旧目录'):
            old=harness.change(b'[]\n',18765,False)
        self.profile.write_bytes(old)
        self.write('update')
        self.assertEqual(harness.desktop_status(18765),'matched')
        self.write('restore')
        self.assertEqual(old,self.profile.read_bytes())

    def test_no_original_and_empty_file_are_distinct(self):
        self.profile.unlink()
        self.write('install')
        self.write('restore')
        self.assertFalse(self.profile.exists())
        self.profile.write_bytes(b'')
        self.write('install')
        self.write('restore')
        self.assertTrue(self.profile.exists())
        self.assertEqual(self.profile.read_bytes(),b'')

    def test_unsupported_or_duplicate_or_modified(self):
        managed=harness.change(ORIGINAL,18765,False)
        for raw in (b'\xff',b'key: unchanged',b'- id: relay-notes',b'- item: {serverName: relay_notes}',
                    managed+managed,managed+b'- id: relay-notes\n',managed.replace(b'--client',b'--other'),
                    b'  []\n',b'x'*(setup.LIMIT+1)):
            self.profile.write_bytes(raw)
            self.assertFalse(setup.plan(18765).operation)
            self.assertEqual(raw,self.profile.read_bytes())

    def test_missing_profile_directory(self):
        with patch.object(harness,'profile',return_value=self.root/'other'/'missing.yml'):
            self.assertEqual(setup.plan(18765).status,'no_profile')
            self.assertFalse((self.root/'other').exists())

    def test_change_after_preview(self):
        plan=setup.plan(18765)
        self.profile.write_bytes(b'[]')
        with self.assertRaises(ValueError):setup.apply(18765,plan)
        self.assertEqual(self.profile.read_bytes(),b'[]')

    def test_backup_and_replace_failures(self):
        for target in ('desktop_setup.backup','desktop_setup.os.replace'):
            with patch(target,side_effect=OSError('write denied')):
                with self.assertRaises(OSError):self.write('install')
            self.assertEqual(self.profile.read_bytes(),ORIGINAL)
            self.assertEqual(list(self.profile.parent.glob('.relay-*.tmp')),[])

    def test_external_changes_never_overwritten(self):
        self.write('install')
        restore=setup.plan(18765)
        edited=self.profile.read_bytes()+b'- id: later-plugin\n'
        self.profile.write_bytes(edited)
        self.assertFalse(setup.plan(18765).operation)
        with self.assertRaises(ValueError):setup.apply(18765,restore)
        self.assertEqual(self.profile.read_bytes(),edited)

    def test_damaged_backup_not_offered(self):
        folder=self.write('install')
        (folder/'cordis.patch.yml.bak').write_bytes(b'[]')
        self.assertEqual(setup.plan(18765).status,'matched')
        self.assertFalse(setup.plan(18765).operation)

    def test_busy_writer_prevents_second_write(self):
        preview=setup.plan(18765)
        with setup.writer_guard(self.profile):
            with self.assertRaises(ValueError):setup.apply(18765,preview)
        self.assertEqual(self.profile.read_bytes(),ORIGINAL)

    def test_mcp_config_has_no_override_fields(self):
        self.profile.write_bytes(b'[]\n')
        self.write('install',62001)
        text=self.profile.read_text(encoding='utf8')
        self.assertIn(harness.overlay(62001),text)
        self.assertNotIn('DEEPSEEK_API_KEY',text)
        self.assertNotIn('agent-default-model',text)


class DeskHTTPTests(Isolated):
    def test_only_bound_local_user_can_make_or_restore_a_change(self):
        board=Board(self.root/'team.sqlite3')
        with make_server(board) as srv,patch('personal.session_path',return_value=self.root/'pair.json'):
            worker=threading.Thread(target=srv.serve_forever,args=(0.05,),daemon=True)
            worker.start()
            token=''
            origin=f'http://127.0.0.1:{srv.server_port}'
            def post(data,path='/desk',code=200,headers=None):
                conn=http.client.HTTPConnection('127.0.0.1',srv.server_port,timeout=12)
                try:
                    conn.request('POST',path,json.dumps(data).encode(),
                        {'Origin':origin,'X-Relay-UI':'1','Content-Type':'application/json',
                         'X-Relay-Session':token,**(headers or {})})
                    response=conn.getresponse()
                    obj=json.loads(response.read())
                    self.assertEqual(response.status,code,obj)
                    self.assertNotIn('never-send-this-test-setting',json.dumps(obj))
                    return obj
                finally:conn.close()
            try:
                token=post(dict(op='bootstrap',name='本地测试',code=board.access.bootstrap,
                                password=secrets.token_urlsafe(18)),'/api')['token']
                post(dict(op='newContest',name='本机资料'),'/api')
                task=post(dict(op='create',category='Misc',title='书单',points='10'),'/api')['tasks'][0]
                base=dict(client='deepseek',tid=task['id'])
                def prepare():
                    plan=post(dict(base,action='config'))['setup']
                    return dict(base,action='harnessSetup',operation=plan['operation'],ticket=plan['ticket'])
                mutation=prepare()
                self.assertEqual(self.profile.read_bytes(),ORIGINAL)
                for bad in ({'Origin':'https://example.invalid'},{'Origin':''},{'X-Relay-UI':'0'},{'X-Relay-Session':''}):
                    post(mutation,code=403,headers=bad)
                post(dict(mutation,path='other.yml'),code=400)
                post(dict(mutation,client='codex'),code=400)
                post(dict(mutation,ticket='not-a-plan'),code=400)
                self.assertEqual(self.profile.read_bytes(),ORIGINAL)
                result=post(mutation)
                self.assertEqual(result['operation'],'install')
                post(mutation,code=400)
                self.assertEqual(harness.desktop_status(srv.server_port),'matched')
                self.assertFalse(post(dict(base,action='state'))['clients']['deepseek']['linked'])
                old=prepare()
                post(dict(base,action='enable'))
                post(old,code=400)
                undo=prepare()
                self.assertEqual(undo['operation'],'restore')
                post(undo)
                self.assertFalse(post(dict(base,action='state'))['clients']['deepseek']['linked'])
                self.assertEqual(self.profile.read_bytes(),ORIGINAL)
                post(dict(op='logout'),'/api')
            finally:
                srv.shutdown()
                worker.join()
                if getattr(srv,'personal',None):srv.personal.close()


if __name__=='__main__':unittest.main()
