"""Local-only regression checks for team updates with a temporary SQLite file."""
from concurrent.futures import ThreadPoolExecutor
from unittest.mock import patch
import base64
import http.client
import json
import secrets
import tempfile
import threading
import unittest
from pathlib import Path

import live
from relay import Board, make_server


def watch_request(state, people=None):
    return dict(op='watch',rev=state['rev'],contest=state['contest'],
                versions={t['id']:t['version'] for t in state['tasks']},online=people)


class LiveUpdates(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        tmp=tempfile.TemporaryDirectory()
        cls.addClassCleanup(tmp.cleanup)
        cls.board=Board(Path(tmp.name)/'session.sqlite3')
        dispatch=cls.board.dispatch
        cls.admin=dispatch(dict(op='bootstrap',code=cls.board.access.bootstrap,
                               name='林',password=secrets.token_urlsafe(18)))['token']
        def member(name,role):
            code=dispatch(dict(op='invite',role=role),cls.admin)['code']
            return dispatch(dict(op='register',code=code,name=name,password=secrets.token_urlsafe(18)))['token']
        cls.reader=member('乔','队员')
        cls.visitor=member('苏','访客')
        cls.other=member('陆','队员')
        dispatch(dict(op='newContest',name='排班'),cls.admin)
        dispatch(dict(op='create',title='未变化的题目',category='Misc',points='8'),cls.admin)
        cls.server=make_server(cls.board)
        worker=threading.Thread(target=cls.server.serve_forever,daemon=True)
        worker.start()
        cls.addClassCleanup(cls.server.server_close)
        cls.addClassCleanup(cls.server.shutdown)

    def setUp(self):
        self.state=self.board.dispatch(dict(op='create',title='图书',category='Misc',points='2'),self.admin)
        self.tid=self.state['tasks'][0]['id']

    def http(self,who,body,status=200):
        c=http.client.HTTPConnection('127.0.0.1',self.server.server_port,timeout=7)
        try:
            c.request('POST','/api',json.dumps(body).encode(),
                      {'Content-Type':'application/json','X-Relay-Session':who})
            result=c.getresponse()
            data=json.loads(result.read())
            self.assertEqual(result.status,status,data)
            return data
        finally:c.close()

    def after_wait(self,token,change,expected=200):
        people=self.http(token,watch_request(self.state))['online']
        ready=threading.Event()
        wait=self.board.live.cv.wait
        def sleeping(timeout=None):
            ready.set()
            return wait(timeout)
        with patch.object(self.board.live.cv,'wait',sleeping), patch.object(live,'WAIT_SECONDS',3):
            with ThreadPoolExecutor(max_workers=1) as pool:
                result=pool.submit(self.http,token,watch_request(self.state,people),expected)
                self.assertTrue(ready.wait(2))
                change()
                return result.result(timeout=5)

    def test_watch_requires_account(self):
        self.http('',watch_request(self.state),401)

    def test_changed_task_only_and_presence(self):
        update=self.after_wait(self.reader,lambda:self.http(self.admin,dict(op='claim',id=self.tid)))
        self.assertIn('乔',update['online'])
        self.assertEqual(update['base'],self.state['rev'])
        self.assertEqual(len(update['tasks']),1)
        self.assertEqual(update['tasks'][0]['owners'],['林'])
        self.assertEqual(update['order'],[t['id'] for t in self.state['tasks']])
        self.assertNotIn(self.reader,json.dumps(update))

    def test_note_and_waiting_guest(self):
        update=self.after_wait(self.visitor,lambda:self.http(self.reader,
            dict(op='note',id=self.tid,kind='已确认',body='图书已归还')))
        self.assertEqual(update['tasks'][0]['notes'][0]['by'],'乔')
        self.http(self.visitor,dict(op='claim',id=self.tid),403)

    def test_attachment_metadata_only(self):
        encoded=base64.b64encode(b'sample data only').decode()
        post=dict(op='file',name='report.txt',id=self.tid,data=encoded)
        update=self.after_wait(self.reader,lambda:self.http(self.admin,post))
        self.assertNotIn(encoded,json.dumps(update))
        file=update['tasks'][0]['files'][0]
        self.assertEqual(self.http(self.reader,dict(op='download',file=file['id']))['data'],encoded)

    def test_changes_in_other_contest(self):
        other=self.board.dispatch(dict(op='newContest',name='排班二'),self.admin)
        self.board.dispatch(dict(op='create',contest=other['contest'],title='其他场次',points='1',category='Misc'),self.admin)
        packet=self.http(self.reader,watch_request(self.state))
        self.assertEqual(packet['tasks'],[])
        self.assertNotIn('其他场次',json.dumps(packet,ensure_ascii=False))
        self.assertEqual(packet['contest'],1)

    def test_invalid_version_list_falls_back(self):
        self.board.dispatch(dict(op='claim',id=self.tid),self.reader)
        update=self.http(self.reader,{**watch_request(self.state),'versions':{'x':'invalid'}})
        self.assertNotIn('order',update)
        self.assertEqual(len(update['tasks']),len(self.state['tasks']))

    def test_disabled_session_during_wait(self):
        self.after_wait(self.other,lambda:self.http(self.admin,
            dict(op='member',name='陆',role='队员',disabled=True)),401)
        self.assertNotIn('陆',self.board.live.snapshot()[1])

    def test_presence_expires_without_board_changes(self):
        stream=live.LiveBoard()
        stream.snapshot(self.reader,'乔')
        stream.snapshot(self.admin,'林')
        seq,people=stream.snapshot()
        self.assertEqual(len(people),2)
        with patch.object(live,'ACTIVE_SECONDS',0):
            after,people=stream.snapshot()
        self.assertEqual(people,[])
        self.assertGreater(after,seq)

    def test_duplicate_tabs_and_idle(self):
        people=self.http(self.reader,watch_request(self.state))['online']
        with patch.object(live,'WAIT_SECONDS',0.025):
            result=self.http(self.reader,watch_request(self.state,people))
        self.assertEqual(result,{'same':True,'online':people})
        self.assertEqual(people.count('乔'),1)

    def test_import_from_second_process(self):
        second=Board(self.board.path)
        with patch.object(live,'CHECK_DB',0.08):
            update=self.after_wait(self.reader,lambda:second.dispatch(
                dict(op='note',id=self.tid,kind='笔记',body='更新记录'),self.admin))
        self.assertEqual(update['tasks'][0]['notes'][0]['body'],'更新记录')

    def test_change_between_read_and_sleep(self):
        fn=self.board._board
        def race(request,token):
            state=fn(request,token)
            if state.get('same'):
                self.board.dispatch(dict(op='claim',id=self.tid),self.admin)
            return state
        people=self.http(self.reader,watch_request(self.state))['online']
        with patch.object(self.board,'_board',race),patch.object(live,'WAIT_SECONDS',1):
            response=self.http(self.reader,watch_request(self.state,people))
        self.assertEqual(response['tasks'][0]['owners'],['林'])


if __name__=='__main__':
    unittest.main()
