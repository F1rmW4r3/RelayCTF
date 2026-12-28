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


if __name__=='__main__':unittest.main()
