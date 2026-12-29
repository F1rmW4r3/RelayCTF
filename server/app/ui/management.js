'use strict';
const deliveryStages=['待整理','整理中','待复核','需修改','已收录'];
function deliveryLine(t){
 const h=t.handoff, pack=t.files.find(f=>f.id===h?.final);
 if(!h&&readonly()&&!t.files.some(f=>sectionOf(f)!=='problem'))return '';
 const stage=h?.stage||'未安排';
 return '<div class="delivery'+(pack?' filed':'')+'"><div><b>WP 交接</b><span>'+esc(stage)+'</span></div>'+
    (h?'<div class="deliveryPeople"><span>整理 · '+esc(h.editor||'未指定')+'</span><span>复核 · '+esc(h.checker||'未指定')+'</span></div>':
      '<small>初稿、AI 会话和修改稿放 WP 区，终版包放复核区</small>')+
    (readonly()?'':'<button class="link" data-manage-flow>'+ (h?'更新交接':'安排交接')+icon('edit',14)+'</button>')+
    (pack?'<button class="approvedPack" data-download="'+pack.id+'">'+icon('download',14)+'<span>终版 · '+esc(pack.name)+'</span></button>':'')+'</div>'
}
function rolesHTML(h={}){
 const person=(label,key)=>'<label class="field">'+label+'<select id="flow-'+key+'"><option value="">暂不指定</option>'+opts(board.people,h[key])+'</select></label>';
 return '<div class="flowRoles">'+person('WP 整理人','editor')+person('终版复核人','checker')+'</div>'
}
function readRoles(){
 return {editor:$('#flow-editor').value,checker:$('#flow-checker').value}
}
function editDelivery(t){
 const h=t.handoff||{};
 const packs=t.files.filter(f=>sectionOf(f)==='review'&&f.stored&&/\.(zip|7z|rar|tar|tar\.gz|tgz|tar\.xz|tar\.zst|tar\.bz2)$/i.test(f.name));
 modal('WP 交接',form('<div id="deliveryForm"><b>'+esc(t.title)+'</b>'+
    '<p>整理人完善初稿，复核人核对 WP 和 AI 会话，并在复核区上传终版包。</p>'+rolesHTML(h)+
    '<label class="field">交接阶段<select id="flow-stage">'+opts(deliveryStages,h.stage)+'</select></label>'+
    '<div id="flow-final"><label class="field">终版压缩包<select id="flow-pack"><option value="">请选择已上传的压缩包</option>'+
    packs.map(f=>'<option value="'+f.id+'" '+(h.final===f.id?'selected':'')+'>'+esc(f.name)+'</option>').join('')+'</select></label>'+
    '<small>仅指定的复核人能确认收录。'+(packs.length?'请确认包内有 WP 和 AI 会话终稿。':'请先在复核区上传 ZIP、7z 等压缩包。')+'</small></div>'+
    '<small>交接阶段独立于做题进度与题目复核标记。</small></div>','保存交接'),async()=>{
   const handoff={...readRoles(),stage:$('#flow-stage').value,final:$('#flow-pack').value};
   if(handoff.stage==='已收录'&&(handoff.checker!==me||h.checker!==me||h.editor!==handoff.editor))
       return msg('请先保存分工，再由指定复核人确认收录');
   await act('handoff',{id:t.id,version:t.version,handoff},{dismiss:true,text:'交接已更新'})
 });
 const stage=$('#flow-stage');
 stage.onchange=()=>$('#flow-final').hidden=stage.value!=='已收录';
 stage.onchange()
}
function removalButton(op,value,label){
 if(readonly())return '';
 return '<button class="ic removal" title="'+esc(label)+'" aria-label="'+esc(label)+'" data-removal="'+op+'" data-key="'+esc(value)+'">'+icon('trash',16)+'</button>'
}
function confirmRemoval(t,op,key){
 if(!t||readonly())return;
 const params={id:t.id,version:t.version};
 let title,info;
 if(op==='deleteTask'){
   title='题目';info=t.title+' · 含 '+t.files.length+' 个附件和 '+t.notes.length+' 条笔记'
 }else if(op==='deleteFile'){
   const f=t.files.find(f=>f.id===key);
   if(!f)return;
   title='附件';info=sectionName(f)+' · '+f.name+(t.handoff?.final===key?'，移除后须重新复核':'');
   params.file=key
 }else if(op==='deleteNote'){
   title='笔记';info=t.title+' · 我的笔记 #'+key;params.seq=Number(key)
 }else return;
 modal('删除'+title+'？',form('<div class="removeConfirm"><b>'+esc(info)+'</b><p>删除后全队将看不到这项内容。队长可从回收站恢复，操作会记入日志。</p>'+
    '<small>已下载、导出或另行保存的副本不受影响。</small></div>','移入回收站'),()=>act(op,params,{dismiss:true,text:title+'已移入回收站'}))
}
function diskLabel(n){
 return n>=1024**3?(n/1024**3).toFixed(1)+' GiB':bytes(n)
}
async function adminPanel(view='audit',page=1){
 if(!canManage())return;
 modal('队长后台','<div id="adminLoading">正在读取管理记录…</div>');
 const loading=$('#adminLoading');
 try{
   const d=await api({op:'adminOverview',view,page});
   if(locked||!$('#modal').open||loading!==$('#adminLoading'))return;
   const contests=new Map(d.contests.map(c=>[c.id,c]));
   const trash=view==='trash';
   const metric=(name,val,sub)=>'<div><small>'+name+'</small><b>'+val+'</b><small>'+sub+'</small></div>';
   const rows=d.rows.map(r=>{
      const c=contests.get(r.cid);
      return '<div class="auditRow"><div><small>'+esc(new Date(r.at).toLocaleString('zh-CN',{hour12:false}))+' · '+esc(c?.name||'团队')+'</small>'+
         '<div><strong>'+esc(r.actor)+'</strong>　'+esc(r.action)+'　'+esc(r.label)+'</div></div>'+
         (trash?(c?.archived?'<small>已归档</small>':'<button class="outline" data-restore="'+r.id+'">恢复</button>'):'')+'</div>'
   }).join('');
   modal('队长后台','<section id="adminPanel"><div class="adminHeader"><small>团队工作台 · v'+esc(d.version)+'</small>'+
     '<button class="link" id="adminPeople">成员与邀请</button><button class="link" id="adminContests">比赛管理</button></div>'+
     '<div class="adminMetrics">'+metric('启用账号',d.people+' 人',d.disabled+' 人停用 · '+d.invites+' 个有效邀请')+
     metric('比赛',d.contests.length+' 场',d.contests.filter(c=>c.archived).length+' 场已归档')+
     metric('数据库',diskLabel(d.size),'暂存上传 '+diskLabel(d.staged))+
     metric('磁盘可用',diskLabel(d.free),'总量 '+diskLabel(d.total))+'</div>'+
     '<div class="adminTabs"><button data-admin-view="audit" aria-pressed="'+!trash+'">操作日志</button>'+
     '<button data-admin-view="trash" aria-pressed="'+trash+'">回收站 · '+d.trash+'</button></div>'+
     '<p>'+(trash?'回收站保留原件，仍占用空间。请先恢复比赛和所属题目，再恢复单个附件或笔记。':'记录团队设置、比赛管理、交接更新、删除与恢复。单题的其他操作见题内活动记录。')+'</p>'+
     '<div class="adminRows">'+(rows||'<div class="empty">'+(trash?'回收站为空':'暂无管理记录')+'</div>')+'</div>'+
     '<div class="row"><button id="adminBack" class="outline" '+(page===1?'disabled':'')+'>上一页</button><small>第 '+page+' 页</small><button id="adminNext" class="outline" '+(!d.more?'disabled':'')+'>下一页</button></div></section>');
   $('#adminPeople').onclick=accountPanel;
   $('#adminContests').onclick=contestPanel;
   for(const el of all('[data-admin-view]'))el.onclick=()=>adminPanel(el.dataset.adminView);
   $('#adminBack').onclick=()=>adminPanel(view,page-1);
   $('#adminNext').onclick=()=>adminPanel(view,page+1);
   for(const el of all('[data-restore]'))el.onclick=()=>{
     const r=d.rows.find(row=>row.id===Number(el.dataset.restore));
     modal('恢复到原比赛？',form('<p>'+esc(contests.get(r.cid)?.name)+' · '+esc(r.label)+'</p><p>恢复后全队可见，不会覆盖同名内容。</p>','确认恢复'),async()=>{
        await api({op:'restore',entry:r.id,contest:r.cid});
        await sync(true);
        if(!locked)await adminPanel('trash',d.rows.length===1&&page>1?page-1:page)
     })
   }
 }catch(e){if(loading===$('#adminLoading'))msg(e.message)}
}
document.addEventListener('click',e=>{
 const el=e.target.closest('button');
 if(!el)return;
 const d=el.dataset;
 if(d.removal)confirmRemoval(current(),d.removal,d.key);
 if(d.manageFlow!==undefined&&current()&&!readonly())editDelivery(current());
 if(el.id==='quickDeliver')openMaterials(null,{quick:true,dropped:true,section:'wp'});
 if(el.id==='adminOpen')adminPanel()
});
