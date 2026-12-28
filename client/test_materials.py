"""Synthetic material records and a local-only extension-to-HTTP integration check."""
import base64
import os
from pathlib import Path
import secrets
import shutil
import subprocess
import tempfile
import threading
import unittest

import accounts
from relay import Board, Conflict, make_server


def file(name, raw):
    return dict(name=name, data=base64.b64encode(raw).decode())


def row(title, category='待确认', points='60', desc=''):
    return dict(title=title, category=category, points=points, desc=desc)


class MaterialsTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.path = Path(self.tmp.name) / 'local.sqlite3'
        self.board = Board(self.path)
        self.lead = self.board.dispatch(dict(op='bootstrap', name='测试队长',
            code=self.board.access.bootstrap, password=secrets.token_urlsafe(18)))['token']
        self.call('newContest', name='资料联调')
        self.call('batchAdd', rows=[row('记录甲'),row('记录乙','IoT','10','旧描述')])
        self.t = self.call('read')['tasks'][0]

    def member(self, role):
        return self.board.dispatch(dict(op='register', name=role+'一', role=role,
             code=self.call('invite',role=role)['code'], password=secrets.token_urlsafe(18)))['token']

    def call(self, op, **p):
        return self.board.dispatch(dict(op=op, **p), self.lead)

    def save(self, t, as_user=None, **changes):
        p = {k:t[k] for k in ('id','title','category','points','version','desc')}
        p.update(changes)
        return self.board.dispatch(dict(op='materials', **p), as_user or self.lead)

    def test_team_record_and_bytes(self):
        member = self.member('队员')
        self.call('claim',id=self.t['id'])
        t = self.call('note',id=self.t['id'],body='请保留',kind='笔记')['tasks'][0]
        items = [file('记录.txt','正文'.encode()),file('数据.zip',bytes(range(256)))]
        self.save(t,member,category='Hardware',desc='可见题面',materials=items)
        self.board = Board(self.path)
        fresh = self.call('task',id=t['id'])
        self.assertEqual(fresh['owners'],t['owners'])
        self.assertEqual(fresh['notes'],t['notes'])
        self.assertEqual(fresh['desc'],'可见题面')
        self.assertEqual(fresh['category'],'Hardware')
        for f,expected in zip(fresh['files'],reversed(items),strict=True):
            self.assertEqual(self.call('download',file=f['id'])['data'],expected['data'])
        self.assertEqual(self.call('batchAdd',rows=[row('记录甲')])['added'],[])

    def test_repeated_upload_and_creation(self):
        f = file('说明.txt',b'OK')
        new = self.call('create', **row('第三条','Forensics'), materials=[f,f], claim=True)
        t = new['tasks'][0]
        self.assertEqual(len(t['files']),1)
        self.assertEqual(self.save(t,materials=[f])['rev'],new['rev'])
        self.assertEqual(self.call('task',id=t['id']),t)

    def test_collision_rolls_back_entire_batch(self):
        f = file('一.txt',b'first')
        t = self.save(self.t,materials=[f])['tasks'][0]
        with self.assertRaisesRegex(ValueError,'同名'):
            self.save(t,desc='中途失败', materials=[file('新增.txt',b'draft'),file('一.txt',b'changed')])
        self.assertEqual(self.call('task',id=t['id']),t)
        with self.board.connect() as db:
            self.assertEqual(db.execute('SELECT count(*) FROM files').fetchone()[0],1)

    def test_reject_outdated_version_and_title_collision(self):
        fresh = self.save(self.t,desc='并发更新')['tasks'][0]
        with self.assertRaises(Conflict):
            self.save(self.t,desc='过期')
        with self.assertRaises(ValueError):
            self.save(fresh,title='记录乙',category='IoT')
        self.assertEqual(self.call('task',id=fresh['id']),fresh)

    def test_review_category_and_description(self):
        fix = dict(row('记录甲','Reverse',desc='已有文字'),sourceCategory='待确认')
        r = self.call('batchAdd',rows=[fix,row('记录乙','IoT',desc='不可覆盖')])
        self.assertEqual(r['updated'],1)
        self.assertEqual(self.call('batchAdd',rows=[row('记录甲',desc='后续说明')])['rev'],r['rev'])
        a,b = self.call('read')['tasks']
        self.assertEqual((a['desc'],a['category'],b['desc']),('已有文字','Reverse','旧描述'))
        self.assertEqual(self.call('batchAdd',rows=[fix])['updated'],0)

    def test_late_category_and_old_keys(self):
        self.call('claim', id=self.t['id'])
        r = self.call('batchAdd',rows=[row('记录甲','IoT',desc='补齐内容')])
        self.assertEqual((r['added'],r['updated']),([],1))
        fresh = self.call('task',id=self.t['id'])
        self.assertEqual((fresh['category'],fresh['desc'],fresh['owners']),('IoT','补齐内容',['测试队长']))
        self.save(fresh,category='Hardware')
        self.call('batchAdd',rows=[row('记录甲'),row('记录甲','IoT')])
        self.assertEqual(self.call('task',id=self.t['id'])['category'],'Hardware')
        self.assertEqual(len(self.call('read')['tasks']),2)

    def test_labels_merge_with_user_choice(self):
        source = dict(row('记录甲'),tags=['Web','misc','MISC','题集'],hints=['Web','Misc'])
        result = self.call('batchAdd',rows=[source])
        self.assertEqual(result['updated'],1)
        self.assertEqual(self.call('batchAdd',rows=[source])['rev'],result['rev'])
        t = self.call('task',id=self.t['id'])
        fresh = self.save(t,category='Misc',tags=['Web','补充标签'],hints=['Web'])['tasks'][0]
        self.assertEqual(fresh['tags'],source['tags']+['补充标签'])
        self.assertEqual(fresh['hints'],source['hints'])
        self.assertEqual(self.call('batchAdd',rows=[source])['added'],[])
        self.assertEqual(self.call('task',id=t['id']),fresh)

    def test_pending_not_file_and_repeated_upload(self):
        names=['示例.txt','资料.zip']
        record = self.save(self.t,pendingFiles=names+names)
        t = record['tasks'][0]
        self.assertEqual(t['pendingFiles'],names)
        self.assertEqual(t['files'],[])
        self.assertEqual(self.save(t,pendingFiles=names)['rev'],record['rev'])
        self.board = Board(self.path)
        f = file(names[0],b'plain text')
        with_upload = self.save(t,materials=[f],pendingFiles=names)['tasks'][0]
        self.assertEqual(with_upload['pendingFiles'],names[1:])
        self.assertEqual(len(with_upload['files']),1)
        self.assertEqual(self.save(with_upload,pendingFiles=names,materials=[f])['tasks'][0],with_upload)
        complete = self.call('file',id=t['id'],**file(names[1],b'mock'))['tasks'][0]
        self.assertNotIn('pendingFiles',complete)
        self.assertEqual(len(complete['files']),2)

    def test_pending_validation_is_atomic(self):
        for bad in [{'pendingFiles':['../x.txt']},{'pendingFiles':['abc']*11},
                    {'tags':'Web'},{'tags':['x'*53]},{'hints':['foo']},
                    {'tags':['https://example.invalid/']},{'pendingFiles':['\nsecret']}]:
            with self.assertRaises(ValueError):
                self.save(self.t,materials=[file('a.txt',b'first')],**bad)
            self.assertEqual(self.call('task',id=self.t['id']),self.t)
        with self.board.connect() as db:
            self.assertEqual(db.execute('SELECT count(*) FROM files').fetchone()[0],0)
        for bad in [dict(tags=[{}]),dict(hints=['bad']),dict(tags=['x']*33)]:
            with self.assertRaises(ValueError):
                self.call('batchAdd',rows=[row('新条目'),dict(row('后续条目'),**bad)])
        self.assertEqual(len(self.call('read')['tasks']),2)

    def test_new_from_detail_and_clear_pending(self):
        t = self.call('create',**row('示例','Misc'),tags=['MISC','入门'],hints=['Misc'],
                      pendingFiles=['说明.txt'],materials=[])['tasks'][0]
        self.assertEqual(t['pendingFiles'],['说明.txt'])
        self.assertEqual(t['tags'],['MISC','入门'])
        self.assertNotIn('pendingFiles',self.save(t,pendingFiles=[])['tasks'][0])

    def test_invalid_batch(self):
        for f in [[{}],[file('../拒绝.txt',b'x')],[dict(name='记录',data=':::')],None,[file('a',b'x')]*11]:
            with self.assertRaises(ValueError):
                self.save(self.t,materials=f)
        for p in [dict(desc='大'*4001),dict(category='bad'),dict(points='-1')]:
            with self.assertRaises(ValueError):
                self.save(self.t,**p)
        self.assertEqual(self.call('task',id=self.t['id']),self.t)

    def test_permissions(self):
        with self.assertRaises(accounts.Denied):
            self.save(self.t,self.member('访客'),desc='访客')
        self.call('archive',archived=True)
        with self.assertRaises(accounts.Denied):
            self.save(self.t,desc='归档')

    @unittest.skipUnless(shutil.which('node'),'需要 Node.js 执行扩展模拟')
    def test_extension_http_roundtrip(self):
        member = self.member('队员')
        with make_server(self.board) as server:
            thread = threading.Thread(target=server.serve_forever,daemon=True)
            thread.start()
            try:
                env = dict(os.environ, RELAY_TEST_DETAIL_ID=member,
                           RELAY_TEST_DETAIL_PORT=str(server.server_address[1]))
                subprocess.run(['node','test_catalog.cjs'],cwd=Path(__file__).parent,env=env,
                               check=True,timeout=30)
            finally:
                server.shutdown()
                thread.join(timeout=3)
        a,b = Board(self.path).dispatch({'op':'read'},self.lead)['tasks']
        self.assertEqual((a['category'],a['desc'],len(b['files'])),('IoT','手选可见段落',2))


if __name__=='__main__':
    unittest.main()
