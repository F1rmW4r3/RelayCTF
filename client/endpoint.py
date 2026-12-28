"""Allow HTTPS domain names and legacy private IPv4 teams; no paths or credentials."""
import ipaddress
import re
from urllib.parse import urlsplit

DOMAIN = re.compile(r'(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}')

def endpoint(address):
    try:
        url=urlsplit(address)
        name=url.hostname or ''
        port=url.port
        if (url.scheme!='https' or url.username is not None or url.password is not None or
            url.query or url.fragment or url.path not in ('','/') or not name or
            url.netloc.lower()!=name+(':'+str(port) if port is not None else '') or
            any(c.isspace() for c in address)):
            raise ValueError
        if DOMAIN.fullmatch(name):
            if port not in (None,443):raise ValueError
            return name,443,True
        ip=ipaddress.IPv4Address(name)
        if ip.is_global and not ip.is_multicast and not ip.is_reserved and port in (None,443):
            return str(ip),443,True
        if port==0 or not any(ip in ipaddress.ip_network(n) for n in ('10.0.0.0/8','192.168.0.0/16','172.16.0.0/12')):
            raise ValueError
        return str(ip),port or 443,False
    except ValueError:
        raise ValueError('请输入队长提供的完整 HTTPS 公网 IPv4 地址或域名，或原有的内网 HTTPS 地址和端口。') from None
