"""Staged attachments. Each request holds at most one part, including on download."""
import base64
import hashlib
import secrets
import shutil
import time

MIB = 1024**2
MAX_FILE = 512 * MIB
PART = 2 * MIB
TTL = 24 * 3600
SECTIONS = {'problem': '题目附件', 'wp': 'WP 附件', 'review': '复核附件'}
WRITES = ('uploadStart', 'uploadPart', 'uploadAbort')


def setup(db):
    db.executescript("""
        CREATE TABLE IF NOT EXISTS staging (
            id TEXT PRIMARY KEY, member TEXT NOT NULL, contest INTEGER NOT NULL,
            target TEXT NOT NULL, section TEXT NOT NULL, name TEXT NOT NULL,
            size INTEGER NOT NULL, received INTEGER NOT NULL, touched INTEGER NOT NULL);
        CREATE TABLE IF NOT EXISTS file_parts (
            id TEXT NOT NULL, part INTEGER NOT NULL, body BLOB NOT NULL, sha TEXT NOT NULL,
            PRIMARY KEY (id, part));
    """)


def validate(name, section):
    if section not in SECTIONS:
        raise ValueError('请选择附件模块')
    if (not isinstance(name, str) or not 1 <= len(name) <= 130 or not name.strip()
            or name in ('.','..') or any(ord(c)<32 or c in '/\\' for c in name)):
        raise ValueError('附件名称无效')


def group(task, section):
    return [f for f in task['files'] if f.get('section','problem') == section]


def discard(db, key):
    # Only ever called with a verified, uncommitted staging row.
    db.execute('DELETE FROM file_parts WHERE id=?', (key,))
    db.execute('DELETE FROM staging WHERE id=?', (key,))


def stage(db, p, member, cid, tasks):
    op = p['op']
    now = int(time.time())
    if op == 'uploadStart':
        name, size, section = p.get('name'), p.get('size'), p.get('section','problem')
        validate(name, section)
        if type(size) is not int or not 1 <= size <= MAX_FILE:
            raise ValueError('单个附件上限为 512 MiB')
        target = p.get('id','')
        if target != '' and not any(t['id'] == target for t in tasks):
            raise ValueError('题目不存在，请刷新')
        expired = db.execute('SELECT id FROM staging WHERE touched < ?', (now-TTL,)).fetchall()
        for (key,) in expired:
            discard(db, key)
        if db.execute('SELECT count(*) FROM staging WHERE member=?', (member,)).fetchone()[0] >= 12:
            raise ValueError('同时暂存的附件过多，请完成或取消其他上传')
        reserved = db.execute('SELECT COALESCE(sum(size-received),0) FROM staging').fetchone()[0]
        path = db.execute('PRAGMA database_list').fetchone()[2]
        reusable = db.execute('PRAGMA freelist_count').fetchone()[0]*db.execute('PRAGMA page_size').fetchone()[0]
        if path and shutil.disk_usage(path).free + reusable < reserved + size + 1024*MIB:
            raise ValueError('服务器磁盘空间不足，已预留 1 GiB，请联系队长')
        key = secrets.token_hex(12)
        db.execute('INSERT INTO staging VALUES(?,?,?,?,?,?,?,0,?)',
                   (key, member, cid, target, section, name, size, now))
        return {'upload': key, 'partSize': PART}

    key = p.get('upload')
    row = db.execute('SELECT size,received FROM staging WHERE id=? AND member=? AND contest=?',
                     (key, member, cid)).fetchone()
    if not row:
        raise ValueError('上传已结束或已失效，请重新选择文件')
    if op == 'uploadAbort':
        discard(db, key)
        return {'cancelled': True}

    size, received = row
    part, data = p.get('part'), p.get('data')
    if type(part) is not int or not 0 <= part < (size+PART-1)//PART:
        raise ValueError('分块编号无效')
    if not isinstance(data, str) or len(data)>4*((PART+2)//3):
        raise ValueError('分块过大')
    raw = base64.b64decode(data, validate=True)
    if len(raw) != min(size-part*PART, PART):
        raise ValueError('分块长度不正确')
    digest = hashlib.sha256(raw).hexdigest()
    if part*PART < received:
        if db.execute('SELECT sha FROM file_parts WHERE id=? AND part=?', (key, part)).fetchone() == (digest,):
            return {'received': received}  # Same part after a lost HTTP response.
        raise ValueError('重传内容与已接收的分块不一致')
    if part*PART != received:
        raise ValueError('请按顺序上传分块')
    db.execute('INSERT INTO file_parts VALUES(?,?,?,?)', (key, part, raw, digest))
    db.execute('UPDATE staging SET received=?, touched=? WHERE id=?', (received+len(raw), now, key))
    return {'received': received+len(raw)}


def finish(db, key, member, cid, target, section, name, existing):
    row = db.execute("""SELECT size,received FROM staging WHERE id=? AND member=? AND contest=?
                        AND target=? AND section=? AND name=?""",
                     (key, member, cid, target, section, name)).fetchone()
    if not row or row[0] != row[1]:
        raise ValueError('附件尚未完整上传或归属已变更')
    digest = hashlib.sha256()
    length = 0
    for (raw,) in db.execute('SELECT body FROM file_parts WHERE id=? ORDER BY part', (key,)):
        length += len(raw)
        digest.update(raw)
    if length != row[0]:
        raise ValueError('附件分块不完整')
    sha = digest.hexdigest()
    if existing:
        if existing.get('sha256') != sha:
            raise ValueError(f'本模块已有不同内容的同名附件「{name}」，请改名')
        discard(db, key)
        return None
    # The staging row and task JSON commit in one SQLite transaction.
    db.execute('DELETE FROM staging WHERE id=?', (key,))
    return dict(id=key, name=name, section=section, size=length, stored=True,
                readable=False, sha256=sha, partSize=PART)


def download(db, item, part):
    if type(part) is not int or not 0 <= part < MAX_FILE//PART or not item.get('partSize'):
        raise ValueError('附件分块编号无效')
    row = db.execute('SELECT body,sha FROM file_parts WHERE id=? AND part=?',
                     (item['id'],part)).fetchone()
    if not row:
        raise ValueError('附件分块不存在')
    return dict(part=part, data=base64.b64encode(row[0]).decode(), sha256=row[1])
