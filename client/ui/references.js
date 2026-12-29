"use strict";
// References use the stable numbers of shared notes in the selected task.
function noteMatches(t,word,by,kind) {
 const needle=word.toLowerCase().trim();
 return t.notes.map((note,i)=>({...note,num:note.seq??(i+1)})).reverse().filter(n=>
   (!by||by===n.by)&&(!kind||kind===n.kind)&&
   (!needle||(n.body+' '+n.by+' #'+n.num).toLowerCase().includes(needle)));
}

function chooseReference(input,remember,typed=false) {
 const task=current();
 if(!task)return;
 const start=input.selectionStart??input.value.length,end=input.selectionEnd??start;
 const head=input.value.slice(0,typed?start-1:start),tail=input.value.slice(end);
 const attach=task.files.find(f=>f.id===focus&&f.readable);
 const names=[...new Set([...task.notes.map(n=>n.by),...task.events.map(n=>n.by),...board.people])];
 const items=['共享笔记','进度','活动',...(task.desc?['题面']:[]),...(attach?['附件']:[])];
 const html='<div class="refPanel"><div class="refTags">'+items.map(text=>'<button data-ref="'+text+'">@'+text+'</button>').join('')+'</div>'+
   '<div class="row refHeading"><b>查找本题笔记</b><small id="refTotal"></small></div>'+
   '<input type="search" id="refSearch" maxlength="64" aria-label="搜索笔记" placeholder="关键词、队员或 #编号">'+
   '<div class="row refFilters"><select id="refBy" aria-label="筛选作者"><option value="">所有作者</option>'+opts(names)+'</select>'+
   '<select id="refKind" aria-label="筛选标记"><option value="">所有标记</option>'+opts(kinds)+'</select></div>'+
   '<div class="row"><button id="citePerson" class="link" disabled>引用队友</button><button id="citeKeyword" class="link" disabled>引用关键词</button></div>'+
   '<div class="refResults" id="refResults"></div><div class="row refPager"><button id="refPrev" class="outline">上一页</button>'+
   '<small id="refPage"></small><button id="refNext" class="outline">下一页</button></div></div>';
 modal('引用题目资料',html);
 function put(token){
    if(current()?.id!==task.id)return msg('题目已切换，请重新选择。');
    const value=head+token+' '+tail;
    if(value.length>800)return msg('超出 800 字，请缩短问题后再引用。');
    if(token==='@附件'){
       if(!attach||focus!==attach.id)return msg('所选文件有变化，请重新引用。');
       $('#withText').checked=true
    }
    if(token==='@题面')$('#withDesc').checked=true;
    closeModal();
    input.value=value;remember(value);input.focus();
    input.setSelectionRange(head.length+token.length+1,head.length+token.length+1);
 }
 let page=0;
 const search=$('#refSearch'),by=$('#refBy'),kind=$('#refKind');
 const renderRefs=()=>{
   const rows=noteMatches(task,search.value,by.value,kind.value),max=Math.max(1,Math.ceil(rows.length/6));
   page=Math.min(Math.max(0,page),max-1);
   $('#refTotal').textContent='共 '+rows.length+' 条';
   $('#citePerson').disabled=!by.value;
   $('#citePerson').textContent=by.value?'引用此队友':'选择作者后可引用';
   $('#citeKeyword').disabled=!search.value.trim()||search.value.includes(']');
   $('#refResults').innerHTML=rows.slice(page*6,page*6+6).map(n=>
    '<button data-ref-note="'+n.num+'"><span class="row"><b>#'+n.num+' · '+esc(n.by)+'</b><small>'+esc(n.kind)+' · '+when(n.time)+'</small></span>'+
    '<span class="refExcerpt">'+esc(n.body.slice(0,180))+'</span></button>').join('')||'<div class="muted refEmpty">没有匹配的共享笔记</div>';
   $('#refResults').scrollTop=0;
   $('#refPage').textContent=(page+1)+' / '+max;
   $('#refNext').disabled=page+1>=max;$('#refPrev').disabled=page===0;
   all('[data-ref-note]').forEach(el=>el.onclick=()=>put('@笔记#'+el.dataset.refNote))
 };
 all('[data-ref]').forEach(el=>el.onclick=()=>put('@'+el.dataset.ref));
 $('#citePerson').onclick=()=>put('@队友['+by.value+']');
 $('#citeKeyword').onclick=()=>put('@关键词['+search.value.trim()+']');
 $('#refNext').onclick=()=>{page++;renderRefs()};
 $('#refPrev').onclick=()=>{page--;renderRefs()};
 search.oninput=by.onchange=kind.onchange=()=>{page=0;renderRefs()};
 renderRefs()
}

function questionPreview(packet){
 const summary=packet.协作摘要;
 const row=(title,text)=>'<section class="sourceLine"><b>'+esc(title)+'</b><div>'+esc(text)+'</div></section>';
 const detail=(title,items)=>'<details class="sourceGroup"><summary>'+esc(title)+'</summary>'+items+'</details>';
 const records=(name,items)=>!items?.length?'':detail(name+' · '+items.length+' 条',
   items.map(r=>row('#'+r.编号+'  '+r.作者+' · '+(r.标记||'活动')+' · '+new Date(r.时间).toLocaleString('zh-CN')+
       (r.范围?' · '+r.范围:''),r.记录)).join(''));
 let html='<section class="packet"><div class="questionCard"><small>你的问题</small><div>'+esc(packet.整理要求)+'</div></div>'+
    '<div class="row refHeading"><b>随附资料</b><small>本次发送</small></div>'+
    '<div class="packetTopic"><b>'+esc(summary.题名)+'</b><span>'+esc([summary.类型,summary.状态,summary.负责人].join(' · '))+'</span></div>';
 if(packet.筛选说明)html+='<div class="matchReport">'+esc(packet.筛选说明)+'</div>';
 html+=records('共享笔记',packet.共享笔记)+records('活动记录',packet.活动记录);
 if('题面' in packet)html+=detail('题面 · '+packet.题面.length+' 字',row('题面原文',packet.题面||'未填写'));
 const f=packet.文本附件;
 if(f)html+=detail(f.名称+' · '+f.范围,row('文本内容',f.内容));
 if(packet.近期对话?.length)html+=detail('近期对话 · '+packet.近期对话.length+' 条',packet.近期对话.map(m=>row(m.作者,m.文字)).join(''));
 return html+'<details class="packetData"><summary>查看完整 JSON</summary><pre>'+esc(JSON.stringify(packet,null,2))+'</pre></details></section>'
}
