"""Append published catalogue rows. No external network, client routing or file access."""
import re
import unicodedata


def identity(category,title):
    name=unicodedata.normalize('NFC',' '.join(title.split())).casefold()
    return category,name


def strings(values,limit,width,label):
    if not isinstance(values,list) or len(values)>limit:
        raise ValueError(f'{label}最多 {limit} 项')
    result=[]
    for v in values:
        if (not isinstance(v,str) or not v.strip() or len(v)>width or
                any(unicodedata.category(ch) in ('Cc','Cf','Cs') for ch in v)
                or re.search(r'(?i)https?://|www\.|(?:token|api[_ -]?key|cookie|密码)\s*[:=：]',v)):
            raise ValueError(f'{label}格式无效')
        if v.strip() not in result:result.append(v.strip())
    return result


def merge_labels(t,row,categories):
    changed=False
    for k,limit in [('tags',32),('hints',len(categories))]:
        if k not in row:continue
        values=strings(row[k],limit,52,'原始标签' if k=='tags' else '候选分类')
        if k=='hints' and any(v not in categories or v=='待确认' for v in values):
            raise ValueError('候选分类无效')
        old=t.get(k,[])
        merged=list(dict.fromkeys(old+values))[:limit]
        if merged!=old:
            t[k]=merged
            changed=True
    return changed


def pending_files(t,p):
    """A visible filename does not imply that any bytes have been shared."""
    old=t.get('pendingFiles',[])
    requested=strings(p.get('pendingFiles',old),10,130,'待补附件')
    if any(name in ('.','..') or re.search(r'[\\/:*?"<>|]',name) for name in requested):
        raise ValueError('待补附件仅接受文件名')
    have={f['name'] for f in t['files'] if f.get('section','problem')=='problem' and (f.get('stored') or f.get('readable'))}
    pending=[name for name in requested if name not in have]
    if pending==old:return False
    if pending:t['pendingFiles']=pending
    else:t.pop('pendingFiles',None)
    return True


def append(db,cid,rows,board,categories,who,make_task,log):
    if not isinstance(rows,list) or not 1<=len(rows)<=200:
        raise ValueError('请选择包含 1 至 200 道题的可见题单。')
    tasks=board['tasks']
    names={identity(t['category'],t['title']):t for t in tasks}
    by_id={t['id']:t for t in tasks}
    links={(cat,name):by_id[tid] for cat,name,tid in db.execute(
        'SELECT category,name,tid FROM catalog_links WHERE contest=?',(cid,)) if tid in by_id}
    new,updated,bindings=[],set(),{}
    for number,row in enumerate(rows,1):
        if (type(row)!=dict or not {'title','category','points'}<=row.keys() or
                row.keys()-{'title','category','points','desc','sourceCategory','tags','hints'} or
                any(type(v)!=str for k,v in row.items() if k not in ('tags','hints'))):
            raise ValueError('题单字段格式错误。')
        title=' '.join(row['title'].split())
        cat=row['category']
        original=row.get('sourceCategory',cat)
        points=row['points']
        desc=row.get('desc','').strip()
        if (not 1<=len(title)<=64 or cat not in categories or original not in categories
                or not re.fullmatch(r'[0-9]{1,6}',points) or len(desc)>4000 or '\0' in desc
                or any(unicodedata.category(ch) in ('Cc','Cs') or ch in '\u202e\u202d' for ch in title)
                or re.search(r'(?i)(?:https?://|www\.)',title)):
            raise ValueError(f'第 {number} 项的题名、类型、题面或分值无效。')
        key,source=identity(cat,title),identity(original,title)
        t=links.get(source) or names.get(source)
        other=names.get(key) or links.get(key)
        if t and other and other['id']!=t['id'] and cat!=original:
            raise ValueError(f'第 {number} 项修正后与已有同名题目冲突，请核对分类。')
        t=t or other
        # A list may render its category after the rest of a card.
        # Only adopt a previously unclassified item when its title is unique.
        pending=False
        if not t and original!='待确认':
            matches={v['id']:v for (_,n),v in names.items() if n==source[1]}
            unclassified=links.get(('待确认',source[1]))
            if (unclassified and unclassified['category']=='待确认' and
                    len(matches)==1 and unclassified['id'] in matches):
                t=unclassified
                pending=True
        if not t and original=='待确认':
            matches={v['id']:v for (_,n),v in names.items() if n==source[1]}
            if len(matches)==1:t=next(iter(matches.values()))
            elif len(matches)>1 and cat=='待确认':raise ValueError('存在同名题目，请先核对分类。')
        if not t:
            t=make_task(who,cat,title,desc,points)
            t['events'][0]['body']='同步了新题'
            merge_labels(t,row,categories)
            new.append(t)
            names[key]=t
        else:
            changes=[]
            if merge_labels(t,row,categories):changes.append('补充题目标签')
            if (pending or cat!=original) and cat!=t['category']:
                if t['category'] not in (original,'待确认'):
                    raise ValueError('队友已调整分类，请在题目中核对后修改。')
                t['category']=cat
                names[identity(cat,t['title'])]=t
                changes.append('修正分类为 '+cat)
            if desc and not t['desc']:
                t['desc']=desc
                changes.append('补全题面')
            if changes:
                t['version']+=1
                t['events'].append(log(who,'、'.join(changes)))
                if t['id'] in by_id:updated.add(t['id'])
        links[source]=t
        bindings[source]=t['id']
    if len(tasks)+len(new)>200:raise ValueError('本场题目总数将超过 200，已暂停同步。')
    db.executemany('INSERT OR IGNORE INTO catalog_links(contest,category,name,tid) VALUES(?,?,?,?)',
                   ((cid,cat,name,tid) for (cat,name),tid in bindings.items()))
    tasks[:0]=new
    return {'added':[t['title'] for t in new],'updated':len(updated),
            'skipped':len(rows)-len(new)-len(updated),'contest':cid}
