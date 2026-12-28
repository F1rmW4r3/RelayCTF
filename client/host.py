"""LAN team launcher. Generate a dedicated TLS certificate if needed."""
import argparse
import hashlib
import ipaddress
import os
from pathlib import Path
import shutil
import ssl
import subprocess
import sys
import tempfile
import relay


def openssl():
    binary = shutil.which('openssl')
    if binary:
        return binary
    if os.name=='nt':
        for root in ('ProgramFiles','ProgramW6432','LOCALAPPDATA'):
            folder=os.environ.get(root)
            if folder:
                for suffix in ('Git/usr/bin/openssl.exe','Programs/Git/usr/bin/openssl.exe'):
                    p=Path(folder)/suffix
                    if p.is_file():
                        return str(p)
    raise ValueError('需要 OpenSSL 1.1.1+。Windows 可安装 Git for Windows。已有证书也可直接用 relay.py --cert 和 --key 启动。')


def certificate(ip, folder):
    ip=ipaddress.IPv4Address(ip)
    if not any(ip in ipaddress.ip_network(cidr) for cidr in ('192.168.0.0/16','10.0.0.0/8','172.16.0.0/12')):
        raise ValueError('请提供本机局域网 IPv4 地址')
    folder.mkdir(mode=0o700,parents=True,exist_ok=True)
    cert=folder/f'{ip}-cert.pem'
    key=folder/f'{ip}-key.pem'
    if not cert.exists() and not key.exists():
        with tempfile.TemporaryDirectory(dir=folder) as tmp:
            pem,private=Path(tmp)/'cert.pem',Path(tmp)/'key.pem'
            subprocess.run([openssl(),'req','-x509','-sha256','-nodes','-newkey','rsa:3072',
                            '-subj','/CN=RelayCTF','-addext',f'subjectAltName=IP:{ip}',
                            '-addext','basicConstraints=critical,CA:FALSE',
                            '-addext','extendedKeyUsage=serverAuth',
                            '-days','180','-keyout',str(private),'-out',str(pem)],
                           capture_output=True,check=True)
            private.chmod(0o600)
            private.replace(key)
            pem.replace(cert)
    if not cert.is_file() or not key.is_file():
        raise ValueError('证书或私钥缺失。请备份现有文件并检查证书目录')
    der=ssl.PEM_cert_to_DER_cert(cert.read_text(encoding='ascii'))
    print('Share only this public certificate:',cert)
    print('SHA-256:',hashlib.sha256(der).hexdigest())
    return cert,key


def main():
    p=argparse.ArgumentParser(description='RelayCTF private HTTPS host')
    p.add_argument('--bind')
    p.add_argument('--port',type=int,default=8765)
    p.add_argument('--db',default=str(relay.BASE/'team.sqlite3'))
    a=p.parse_args()
    ip=a.bind or input('Private IPv4 of this PC: ').strip()
    cert,key=certificate(ip,relay.BASE/'.relay-local'/'tls')
    sys.argv=[sys.argv[0],'--team','--bind',ip,'--port',str(a.port),
              '--cert',str(cert),'--key',str(key),'--db',a.db,'--no-browser']
    relay.main()


if __name__=='__main__':
    try:main()
    except subprocess.CalledProcessError:raise SystemExit('OpenSSL 无法签发证书，请检查版本和目录权限。') from None
    except (ValueError,OSError) as e:raise SystemExit(str(e)) from None
