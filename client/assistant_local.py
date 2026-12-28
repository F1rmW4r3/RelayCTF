"""Offline data summaries and retrieval. Never run attachments or submit answers."""
import csv
import io
import math
import re
from decimal import Decimal
from collections import Counter
from ownership import label

def parse_table(text):
    rows = [row for row in csv.reader(io.StringIO(text.lstrip('\ufeff')),strict=True) if row]
    if not rows:
        raise ValueError('表格为空')
    head, data = rows[0],rows[1:]
    if len(head)>80 or len(data)>5000:
        raise ValueError('表格超过 80 列或 5000 行')
    if any(len(r)!=len(head) for r in data):
        raise ValueError('表格中有列数不一致的行')
    return head,data

def short(s,n=126):
    s=' '.join(s.split())
    return s if len(s)<=n else s[:n]+'…'

def inspect_file(name,text,question=''):
    if not name.lower().endswith('.csv'):
        rows = [line for line in text.splitlines() if line.strip()]
        if not rows: return '未发现非空行。'
        return f'共有 {len(rows)} 个非空行，按原文逐行去重后剩 {len(set(rows))} 行。\n首行 · {short(rows[0])}'
    try:
        h,rows=parse_table(text)
    except (csv.Error, ValueError) as exc:
        return f'无法按标准 CSV 统计，{exc}。可以打开原文检查表头和分隔符。'
    keep = list(dict.fromkeys(map(tuple,rows)))
    diff = len(rows) - len(keep)
    lines=[f'{len(rows)} 条记录 · {len(h)} 列 · {diff} 条重复',f'按整行精确去重后剩 {len(keep)} 条记录。']
    chosen = rows if any(w in question for w in ('原始','不去重','全部行','去重前')) else keep
    if chosen and len(h):
        # Match exact textual values mentioned in a question, e.g. "北站".
        candidates={(i,v) for row in chosen for i,v in enumerate(row)
                    if 2<=len(v)<=32 and not v.isdecimal() and v in question}
        if candidates:
            col,value=max(candidates,key=lambda pair:(len(pair[1]),pair[0],pair[1]))
            if any(v!=value for _,v in candidates):
                return '一次只统计一个取值。请分别询问各组，例如“北站的时长总和是多少”。'
            lines.append(('原始行' if chosen is rows else '去重后')+f'筛选 · {short(h[col],28)} = {value}')
            chosen=[row for row in chosen if row[col]==value]
            lines.append(f'符合条件的记录共 {len(chosen)} 条。')
        key=next((idx for idx,col in enumerate(h) if col.strip() and col.lower() in question.lower()),None)
        cols=[key] if key is not None else range(min(10,len(h)))
        stats=[]
        for i in cols:
            vals=[r[i].strip() for r in chosen]
            title=short(h[i],28) or f'第 {i+1} 列'
            if all(re.fullmatch(r'[+-]?\d{1,14}(?:\.\d{1,8})?',v) for v in vals):
                nums=[Decimal(v) for v in vals]
                total=sum(nums)
                avg=f'{total / len(nums):.4f}'.rstrip('0').rstrip('.')
                stats.append(f'{title} 合计 {total}，均值 {avg}，范围 {min(nums)} 至 {max(nums)}。')
            elif key is not None:
                stats.append(f'{title} 有 {len(set(vals))} 个不同取值，出现最多的是 {short(Counter(vals).most_common(1)[0][0],40)}。')
        if stats: lines+=['筛选结果统计' if candidates else '原始行统计' if chosen is rows else '去重后统计',*stats]
    lines.append('不含表头，所有字段均相同才视为重复。')
    return '\n'.join(lines)

def tokens(text):
    terms = re.findall(r'[\u4e00-\u9fff]+|[a-z0-9_]{2,}',text.lower())
    out=[]
    for s in terms:
        if '\u4e00'<=s[0]<='\u9fff':
            if len(s)==1:out.append(s)
            out.extend(s[i:i+2] for i in range(len(s)-1))
        else:out.append(s)
    return Counter(out)

