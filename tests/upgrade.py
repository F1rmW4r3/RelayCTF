"""Rehearse upgrade.sh in temporary paths, with fake systemd and HTTPS checks only."""
from pathlib import Path
import tempfile, shutil, sys, subprocess, json, sqlite3, secrets, os, base64
from contextlib import closing
base=Path(__file__).resolve().parents[1]
server=base/'server'
sys.path.insert(0,str(server/'app'))
from relay import Board

def rehearse(fault='',prior='0.12.0'):
    with tempfile.TemporaryDirectory() as name:
        root=Path(name)
        installed=root/'base'
        tool=root/'bin/relay-ip'
        data=root/'data/team.sqlite3'
        source=root/'source'
        for d in (installed,root/'cfg',tool.parent,data.parent,root/'backups',source):
            d.mkdir()
        (root/'cfg/address').write_text('RELAY_IP=93.184.216.34\n')
        # Model both legacy data without sections and v0.12 workspaces with existing assignments.
        board=Board(data)
        token=board.dispatch(dict(op='bootstrap',name='旧队长',password=secrets.token_urlsafe(14),code=board.access.bootstrap))['token']
        board.dispatch(dict(op='newContest',name='旧比赛'),token)
        old=board.dispatch(dict(op='create',title='旧任务',category='Misc',points='20',claim=True,
                  materials=[dict(name='old.md',data='SGVsbG8='),dict(name='old.bin',data='AAEC')]),token)['tasks'][0]
        board.dispatch(dict(op='note',id=old['id'],kind='笔记',body='保留记录'),token)
        with closing(sqlite3.connect(data)) as db,db:
            b=json.loads(db.execute('SELECT body FROM board').fetchone()[0])
            t=b['tasks'][0]
            del t['lastNote'],t['notes'][0]['seq']
            db.execute('DROP TABLE recycle')
            db.execute('DROP TABLE audit_log')
            if prior=='0.11.0':
                del t['reviewers']
                for f in t['files']: del f['section']
                db.execute('DROP TABLE staging')
                db.execute('DROP TABLE file_parts')
            else:
                t['reviewers']=['旧队长']
                t['files'][0]['section']='wp'
            db.execute('UPDATE board SET body=?',(json.dumps(b),))
        shutil.copytree(server/'app',source/'app')
        shutil.copytree(server/'app',installed/'app')
        (installed/'app/relay_version.py').write_text(f"VERSION = '{prior}'\n")
        (installed/'app/old_marker').touch()
        # Exercise the real backup implementation with the test database.
        (tool.parent/'systemctl').write_text('''#!/bin/bash
set -e
case $1 in
  is-active) exit 0 ;;
  stop) touch "$ROOT/stopped" ;;
  start)
    if [[ ! -f "$ROOT/base/app/old_marker" ]]; then
      cd "$ROOT/base/app"
      python3 -B -c "import os,relay; relay.Board(os.environ['ROOT']+'/data/team.sqlite3')"
    fi
    mv -f "$ROOT/stopped" "$ROOT/running" ;;
  *) exit 91 ;;
esac
''')
        tool.write_text('''#!/bin/bash
set -e
if [[ $1 == check ]]; then test -f "$ROOT/base/app/old_marker"; exit; fi
[[ $1 == backup && -f "$ROOT/stopped" && "$FAULT" != backup ]]
cd "$ROOT/base/app"
python3 -B -c "from pathlib import Path; import backup,os,sys;backup.backup(Path(os.environ['ROOT'])/'data/team.sqlite3',sys.stdout.buffer)" > "$ROOT/backups/old.sqlite3"
''')
        for p in (tool,tool.parent/'systemctl'): p.chmod(0o755)
        (source/'relay-ip').write_text('''#!/bin/bash
[[ $1 == check && -f "$ROOT/running" && ! -e "$ROOT/base/app/old_marker" && "$FAULT" != check ]]
''')
        script=(server/'upgrade.sh').read_text()
        for original,dest in [('/opt/relayctf-ip',installed),('/etc/relayctf-ip',root/'cfg'),('/usr/local/sbin/relay-ip',tool),
                               ('/var/lib/relayctf-ip/team.sqlite3',data),('/var/backups',root/'backups'),('/run/relayctf-ip',root/'run')]:
            script=script.replace(original,str(dest))
        script=script.replace('$EUID == 0','1 == 1').replace('export PATH=/usr/local/sbin:',f'export PATH={tool.parent}:')
        (source/'upgrade.sh').write_text(script)
        def run():
            return subprocess.run(['bash','upgrade.sh'],cwd=source,env={**os.environ,'ROOT':name,'FAULT':fault},capture_output=True,text=True)
        result=run()
        assert bool(result.returncode)==bool(fault),result
        assert (installed/'app/old_marker').exists()==bool(fault),result
        assert not (root/'stopped').exists() and (root/'running').is_file(),result
        if fault!='backup':
            with closing(sqlite3.connect(root/'backups/old.sqlite3')) as db:
                assert db.execute('SELECT count(*) FROM users').fetchone()==(1,)
                assert db.execute('SELECT body FROM blobs').fetchone()==(b'\0\1\2',)
        if not fault:
            assert run().returncode==0
            board=Board(data)
            task=board.dispatch({'op':'read'},token)['tasks'][0]
            assert task['notes'][0]['body']=='保留记录' and task['owners']==['旧队长']
            assert task['notes'][0]['seq']==1 and task['lastNote']==1
            assert not board.dispatch({'op':'adminOverview'},token)['trash']
            if prior=='0.11.0':
                assert not task['reviewers'] and all(f['section']=='problem' for f in task['files'])
            else:
                assert task['reviewers']==['旧队长'] and task['files'][0]['section']=='wp'
            assert [board.dispatch(dict(op='download',file=f['id']),token)['data'] for f in task['files']]==['AAEC','SGVsbG8=']
            board.dispatch(dict(op='moveFile',id=task['id'],version=task['version'],file=task['files'][0]['id'],section='wp'),token)
        print('Upgrade OK:',fault+' failure rollback' if fault else 'backup, migration, old account, owners, note, text/binary and repeat run')
rehearse(prior='0.11.0')
for mode in ('','check','backup'):rehearse(mode)
