"""A single team per database. Only hashes of bearer tokens and invites are stored."""
import hashlib
import secrets
import sqlite3
import threading
import time
import unicodedata

ADMIN, MEMBER, GUEST = '队长', '队员', '访客'
ROLES = (ADMIN, MEMBER, GUEST)
TTL = 12 * 3600
ROUNDS = 600000


class Denied(ValueError):
    status = 403


class LoginRequired(Denied):
    status = 401


class Throttled(Denied):
    status = 429


def digest(s):
    if not isinstance(s, str) or len(s) > 128:
        raise ValueError('凭证格式无效')
    return hashlib.sha256(s.encode()).hexdigest()


def username(value):
    if not isinstance(value, str):
        raise ValueError('请输入用户名')
    name = unicodedata.normalize('NFKC', value.strip())
    if not 1 <= len(name) <= 24 or not all(c.isalnum() or c in '_-.' for c in name):
        raise ValueError('用户名限 1 至 24 个汉字、字母、数字或 _ - .')
    if name in ('本地助手', '系统', '我', '待认领'):
        raise ValueError('请换一个用户名')
    return name


def password_hash(password, salt, rounds=ROUNDS):
    if not isinstance(password, str) or not 8 <= len(password) <= 128 or not password.strip():
        raise ValueError('密码需为 8 至 128 个字符')
    return hashlib.pbkdf2_hmac('sha256', password.encode(), salt, rounds)


def setup(db):
    db.executescript("""
        CREATE TABLE IF NOT EXISTS users(
            uid TEXT PRIMARY KEY, name TEXT UNIQUE, folded TEXT UNIQUE, role TEXT,
            salt BLOB, secret BLOB, rounds INTEGER, disabled INTEGER DEFAULT 0);
        CREATE TABLE IF NOT EXISTS sessions(
            hash TEXT PRIMARY KEY, uid TEXT, expires INTEGER);
        CREATE TABLE IF NOT EXISTS invites(
            hash TEXT PRIMARY KEY, role TEXT, expires INTEGER, creator TEXT);
    """)


def identity(db, token):
    row = db.execute("""SELECT u.uid,u.name,u.role FROM users u JOIN sessions s ON u.uid=s.uid
                     WHERE s.hash=? AND s.expires>? AND u.disabled=0""",
                     (digest(token), int(time.time()))).fetchone()
    if not row:
        raise LoginRequired('请登录团队账号')
    return dict(zip(('uid','name','role'), row))


def roster(db):
    return [dict(name=name, role=role, disabled=bool(disabled))
            for name,role,disabled in db.execute('SELECT name,role,disabled FROM users ORDER BY rowid')]


def require_admin(user):
    if user['role'] != ADMIN:
        raise Denied('此操作需要队长权限')


