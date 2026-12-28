import json
import secrets
import tempfile
import threading
import unittest
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

from accounts import Denied
from assistant_local import answer
from personal import view
from relay import Board, Conflict


class TeamOwnership(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        tmp = tempfile.TemporaryDirectory()
        cls.addClassCleanup(tmp.cleanup)
        cls.path = Path(tmp.name)/'team.sqlite3'
        cls.board = Board(cls.path)
        call = cls.board.dispatch
        cls.lead = call(dict(op='bootstrap',code=cls.board.access.bootstrap,
                             name='小林',password=secrets.token_urlsafe(12)))['token']
        def register(name,role='队员'):
            code=call(dict(op='invite',role=role),cls.lead)['code']
            return call(dict(op='register',name=name,password=secrets.token_urlsafe(12),code=code))['token']
        cls.bob=register('阿乔')
        cls.sue=register('小苏')
        cls.guest=register('访客甲','访客')
        cls.off=register('离队')
        call(dict(op='newContest',name='协作演练'),cls.lead)

    def setUp(self):
        self.task=self.board.dispatch(dict(op='create',title='书架',category='Misc',points='80'),self.lead)['tasks'][0]
        self.tid=self.task['id']

    def call(self,op,token=None,**data):
        request=dict(id=self.tid,op=op,version=self.task['version'])
        request.update(data)
        result=self.board.dispatch(request,token or self.lead)
        self.task=next(t for t in result['tasks'] if t['id']==self.tid)
        return self.task

    def test_join_is_atomic_and_does_not_impersonate(self):
        start=threading.Barrier(3)
        def claim(token):
            start.wait()
            self.board.dispatch(dict(op='claim',id=self.tid,who='访客甲',owner='访客甲',version=1),token)
        with ThreadPoolExecutor(max_workers=3) as pool:
            list(pool.map(claim,[self.bob,self.sue,self.lead]))
        t=self.call('read')
        self.assertCountEqual(t['owners'],['小林','阿乔','小苏'])
        self.assertEqual(t['status'],'进行中')
        self.assertEqual(t['version'],4)
        self.assertEqual(t,self.call('claim',self.sue))

    def test_batch_assign_remove_one_and_return_to_queue(self):
        t=self.call('assign',self.sue,owners=['小林','阿乔','小苏'])
        self.assertEqual(t['owner'],'小林')
        self.assertIn('小林、阿乔、小苏',t['events'][-1]['body'])
        self.call('status',status='待复核')
        t=self.call('assign',owners=['阿乔','小苏'])
        self.assertEqual((t['owner'],t['status']),('阿乔','待复核'))
        self.assertIn('移除认领人 小林',t['events'][-1]['body'])
        t=self.call('assign',owners=[])
        self.assertEqual((t['owner'],t['owners'],t['status']),('',[],'待认领'))

    def test_completed_counts_once_and_requires_explicit_reset(self):
        self.call('status',status='已完成')
        self.assertEqual(self.task['owners'],['小林'])
        self.call('claim',self.bob)
        b=self.board.dispatch(dict(op='read'),self.lead)
        self.assertEqual(self.task['status'],'已完成')
        self.assertEqual(b['contests'][0]['score'],sum(int(t['points']) for t in b['tasks'] if t['status']=='已完成'))
        with self.assertRaises(ValueError):
            self.call('status',status='待认领')
        t=self.call('status',status='待认领',clearOwners=True)
        self.assertEqual(t['owners'],[])

    def test_invalid_changes_rejected(self):
        for owners in ['小林', [None], [['小林']], ['小苏']*2, ['访客甲'], ['无此人'], [''], ['小林']*61]:
            with self.subTest(owners=owners),self.assertRaises(ValueError):
                self.call('assign',owners=owners)
        with self.assertRaises(ValueError):self.call('assign')
        with self.assertRaises(ValueError):self.call('assign',owner='小林',owners=[])
        self.assertEqual(self.call('read')['version'],1)

    def test_stale_editor_cannot_overwrite_joins(self):
        self.call('claim',self.bob)
        with self.assertRaises(Conflict):self.call('assign',version=1,owners=['小苏'])
        self.assertEqual(self.call('read')['owners'],['阿乔'])

    def test_guest_and_archive(self):
        for op in ('claim','assign'):
            with self.assertRaises(Denied):self.call(op,self.guest,owners=['小林'])
        self.call('archive',archived=True)
        try:
            with self.assertRaises(Denied):self.call('claim',self.bob)
            with self.assertRaises(Denied):self.call('assign',owners=['小林'])
        finally:
            self.call('archive',archived=False)

    def test_former_member_maintained_until_removed(self):
        self.call('assign',owners=['离队'])
        member=dict(op='member',role='队员',name='离队',disabled=True)
        self.board.dispatch(member,self.lead)
        try:
            t=self.call('assign',owners=['离队','阿乔'])
            self.assertEqual(t['owners'],['离队','阿乔'])
            self.call('assign',owners=['阿乔'])
            with self.assertRaises(ValueError):self.call('assign',owners=['阿乔','离队'])
        finally:
            self.board.dispatch(dict(member,disabled=False),self.lead)

    def test_legacy_rows_survive_reload(self):
        with self.board.connect() as db:
            data=json.loads(db.execute('select body from board where id=1').fetchone()[0])
            t=next(t for t in data['tasks'] if t['id']==self.tid)
            del t['owners']
            t.update(owner='阿乔',status='待复核')
            db.execute('update board set body=? where id=1',(json.dumps(data),))
        self.assertEqual(self.call('read')['owners'],['阿乔'])
        self.call('claim',self.sue)
        reopened=Board(self.path)
        t=reopened.dispatch(dict(op='task',id=self.tid),self.lead)
        self.assertEqual(t['owners'],['阿乔','小苏'])
        self.assertEqual(t['status'],'待复核')

    def test_legacy_assign_does_not_replace_team(self):
        self.call('assign',owner='小林')
        t=self.call('assign',self.sue,owner='小苏')
        self.assertEqual(t['owners'],['小林','小苏'])
        with self.assertRaises(Conflict):self.call('assign',owner='')

    def test_agents_see_all_names(self):
        t=self.call('assign',owners=['小苏','阿乔'])
        self.assertIn('小苏、阿乔',answer(t,[],'谁认领了'))
        self.assertEqual(view(t)['负责人'],'小苏、阿乔')

    def test_create_with_claim(self):
        b=self.board.dispatch(dict(op='create',title='交接',category='Misc',points='20',claim=True),self.bob)
        self.assertEqual(b['tasks'][0]['owners'],['阿乔'])
        self.assertEqual(b['tasks'][0]['status'],'进行中')
