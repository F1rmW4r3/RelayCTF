"""Clean-install checks. These tests never open a real workspace."""
import errno
import secrets
import tempfile
import unittest
from unittest.mock import patch, call
from pathlib import Path

from accounts import Denied, LoginRequired
from relay import Board, start_server, LOCAL_PORT, VERSION


class DesktopTests(unittest.TestCase):
    def test_windows_entry_and_page_version(self):
        root = Path(__file__).resolve().parent
        entry = f'RelayCTF-{VERSION}.bat'
        for script in ('start.bat','team.bat'):
            self.assertIn(entry,(root/script).read_text())
        self.assertIn('%~dp0relay.py" --team',(root/entry).read_text())
        page = (root/'ui/index.html').read_text(encoding='utf8')
        self.assertIn(f'data-version="{VERSION}"',page)
        self.assertIn(f'team.js?v={VERSION}',page)

    @patch('relay.make_server')
    def test_default_port_conflict(self,server):
        loopback = '127.0.0.1'
        windows = OSError(errno.EACCES,'in use')
        windows.winerror = 10013
        for conflict in (OSError(errno.EADDRINUSE,'busy'),windows):
            server.reset_mock()
            server.side_effect = [conflict,'bound']
            self.assertEqual(start_server(None,loopback,None,None,None),'bound')
            self.assertEqual(server.call_args_list,[call(None,loopback,LOCAL_PORT),call(None,loopback,0)])

    @patch('relay.make_server',side_effect=OSError(errno.EADDRINUSE,'busy'))
    def test_explicit_or_lan_port_stays_fixed(self,server):
        for ip,port in [('127.0.0.1',12345),('192.168.1.2',None)]:
            server.reset_mock()
            with self.assertRaises(OSError):
                start_server(None,ip,port,None,None)
            server.assert_called_once_with(None,ip,port or 8765,None,None)


class FirstRunTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.path = Path(temp.name) / 'team.sqlite3'
        self.board = Board(self.path)

    def test_empty_install(self):
        self.assertEqual(self.board.dispatch({'op':'info'}), {'protected':True, 'first':True})
        with self.assertRaises(LoginRequired):
            self.board.dispatch({'op':'read'})
        with self.board.connect() as db:
            for table in ('users','sessions','invites','board','contests','files','blobs'):
                self.assertEqual(db.execute('SELECT count(*) FROM '+table).fetchone()[0], 0, table)

    def test_first_account_then_first_contest(self):
        creds = dict(name=secrets.token_hex(6), password=secrets.token_urlsafe(16))
        create = dict(op='bootstrap', code=self.board.access.bootstrap, **creds)
        token = self.board.dispatch(create)['token']
        with self.assertRaises(Denied):
            self.board.dispatch(create)
        state = self.board.dispatch({'op':'read'}, token)
        self.assertEqual(state['people'], [creds['name']])
        self.assertEqual(state['user']['role'], '队长')
        self.assertEqual(state['contests'], [])
        self.assertEqual(state['tasks'], [])
        with self.assertRaises(ValueError):
            self.board.dispatch(dict(op='create', title='x', points='1', category='Misc'), token)
        title = secrets.token_hex(6)
        first = self.board.dispatch(dict(op='newContest', name=title), token)
        self.assertEqual(first['contest'], 1)
        self.assertEqual(first['tasks'], [])
        self.board.dispatch({'op':'logout'}, token)
        reopened = Board(self.path)
        self.assertFalse(reopened.dispatch({'op':'info'})['first'])
        token = reopened.dispatch(dict(op='login', **creds))['token']
        saved = reopened.dispatch({'op':'read'}, token)
        self.assertEqual([item['name'] for item in saved['contests']], [title])
        self.assertEqual(saved['tasks'], [])
