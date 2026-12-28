import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import harness
from personal import configuration


class DesktopSetup(unittest.TestCase):
    def test_windows_store_lookup_uses_only_registered_location(self):
        import personal
        with patch.dict('os.environ',{'RELAY_CODEX_PATH':''}),patch('personal.os.name','nt'),patch('personal.shutil.which',return_value=None),patch('personal.codex_store_binary',return_value='registered/codex.exe'),patch('subprocess.Popen') as launch:
            self.assertEqual(personal.locate('codex'),['registered/codex.exe'])
            launch.assert_not_called()

    def test_detect_profile_states_without_rewriting(self):
        with tempfile.TemporaryDirectory() as td,patch.dict('os.environ',{'DSH_HOME':td}):
            target=harness.profile()
            self.assertEqual(harness.desktop_status(18765),'no_profile')
            target.parent.mkdir(parents=True)
            self.assertEqual(harness.desktop_status(18765),'missing')
            self.assertFalse(target.exists())
            before=harness.change(b'# custom\r\n[]\r\n',18765,False)
            target.write_bytes(before)
            self.assertEqual(harness.desktop_status(18765),'matched')
            self.assertEqual(harness.desktop_status(19899),'different')
            self.assertEqual(target.read_bytes(),before)
            target.write_text(harness.overlay(18765),encoding='utf8')
            self.assertEqual(harness.desktop_status(18765),'manual')

    def test_detect_invalid_or_large_profile(self):
        with tempfile.TemporaryDirectory() as td,patch.dict('os.environ',{'DSH_HOME':td}):
            target=harness.profile()
            target.parent.mkdir(parents=True)
            for value in (b'\xff\xff',b'-'*1048577):
                target.write_bytes(value)
                self.assertEqual(harness.desktop_status(18765),'unknown')
                self.assertEqual(target.read_bytes(),value)

    def test_generated_overlay_adds_a_new_entry_and_uses_live_port(self):
        source=configuration('deepseek',29719)
        self.assertTrue(source.startswith('- insert:\n    - id: relay-notes'))
        self.assertIn("name: '@deepseek-ai/dsh-mcp-client'",source)
        self.assertIn('serverName: relay_notes',source)
        self.assertIn('"--port", "29719"',source)
        self.assertIn('relay_mcp.py',source)
        self.assertNotIn('apiKey',source)

    def test_reversible_patch(self):
        for raw in (b'',b'# Profile\n[]\n', b'[]',b'\xef\xbb\xbf[]\r\n',
                    b'# Header\r\n- id: my-plugin\r\n  config: {}\r\n',
                    '- id: existing\n  config:\n    name: 书本'.encode()):
            new=harness.change(raw,18765,False)
            self.assertEqual(new,harness.change(new,18765,False))
            self.assertNotIn(b'\n[]\n',new)
            self.assertEqual(raw,harness.change(new,18765,True))

    def test_foreign_patch_left_alone(self):
        with self.assertRaises(ValueError):
            harness.change(b'- insert:\n    - id: relay-notes\n',18765,False)
        for bad in (b'not: a-list',b'- id: x\n...\n',b'- id: x\n  config:\n    serverName: "relay_notes"'):
            with self.assertRaises(ValueError):
                harness.change(bad,18765,False)
        installed=harness.change(b'',18765,False)
        with self.assertRaises(ValueError):harness.change(installed,8877,False)
        with self.assertRaises(ValueError):harness.change(installed.replace(b'relay_notes', b'other'),18765,True)

    def test_real_file_roundtrip(self):
        with tempfile.TemporaryDirectory() as td,patch.dict('os.environ',{'DSH_HOME':td}):
            target=Path(td)/'profiles'/'desktop'/'cordis.patch.yml'
            self.assertEqual(target,harness.profile())
            target.parent.mkdir(parents=True)
            before=b'- id: existing\n  config: {}\n'
            target.write_bytes(before)
            self.assertTrue(harness.install(target,18765))
            self.assertFalse(harness.install(target,18765))
            self.assertTrue(harness.install(target,18765,True))
            self.assertEqual(target.read_bytes(),before)

    def test_port_range(self):
        for p in ('18765', True, -1, 0, 65536):
            with self.assertRaises(ValueError):harness.overlay(p)

    def test_new_entries_survive_disconnect_from_initially_empty_profile(self):
        extra=b'- id: other\n  config: {}\n'
        after=harness.change(b'[]\n',18765,False)+extra
        result=harness.change(after,18765,True)
        self.assertEqual(result.strip(),extra.strip())
