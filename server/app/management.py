"""Team handoff, recoverable deletion, and captain-only audit views."""
import json
import shutil
import time

import accounts
import batches
import transfers
from relay_version import VERSION

STAGES = ('待整理', '整理中', '待复核', '需修改', '已收录')
REMOVALS = ('deleteTask', 'deleteFile', 'deleteNote')


def setup(db):
    db.executescript("""
        CREATE TABLE IF NOT EXISTS audit_log(
            id INTEGER PRIMARY KEY, at TEXT NOT NULL, actor TEXT NOT NULL,
            cid INTEGER, action TEXT NOT NULL, label TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS recycle(
            id INTEGER PRIMARY KEY REFERENCES audit_log(id), tid TEXT NOT NULL,
            kind TEXT NOT NULL, pos INTEGER NOT NULL, payload TEXT NOT NULL);
    """)


def record(db, at, who, cid, action, label):
    # Construct public labels explicitly. Never store the request or a note body here.
    return db.execute('INSERT INTO audit_log(at,actor,cid,action,label) VALUES(?,?,?,?,?)',
                      (at, who, cid, action, label)).lastrowid


def account_record(db, at, who, p):
    if p['op'] == 'member':
        record(db, at, who, None, '成员设置', p['name'].strip()+' · '+p['role']+
               (' · 停用' if p['disabled'] else ' · 启用'))
    elif p['op'] == 'invite':
        record(db, at, who, None, '生成邀请', p['role'])
    elif p['op'] == 'revokeInvites':
        record(db, at, who, None, '撤销邀请', '全部未使用的邀请码')


def overview(db, p, contests, path):
    page = p.get('page', 1)
    view = p.get('view', 'audit')
    if type(page) is not int or not 1 <= page <= 1000000 or view not in ('audit', 'trash'):
        raise ValueError('无效的记录范围')
    query = 'SELECT a.id,a.at,a.actor,a.cid,a.action,a.label FROM audit_log a'
    if view == 'trash':
        query += ' JOIN recycle r ON r.id=a.id'
    rows = db.execute(query+' ORDER BY a.id DESC LIMIT 21 OFFSET ?', ((page-1)*20,)).fetchall()
    roster = accounts.roster(db)
    usage = shutil.disk_usage(path)
    return dict(
        version=VERSION, contests=contests, people=sum(not u['disabled'] for u in roster),
        disabled=sum(u['disabled'] for u in roster),
        invites=db.execute('SELECT count(*) FROM invites WHERE expires>?', (int(time.time()),)).fetchone()[0],
        trash=db.execute('SELECT count(*) FROM recycle').fetchone()[0],
        staged=db.execute('SELECT coalesce(sum(received),0) FROM staging').fetchone()[0],
        size=db.execute('PRAGMA page_count').fetchone()[0]*db.execute('PRAGMA page_size').fetchone()[0],
        free=usage.free, total=usage.total, more=len(rows)>20,
        rows=[dict(zip(('id','at','actor','cid','action','label'), row)) for row in rows[:20]])


def number_notes(t):
    # Old workspaces used list positions. Keep all numbers stable across removal and restore.
    last = t.get('lastNote', 0)
    for index, note in enumerate(t['notes'], 1):
        last = max(last, note.setdefault('seq', index))
    if last:
        t['lastNote'] = last


def add_note(t, note, log):
    t['lastNote'] = t.get('lastNote', 0)+1
    t['notes'].append(dict(note, seq=t['lastNote']))
    t['events'].append(log(note['by'], '添加了'+note['kind']+'记录'))


def handoff(t, data, who, people, log):
    if not isinstance(data, dict):
        raise ValueError('请核对交接信息')
    editor, checker = data.get('editor', ''), data.get('checker', '')
    stage = data.get('stage', '待整理')
    if stage not in STAGES:
        raise ValueError('请核对交接阶段')
    if any(v != '' and v not in people for v in (editor, checker)):
        raise ValueError('请选择在队成员')
    if editor and editor == checker:
        raise ValueError('整理人和复核人请选不同队员')
    value = dict(editor=editor, checker=checker, stage=stage)
    label = f'WP {stage} · 整理 {editor or "待定"} · 复核 {checker or "待定"}'
    if stage == '已收录':
        previous = t.get('handoff', {})
        if (not editor or checker != who or previous.get('checker') != who
                or previous.get('editor') != editor):
            raise accounts.Denied('请先指定整理人，再由指定复核人确认收录')
        final = next((f for f in transfers.group(t, 'review') if f['id']==data.get('final')), None)
        if not final or not final.get('stored') or not final['name'].lower().endswith(
                ('.zip','.7z','.rar','.tar','.tar.gz','.tgz','.tar.xz','.tar.zst','.tar.bz2')):
            raise ValueError('请先在复核附件上传终版压缩包，并选择该文件')
        value['final'] = final['id']
        label += ' · '+final['name']
    if t.get('handoff') == value:
        return False
    t['handoff'] = value
    t['events'].append(log(who, label))
    return True


