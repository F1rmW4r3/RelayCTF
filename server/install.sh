#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
export PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin
[[ $EUID == 0 && $# == 1 ]] || { echo '用法 sudo bash install.sh 公网IPv4'; exit 1; }
IP=$(python3 -I -c 'import ipaddress,sys; a=ipaddress.IPv4Address(sys.argv[1]); sys.exit("请填公网 IPv4") if not a.is_global or a.is_multicast or a.is_reserved else print(a)' "$1")
base=/opt/relayctf-ip
cfg=/etc/relayctf-ip
if [[ -e "$cfg/address" ]] && ! grep -Fxq "RELAY_IP=$IP" "$cfg/address"; then
    echo '存在不同 IP 的配置，已停止。请先核对服务器公网 IPv4。'; exit 1
fi
if [[ -n "$(ss -H -ltn '( sport = :80 or sport = :443 )')" ]]; then
    echo 'TCP 80 或 443 已被占用。请先确认已有业务，安装程序不会停止其他服务。若已安装本项目，请运行 sudo relay-ip status。'; exit 1
fi
echo "将准备独立工作台 https://$IP/。请确认这是本机的公网 IPv4，80 端口允许证书验证，443 仅对测试人员开放。"
echo '使用 Let’s Encrypt 公共证书时 IP 会出现在公开证书透明度日志。签发时请在本机阅读并确认服务条款。'
read -r -p '确认安装请输入 yes 并回车：' ok
[[ "$ok" == yes ]] || exit 1
echo 'c56d67fd6e87c2ee598b76abdd4e96cfad1f24cacdea5078d382b1f9d7b5ed2e  vendor/waitress-3.0.2-py3-none-any.whl' | sha256sum -c -
apt-get update
apt-get install -y --no-install-recommends haproxy python3-venv ca-certificates curl openssl iproute2
if ! getent passwd relayctf-ip >/dev/null; then
    useradd --system --no-create-home --home-dir /var/lib/relayctf-ip --shell /usr/sbin/nologin --gid haproxy relayctf-ip
elif [[ "$(id -gn relayctf-ip)" != haproxy ]] || [[ ! -f "$cfg/address" ]]; then
    echo '同名系统账号已存在，请先确认用途。'; exit 1
fi
install -d -m 0700 "$cfg"
printf 'RELAY_IP=%s\n' "$IP" > "$cfg/address"
install -d -m 0755 "$base" "$base/app" "$base/app/ui" "$base/vendor"
install -m 0644 app/*.py "$base/app/"
install -m 0644 app/ui/*.js app/ui/*.css app/ui/*.html "$base/app/ui/"
install -m 0644 vendor/*.whl "$base/vendor/"
install -m 0600 system/haproxy.cfg "$cfg/haproxy.cfg"
install -m 0644 system/*.service system/*.timer /etc/systemd/system/
install -m 0755 relay-ip /usr/local/sbin/relay-ip
systemctl daemon-reload
python3 -m venv "$base/acme"
"$base/acme/bin/python" -m pip install --disable-pip-version-check --timeout 60 --only-binary=:all: 'certbot>=5.4,<6'
"$base/acme/bin/certbot" --version
relay-ip issue
relay-ip start
echo '安装完成。运行 sudo relay-ip code 查看队长初始化码。'
