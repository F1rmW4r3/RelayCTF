"""Stream a consistent SQLite snapshot to stdout. Keep it outside the web root."""
import contextlib
from pathlib import Path
import shutil
import sqlite3
import sys
import tempfile

def backup(db,output):
    with tempfile.TemporaryDirectory(dir=db.parent) as tmp:
        dest=Path(tmp)/'snapshot.sqlite3'
        with contextlib.closing(sqlite3.connect(db.as_uri()+'?mode=ro',uri=True)) as src, contextlib.closing(sqlite3.connect(dest)) as dst:
            src.backup(dst)
            if dst.execute('PRAGMA quick_check').fetchone()!=('ok',):
                raise RuntimeError('备份校验未通过')
        with dest.open('rb') as fp:
            shutil.copyfileobj(fp,output)

if __name__=='__main__':
    backup(Path('/var/lib/relayctf-ip/team.sqlite3'),sys.stdout.buffer)
