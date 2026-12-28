"""Optional CTFd list import. Never visits challenge URLs or follows redirects."""
import argparse
import getpass
import http.client
import json
from pathlib import Path
import ssl
import time
from urllib.parse import urlsplit

from relay import Board, BASE, Conflict
from accounts import require_admin


def endpoint(url):
    addr=urlsplit(url)
    if (addr.scheme!='https' or not addr.hostname or addr.username is not None or
        addr.password is not None or addr.query or addr.fragment or addr.path not in ('','/')):
        raise ValueError('请输入赛事平台的 HTTPS 根地址，不含凭据、查询参数或路径')
    return addr.hostname,addr.port or 443


def fetch(url, api_token):
    host,port=endpoint(url)
    headers={'Accept':'application/json','Content-Type':'application/json'}
    if api_token:
        headers['Authorization']='Token '+api_token
    conn=http.client.HTTPSConnection(host,port,context=ssl.create_default_context(),timeout=20)
    try:
        conn.request('GET','/api/v1/challenges',headers=headers)
        r=conn.getresponse()
        if r.status!=200:
            raise ValueError(f'题目列表请求失败，HTTP {r.status}。请检查授权和赛事地址')
        body=r.read(524289)
        if len(body)>524288:
            raise ValueError('题单超过 512 KiB，请改用手工分批导入')
        response=json.loads(body)
        if not isinstance(response,dict) or response.get('success') is not True or not isinstance(response.get('data'),list):
            raise ValueError('未收到 CTFd 题目列表')
        # Retain only display metadata. Ignore links, files, endpoints and submissions.
        rows=[]
        for item in response['data']:
            if not isinstance(item,dict):raise ValueError('题目列表格式有误')
            rows.append({k:item[k] for k in ('name','category','value','description') if k in item})
        return json.dumps(rows,ensure_ascii=False) if rows else None
    finally:
        conn.close()


def sync(board,session,cid,source,apply):
    if not source:return 0,0
    target={'contest':cid}
    for _ in range(3):
        state=board.dispatch(dict(target,op='read'),session)
        if state.get('archived'):raise ValueError('所选比赛已归档')
        draft=board.dispatch(dict(target,op='plan',source=source),session)
        count=len(draft['items'])
        if count and apply:
            try:
                board.dispatch(dict(target,op='import',source=source,rev=state['rev']),session)
            except Conflict:continue
        return count,draft['skipped']
    raise ValueError('比赛数据正在频繁更新，请稍后重试')


def main():
    p=argparse.ArgumentParser(description='Read permitted CTFd list metadata into the local team DB')
    p.add_argument('url',help='Organizer-approved CTFd HTTPS origin')
    p.add_argument('--db',type=Path,default=BASE/'team.sqlite3')
    p.add_argument('--contest',type=int,required=True)
    p.add_argument('--apply',action='store_true',help='Add new titles. Default is preview only.')
    p.add_argument('--interval',type=int,default=0,help='Seconds between list requests (>= 60). Default is one request.')
    args=p.parse_args()
    endpoint(args.url)
    if args.interval and (args.interval<60 or not args.apply):
        p.error('Periodic sync requires --apply and --interval >= 60')
    if not args.db.is_file():p.error('Start a team workspace first')
    board=Board(args.db)
    auth=board.dispatch(dict(op='login',name=input('RelayCTF admin: '),password=getpass.getpass('RelayCTF password: ')))
    session=auth['token']
    try:
        require_admin(auth['user'])
        contest=board.dispatch(dict(op='read',contest=args.contest),session)
        if not contest['contests']:raise ValueError('请先在工作台创建比赛')
        if contest.get('archived'):raise ValueError('比赛已归档')
        print('RelayCTF:',contest['team'],'·',args.url)
        api_token=getpass.getpass('CTFd API token (Enter for a public list): ').strip()
        while True:
            n,skip=sync(board,session,args.contest,fetch(args.url,api_token),args.apply)
            print('已新增' if args.apply else '预览，计划新增',n,'题 · 跳过',skip,'题',flush=True)
            if not args.interval:break
            time.sleep(args.interval)
    finally:
        try:board.dispatch({'op':'logout'},session)
        except ValueError:pass


if __name__=='__main__':
    try:main()
    except KeyboardInterrupt:pass
    except (ValueError,OSError,http.client.HTTPException) as e:raise SystemExit(str(e)) from None
