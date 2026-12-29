"""Select attributed, bounded evidence from the one task chosen by the user."""
import re

KINDS=('笔记','待核实','已确认')
NUMBERS={'一':1,'两':2,'二':2,'三':3,'四':4,'五':5,'六':6,'七':7,'八':8,'九':9,'十':10}


def record(num,item,limit=4000,keyword=''):
    text=item['body']
    index=text.casefold().find(keyword.casefold()) if keyword else 0
    start=max(0,min(index-limit//3,len(text)-limit))
    body=text[start:start+limit]
    row={'编号':num,'作者':item['by'],'时间':item['time'],'记录':body}
    if item.get('kind'):row['标记']=item['kind']
    if len(body)<len(text):row['范围']=f'第 {start+1} 至 {start+len(body)} 字，共 {len(text)} 字'
    return row


def search(rows,author='',keyword='',kind='',page=1,limit=8,chars=4000,before=None,numbers=None):
    if type(page)!=int or page<1 or type(limit)!=int or not 1<=limit<=10:
        raise ValueError('页码或每页数量无效。')
    if not all(isinstance(v,str) for v in (author,keyword,kind)) or (kind and kind not in KINDS):
        raise ValueError('请检查作者、关键词和笔记标记。')
    needle=keyword.strip().casefold()
    if numbers is None:numbers=[r.get('seq',i) for i,r in enumerate(rows,1)]
    ceiling=max(numbers,default=0)
    last=ceiling if before is None else before
    if type(last)!=int or not 0<=last<=ceiling:
        raise ValueError('记录范围已变化，请从第一页重新查询。')
    hits=[(i,r) for i,r in zip(numbers,rows)
          if i<=last and (not author or r['by'].casefold()==author.strip().casefold())
          and (not kind or r.get('kind')==kind)
          and (not needle or needle in r['body'].casefold())]
    end=max(0,len(hits)-(page-1)*limit)
    subset=hits[max(0,end-limit):end]
    return {'命中':len(hits),'页码':page,'还有更早记录':end>limit,'截至编号':last,
            '记录':[record(i,r,chars,needle) for i,r in subset]}


def note_index(t):
    return {n.get('seq',i):n for i,n in enumerate(t['notes'],1)}


def parse_request(t,body):
    # Explicit references are deterministic. Chinese shortcuts support common handoff
    # questions. No keyword ever grants access to another task or to a binary file.
    roster={r['by'] for r in t['notes']+t['events']}
    roster.update(t.get('owners',[]))
    authors=re.findall(r'@队友\[([^\]\r\n]{1,24})\]',body)
    for tail in re.split(r'@队友(?!\[)',body)[1:]:
        author=next((n for n in sorted(roster,key=len,reverse=True) if tail.startswith(n)),None)
        if not author:raise ValueError('找不到指定队友，请用「@ 引用」选择当前题目的成员。')
        authors.append(author)
    if not authors:
        for n in sorted(roster,key=len,reverse=True):
            if re.search(r'(?:(?:只看|看看|查看|仅看|根据|来自|筛选|汇总|整理|队友)|^|[\s，、])'+
                         re.escape(n)+r'(?:的|写的|最近|最新|发布|记录|提交|标记)',body):
                authors.append(n)
    if len(set(authors))>1:
        raise ValueError('一次可按一位队友筛选，也可直接引用多人的具体笔记。')
    author=authors[0] if authors else ''
    tagged=re.search(r'@关键词\[([^\]\n]{1,64})\]|(?:包含|含有|关键词(?:是|为)?|关于)\s*[「“"]([^」”"\n]{1,64})[」”"]',body)
    keyword=(tagged[1] or tagged[2]).strip() if tagged else ''
    kinds=[k for k in KINDS[1:] if k in body]
    kind=kinds[0] if len(kinds)==1 and re.search(r'(?:只看|仅看|筛选|标记为|@)'+kinds[0]+r'|'+kinds[0]+r'的?(?:共享)?(?:笔记|记录)',body) else ''
    count=re.search(r'(?:最近|最新|最后)\s*(\d{1,2}|[一二两三四五六七八九十])\s*条',body)
    limit=8 if not count else NUMBERS.get(count[1],int(count[1]) if count[1].isdecimal() else 8)
    if not 1<=limit<=10:raise ValueError('每次提取 1 至 10 条记录，更多内容可在引用面板里查找。')
    ids=list(dict.fromkeys(int(x) for x in re.findall(r'@笔记[#＃](\d{1,8})',body)))
    if len(ids)>5:raise ValueError('一次最多精确引用 5 条完整笔记。')
    indexed=note_index(t)
    if any(i not in indexed for i in ids):raise ValueError('笔记编号不存在，请重新选择。')
    return author,keyword,kind,limit,ids


def packet(t,body,options,history):
    author,keyword,kind,limit,ids=parse_request(t,body)
    result={'整理要求':body,'共享笔记':[],'近期对话':[]}
    filters=[]
    if author:filters.append('作者 '+author)
    if keyword:filters.append('关键词 '+keyword)
    if kind:filters.append('标记 '+kind)
    events=bool(re.search(r'@(?:活动|进度)|活动记录|分工变更|谁加入|谁认领|协作动态',body))
    if re.search(r'(?:不要|不带|别|无需|排除|忽略)(?:附上|带上|查看|参考|使用|看)?活动',body):events=False
    only_events=events and not re.search('笔记|共享记录|@关键词',body)
    no_notes=bool(re.search(r'(?:不要|不带|别|无需|排除|忽略)(?:附上|带上|查看|参考|使用|看)?(?:共享)?笔记',body))
    if no_notes and ids:raise ValueError('问题同时引用并排除了笔记，请核对后重试。')
    if ids:
        indexed=note_index(t)
        result['共享笔记']=[record(i,indexed[i]) for i in ids]
        filters=['按编号引用']
    elif not no_notes and ('@共享笔记' in body or '@关键词[' in body or '@队友' in body or
                           options.get('notes') is True) and not only_events:
        group=search(t['notes'],author,keyword,kind,limit=limit,chars=1200)
        result['共享笔记']=group['记录']
        filters.append(f"笔记命中 {group['命中']} 条，附上 {len(group['记录'])} 条")
    if events:
        group=search(t['events'],author,keyword,limit=limit,chars=1200)
        result['活动记录']=group['记录']
        filters.append(f"活动命中 {group['命中']} 条，附上 {len(group['记录'])} 条")
    if filters:result['筛选说明']=' · '.join(filters)
    if options.get('statement') is True or '@题面' in body:
        result['题面']=t['desc']
    if '@附件' in body and not options.get('attachment'):
        raise ValueError('请先在题目中选择一个可读文本附件，并勾选该文件。')
    if options.get('context',True) is True:
        relevant=[m for m in history if m['kind'] in ('user','bot')]
        result['近期对话']=[{'作者':m['by'],'文字':m['body'][:600]} for m in relevant[-4:]]
    return result