class Access:
    def __init__(self):
        self.bootstrap = secrets.token_urlsafe(16)
        self.lock = threading.Lock()
        self.attempts = {}
        self.slots = threading.BoundedSemaphore(4)

    def authenticate(self, db, p, peer):
        now = int(time.time())
        with self.lock:
            for addr, (end, count) in list(self.attempts.items()):
                if end <= now:
                    del self.attempts[addr]
            end, count = self.attempts.get(peer, (now+60, 0))
            if count >= 10:
                raise Throttled('登录尝试过多，请稍后重试')
            self.attempts[peer] = end, count+1
        if not self.slots.acquire(timeout=1):
            raise Throttled('请稍后重试')
        try:
            name = username(p.get('name'))
            salt = secrets.token_bytes(16)
            op = p['op']
            if op == 'login':
                row = db.execute('SELECT uid,salt,secret,rounds,disabled FROM users WHERE folded=?',
                                 (name.casefold(),)).fetchone()
                candidate = password_hash(p.get('password'), row[1] if row else salt, row[3] if row else ROUNDS)
                if not row or not secrets.compare_digest(candidate, row[2]) or row[4]:
                    raise Denied('用户名或密码错误，或账号已停用')
                uid = row[0]
            else:
                code = digest(p.get('code',''))
                if op == 'bootstrap' and not secrets.compare_digest(code,digest(self.bootstrap)):
                    raise Denied('请核对服务端启动窗口中的初始化码')
                secret = password_hash(p.get('password'), salt)
                db.execute('BEGIN IMMEDIATE')
                n = db.execute('SELECT COUNT(*) FROM users').fetchone()[0]
                if n >= 60:
                    raise ValueError('每队最多 60 个账号')
                if op == 'bootstrap':
                    if n:
                        raise Denied('队长账号已创建，请登录')
                    role = ADMIN
                else:
                    invite = db.execute('SELECT role FROM invites WHERE hash=? AND expires>?',
                                        (code,int(time.time()))).fetchone()
                    if not invite:
                        raise Denied('邀请码无效、已使用或已过期')
                    role = invite[0]
                    db.execute('DELETE FROM invites WHERE hash=?',(code,))
                uid = secrets.token_hex(16)
                try:
                    db.execute('INSERT INTO users(uid,name,folded,role,salt,secret,rounds) VALUES(?,?,?,?,?,?,?)',
                               (uid, name, name.casefold(), role, salt, secret, ROUNDS))
                except sqlite3.IntegrityError:
                    raise ValueError('该用户名已被使用') from None
                db.execute('UPDATE meta SET rev=rev+1')
            token = secrets.token_urlsafe(32)
            db.execute('DELETE FROM sessions WHERE expires<=?',(now,))
            db.execute('INSERT INTO sessions VALUES (?,?,?)',(digest(token),uid,now+TTL))
            result = {'user':identity(db,token),'token':token}
            with self.lock:
                self.attempts.pop(peer,None)
            return result
        finally:
            self.slots.release()


def account_action(db, user, token, p):
    op = p['op']
    if op == 'logout':
        db.execute('DELETE FROM sessions WHERE hash=?',(digest(token),))
        return {'ok':True}
    if op == 'password':
        salt, expected, rounds = db.execute('SELECT salt,secret,rounds FROM users WHERE uid=?',
                                             (user['uid'],)).fetchone()
        if not secrets.compare_digest(password_hash(p.get('old'),salt,rounds),expected):
            raise Denied('原密码错误')
        salt = secrets.token_bytes(16)
        db.execute('UPDATE users SET secret=?,salt=?,rounds=? WHERE uid=?',
                   (password_hash(p.get('password'),salt),salt,ROUNDS,user['uid']))
        db.execute('DELETE FROM sessions WHERE uid=? AND hash<>?',(user['uid'],digest(token)))
        return {'ok':True}
    require_admin(user)
    if op == 'invite':
        role = p.get('role')
        if role not in (MEMBER,GUEST):
            raise ValueError('请指定队员或访客')
        code = secrets.token_urlsafe(16)
        db.execute('DELETE FROM invites WHERE expires<=?',(int(time.time()),))
        db.execute('INSERT INTO invites VALUES(?,?,?,?)',
                   (digest(code),role,int(time.time())+86400,user['uid']))
        return {'code':code}
    if op == 'revokeInvites':
        db.execute('DELETE FROM invites')
        return {'ok':True}
    name = username(p.get('name'))
    row = db.execute('SELECT uid,role,disabled FROM users WHERE name=?',(name,)).fetchone()
    if not row or row[0] == user['uid'] or row[1] == ADMIN:
        raise Denied('无法修改此账号')
    role = p.get('role')
    if role not in (MEMBER,GUEST) or type(p.get('disabled')) is not bool:
        raise ValueError('请选择队员或访客，并指定账号状态')
    db.execute('UPDATE users SET role=?,disabled=? WHERE uid=?',(role,p['disabled'],row[0]))
    db.execute('DELETE FROM sessions WHERE uid=?',(row[0],))
    db.execute('UPDATE meta SET rev=rev+1')
    return {'ok':True}