def search(task,files,q):
    docs=[('题面', task['desc'])]
    docs.extend((f"{n['by']} · {n['kind']}",n['body']) for n in task['notes'])
    for f in files:
        if f['text'] is not None:
            docs.extend((f"{f['name']} · 第 {i} 行",line[:1200]) for i,line in enumerate(f['text'].splitlines()[:3000],1) if line.strip())
    query=tokens(q)
    tf=[tokens(t[:2400]) for _,t in docs]
    df=Counter(k for v in tf for k in v)
    def weight(k):
        return math.log((len(docs)+1)/(df[k]+1))+1
    def score(v):
        num=sum(min(v[k],query[k])*weight(k)**2 for k in v.keys()&query.keys())
        return num/math.sqrt(1+sum(c*weight(k)**2 for k,c in v.items()))
    hits=sorted(((score(v),i) for i,v in enumerate(tf)),reverse=True)
    rows=[f'{docs[i][0]}\n{short(docs[i][1],175)}' for s,i in hits[:3] if s>0]
    return '本题相关原文\n\n'+'\n\n'.join(rows) if rows else '没找到相符的原文。可输入文件里的关键词，或试试“统计表格”“整理交接”“生成复盘”。'

def brief(t,full=False):
    text=[f"{t['title']} · {t['category']} · {t['status']}",'负责人 · '+label(t)]
    if full and t['desc']:text.extend(['',t['desc']])
    if t['files']: text.append('附件 · '+'、'.join(f['name'] for f in t['files']))
    for kind in ['已确认','待核实','笔记']:
        group=[f"• {short(n['body'],300)}（{n['by']}）" for n in t['notes'] if n['kind']==kind]
        if group: text.extend(['',kind,*group[-(8 if full else 3):]])
    if not t['notes']:text+=['','当前还没有共享记录。']
    text+=['','最新动态 · '+t['events'][-1]['body']]
    return '\n'.join(text)

def answer(t,files,q,focus=None):
    if q.startswith(('搜索','查找','检索')):
        return search(t,files,q[2:].strip())
    if any(w in q for w in ('交接','进度','接手','总结','摘要','负责人','谁在','认领','分工')):
        return brief(t)
    if any(w in q.lower() for w in ('复盘','题解','writeup','write-up')):
        return brief(t,True)
    if any(w in q.lower() for w in ('统计','数据','计算','汇总','平均','均值','多少','几条','几行','去重','合计','求和','总和','重复','表格','csv','附件','行数','总时长','时长','最大','最小')):
        f=next((f for f in files if f['id']==focus),None)
        if not f:f=next((f for f in files if f['text'] is not None),None)
        if not f or f['text'] is None:return '请先添加或选中一份 UTF-8 文本或 CSV 文件。二进制文件只登记名称和大小。'
        return inspect_file(f['name'], f['text'],q)+'\n\n来源 · '+f['name']
    return search(t,files,q)


def distribution(name,text):
    """Show an exact whole-row deduplicated breakdown when two columns fit."""
    if not name.lower().endswith('.csv'):
        return None
    try:
        head, rows = parse_table(text)
    except (csv.Error,ValueError):
        return None
    rows = list(dict.fromkeys(map(tuple,rows)))
    if not rows:
        return None
    label = number = None
    for index, column in enumerate(head[:10]):
        values = {row[index].strip() for row in rows}
        if all(re.fullmatch(r'\d{1,14}(?:\.\d{1,8})?',v) for v in values):
            if number is None:
                number = index
        elif (label is None and 2 <= len(values) <= 6 and len(values)<len(rows)
              and all(0<len(v)<=12 for v in values)):
            label = index
    if label is None or number is None:
        return None
    totals=Counter()
    for row in rows:
        totals[row[label].strip()] += Decimal(row[number].strip())
    if max(totals.values())==0:
        return None
    return {'label':short(head[label],20),'metric':short(head[number],20),
            'values':[[key,str(value)] for key,value in totals.most_common()]}
