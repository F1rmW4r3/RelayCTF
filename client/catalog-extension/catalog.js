"use strict";
// A structural selection on rendered text. Never read links, form values, scripts,
// data attributes, page APIs, account state or card detail pages.
globalThis.RelayCatalog=(()=>{
 const tag=n=>n?.tagName;
 const skip='input,textarea,script,style,select,iframe,form,[contenteditable="true"],[hidden],[aria-hidden="true"],[inert]';
 function visible(el){
    if(!el?.getClientRects().length||el.closest(skip))return false;
    for(let n=el;n&&n!==document.body;n=n.parentElement){
       const s=getComputedStyle(n);
       if(s.display==='none'||s.visibility!=='visible'||s.opacity==='0'||s.contentVisibility==='hidden')return false;
    }
    return true
 }
 function text(el){
    if(!visible(el)||el.querySelector('input,textarea,select,iframe,[contenteditable="true"]'))return '';
    if([...el.querySelectorAll('*')].some(x=>!visible(x)))return '';
    return (el.innerText||'').trim().replace(/[ \t]+/g,' ');
 }
 function title(el){
    const v=text(el).trim();
    return v&&Array.from(v).length<=64&&!/https?:\/\/|www\.|[\u0000-\u001f\u202d\u202e]|(?:token|api[_ -]?key|密码)\s*[:=：]/i.test(v)?v:''
 }
 const aliases={"web":"Web","web安全":"Web","pwn":"Pwn","binary":"Pwn","pwnable":"Pwn","二进制":"Pwn","二进制安全":"Pwn","crypto":"Crypto","cryptography":"Crypto","密码":"Crypto","密码学":"Crypto","misc":"Misc","miscellaneous":"Misc","杂项":"Misc","forensics":"Forensics","forensic":"Forensics","取证":"Forensics","电子取证":"Forensics","re":"Reverse","rev":"Reverse","reversing":"Reverse","reverse":"Reverse","逆向":"Reverse","逆向工程":"Reverse","逆向分析":"Reverse","osint":"OSINT","开源情报":"OSINT","mobile":"Mobile","android":"Mobile","ios":"Mobile","移动安全":"Mobile","移动":"Mobile","ai":"AI","llm":"AI","人工智能":"AI","iot":"IoT","物联网":"IoT","固件":"IoT","firmware":"IoT","嵌入式":"IoT","blockchain":"Blockchain","区块链":"Blockchain","web3":"Blockchain","hardware":"Hardware","硬件":"Hardware","其他":"其他"};
 function tags(v){
    const s=v.normalize('NFKC').trim().toLowerCase().replace(/^(?:类别|分类|类型|方向|category|type)\s*[:：]\s*/,'');
    return s.split(/[，、,\/|;；+·\s]+/).map(x=>x.replace(/^#/,'')).
      filter(k=>Object.hasOwn(aliases,k)).map(k=>aliases[k])
 }
 function labelsFrom(values){
    const result=[];
    for(const item of values){
       const v=String(item).trim().replace(/[ \t]+/g,' ');
       if(!v||v.length>52||/[\p{Cc}\p{Cf}\p{Cs}]|https?:\/\/|www\.|(?:token|api[_ -]?key|cookie|密码)\s*[:=：]/iu.test(v))continue;
       if(!result.includes(v))result.push(v);
       if(result.length===32)break
    }
    return result
 }
 function hintsFor(labels){
    return [...new Set(labels.flatMap(tags))]
 }
 function labelsIn(row,field,desc){
    const values=[];
    const plus=/^(?:www\.)?ctfplus\.cn$/i.test(location.hostname)&&location.pathname.startsWith('/learning/problem/problem-bank');
    const selector=plus?'li,[role="listitem"]':'.tags li,.tags .tag,.el-tag,.category-tag,[aria-label="标签"] li';
    for(const e of row.querySelectorAll(selector)){
       if(!visible(e)||e.contains(field)||field.contains(e)||desc?.contains(e)||e.contains(desc||field))continue;
       values.push(e.innerText)
    }
    return labelsFrom(values)
 }
 function statement(el){
    const v=text(el);
    if(!v||v.length>4000||/(?:password|api[-_ ]?key|access[-_ ]?token|cookie|密码)\s*[:=：]/i.test(v))return '';
    return v
 }
 function points(v){
    return /^(?:分值\s*[:：]?\s*)?([0-9]{1,6})(?:\s*(?:pts?\.?|points?|分))?$/i.exec(v.trim())?.[1]||'0'
 }
 const children=(el,t)=>[...(el?.children||[])].filter(c=>tag(c)===t);
 function path(parent,node){
    const out=[];
    for(let n=node;n!==parent;n=n.parentElement){
       if(!n?.parentElement||out.length>=32)throw Error('请选择列表中直接显示题名的文字。');
       out.unshift([tag(n),children(n.parentElement,tag(n)).indexOf(n)])
    }
    return out
 }
 function walk(node,steps){
    for(const [tagName,i] of steps){
       node=children(node,tagName)[i];
       if(!node)break
    }
    return node
 }
 function headers(table){
    const head=table.tHead?.rows[table.tHead.rows.length-1];
    const row=head||table.rows[0];
    return row?[...row.cells].map(cell=>head||tag(cell)==='TH'?text(cell).trim().toLowerCase():''):[]
 }
 function layout(table){
    const h=headers(table);
    return {columns:h.length,desc:h.findIndex(t=>/^(题面|描述|题目描述|题目介绍|题目内容|题目说明|任务描述|description|statement|challenge description)$/.test(t)),cat:h.findIndex(t=>/^(类别|分类|类型|方向|category|type)$/.test(t)),
       pts:h.findIndex(t=>/^(分数|分值|积分|points?|score|value|pts)$/.test(t)),
       name:h.findIndex(t=>/^(题目名称|题目|标题|名称|题名|题目名|name|title|challenge|challenge name)$/.test(t))}
 }
 function tableRule(el){
    const cell=el.closest('td'),table=cell?.closest('table');
    if(!table||!visible(cell)||!title(cell))return null;
    const shape=layout(table);
    if(cell.cellIndex===shape.desc||cell.cellIndex===shape.cat||cell.cellIndex===shape.pts||(shape.name>=0&&shape.name!==cell.cellIndex))
       throw Error('请点击题名列中的文字。');
    return {kind:'table',container:path(document.body,table),col:cell.cellIndex,...shape}
 }
 function cardsRule(one,two){
    if(!title(one)||!title(two)||one===two||one.contains(two)||two.contains(one))
       throw Error('请在不同卡片上各点一次题名文字。');
    let parent=one.parentElement;
    while(parent&&!parent.contains(two))parent=parent.parentElement;
    if(!parent||parent===document.body||parent===document.documentElement)throw Error('请选同一组里的两道题。');
    const a=path(parent,one),b=path(parent,two);
    if(a[0][0]!==b[0][0]||a[0][1]===b[0][1]||JSON.stringify(a.slice(1))!==JSON.stringify(b.slice(1)))
       throw Error('这两处结构不同，请重新选两张并排卡片上的题名。');
    return {kind:'cards',container:path(document.body,parent),tag:a[0][0],field:a.slice(1)}
 }
 function read(rule){
    const root=walk(document.body,rule.container);
    if(!root||!visible(root))return [];
    const out=[],keys=new Set();
    function add(name,values,pts,desc,labels=[]){
       const options=[...new Set(values)],cat=options.length===1?options[0]:'待确认';
       if(!name)return;
       const k=cat+'\n'+name.toLowerCase();
       if(keys.has(k))return;
       keys.add(k);
       const item={title:name,category:cat,points:pts};
       if(desc)item.desc=desc;
       if(labels.length)item.tags=labels;
       if(options.length>1)item.options=options;
       out.push(item);
       if(out.length>200)throw Error('当前选择超过 200 项，请缩小范围。')
    }
    if(rule.kind==='table'){
       if(tag(root)!=='TABLE')return [];
       const shape=layout(root);
       if(Object.keys(shape).some(k=>shape[k]!==rule[k]))return [];
       for(const group of root.tBodies)for(const row of group.rows){
          if(row.cells.length!==rule.columns||tag(row.cells[rule.col])!=='TD')continue;
          const name=title(row.cells[rule.col]);
          if(name)add(name,tags(text(row.cells[rule.cat])),points(text(row.cells[rule.pts])),statement(row.cells[rule.desc]))
       }
    }else{
       for(const row of children(root,rule.tag)){
          const field=walk(row,rule.field),name=title(field);
          if(!name)continue;
          const explicit=[],possible=[];
          const description=row.querySelector('.problem-description,.challenge-description,.challenge-statement,.statement,.description');
          let pts=null,backup=null;
          for(const e of row.querySelectorAll('small,span,strong,b,em,p,div,.category,.points,.score,.badge,.problem-category,.challenge-category,.category-tag,.tag,.el-tag')){
             if(e===field||e.contains(field)||field.contains(e)||e===description||description?.contains(e)||description&&e.contains(description))continue;
             const s=text(e);
             if(s.length<=50){
                if(e.matches?.('.category,.problem-category,.challenge-category,.category-tag')||/^(?:分类|类型|方向|category)\s*[:：]/i.test(s))explicit.push(...tags(s));
                else if(!e.children.length)possible.push(...tags(s))
             }
             if(pts===null&&/^(?:分值\s*[:：]?\s*\d{1,6}|\d{1,6}\s*(?:pts?\.?|points?|分))$/i.test(s))pts=points(s);
             if(backup===null&&/^\d{1,6}$/.test(s)&&e.matches?.('.score,.points'))backup=points(s)
          }
          const labels=labelsIn(row,field,description);
          const fromLabels=hintsFor(labels);
          add(name,explicit.length?explicit:fromLabels.length?fromLabels:possible,pts??backup??'0',statement(description),labels)
       }
    }
    return out
 }
 return {visible,title,tableRule,cardsRule,read,labelsFrom,hintsFor}
})();
