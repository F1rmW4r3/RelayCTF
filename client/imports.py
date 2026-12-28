"""Read only challenge metadata from a local JSON or CSV export."""
import csv
import io
import json


def parse_export(source):
    if not isinstance(source, str) or not source.strip() or len(source.encode()) > 512 * 1024:
        raise ValueError('请提供 512 KiB 以内的 JSON 或 CSV 题单')
    source = source.lstrip('\ufeff \r\n\t')
    if source.startswith(('[','{')):
        try:
            items = json.loads(source)
        except ValueError:
            raise ValueError('JSON 题单解析失败，请检查格式') from None
        if isinstance(items, dict):
            items = items.get('data',items.get('challenges'))
    else:
        try:
            items = list(csv.DictReader(io.StringIO(source),strict=True))
        except csv.Error:
            raise ValueError('CSV 题单解析失败，请核对表头和引号') from None
    if not isinstance(items,list) or not 1 <= len(items) <= 200:
        raise ValueError('题单需包含 1 到 200 条记录')
    return items


def plan(source, tasks, categories):
    """Deduplicate against existing tasks and this batch, never overwrite work."""
    names = {(t['category'],t['title'].casefold()) for t in tasks}
    aliases = {c.lower():c for c in categories}
    aliases.update({"web":"Web","web安全":"Web","pwn":"Pwn","binary":"Pwn","pwnable":"Pwn","二进制":"Pwn","二进制安全":"Pwn","crypto":"Crypto","cryptography":"Crypto","密码":"Crypto","密码学":"Crypto","misc":"Misc","miscellaneous":"Misc","杂项":"Misc","forensics":"Forensics","forensic":"Forensics","取证":"Forensics","电子取证":"Forensics","re":"Reverse","rev":"Reverse","reversing":"Reverse","reverse":"Reverse","逆向":"Reverse","逆向工程":"Reverse","逆向分析":"Reverse","osint":"OSINT","开源情报":"OSINT","mobile":"Mobile","android":"Mobile","ios":"Mobile","移动安全":"Mobile","移动":"Mobile","ai":"AI","llm":"AI","人工智能":"AI","iot":"IoT","物联网":"IoT","固件":"IoT","firmware":"IoT","嵌入式":"IoT","blockchain":"Blockchain","区块链":"Blockchain","web3":"Blockchain","hardware":"Hardware","硬件":"Hardware","其他":"其他"})
    output, skipped = [],0
    for n,item in enumerate(parse_export(source),1):
        if not isinstance(item,dict):
            raise ValueError(f'第 {n} 题格式有误')
        def get(keys, default=''):
            for k in keys:
                if k in item:
                    v=item[k]
                    if not isinstance(v,(str,int)) or isinstance(v,bool):
                        raise ValueError(f'第 {n} 题的 {k} 格式有误')
                    return str(v).strip()
            return default
        title = get(['title','name','题目','题名'])
        points = get(['points','value','分值'],'0')
        category = aliases.get(get(['category','type','分类','类型']).lower(),'其他')
        desc = get(['desc','description','题面','描述'])
        if not 1 <= len(title) <= 64 or len(desc) > 4000 or not points.isdecimal() or len(points)>6:
            raise ValueError(f'第 {n} 题请核对题名、分值和描述长度')
        key = category,title.casefold()
        if key in names:
            skipped += 1
            continue
        names.add(key)
        output.append(dict(title=title,category=category,desc=desc,pts=points))
    if len(tasks)+len(output)>200:
        raise ValueError('导入后将超过每场 200 题的上限')
    return dict(items=output,skipped=skipped)
