import base64
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
import secrets
import tempfile
import unittest
from unittest.mock import patch

import accounts
from relay import Board


def row(name, category='Misc', points='100'):
    return dict(title=name, category=category, points=points)


class BatchTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.path = Path(tmp.name) / 'team.sqlite3'
        self.b = Board(self.path)
        self.lead = self.b.dispatch(dict(op='bootstrap', name='林同学',
            code=self.b.access.bootstrap, password=secrets.token_urlsafe(18)))['token']
        self.call('newContest', name='本地测试')

    def call(self, op, **p):
        return self.b.dispatch(dict(op=op, **p), self.lead)

    def member(self, role):
        code = self.call('invite', role=role)['code']
        return self.b.dispatch(dict(op='register', name=role+'甲', code=code,
                                    password=secrets.token_urlsafe(18)))['token']

    def test_waves(self):
        rows = []
        with patch.object(self.b.live,'changed') as signal:
            for i, wave in enumerate([['晨间记录','雨量统计'], ['图书目录','青山车站'], ['晚间记录']]):
                rows.extend(map(row,wave))
                result = self.call('batchAdd', rows=rows)
                self.assertEqual(result['added'], wave)
                self.assertEqual(self.call('batchAdd',rows=rows[::-1])['rev'], result['rev'])
                board = self.call('read')
                self.assertEqual(len(board['tasks']), [2,4,5][i])
                self.assertEqual(signal.call_count, i+1)
                self.assertEqual(board['tasks'][0]['title'],wave[0])
        self.assertEqual(self.call('batchAdd', rows=rows[:1])['added'],[])
        self.assertEqual(len(self.call('read')['tasks']), 5)

    def test_rename_and_restart(self):
        who = self.member('队员')
        t = self.call('create', title='晨间记录', category='Misc', points='75', claim=True)['tasks'][0]
        tid = t['id']
        self.assertEqual(self.call('batchAdd',rows=[row(t['title'])])['skipped'],1)
        self.b.dispatch(dict(op='claim',id=tid),who)
        self.b.dispatch(dict(op='note',id=tid,body='保留笔记',kind='笔记'),who)
        self.call('file', id=tid, data=base64.b64encode(b'123').decode(), name='记录.txt')
        self.call('edit', id=tid, version=self.call('task',id=tid)['version'], title='早班记录', desc='手工修订')
        before = self.call('task',id=tid)
        self.b = Board(self.path)
        r = self.call('batchAdd',rows=[row('晨间记录'),row('下一批记录')])
        self.assertEqual(r['added'], ['下一批记录'])
        self.assertEqual(self.call('task',id=tid),before)
        self.assertEqual(before['owners'],['林同学','队员甲'])
        self.assertEqual(self.call('inspect',file=before['files'][0]['id'])['text'],'123')

    def test_identity(self):
        r = self.call('batchAdd', rows=[row(' Café   note '),row('cafe\u0301 NOTE'),row('Café note','其他')])
        self.assertEqual(len(r['added']), 2)
        self.assertEqual(r['skipped'], 1)
        c = self.call('newContest', name='次场')['contest']
        self.assertEqual(self.call('batchAdd', contest=c, rows=[row('Café note')])['added'],['Café note'])

    def test_access(self):
        for role in ['队员','访客']:
            with self.assertRaises(accounts.Denied):
                self.b.dispatch(dict(op='batchAdd', rows=[row('记录')]),self.member(role))
        self.call('archive',archived=True)
        with self.assertRaises(accounts.Denied):
            self.call('batchAdd',rows=[row('记录')])
        self.assertFalse(self.call('read')['tasks'])

    def test_bad_rows_and_limits_are_atomic(self):
        for invalid in [None, [], [row('记录')]*201, [row('甲'),row('')],
                        [row('乙'),dict(row('题'),extra='备注')], [row('https://example.invalid')],
                        [row('题',points='一')],[row('甲',category='自定义')],[row('丙'),row('字'*65)]]:
            with self.assertRaises(ValueError):
                self.call('batchAdd',rows=invalid)
        self.assertFalse(self.call('read')['tasks'])
        self.call('batchAdd',rows=[row(str(i)) for i in range(199)])
        with self.assertRaises(ValueError):
            self.call('batchAdd',rows=[row('甲'),row('乙')])
        self.assertEqual(len(self.call('read')['tasks']),199)
        self.assertEqual(self.call('batchAdd',rows=[row('甲')])['added'],['甲'])

    def test_concurrent(self):
        with ThreadPoolExecutor(max_workers=6) as pool:
            results=list(pool.map(lambda i:self.call('batchAdd',rows=[row('全体'),row(str(i))]),range(6)))
        self.assertEqual(sum(len(r['added']) for r in results),7)
        self.assertEqual(len(self.call('read')['tasks']),7)


if __name__=='__main__':
    unittest.main()
