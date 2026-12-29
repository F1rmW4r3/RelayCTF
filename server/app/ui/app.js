"use strict";
const $=s=>document.querySelector(s);
const all=s=>Array.from(document.querySelectorAll(s));
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const cats=["Web","Pwn","Reverse","Crypto","Misc","其他","Mobile","IoT","Blockchain","AI","OSINT","Forensics","Hardware","待确认"], states=['待认领','进行中','待复核','已完成'], kinds=['笔记','已确认','待核实'];
const paths={
 trash:'<path d="M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7m4-7v7"/>',
 bell:'<path d="M5 10a7 7 0 0 1 14 0c0 6 2 5 2 8H3c0-3 2-2 2-8M10 21h4"/>',
 import:'<path d="M4 15v5h16v-5M12 16V3m-5 5 5-5 5 5"/>',
 trophy:'<path d="M7 3h10v7a5 5 0 0 1-10 0zM7 5H3v2a5 5 0 0 0 5 5m9-7h4v2a5 5 0 0 1-5 5m-4 3v5m-5 1h10"/>',
 chart:'<path d="M4 20h16M6 16v-6m6 6V4m6 12v-4"/>',
 check:'<path d="m5 12 5 5L20 6"/>',
 table:'<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 9h18M3 14h18M10 9v11"/>',
 search:'<circle cx="10" cy="10" r="6.8"/><path d="m15 15 6 6"/>',
 close:'<path d="M6 6l12 12M6 18 18 6"/>',
 down:'<path d="m6 9 6 6 6-6"/>',
 edit:'<path d="M14 5l5 5M4 20l5-1L21 7l-5-5L4 14z"/>',
 file:'<path d="M5 3h9l5 5v13H5zM14 3v6h5M9 13h6m-6 4h6"/>',
 add:'<path d="M5 12h14M12 5v14"/>',
 spark:'<path d="M10 4c0 5-3 8-8 8 5 0 8 3 8 9 0-6 3-9 8-9-5 0-8-3-8-8Zm9-2v6m-3-3h6m-2 11v5m-2.5-2.5h5"/>',
 help:'<circle cx="12" cy="12" r="9"/><path d="M9 9a3 3 0 1 1 5 2.3c-1 .7-2 1.2-2 2.2M12 17h.01"/>',
 send:'<path d="m3 10 18-7-7 18-3-8zM11 13 21 3"/>',
 save:'<path d="M4 3h16v18H4zM9 9h6m-3-3v6M8 16h8"/>',
 download:'<path d="M4 15v5h16v-5M12 3v12m-5-5 5 5 5-5"/>',
 team:'<circle cx="9" cy="8" r="3"/><path d="M2 20v-2c0-5 14-5 14 0v2M16 5a3 3 0 0 1 0 6m2 3c3 0 4 2 4 4v2"/>',
 copy:'<rect x="8" y="8" width="12" height="13" rx="2"/><path d="M15 5V3H3v13h2"/>'
};
const icon=(name,size=17)=>'<svg aria-hidden="true" width="'+size+'" height="'+size+'" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round">'+paths[name]+'</svg>';
all('[data-icon]').forEach(el=>el.innerHTML=icon(el.dataset.icon,el.id==='help'?19:17));
const opts=(arr,current)=>arr.map(a=>'<option '+(a===current?'selected':'')+'>'+esc(a)+'</option>').join('');
$('#category').insertAdjacentHTML('beforeend',opts(cats));
$('#state').insertAdjacentHTML('beforeend',opts([...states,'已复核','未复核','我复核的','待我整理','待我复核','WP 已收录']));
let board, selected=sessionStorage.relaySelected||'', me='', token=sessionStorage.relayToken||'',contest=Number(sessionStorage.relayContest)||1;
let tab='notes',focus='',opened=null,pending=0,timer,locked=false;
let drafts={},chatDrafts={},chatSizes={};
const current=()=>board?.tasks.find(t=>t.id===selected);
const ownersOf=t=>t.owners??(t.owner?[t.owner]:[]);
const ownerText=t=>ownersOf(t).join('、')||'待认领';
function faces(t){
 const names=ownersOf(t);
 return !names.length?'':'<span class="ownerFaces" title="'+esc(ownerText(t))+'" aria-label="认领人 '+esc(ownerText(t))+'">'+
   names.slice(0,3).map(ava).join('')+(names.length>3?'<small>+'+(names.length-3)+'</small>':'')+'</span>'
}
function ownerControls(t){
 const names=ownersOf(t), mine=names.includes(me), locked=readonly();
 const label=names.length?'<span class="ownerNames">'+esc(ownerText(t))+'</span>':(locked?'待认领':'选择队员');
 const team='<button class="outline editOwners" data-do="assign" title="'+esc(ownerText(t))+'" aria-label="管理认领人">'+
    faces(t)+label+icon('down',14)+'</button>';
 const self=locked?'':mine?'<button class="link" data-do="leave">退出协作</button>':
   '<button data-do="claim" class="primary">'+(names.length?icon('add',15)+'加入协作':'我来认领')+'</button>';
 return '<div class="toolbar"><span class="muted">认领人'+(names.length?' · '+names.length:'')+'</span>'+team+self+
    '<button class="outline" data-do="status">'+statusTag(t.status)+icon('down',14)+'</button></div>'
}
const fileSections={problem:'题目附件',wp:'WP 附件',review:'复核附件'};
const sectionOf=f=>f.section||'problem';
const sectionName=f=>fileSections[sectionOf(f)];
const reviewedBy=t=>(t.reviewers||[]).join('、')||'尚未复核';
function reviewControls(t){
 const people=t.reviewers||[], mine=people.includes(me), label=reviewedBy(t);
 return '<div class="toolbar reviews"><span class="muted">题目复核'+(people.length?' · '+people.length:'')+'</span>'+
   '<button class="outline editOwners" data-do="reviewers" title="'+esc(label)+'" aria-label="选择已复核人员" '+(readonly()?'disabled':'')+'>'+
   (people.length?'<span class="ownerFaces">'+people.slice(0,3).map(ava).join('')+'</span>':'')+
   '<span class="ownerNames">'+esc(people.length||readonly()?label:'选择复核人')+'</span>'+icon('down',14)+'</button>'+
   (readonly()?'':'<button class="link" data-do="review">'+(mine?'撤销我的复核':icon('check',16)+'我已复核')+'</button>')+
   (people.length?'<span class="reviewBadge">'+icon('check',14)+'已复核</span>':'')+'</div>'
}
function fileModules(t){
 return '<div class="fileModules">'+Object.entries(fileSections).map(([key,label])=>{
    const files=t.files.filter(f=>sectionOf(f)===key);
    const tip=key==='wp'?'初稿、AI 会话、修改稿':key==='review'?'复核记录、终版压缩包':'';
    return '<section class="fileModule" data-group="'+key+'"><div class="row sectionHead"><h2>'+label+
      ' <small>'+files.length+'</small>'+(tip?'<span class="fileHint">'+tip+'</span>':'')+'</h2>'+(readonly()?'':'<button class="link" data-do="attach" data-section="'+key+
      '" aria-label="上传'+label+'">'+icon('add',15)+'上传</button>')+'</div>'+
      (key==='problem'?pendingSummary(t):'')+(files.length?'<div class="files">'+files.map(fileButton).join('')+'</div>':'')+'</section>'
 }).join('')+'</div><div id="filePreview"></div>'
}
function moveFile(id){
 const t=current(), f=t?.files.find(f=>f.id===id);
 if(!f||readonly())return;
 modal('移动附件','<p>'+esc(f.name)+' · '+sectionName(f)+'</p>'+Object.entries(fileSections).filter(([key])=>key!==sectionOf(f))
   .map(([key,label])=>'<button class="choose" data-dest="'+key+'">移至'+label+'</button>').join(''));
 for(const el of all('[data-dest]'))el.onclick=()=>act('moveFile',{file:id,section:el.dataset.dest,id:t.id,version:t.version},{dismiss:true,text:'附件已移动'})
}
function matchesState(t,st){
 if(!st)return true;
 if(st==='待我整理')return t.handoff?.editor===me&&['待整理','整理中','需修改'].includes(t.handoff.stage);
 if(st==='待我复核')return t.handoff?.checker===me&&t.handoff.stage==='待复核';
 if(st==='WP 已收录')return t.handoff?.stage==='已收录';
 if(st==='我负责的')return ownersOf(t).includes(me);
 if(st==='我复核的')return t.reviewers?.includes(me);
 if(st==='已复核')return !!t.reviewers?.length;
 if(st==='未复核')return !t.reviewers?.length;
 return t.status===st
}
const when=s=>new Date(s).toLocaleTimeString('zh-CN',{hour:'2-digit',minute:'2-digit',hour12:false});
const bytes=n=>n<1024?n+' B':n<1048576?(n/1024).toFixed(1)+' KiB':(n/1048576).toFixed(1)+' MiB';
const ava=n=>'<span class="avatar a'+(Math.max(0,board.people.indexOf(n))%4)+'" title="'+esc(n)+'">'+esc([...n][0]?.toUpperCase())+'</span>';
const badge=c=>'<span class="tag c'+cats.indexOf(c)+'">'+esc(c)+'</span>';
const statusTag=s=>'<span class="status s'+states.indexOf(s)+'">'+s+'</span>';
const msg=(s)=>{if($('#modal').open){$('#mb .err').textContent=s;return} clearTimeout(timer);$('#toast').textContent=s;$('#toast').hidden=false;timer=setTimeout(()=>$('#toast').hidden=true,3300)};
function pane(v){
 if(v==='bot')toggleAssistant(true);
 else if(window.matchMedia?.('(max-width:940px)').matches)toggleAssistant(false);
 $('main').dataset.view=v;
 all('#mobile button').forEach(b=>b.classList.toggle('active',b.dataset.pane===v))
}
function modal(title,html,onSubmit,required=false){
 $('#mt').textContent=title;
 $('#mb').innerHTML=html+'<div class="err" role="alert"></div>';
 $('#modal [data-do=close]').hidden=required;
 $('#modal').oncancel=e=>{if(required)e.preventDefault()};
 const f=$('#mb form');
 if(f)f.onsubmit=async e=>{
   e.preventDefault();
   const btn=f.querySelector('[type=submit]');if(btn)btn.disabled=true;
   try{await onSubmit(Object.fromEntries(new FormData(f)))}catch(e){msg(e.message)}finally{if(btn)btn.disabled=false}
 };
 if(!$('#modal').open)$('#modal').showModal();
 if(!$('#mb .handoff'))$('#mb input:not([type=checkbox]),#mb textarea')?.focus();
}
function closeModal(){$('#modal').close()}
function form(inner,txt){return '<form>'+inner+'<button type="submit" class="primary save">'+txt+'</button></form>'}
const field=(name,cap,limit,v='',type='text')=>'<label class="field">'+cap+'<input required name="'+name+'" type="'+type+'" maxlength="'+limit+'" value="'+esc(v)+'" autocomplete="off"></label>';
async function api(data,signal){
 const r=await fetch('/api',{method:'POST',signal,headers:{'Content-Type':'application/json','X-Relay-Session':data.op==='info'?'':token},body:JSON.stringify({contest,...data})});
 const b=await r.json();
 if(!r.ok){
   if(r.status===401){resetLogin()}
   if(r.status===409)setTimeout(sync,0);
   throw Object.assign(Error(b.error||'请求未完成'),{status:r.status});
 }
 return b;
}
async function sync(force=false){
 if(locked||pending)return;
 try{
   const b=await api({op:'read',rev:force?'':board?.rev});
   if(locked)return;
   $('#connection').textContent=(location.protocol==='https:'||window.joinedTeam)?'团队已连接':'本机已连接';$('#connection').className='connection';
   if(b.same||pending||(board&&(b.rev<board.rev||(!force&&b.rev===board.rev))))return;
   const oldId=selected, old=current()?.version,lockChanged=!!board?.archived!==!!b.archived||!!board?.contests.length!==!!b.contests.length;
   if(b.contest!==contest)return;
   if(board&&!force)notifyChanges(board,b);
   board=b;
   me=b.user.name;
   if(!current())selected=b.tasks[0]?.id||'';
   render(force||lockChanged||oldId!==selected||old!==current()?.version);
 }catch(e){
   $('#connection').textContent='连接中断';$('#connection').className='connection error';
   if(!board&&!locked&&contest!==1&&e.message==='比赛不存在'){
     contest=1;sessionStorage.removeItem('relayContest');return sync(true)
   }
   if(!board&&!locked)msg(e.message)
 }
}
async function act(op,p={},opts={}){
 pending++;
 const oldId=selected;
 try{
   const b=await api({who:me,id:selected,version:current()?.version,op,...p});
   if(locked)return false;
   if(op==='newContest'){switchContest(b.contest);return true}
   if(!board||b.rev>=board.rev)board=b;
   if(op==='create'||op==='import'){selected=b.tasks[0].id;tab='notes';focus='';opened=null;pane('detail')}
   if(op==='deliver'){selected=p.id;tab='notes';focus='';opened=null;pane('detail')}
   if(!current()){selected=board.tasks[0]?.id||'';tab='notes';focus='';opened=null}
   if(opts.dismiss)closeModal();
   if(opts.clearNote)delete drafts[oldId];
   if(opts.clearChat)delete chatDrafts[oldId];
   if(op==='file'&&oldId===selected){focus=current().files[0].id;opened=null}
   render(true);
   if(opts.text)msg(opts.text);
   return true;
 }catch(e){msg(e.message);return false}finally{pending--}
}
function render(full){
 sessionStorage.relaySelected=selected;
 $('#team').innerHTML='<span>'+esc(board.team||"比赛管理")+(board.archived?' · 已归档':'')+'</span>'+icon('down',15);
 renderOverview();
 window.handoffChanged?.();
 $('#profile').innerHTML=me?ava(me)+'<span>'+esc(me)+'</span>'+icon('down',14):'未登录';
 refreshAccess();
 list();
 if(!full)return;
 const prev=document.activeElement?.id, pos=document.activeElement?.selectionStart, end=document.activeElement?.selectionEnd;
 detail();conversation();
 if(prev==='noteInput'&&$('#noteInput')){$('#noteInput').focus({preventScroll:true});$('#noteInput').setSelectionRange(pos,end)}
}
function list(){
 if(!board)return;
 const q=$('#search').value.toLowerCase().trim(), cat=$('#category').value,st=$('#state').value;
 renderFilters(st);
 const shown=board.tasks.filter(t=>(!cat||cat===t.category)&&matchesState(t,st)&&(t.title+' '+t.category+' '+(t.tags||[]).join(' ')+' '+(t.pendingFiles||[]).join(' ')+' '+ownerText(t)+' '+(t.reviewers||[]).join(' ')+' '+[t.handoff?.editor,t.handoff?.checker,t.handoff?.stage,...t.files.map(f=>f.name)].join(' ')+' '+t.desc+' '+t.notes.map(n=>n.body).join(' ')).toLowerCase().includes(q));
 $('#amount').textContent=shown.length;
 $('#items').innerHTML=shown.map(t=>'<button class="item '+(t.id===selected?'active':'')+'" data-select="'+t.id+'"><span class="row"><span class="compact">'+badge(t.category)+'<span class="pts">'+esc(t.points)+' pts</span></span>'+statusTag(t.status)+'</span><span class="row"><b>'+esc(t.title)+'</b>'+(t.reviewers?.length?'<span class="reviewMark" title="已复核 · '+esc(reviewedBy(t))+'" aria-label="已复核">'+icon('check',13)+'</span>':'')+faces(t)+'</span>'+(t.handoff?'<small class="flowItem">WP · '+esc(t.handoff.stage)+'　'+esc(t.handoff.stage==='待复核'||t.handoff.stage==='已收录'?t.handoff.checker:t.handoff.editor)+'</small>':'')+'</button>').join('')||'<div class="empty">'+(board.tasks.length?'没有匹配的题目。':!board.contests.length?'尚未创建比赛。':readonly()?'暂无题目。':'点击右上角的 ＋ 创建题目。')+'</div>'
}
function detail(){
 const t=current(), root=$('#detail');
 if(!board.contests.length){
   root.innerHTML='<div class="empty firstContest">'+icon('trophy',34)+'<h2>还没有比赛</h2>'+
     (canManage()?'<p>创建第一场比赛后，就可以添加题目或导入题单。</p><button class="primary" data-do="contest">创建第一场比赛</button>':'<p>队长创建比赛后，题目会在这里显示。</p>')+'</div>';
   return
 }
 if(!t){if(readonly()){root.innerHTML='<div class="empty">本场比赛还没有题目</div>';return}root.innerHTML='<div class="empty"><h2>开始一次团队训练</h2>新建第一道题，或请队长导入题单。<br><button class="primary" data-do="create">新建题目</button> <button class="outline" data-do="import">导入题单</button></div>';return}
 if(!t.files.some(f=>f.id===focus)){focus=t.files[0]?.id||'';opened=null}
 const note=drafts[t.id]||{}, scroll=root.scrollTop;
 root.innerHTML='<div class="row taskActions"><div class="tlabel">'+badge(t.category)+'<span class="pts">'+esc(t.points)+' pts</span></div><div class="compact">'+removalButton('deleteTask',t.id,'删除题目')+'<button class="outline matOpen" title="校对分类、题面与附件" data-do="edit">'+icon('import',15)+'导入资料</button><button class="outline" data-do="export">'+icon('download',16)+'导出复盘</button><button class="primary" data-do="pack">'+icon('copy',16)+'选择资料<span id="packCount"></span></button></div></div>'+
 '<h1>'+esc(t.title)+'</h1>'+labelSummary(t)+ownerControls(t)+reviewControls(t)+deliveryLine(t)+
 '<div id="quickBar" hidden></div>'+
 '<div class="statement"><div class="row sectionHead"><h2>'+(t.desc?quickPick('desc','题面')+' ':'')+'题面</h2>'+(t.desc?'<button class="link" data-do="copyDesc">'+icon('copy',14)+'复制题面</button>':'')+'</div>'+
 '<p class="desc">'+esc(t.desc||'')+'</p>'+(!t.desc?readonly()?'<span class="muted">暂无题面</span>':'<button class="matEmpty" data-do="edit"><b>补全题面与附件</b><span>粘贴题面或拖入文件，核对后一次共享</span></button>':'')+'</div>'+
 fileModules(t)+
 '<div class="tabs"><button data-tab="notes" class="'+(tab==='notes'?'active':'')+'">共享记录 <small>'+t.notes.length+'</small></button><button data-tab="events" class="'+(tab==='events'?'active':'')+'">活动记录</button></div>'+
 (tab==='notes'?'<div id="liveNotes"></div>':'')+
 (tab==='notes'?'<form class="composer" id="note"><textarea id="noteInput" maxlength="4000" rows="2" placeholder="记录发现、依据或留给队友的问题…" aria-label="共享记录" required>'+esc(note.text||'')+'</textarea><div class="row"><select aria-label="记录类型" id="kind">'+opts(kinds,note.kind)+'</select><button class="primary">发布记录</button></div></form>':'')+
 [...t[tab]].reverse().map((n,i)=>'<article class="note"><div class="notehead">'+ava(n.by)+'<b>'+esc(n.by)+'</b>'+(n.kind?'<span class="kind k'+kinds.indexOf(n.kind)+'">'+n.kind+'</span><span class="noteId">#'+(n.seq??(t.notes.length-i))+'</span>':'')+'<small title="'+esc(n.time)+'">'+when(n.time)+'</small>'+(n.kind?quickPick('n'+(n.seq??(t.notes.length-i)),'笔记 #'+(n.seq??(t.notes.length-i)))+'<button class="ic" data-copy-note="'+(t.notes.length-1-i)+'" aria-label="复制笔记" title="复制笔记">'+icon('copy',14)+'</button>'+(n.by===me?removalButton('deleteNote',n.seq??(t.notes.length-i),'删除我的笔记'):''):'')+'</div><p>'+esc(n.body)+'</p></article>').join('')+
 (tab==='notes'&&!t.notes.length?'<div class="empty notesEmpty">还没有共享记录</div>':'');
 if(readonly())all('.toolbar button').forEach(b=>b.disabled=true);
 if(opened)preview();
 if($('#note')){
   const cache=()=>drafts[t.id]={text:$('#noteInput').value,kind:$('#kind').value};
   $('#noteInput').oninput=cache;$('#kind').onchange=cache;
   $('#note').onsubmit=e=>{e.preventDefault();act('note',{body:$('#noteInput').value,kind:$('#kind').value},{clearNote:true,text:'记录已共享'})};
 }
 bindQuickPicks(t);
 window.syncSharing?.();
 root.scrollTop=scroll
}
function conversation(){
 if($('#bot').hidden)return;
 if(window.serveAgent&&window.serveAgent())return;
 const t=current(), area=$('#dialogue');
 $('#askbox').hidden=!t||readonly();
 if(!t){area.innerHTML='<div class="empty">选择题目后，助手只会读取该题的材料。</div>';return}
 const follow=area.dataset.task!==t.id||chatSizes[t.id]!==t.chat.length;
 area.dataset.task=t.id;chatSizes[t.id]=t.chat.length;
 $('#scope').innerHTML=icon('file',15)+esc((f=>f?sectionName(f)+' · '+f.name:'本题资料')(t.files.find(f=>f.id===focus)));
 if($('#ask textarea').value!==(chatDrafts[t.id]||''))$('#ask textarea').value=chatDrafts[t.id]||'';
 area.innerHTML=t.chat.map((m,i)=>{
   const bot=m.kind==='bot';
   let text=esc(m.body);
   if(bot&&text.includes('\n\n来源 · ')){
     let [b,source]=text.split('\n\n来源 · ');
     let lines=b.split('\n');
     if(lines[0].includes('条记录 · ')) {
       lines[0]='<strong>'+lines[0]+'</strong>';
       b=lines.join('\n').replace('</strong>\n','</strong>').replace(/(合计 )([0-9.+-]+)/g,'$1<b>$2</b>').replace(/\n(去重后统计|原始行统计)\n/g,'\n\n<b>$1</b>\n');
     }
     text=b+'<span class="src">'+icon('file',14)+' '+source+'</span>';
   }
   if(bot&&m.chart)text=chartHTML(m.chart,text);
   return '<article class="msg '+m.kind+'"><div class="notehead">'+(bot?icon('spark',18):ava(m.by))+'<b>'+esc(m.by)+'</b><small>'+when(m.time)+'</small></div><div class="bubble">'+text+'</div>'+(bot?'<div class="compact"><button class="link" data-note="'+i+'">'+icon('save',14)+'存为笔记</button><button class="link" data-copy="'+i+'">'+icon('copy',14)+'复制</button></div>':'')+'</article>'
 }).join('')||'<div class="empty"><h2>本题助手</h2>添加 CSV 可自动统计，输入关键词可检索题面和记录。也可以让助手整理交接。</div>';
 if(follow)area.scrollTop=t.chat.length===1?0:area.scrollHeight
}
function labelSummary(t){
 const hints=t.hints||[],raw=t.tags||[];
 const pending=t.category==='待确认'&&hints.length;
 return (pending?'<div class="matHint">候选分类　'+hints.map(esc).join(' / ')+(readonly()?'':' <button class="link" data-do="edit">确认分类</button>')+'</div>':'')+
  (raw.length?'<div class="rawLabels"><small>原始标签</small>'+raw.map(v=>'<span>'+esc(v)+'</span>').join('')+'</div>':'')
}
function pendingSummary(t){
 if(!t.pendingFiles?.length)return '';
 return '<div class="matReminder"><b>待补附件 · '+t.pendingFiles.length+'</b>'+
   t.pendingFiles.map(n=>'<div>'+esc(n)+'</div>').join('')+
   '<small>目前只有文件名。'+(readonly()?'请联系队员补充文件。':'请在原网页下载，再将同名文件拖到工作台。')+'</small>'+
   (readonly()?'':'<button type="button" class="link" data-do="attach">补充文件</button>')+'</div>'
}
function edit(t){openMaterials(t)}
function confirmRelease(t){
 modal('放回待认领列表',form('<p>将移除「'+esc(t.title)+'」的全部认领人（'+esc(ownerText(t))+'），进度会回到待认领。'+
   (t.status==='已完成'?'本场已完成数和得分也会相应减少。':'')+'共享记录会保留。</p>','确认清空认领人'),
   ()=>act('status',{id:t.id,status:'待认领',clearOwners:true,version:t.version},{dismiss:true}))
}
function manageOwners(t,review=false){
 const prev=review?(t.reviewers||[]):ownersOf(t), choices=[...new Set([...prev,...board.people])];
 const html='<div class="row ownerHeader"><b>可多选</b><small id="selectedOwners" aria-live="polite"></small></div>'+
   (choices.length>6?'<input id="findOwner" type="search" placeholder="搜索成员" aria-label="搜索成员">':'')+
   '<div class="ownerList">'+choices.map((n,i)=>{
     const hint=[n===me?'我':'',!board.people.includes(n)?'已停用或只读':''].filter(Boolean).join(' · ');
     return '<label class="ownerRow"><input class="check" type="checkbox" data-owner="'+i+'" '+(prev.includes(n)?'checked':'')+'>'+
       ava(n)+'<span>'+esc(n)+'</span><small>'+hint+'</small></label>'
   }).join('')+'<p id="noOwnerMatch" hidden>没有匹配的成员</p></div>'+
   '<div class="muted" id="ownerChange"></div>';
 const picked=()=>all('[data-owner]:checked').map(el=>choices[Number(el.dataset.owner)]);
 modal(review?'选择已复核人员':'管理认领人',form((review?'<p>勾选已完成复核的队员。取消全部勾选可清除复核标记，题目进度和得分保持不变。</p>':'')+html,'保存分工'),async()=>{
   const owners=picked();
   if(review)return act('reviewers',{id:t.id,reviewers:owners,version:t.version},{dismiss:true,text:'已更新复核名单'});
   if(!owners.length&&prev.length)return confirmRelease(t);
   await act('assign',{id:t.id,owners,version:t.version},{dismiss:true,text:'已更新认领人'})
 });
 const update=()=>{
   const next=picked(), plus=next.filter(n=>!prev.includes(n)), minus=prev.filter(n=>!next.includes(n));
   $('#selectedOwners').textContent='已选 '+next.length+' 人';
   const save=$('#mb [type=submit]');
   save.disabled=!plus.length&&!minus.length;
   save.textContent=review?'保存复核名单':!next.length&&prev.length?'清空认领人…':'保存分工';
   $('#ownerChange').textContent=[plus.length?'新增 '+plus.join('、'):'',minus.length?'移除 '+minus.join('、'):''].filter(Boolean).join(' · ')||'勾选队员加入，取消勾选即可移除。';
 };
 all('[data-owner]').forEach(el=>el.onchange=update);update();
 if($('#findOwner'))$('#findOwner').oninput=e=>{
   const q=e.target.value.trim().toLowerCase(),rows=all('.ownerRow');
   rows.forEach((row,i)=>row.hidden=!choices[i].toLowerCase().includes(q));
   $('#noOwnerMatch').hidden=rows.some(row=>!row.hidden)
 }
}
function choose(type){
 const t=current();
 if(!t||readonly())return;
 if(type==='assign')return manageOwners(t);
 modal('更新进度',states.map((v,i)=>'<button class="choose '+(v===t.status?'selected':'')+'" data-choice="'+i+'">'+statusTag(v)+'</button>').join(''));
 all('[data-choice]').forEach(el=>el.onclick=()=>{
   const status=states[Number(el.dataset.choice)];
   if(status===t.status)return closeModal();
   if(status==='待认领'&&ownersOf(t).length)return confirmRelease(t);
   return act('status',{id:t.id,status,version:t.version},{dismiss:true})
 });
}
function leaveTask(t){
 const others=ownersOf(t).filter(n=>n!==me);
 if(!others.length)return confirmRelease(t);
 return act('assign',{id:t.id,owners:others,version:t.version},{text:'已退出协作，其他认领人保持不变'})
}
function preview(){
 const f=current().files.find(f=>f.id===focus);
 if(!f||!opened){$('#filePreview').innerHTML='';return}
 let html='';
 if(opened.rows){
   let seen=new Set();
   html='<div class="tablewrap"><table>'+opened.rows.map((r,i)=>{
    const k=JSON.stringify(r),rep=i&&seen.has(k);if(i)seen.add(k);
    const cell=i?'td':'th';return '<tr class="'+(rep?'repeat':'')+'">'+r.map(v=>'<'+cell+'>'+esc(v)+'</'+cell+'>').join('')+'</tr>'
   }).join('')+'</table></div>';
 }else html='<pre>'+esc(opened.text.slice(0,6000))+(opened.text.length>6000?'\n…':'')+'</pre>';
 $('#filePreview').innerHTML='<div class="preview"><div class="row"><span>'+esc(f.name)+(opened.rows?' · '+opened.count+' 行'+(opened.count>20?'，预览前 20 行':''):'')+'</span><button class="ic" aria-label="收起预览" data-do="fold">'+icon('close')+'</button></div>'+html+'</div>'
}
async function showFile(id){
 const f=current().files.find(f=>f.id===id);
 if(f?.stored&&!f.readable){return binaryInfo(f)}
 if(!f?.readable){msg('仅登记了文件名称与大小 · '+bytes(f.size));return}
 if(focus===id&&opened){opened=null;preview();return}
 focus=id;opened=null;conversation();
 const data=await api({op:'inspect',file:id});
 if(focus===id){opened=data;preview();pane('detail')}
}
function attach(section='problem'){openMaterials(current(),{filesOnly:true,section})}
function taskMd(t){
 const clean=s=>s.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replace(/([\\\x60*_[\]#!|])/g,'\\$1').replace(/^([=-])/gm,'\\$1');
 const lines=['# '+clean(t.title),'',clean(board.team)+' · '+t.category+' · '+t.points+' pts · '+t.status,'','认领人 '+clean(ownerText(t)),'','复核人 '+clean(reviewedBy(t)),...(t.handoff?['','WP 交接 · '+clean(t.handoff.stage)+' · 整理 '+clean(t.handoff.editor||'待定')+' · 复核 '+clean(t.handoff.checker||'待定')+(t.handoff.final?' · 终版 '+clean(t.files.find(f=>f.id===t.handoff.final)?.name||''):'')]:[]),'','## 题面','',clean(t.desc||'未填写'),'','## 附件索引','',
 ...t.files.map(f=>'- '+sectionName(f)+' · '+clean(f.name)+' · '+bytes(f.size)+(f.sha256?' · SHA-256 '+f.sha256:f.readable?'':' · 仅登记'))];
 for(const k of ['已确认','待核实','笔记']){
   lines.push('','## '+k,'');
   for(const n of t.notes.filter(n=>n.kind===k))lines.push('**'+clean(n.by)+'** · '+n.time,'',clean(n.body),'');
 }
 lines.push('','## 活动记录','',...t.events.map(n=>'- '+n.time+' · '+clean(n.by+' '+n.body)));
 return lines.join('\n');
}
function exportMd(){download('Relay-'+current().title+'.md',taskMd(current()))}
function ask(body,submitted=false){
 if(!current()||!body.trim())return;
 if(readonly()&&$('#agentPick').value==='local')return msg('当前比赛只读');
 if(window.sendAgent&&$('#agentPick').value!=='local')return window.sendAgent(body,submitted);
 return act('ask',{body,focus},{clearChat:true})
}
$('#ask textarea').oninput=e=>{if(window.rememberDraft&&$('#agentPick').value!=='local')window.rememberDraft(e.target.value);else chatDrafts[selected]=e.target.value};
$('#ask textarea').onkeydown=e=>{if(e.key==='Enter'&&!e.shiftKey&&!e.isComposing){e.preventDefault();$('#ask').requestSubmit()}};
$('#ask').onsubmit=e=>{e.preventDefault();ask($('#ask textarea').value,true)};
$('#new').onclick=()=>edit();
$('#profile').onclick=()=>{if(board)accountPanel()};
$('#members').onclick=()=>{if(board)accountPanel()};
$('#team').onclick=()=>{if(board)contestPanel()};
$('#help').onclick=()=>modal('本地助手能做什么','<p>本版使用规则计算和关键词加权检索，没有连接大模型或外部平台。</p><p>• CSV 首行视为表头，支持整行去重、合计、均值和范围。输入“统计原始行”可保留重复行。</p><p>• 输入“查找 北站”定位原文。每份附件检索前 3000 行，单行最多 1200 字。</p><p>• 输入“整理交接”或“生成复盘”汇总已有记录。团队复盘只导出共享笔记和动态，不含对话原文。</p><p>所有处理都限定在当前题目。不会执行附件、访问比赛靶场或提交答案。</p>');
$('#scope').onclick=()=>{if($('#agentPick').value!=='local')$('#connect').click();else if(current()?.files.length)showFile(focus).catch(e=>msg(e.message));else $('#help').click()};
$('#search').oninput=list;$('#category').onchange=list;$('#state').onchange=list;
document.addEventListener('keydown',e=>{
 if(e.key==='/'&&!$('#modal').open&&!['TEXTAREA','INPUT','SELECT'].includes(e.target.tagName)){e.preventDefault();pane('list');$('#search').focus()}
});
document.addEventListener('click',async e=>{
 const el=e.target.closest('button');if(!el)return;
 const d=el.dataset;
 try{
 if(d.pane)pane(d.pane);
 if(d.select){selected=d.select;tab='notes';focus='';opened=null;render(true);$('#detail').scrollTop=0;pane('detail')}
 if(d.tab){tab=d.tab;detail()}
 if(d.file)await showFile(d.file);
 if(d.download)await downloadAttachment(d.download);
 if(d.move)moveFile(d.move);
 if(d.copyNote!==undefined)await copyMaterial(current().notes[Number(d.copyNote)].body);
 if(d.q)await ask(d.q);
 if(d.copy){const text=current().chat[Number(d.copy)].body;try{await navigator.clipboard.writeText(text);msg('已复制')}catch{modal('复制内容','<textarea readonly rows="8">'+esc(text)+'</textarea>');$('#mb textarea').select()}}
 if(d.note){const body=current().chat[Number(d.note)].body;tab='notes';await act('note',{kind:'笔记',body},{text:'已存为共享笔记'});pane('detail')}
 switch(d.do){
  case 'close':closeModal();break;
  case 'assign':case 'status':choose(d.do);break;
  case 'claim':await act('claim',{},{text:'已加入本题'});break;
  case 'leave':await leaveTask(current());break;
  case 'edit':edit(current());break;
  case 'contest':newContestForm();break;
  case 'create':edit();break;
  case 'export':exportMd();break;
  case 'pack':openHandoff();break;
  case 'copyDesc':await copyMaterial(current().desc);break;
  case 'attach':attach(d.section);break;
  case 'reviewers':if(!readonly())manageOwners(current(),true);break;
  case 'review':if(!readonly())await act('review',{reviewed:!current().reviewers?.includes(me)});break;
  case 'import':importPanel();break;
  case 'fold':opened=null;preview();break;
 }
 }catch(err){msg(err.message)}
});
