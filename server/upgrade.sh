#!/usr/bin/env bash
# Upgrade the IP deployment in place. Certificates, firewall, systemd units and DB path stay unchanged.
set -Eeuo pipefail
cd "$(dirname "$0")"
export PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin
umask 077
base=/opt/relayctf-ip
cfg=/etc/relayctf-ip
tool=/usr/local/sbin/relay-ip
db=/var/lib/relayctf-ip/team.sqlite3
service=relayctf-ip.service
fail() { echo "$*" >&2; exit 1; }
[[ $EUID == 0 ]] || fail '请使用 sudo bash upgrade.sh'
[[ -s "$cfg/address" && -s "$db" && -x "$tool" && -f "$base/app/cloud.py" ]] ||
    fail '没有找到已初始化的 RelayCTF IP 版。已停止，未创建空数据库。'
exec 9>"$base/.upgrade.lock"
flock -n 9 || fail '已有升级任务正在执行。'
if grep -Fqx "VERSION = '0.13.0'" "$base/app/relay_version.py"; then
    echo '当前已是 v0.13.0，正在检查服务。'
    "$tool" check
    exit
fi
grep -Fqx -e "VERSION = '0.11.0'" -e "VERSION = '0.12.0'" "$base/app/relay_version.py" || fail '当前版本不匹配，请先核对安装版本。'
grep -Fqx "VERSION = '0.13.0'" app/relay_version.py || fail '升级包版本异常。'
[[ -f app/management.py && -f app/ui/management.js && -f app/ui/management.css && -f app/transfers.py && -f app/ui/materials.js && -f app/ui/index.html ]] || fail '升级文件不完整。'
systemctl is-active --quiet "$service" && systemctl is-active --quiet relayctf-ip-web.service ||
    fail '原工作台服务未运行，请先执行 sudo relay-ip status。'
"$tool" check
python3 -I -B - "$db" "$base" <<'PY'
from pathlib import Path
import sys, sqlite3, shutil
db,base = map(Path,sys.argv[1:])
with sqlite3.connect(db.as_uri()+'?mode=ro',uri=True) as con:
    if not con.execute('SELECT 1 FROM users LIMIT 1').fetchone():
        sys.exit('没有找到既有账号，已停止。请先核对数据库路径。')
    print('已有账号 %d 个，比赛 %d 场。' % (con.execute('SELECT count(*) FROM users').fetchone()[0],
                                    con.execute('SELECT count(*) FROM contests').fetchone()[0]))
size = db.stat().st_size
for path in (db.parent,Path('/var/backups')):
    if shutil.disk_usage(path if path.exists() else path.parent).free < 2*size + 256*1024**2:
        sys.exit('空间不足，备份需临时保留约两倍数据库大小和 256 MiB 余量。')
sys.path.insert(0, str(Path('app').resolve()))
import cloud
assert cloud.VERSION=='0.13.0'
PY
bash -n ./relay-ip
stage=$(mktemp -d "$base/.new-XXXXXXXX")
install -d -m 0755 "$stage/ui"
install -m 0644 app/*.py "$stage/"
install -m 0644 app/ui/*.js app/ui/*.css app/ui/*.html "$stage/ui/"
chmod 0755 "$stage"
save=$(mktemp -d "$base/previous-$(date -u +%Y%m%dT%H%M%S)-XXXXXXXX")
cp -p "$tool" "$save/relay-ip"
echo "原程序将保留在 $save"
recover() {
    local code=$?
    trap - EXIT INT TERM HUP
    set +e
    echo '升级未完成，正在恢复原程序。数据库保留。' >&2
    if [[ -d "$save/app" ]]; then
        systemctl stop "$service"
        if [[ -d "$base/app" ]]; then mv -T "$base/app" "$save/failed-app" || exit 1; fi
        mv -T "$save/app" "$base/app" || exit 1
        install -m 0755 "$save/relay-ip" "$tool"
    fi
    systemctl start "$service"
    "$tool" check || echo '请检查 sudo relay-ip status' >&2
    exit "$code"
}
trap recover EXIT
trap 'exit 1' INT TERM HUP
echo '短暂停止工作台写入，正在备份数据库和附件…'
systemctl stop "$service"
"$tool" backup
mv -T "$base/app" "$save/app"
mv -T "$stage" "$base/app"
install -m 0755 relay-ip "$tool"
systemctl start "$service"
"$tool" check
[[ ! -e /run/relayctf-ip/initial-code ]] || fail '未能识别旧账号，已停止升级。'
trap - EXIT INT TERM HUP
echo '升级完成 · RelayCTF v0.13.0。请在原网址按 Ctrl+F5 刷新，使用原账号。'
