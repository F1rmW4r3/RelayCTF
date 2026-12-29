"""Review and attachment acceptance tests against the cloud API's SQLite backend."""
import base64
import hashlib
import secrets
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'server/app'))
from relay import Board, Conflict
from accounts import Denied
import transfers


def data(raw):
    return base64.b64encode(raw).decode()


class Workflow(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        tmp=tempfile.TemporaryDirectory()
        cls.addClassCleanup(tmp.cleanup)
        cls.board=Board(Path(tmp.name)/'workflow.db')
        api=cls.board.dispatch
        cls.admin=api(dict(op='bootstrap',name='队长甲',password=secrets.token_urlsafe(15),
                           code=cls.board.access.bootstrap))['token']
        def user(name,role):
            invite=api(dict(op='invite',role=role),cls.admin)['code']
            return api(dict(op='register',name=name,code=invite,password=secrets.token_urlsafe(16)))['token']
        cls.other=user('小林','队员')
        cls.viewer=user('访客一','访客')
        api(dict(op='newContest',name='演练一'),cls.admin)
        api(dict(op='newContest',name='演练二'),cls.admin)

    def call(self,op,actor=None,**p):
        return self.board.dispatch(dict(op=op,**p),actor or self.admin)

    def setUp(self):
        self.t=self.call('create',title='清单',points='20',category='Misc',claim=True,pendingFiles=['a.txt'])['tasks'][0]
        self.id=self.t['id']

    def test_review_is_independent(self):
        t=self.call('status',id=self.id,version=1,status='已完成')['tasks'][0]
        before=self.call('read')['contests']
        after=self.call('review',self.other,id=self.id,reviewed=True,who='队长甲')
        self.assertEqual(after['contests'],before)
        r=after['tasks'][0]
        self.assertEqual((r['owners'],r['reviewers'],r['status']),(['队长甲'],['小林'],'已完成'))
        self.assertEqual(self.call('review',self.other,id=self.id,reviewed=True)['rev'],after['rev'])
        with self.assertRaises(Conflict):self.call('reviewers',id=self.id,version=t['version'],reviewers=[])
        for bad in [['访客一'],['队长甲','队长甲'],['未知']]:
            with self.assertRaises(ValueError):self.call('reviewers',id=self.id,version=r['version'],reviewers=bad)
        r=self.call('reviewers',id=self.id,version=r['version'],reviewers=['小林','队长甲'])['tasks'][0]
        self.assertEqual(r['reviewers'],['小林','队长甲'])
        r=self.call('reviewers',id=self.id,version=r['version'],reviewers=[])['tasks'][0]
        self.assertEqual(r['reviewers'],[])
        self.assertEqual(r['status'],'已完成')
        self.assertEqual(r['events'][-1]['by'],'队长甲')

    def test_groups(self):
        def add(section,raw):
            return self.call('addFiles',id=self.id,section=section,materials=[dict(name='a.txt',data=data(raw))])['tasks'][0]
        t=add('wp',b'writeup')
        self.assertEqual(t,add('wp',b'writeup'))
        with self.assertRaises(ValueError):add('wp',b'other')
        t=add('review',b'review')
        self.assertEqual(t['pendingFiles'],['a.txt'])
        t=add('problem',b'problem')
        self.assertNotIn('pendingFiles',t)
        self.assertEqual(len(t['files']),3)
        with self.assertRaises(ValueError):self.call('moveFile',file=t['files'][0]['id'],id=self.id,version=t['version'],section='wp')
        for f in t['files']:
            self.assertEqual(self.call('inspect',file=f['id'])['text'],{'wp':'writeup','problem':'problem','review':'review'}[f['section']])
        self.call('addFiles',id=self.id,section='wp',materials=[dict(name=str(i),data=data(b'z')) for i in range(9)])
        with self.assertRaises(ValueError):self.call('addFiles',id=self.id,section='wp',materials=[dict(name='11',data=data(b'z'))])
        self.assertEqual(len(self.call('read')['tasks'][0]['files']),12)

    def test_staging_isolation_and_atomic_commit(self):
        raw=b'x'*transfers.PART+b'last'
        key=self.call('uploadStart',id=self.id,section='review',size=len(raw),name='large.bin')['upload']
        first=dict(upload=key,part=0,data=data(raw[:-4]))
        version=self.call('read')['rev']
        with self.assertRaises(ValueError):self.call('uploadPart',self.other,**first)
        with self.assertRaises(ValueError):self.call('uploadPart',contest=2,**first)
        with self.assertRaises(ValueError):self.call('uploadPart',upload=key,part=1,data=data(raw[-4:]))
        self.assertEqual(self.call('uploadPart',**first),self.call('uploadPart',**first))
        self.assertEqual(version,self.call('read')['rev'])
        meta=dict(name='large.bin',upload=key)
        with self.assertRaises(ValueError):self.call('addFiles',id=self.id,section='review',materials=[meta])
        self.call('uploadPart',upload=key,part=1,data=data(raw[-4:]))
        with self.assertRaises(ValueError):self.call('addFiles',id=self.id,section='wp',materials=[meta])
        with self.assertRaises(ValueError):self.call('addFiles',id=self.id,section='review',materials=[meta,{}])
        self.assertEqual(self.call('task',id=self.id)['files'],[])
        t=self.call('addFiles',id=self.id,section='review',materials=[meta])['tasks'][0]
        self.assertEqual(t['files'][0]['sha256'],hashlib.sha256(raw).hexdigest())
        with self.assertRaises(ValueError):self.call('uploadAbort',upload=key)
        with self.assertRaises(ValueError):self.call('downloadPart',contest=2,file=key,part=0)
        self.assertEqual(self.call('downloadPart',self.other,file=key,part=1)['data'],data(b'last'))

    def test_cancel_and_privileges(self):
        req=dict(id=self.id,name='取消.bin',size=1)
        for op,p in [('uploadStart',req),('review',dict(id=self.id,reviewed=True)),('addFiles',dict(id=self.id,materials=[]))]:
            with self.assertRaises(Denied):self.call(op,self.viewer,**p)
        key=self.call('uploadStart',**req)['upload']
        self.call('uploadPart',upload=key,part=0,data='YQ==')
        self.call('uploadAbort',upload=key)
        with self.board.connect() as db:
            self.assertIsNone(db.execute('select 1 from file_parts where id=?',(key,)).fetchone())
        self.call('archive',archived=True,contest=2)
        with self.assertRaises(Denied):self.call('uploadStart',contest=2,name='a.bin',size=1)
        with self.assertRaises(Denied):self.call('review',contest=2,id=self.id,reviewed=True)
        self.call('archive',archived=False,contest=2)

    def test_limit_and_new_task(self):
        with self.assertRaises(ValueError):self.call('uploadStart',size=512*1024**2+1,name='1.bin')
        key=self.call('uploadStart',size=2,name='file.bin')['upload']
        self.call('uploadPart',upload=key,part=0,data=data(b'12'))
        t=self.call('create',title='带附件创建',category='Misc',points='7',materials=[dict(name='file.bin',upload=key)])['tasks'][0]
        self.assertEqual(t['files'][0]['section'],'problem')
        self.assertEqual(t['reviewers'],[])


    def test_handoff_and_final(self):
        roles=dict(editor='队长甲',checker='小林',stage='待复核')
        t=self.call('create',title='交接小组',points='0',category='待确认',quick=True,
                    section='wp',initialNote='待整理',handoff=roles,solved=True,
                    materials=[dict(name='draft.md',data=data(b'text')),dict(name='session.txt',data=data(b'private'))])['tasks'][0]
        self.assertEqual(t['notes'][0]['seq'],1)
        self.assertEqual(t['chat'],[])
        self.assertEqual(t['status'],'已完成')
        tid=t['id']
        with self.assertRaises(ValueError):
            self.call('create',title='交接小组',points='0',category='待确认',quick=True)
        for invalid in (dict(editor='小林',checker='小林'),dict(editor='访客一'),dict(stage='无此阶段')):
            with self.assertRaises(ValueError):self.call('handoff',id=tid,version=1,handoff=invalid)
        t=self.call('deliver',self.other,id=tid,version=1,section='review',initialNote='核对完毕',
                    materials=[dict(name='final.zip',data=data(b'final'))])['tasks'][0]
        final=t['files'][0]['id']
        complete=dict(roles,stage='已收录',final=final)
        with self.assertRaises(Denied):self.call('handoff',id=tid,version=2,handoff=complete)
        with self.assertRaises(Denied):
            self.call('handoff',id=tid,version=2,handoff=dict(complete,checker='队长甲',editor='小林'))
        with self.assertRaises(ValueError):
            self.call('handoff',self.other,id=tid,version=2,handoff=dict(complete,final=t['files'][1]['id']))
        with self.assertRaises(Conflict):self.call('handoff',self.other,id=tid,version=1,handoff=complete)
        t=self.call('handoff',self.other,id=tid,version=2,handoff=complete)['tasks'][0]
        self.assertEqual(t['handoff'],complete)
        self.assertEqual((t['reviewers'],t['owners'],t['status']),([],['队长甲'],'已完成'))
        t=self.call('moveFile',self.other,id=tid,version=3,file=final,section='wp')['tasks'][0]
        self.assertNotIn('final',t['handoff'])
        self.assertEqual(t['handoff']['stage'],'待复核')

    def test_note_author_and_stable_numbers(self):
        for who in (self.admin,self.other,self.admin):
            self.call('note',who,id=self.id,kind='笔记',body='不应出现在日志的正文')
        with self.assertRaises(Denied):
            self.call('deleteNote',id=self.id,version=4,seq=2,who='小林')
        with self.assertRaises(Denied):
            self.call('deleteNote',self.other,id=self.id,version=4,seq=1,who='队长甲')
        self.call('deleteNote',self.other,id=self.id,version=4,seq=2)
        self.call('deleteNote',id=self.id,version=5,seq=3)
        t=self.call('note',id=self.id,kind='待核实',body='追加')['tasks'][0]
        self.assertEqual([r['seq'] for r in t['notes']],[1,4])
        recent=self.call('adminOverview',view='trash')['rows'][:2]
        self.assertNotIn('不应出现在日志的正文',str(recent))
        self.assertEqual([r['actor'] for r in recent],['队长甲','小林'])
        for r in recent:t=self.call('restore',entry=r['id'])['tasks'][0]
        self.assertEqual([r['seq'] for r in t['notes']],[1,2,3,4])
        self.assertEqual(t['notes'][1]['by'],'小林')
        with self.assertRaises(ValueError):self.call('restore',entry=recent[0]['id'])

    def test_delete_restore_permissions_and_dependencies(self):
        t=self.call('create',title='演练回收',category='Misc',points='0',section='wp',
                    materials=[dict(name='hello.txt',data=data(b'filedata')),dict(name='a.zip',data=data(b'zip'))])['tasks'][0]
        tid=t['id']
        fid,txt=[f['id'] for f in t['files']]
        with self.assertRaises(Conflict):self.call('deleteFile',self.other,id=tid,version=9,file=fid)
        with self.assertRaises(Denied):self.call('deleteTask',self.viewer,id=tid,version=1)
        with self.assertRaises(Denied):self.call('deleteFile',self.viewer,id=tid,version=1,file=fid)
        self.call('deleteFile',self.other,id=tid,version=1,file=fid)
        self.call('deleteTask',self.other,id=tid,version=2)
        self.assertIsNone(self.call('task',id=tid))
        with self.assertRaises(ValueError):self.call('download',file=fid)
        with self.assertRaises(ValueError):self.call('inspect',file=txt)
        rows=self.call('adminOverview',view='trash')['rows']
        key,child=rows[0]['id'],rows[1]['id']
        for u in (self.other,self.viewer):
            with self.assertRaises(Denied):self.call('adminOverview',u)
            with self.assertRaises(Denied):self.call('restore',u,entry=key)
        with self.assertRaises(ValueError):self.call('restore',contest=2,entry=key)
        with self.assertRaises(ValueError):self.call('restore',entry=child)
        self.call('archive',archived=True)
        try:
            with self.assertRaises(Denied):self.call('restore',entry=key)
            with self.assertRaises(Denied):self.call('deleteTask',self.other,id=self.id,version=1)
        finally:self.call('archive',archived=False)
        t=self.call('restore',entry=key)['tasks'][0]
        self.assertEqual(t['id'],tid)
        self.assertEqual(self.call('inspect',file=txt)['text'],'filedata')
        self.call('addFiles',id=tid,section='wp',materials=[dict(name='a.zip',data=data(b'new'))])
        with self.assertRaises(ValueError):self.call('restore',entry=child)
        t=self.call('task',id=tid)
        self.call('moveFile',id=tid,version=t['version'],file=t['files'][0]['id'],section='problem')
        self.call('restore',entry=child)
        self.assertEqual(self.call('download',self.other,file=fid)['data'],data(b'zip'))

    def test_log_paging_and_invites(self):
        code=self.call('invite',role='队员')['code']
        for _ in range(22):self.call('revokeInvites')
        first=self.call('adminOverview')
        second=self.call('adminOverview',page=2)
        self.assertTrue(first['more'])
        self.assertLess(second['rows'][0]['id'],first['rows'][-1]['id'])
        for val in (code,self.admin,self.other,'payload','secret'):
            self.assertNotIn(val,str([first,second]))
        self.assertEqual(first['invites'],0)
        self.assertGreater(first['size'],0)
        self.assertGreater(first['total'],0)


if __name__=='__main__':unittest.main()
