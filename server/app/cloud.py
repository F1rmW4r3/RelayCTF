"""Public team API only. Run behind the bundled HTTPS proxy on a private network."""
import contextlib
import ipaddress
import json
import os
from pathlib import Path
import sqlite3
import threading
from http import HTTPStatus

import accounts
from relay import Board, Conflict, VERSION

MAX = 23 * 1024 * 1024
UI = Path(__file__).resolve().parent / 'ui'
MIME = {'.css':'text/css', '.js':'text/javascript', '.html':'text/html'}
POLICY = ("default-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; "
          "form-action 'self'; img-src 'self' data:; connect-src 'self'")

def public_ipv4(value):
    parsed = ipaddress.IPv4Address(value)
    if not parsed.is_global or parsed.is_multicast or parsed.is_reserved:
        raise ValueError('请输入控制台显示的公网 IPv4，不含协议或端口')
    return str(parsed)


def send(start, code, data, mime='application/json'):
    if not isinstance(data,bytes):
        data = json.dumps(data,ensure_ascii=False,allow_nan=False).encode()
    start(f'{code} {HTTPStatus(code).phrase}', [
        ('Content-Type', mime+'; charset=utf-8'), ('Content-Length',str(len(data))),
        ('Cache-Control','no-store'), ('X-Content-Type-Options','nosniff'),
        ('Referrer-Policy','no-referrer'), ('Content-Security-Policy',POLICY),
        ('X-Frame-Options','DENY')])
    return [data]


class TeamSite:
    def __init__(self,address,data,run):
        self.domain = public_ipv4(address)
        self.static = {}
        for f in UI.iterdir():
            if not f.is_file() or f.suffix not in MIME or f.name.startswith('.'):
                continue
            url = '/' if f.name == 'index.html' else '/'+f.name
            self.static[url] = (f.read_bytes(),MIME[f.suffix])
        self.board = Board(Path(data)/'team.sqlite3')
        self.board.live.limit = threading.BoundedSemaphore(24)
        self.big = threading.BoundedSemaphore(2)
        self.code = Path(run)/'initial-code'
        self.code.unlink(missing_ok=True)
        if self.board.dispatch({'op':'info'})['first']:
            with self.code.open('x') as f:
                if os.name=='posix':os.fchmod(f.fileno(),0o600)
                f.write(self.board.access.bootstrap+'\n')

    def __call__(self,e,start):
        host=e.get('HTTP_HOST','').lower()
        if host not in (self.domain,self.domain+':443'):
            return send(start,403,{'error':'请使用控制台所示的测试 IP'})
        path=e.get('PATH_INFO','')
        if e['REQUEST_METHOD']=='GET' and path in self.static:
            return send(start,200,*self.static[path])
        if path!='/api' or e['REQUEST_METHOD']!='POST':
            return send(start,404,{'error':'未找到'})
        if ('HTTP_ORIGIN' in e and e['HTTP_ORIGIN']!='https://'+self.domain) or e.get('CONTENT_TYPE','').split(';')[0].strip().lower()!='application/json':
            return send(start,403,{'error':'不支持的来源或请求类型'})
        token=e.get('HTTP_X_RELAY_SESSION','')
        if len(token)>128 or not token.isascii():
            return send(start,400,{'error':'会话格式错误'})
        try:
            # HAProxy replaces this header with the directly connected client IP.
            peer=str(ipaddress.ip_address(e.get('HTTP_X_RELAY_PEER','')))
            length=int(e.get('CONTENT_LENGTH') or '0')
            if not 1<=length<=MAX:
                return send(start,413,{'error':'请缩小上传内容或使用分批导入'})
            with contextlib.ExitStack() as stack:
                if length>1024*1024:
                    if not self.big.acquire(blocking=False):
                        return send(start,429,{'error':'正在处理较大的上传，请稍后重试'})
                    stack.callback(self.big.release)
                    self.board.dispatch({'op':'identity'},token,peer)
                obj=json.loads(e['wsgi.input'].read(length))
                if not isinstance(obj,dict) or not isinstance(obj.get('op'),str):
                    return send(start,400,{'error':'请求格式错误'})
                op=obj['op']
                if not token and op not in ('info','login','bootstrap','register'):
                    return send(start,401,{'error':'请先登录'})
                if op in ('login','bootstrap','register') and length>8192:
                    return send(start,400,{'error':'账号请求过长'})
                result=self.board.dispatch(obj,token,peer)
                if op=='info':
                    result.update(local=False,joined=False,version=VERSION)
                if op=='bootstrap':
                    self.code.unlink(missing_ok=True)
                return send(start,200,result)
        except accounts.Denied as exc:
            return send(start,exc.status,{'error':str(exc)})
        except Conflict as exc:
            return send(start,409,{'error':str(exc)})
        except (UnicodeError,json.JSONDecodeError,RecursionError,TypeError,KeyError,OverflowError):
            return send(start,400,{'error':'请求格式错误'})
        except ValueError as exc:
            return send(start,400,{'error':str(exc)[:150]})
        except (sqlite3.Error,OSError):
            return send(start,503,{'error':'暂时无法读写团队数据，请检查服务器存储'})
        except Exception:
            return send(start,500,{'error':'服务器未能处理此次请求'})


if __name__=='__main__':
    from waitress import serve
    os.umask(0o077)
    site=TeamSite(os.environ['RELAY_IP'],'/var/lib/relayctf-ip','/run/relayctf-ip')
    serve(site,unix_socket='/run/relayctf-ip/board.sock',unix_socket_perms='660',threads=32,connection_limit=100,
          channel_timeout=55,max_request_body_size=MAX+1,max_request_header_size=16384,
          expose_tracebacks=False)