def detach_final(t, item, who, log):
    flow = t.get('handoff', {})
    if flow.get('final') == item['id']:
        del flow['final']
        flow['stage'] = '待复核'
        t['events'].append(log(who, '终版包已移出复核区，需重新确认收录'))


def remove(db, b, t, p, cid, who, log, at):
    op = p['op']
    kind, label = '题目', t['category']+' · '+t['title']
    if op == 'deleteTask':
        pos = b['tasks'].index(t)
        payload = b['tasks'].pop(pos)
    elif op == 'deleteFile':
        kind = '附件'
        item = next((f for f in t['files'] if f['id']==p.get('file')), None)
        if not item:
            raise ValueError('该附件已不存在')
        pos = t['files'].index(item)
        payload = t['files'].pop(pos)
        detail = transfers.SECTIONS[item['section']]+' · '+item['name']
        detach_final(t, item, who, log)
        # New automatic previews are keyed to their source. Never remove user conversations.
        t['chat'][:] = [c for c in t['chat'] if c.get('sourceFile') != item['id']]
    else:
        kind = '笔记'
        seq = p.get('seq')
        note = next((n for n in t['notes'] if n['seq']==seq), None)
        if type(seq) is not int or not note:
            raise ValueError('该笔记已不存在')
        if note['by'] != who:
            raise accounts.Denied('只能删除自己的笔记')
        pos = t['notes'].index(note)
        payload = t['notes'].pop(pos)
        detail = '笔记 #'+str(seq)
    if op != 'deleteTask':
        label += ' / '+detail
        t['events'].append(log(who, '删除了'+detail))
        t['version'] += 1
    key = record(db, at, who, cid, '删除'+kind, label)
    # Keep the original blobs in place. All download paths require an active file reference.
    db.execute('INSERT INTO recycle VALUES(?,?,?,?,?)',
               (key, t['id'], kind, pos, json.dumps(payload, ensure_ascii=False)))


def restore(db, b, p, cid, who, log, at):
    key = p.get('entry')
    if type(key) is not int or not 0 < key < 2**63:
        raise ValueError('回收站编号无效')
    row = db.execute("""SELECT r.tid,r.kind,r.pos,r.payload,a.label FROM recycle r
                      JOIN audit_log a ON r.id=a.id WHERE r.id=? AND a.cid=?""", (key,cid)).fetchone()
    if not row:
        raise ValueError('此比赛中没有该记录，可能已经恢复')
    tid, kind, pos, raw, label = row
    item = json.loads(raw)
    t = next((s for s in b['tasks'] if s['id']==tid), None)
    detail = kind
    if kind == '题目':
        if len(b['tasks']) >= 200:
            raise ValueError('工作区已达 200 题')
        name = batches.identity(item['category'], item['title'])
        if t or any(batches.identity(s['category'], s['title'])==name for s in b['tasks']):
            raise ValueError('已有同分类同名题目，请先核对并改名')
        t = item
        b['tasks'].insert(pos, t)
    elif not t:
        raise ValueError('请先恢复所属题目')
    elif kind == '附件':
        group = transfers.group(t, item['section'])
        if len(group)>=10 or any(f['name']==item['name'] for f in group):
            raise ValueError('原模块已满或有同名文件，请先移动冲突附件')
        t['files'].insert(pos, item)
        batches.pending_files(t, {})
        detail += ' · '+item['name']
    else:
        t['notes'].append(item)
        t['notes'].sort(key=lambda n:n['seq'])
        detail += ' #'+str(item['seq'])
    t['version'] += 1
    t['events'].append(log(who, '恢复了'+detail))
    record(db, at, who, cid, '恢复'+kind, label)
    db.execute('DELETE FROM recycle WHERE id=?', (key,))
