"use strict";
const appVersion=document.documentElement.dataset.version;
const canManage=()=>board?.user?.role==='队长';
const readonly=()=>!board?.contests.length||!!board.archived||board?.user?.role==='访客';
const score=()=>board.tasks.reduce((sum,t)=>sum+(t.status==='已完成'?Number(t.points):0),0);

function refreshAccess(){
 document.body.classList.toggle('readOnly',readonly());
 document.body.classList.toggle('limited',!canManage());
 $('#new').hidden=readonly();
 $('#quickDeliver').hidden=readonly();
 $('#import').hidden=readonly()||!canManage();
 window.refreshCatalog?.();window.refreshMaterialBinding?.();
 $('#profile').title=me+' · '+board.user.role+' · 账号与成员';
 renderPresence();
}
function resetLogin(){
 if(locked)return;
 locked=true;
 sessionStorage.removeItem('relayToken');
 location.reload();
}
function loginForm(mode){
 $('#profile').textContent='未登录';
 $('#connection').textContent='等待登录';
 const first=mode==='bootstrap',signup=mode==='register',newUser=first||signup;
 const title=first?'创建队长账号':signup?'使用邀请加入':'登录团队工作台';
 const intro=first?'请自定用户名和密码。队长请在云服务器终端运行 sudo relay-ip code 获取一次性初始化码。':signup?'请输入队长发给你的单次邀请码。':'使用你的 RelayCTF 账号继续。';
 const body='<p>'+intro+'</p>'+field('name','用户名',24)+
   '<label class="field">密码<input type="password" name="password" required minlength="8" maxlength="128" placeholder="至少 8 个字符" autocomplete="'+(newUser?'new-password':'current-password')+'"></label>'+
   (newUser?field('code',first?'初始化码':'邀请码',100):'');
 modal(title+' · v'+appVersion,form(body,first?'创建并进入':signup?'注册并加入':'登录')+
   (first?'':'<button class="link subAction" id="toggleSign">'+(signup?'已有账号，返回登录':'使用邀请码注册')+'</button>')+'<footer>'+$('#filing').innerHTML+'</footer>',async data=>{
    const result=await api({op:mode,...data,code:data.code?.trim()});
    token=sessionStorage.relayToken=result.token;
    me=result.user.name;
    locked=false;
    closeModal();
    await sync(true);
 },true);
 if(!first)$('#toggleSign').onclick=()=>loginForm(signup?'login':'register');
}
function handle(fn){
 return async e=>{
    const el=e.currentTarget;
    el.disabled=true;
    try{await fn(e)}catch(err){msg(err.message)}finally{el.disabled=false}
 };
}
function accountPanel(){
 const roster=board.roster;
 const members=roster.map((u,i)=>
   '<div class="person">'+ava(u.name)+'<span>'+esc(u.name)+(u.name===me?'（我）':'')+'</span><small>'+(u.disabled?'已停用':(online.includes(u.name)?'在线 · ':'')+u.role)+'</small>'+
   (canManage()&&u.role!=='队长'?'<button class="link" data-manage="'+i+'">管理</button>':'')+'</div>').join('');
 modal('账号与成员','<div class="row"><button class="outline" id="password">修改密码</button><button class="outline" id="logout">退出登录</button></div>'+
   (canManage()?'<button id="adminOpen" class="outline">'+icon('chart')+'队长后台 · 日志与回收站</button>':'')+
   '<div class="people">'+members+'</div>'+
   (canManage()?'<div class="row"><button class="primary" id="invite">邀请成员</button><button class="link" id="revokeAll">撤销未用邀请</button></div>':''));
 $('#logout').onclick=handle(async()=>{await api({op:'logout'});resetLogin()});
 $('#password').onclick=()=>modal('修改密码',form(field('old','当前密码',128,'','password')+field('password','新密码，至少 8 个字符',128,'','password')+'<p>修改后其他设备将退出登录。</p>','保存密码'),async p=>{
    await api({op:'password',...p});closeModal();msg('密码已更新')
 });
 if(!canManage())return;
 $('#invite').onclick=()=>modal('邀请成员',form('<label class="field">加入后的角色<select name="role">'+opts(['队员','访客'])+'</select></label><p>队员能更新比赛记录，访客只能查看和下载。邀请码 24 小时内有效，只能使用一次。</p>','生成邀请码'),async p=>{
   const {code}=await api({op:'invite',...p});
   modal('邀请'+p.role,'<p>请私下发送给队友。对方可在登录页选择「使用邀请码注册」。</p><input readonly id="inviteCode" value="'+esc(code)+'"><button id="copyInvite" class="primary subAction">复制邀请码</button>');
   $('#copyInvite').onclick=handle(async e=>{
     $('#inviteCode').select();
     try{await navigator.clipboard.writeText(code);$('#copyInvite').textContent='已复制'}catch{msg('已选中，请手动复制')}
   })
 });
 $('#revokeAll').onclick=()=>modal('撤销未使用的邀请码',form('<p>所有尚未使用的邀请会失效，现有成员不受影响。</p>','确认撤销'),async()=>{
    await api({op:'revokeInvites'});closeModal();msg('已撤销所有未使用的邀请')
 });
 all('[data-manage]').forEach(el=>el.onclick=()=>{
   const u=roster[Number(el.dataset.manage)];
   modal('管理成员 · '+u.name,form('<label class="field">角色<select name="role">'+opts(['队员','访客'],u.role)+'</select></label>'+
     '<label><input class="check" type="checkbox" name="disabled" '+(u.disabled?'checked':'')+'> 停用账号</label><p>保存变更后，此账号需要重新登录。既有署名和分工会保留。</p>','保存权限'),async p=>{
      await api({op:'member',name:u.name,role:p.role,disabled:!!p.disabled});closeModal();await sync(true);accountPanel()
   })
 })
}
function switchContest(id){
 sessionStorage.relayContest=String(id);
 sessionStorage.removeItem('relaySelected');
 location.reload();
}
function newContestForm(){
 modal('新建比赛',form(field('name','比赛名称',40),'创建并切换'),p=>act('newContest',p));
}
function contestPanel(){
 if(!board.contests.length){
    if(canManage())newContestForm();
    else msg('请等待队长创建第一场比赛。');
    return
 }
 const contests=board.contests.map(c=>
   '<button class="choose contest '+(c.id===contest?'selected':'')+'" data-contest="'+c.id+'">'+icon('trophy')+'<span>'+esc(c.name)+' · #'+c.id+(c.archived?' · 已归档':'')+'</span><small>'+c.done+' / '+c.total+' · '+c.score+' pts</small></button>').join('');
 modal('比赛管理',contests+'<div class="contestActions">'+
   (canManage()?'<button class="primary" id="newContest">＋ 新建比赛</button>'+
   (board.archived?'':'<button class="outline" id="rename">修改名称</button>')+
   '<button class="outline" id="archive">'+(board.archived?'恢复比赛':'归档本场')+'</button>':'')+
   '</div><button class="link" id="report">'+icon('download')+' 导出本场复盘</button><p>各场题目与记录独立。切换比赛会清空本页未发送的草稿。</p>');
 all('[data-contest]').forEach(el=>el.onclick=()=>Number(el.dataset.contest)===contest?closeModal():switchContest(el.dataset.contest));
 $('#report').onclick=()=>{
    const done=board.tasks.filter(t=>t.status==='已完成').length;
    const md=['# '+board.team.replace(/[<>#\[\]]/g,''),'','已完成 '+done+' / '+board.tasks.length+' · '+score()+' pts','',...board.tasks.map(taskMd)];
    download('Relay-'+board.team+'.md',md.join('\n\n'));closeModal()
 };
 if(!canManage())return;
 $('#newContest').onclick=newContestForm;
 if($('#rename'))$('#rename').onclick=()=>modal('修改比赛名称',form(field('name','比赛名称',40,board.team),'保存'),p=>act('rename',p,{dismiss:true}));
 $('#archive').onclick=()=>modal(board.archived?'恢复比赛':'归档本场比赛',form('<p>'+esc(board.team)+(board.archived?' 将重新开放编辑。':' 将变为只读，仍可检索和导出复盘。')+'</p>','确认'),()=>act('archive',{archived:!board.archived},{dismiss:true}));
}
function importPanel(){
 const help='<p>支持 UTF-8 JSON、CTFd 题目列表响应和 CSV。仅导入标题、分类、分值与题面。每批最多 200 题，512 KiB。</p>';
 modal('导入题单',form(help+'<input type="file" accept=".json,.csv" id="manifest"><p>或直接粘贴题单</p>'+
    '<textarea name="source" rows="5" placeholder="title,category,points,desc"></textarea>','预览题单'),async p=>{
    const file=$('#manifest').files[0];
    if(file&&file.size>524288)throw Error('请使用 512 KiB 以内的题单');
    const source=file?await file.text():p.source;
    const rev=board.rev;
    const plan=await api({op:'plan',source});
    const summary='新增 '+plan.items.length+' 题，跳过 '+plan.skipped+' 个同名同类型题目。';
    if(!plan.items.length)throw Error(summary);
    const list=plan.items.map(item=>'<div class="lineState">'+badge(item.category)+'<b>'+esc(item.title)+'</b><small>'+esc(item.pts)+' pts</small></div>').join('');
    modal('确认导入',form('<p>'+summary+'</p><div class="manifest">'+list+'</div>','导入 '+plan.items.length+' 题'),async()=>{
       if(await act('import',{rev,source},{dismiss:true,text:summary})){
         $('#search').value=$('#category').value=$('#state').value='';list()
       }
    })
 })
}
$('#import').onclick=importPanel;
function notifyChanges(old,next){
 const removed=old.tasks.filter(t=>!next.tasks.some(n=>n.id===t.id));
 if(removed.length&&!$('#modal').open)msg('队友已移除 '+removed.length+' 题 · '+removed[0].title+'，可联系队长恢复');
 const changed=next.tasks.filter(t=>t.version!==old.tasks.find(a=>a.id===t.id)?.version);
 if(!changed.length)return;
 const added=changed.filter(t=>!old.tasks.some(x=>x.id===t.id));
 if(added.length){
   $('#updates').classList.add('unread');
   if(!$('#modal').open)msg('新增 '+added.length+' 题 · '+added.slice(0,3).map(t=>t.title).join('、')+(added.length>3?'…':''));
   return
 }
 $('#updates').classList.add('unread');
 const t=changed[0],event=t.events.at(-1);
 if(!$('#modal').open)msg(t.title+' · '+(event&&old.tasks.find(i=>i.id===t.id)?.events.length!==t.events.length?event.by+' '+event.body:'有新消息'))
}
$('#updates').onclick=()=>{
 if(!board)return;
 $('#updates').classList.remove('unread');
 const events=board.tasks.flatMap(t=>t.events.map((ev,index)=>({...ev,t,index}))).sort((a,b)=>b.time.localeCompare(a.time)||b.index-a.index).slice(0,60);
 modal('全队动态',events.map(e=>'<button class="choose event" data-jump="'+e.t.id+'">'+ava(e.by)+'<span><b>'+esc(e.t.title)+'</b> · '+esc(e.by)+' '+esc(e.body)+'</span><small>'+when(e.time)+'</small></button>').join('')||'<p>尚无活动记录。</p>');
 all('[data-jump]').forEach(el=>el.onclick=()=>{
    closeModal();selected=el.dataset.jump;tab='events';focus='';opened=null;render(true);pane('detail');$('#detail').scrollTop=0
 })
};
function asBase64(file){
 return new Promise((resolve,reject)=>{
   const reader=new FileReader();
   reader.onload=()=>resolve(reader.result.split(',')[1]);
   reader.onerror=()=>reject(Error('文件读取失败'));
   reader.readAsDataURL(file)
 })
}
function fileButton(f){
 return '<span class="fileGroup">'+quickPick('f'+f.id,f.name)+'<button class="file" data-file="'+f.id+'">'+icon(/\.csv$/i.test(f.name)?'table':'file',17)+'<span>'+esc(f.name)+'</span><small>'+(f.readable||f.stored?bytes(f.size):'仅登记')+'</small></button>'+
  (f.stored||f.readable?'<button class="ic" title="下载附件" aria-label="下载 '+esc(f.name)+'" data-download="'+f.id+'">'+icon('download',16)+'</button>':'')+
  (readonly()?'':'<button class="ic moveFile" aria-label="移动 '+esc(f.name)+'" data-move="'+f.id+'">移动</button>'+removalButton('deleteFile',f.id,'删除附件 '+f.name))+'</span>'
}
function binaryInfo(f){
 modal('附件详情','<p>'+esc(f.name)+' · '+bytes(f.size)+'</p><p>SHA-256</p><pre>'+esc(f.sha256)+'</pre><p>请在隔离环境中处理未知附件。</p><button class="primary" data-download="'+f.id+'">下载附件</button>')
}
function download(name,content,mime='text/markdown;charset=utf-8'){
 const url=URL.createObjectURL(new Blob([content],{type:mime}));
 const a=document.createElement('a');a.href=url;
 a.download=name.replace(/[\\/:*?"<>|\x00-\x1f]/g,'-');
 a.click();setTimeout(()=>URL.revokeObjectURL(url),30000)
}
async function downloadAttachment(id){
 const f=current().files.find(f=>f.id===id);
 if(!f?.partSize)return download(f.name,await attachmentData(f),'application/octet-stream');
 const cid=contest, user=board.user.uid, stop=new AbortController();
 const cancel=()=>stop.abort();
 let writer=null, finished=false;
 const chunks=[];
 try{
   if(f.size>64*1024**2&&window.showSaveFilePicker){
      const handle=await window.showSaveFilePicker({suggestedName:f.name});
      writer=await handle.createWritable()
   }
   modal('下载附件','<p id="downText" role="status"></p><progress id="downProgress" value="0" max="'+f.size+'"></progress><small class="muted">关闭窗口将取消下载</small>');
   const label=$('#downText'), progress=$('#downProgress');
   $('#modal').addEventListener('close',cancel);
   label.textContent=f.name;
   await readParts(f,async(data,received)=>{
     if(label!==$('#downText')||!$('#modal').open||cid!==contest||board?.user?.uid!==user)throw new DOMException('下载已取消','AbortError');
     if(writer)await writer.write(data);
     else chunks.push(new Blob([data]));
     progress.value=received;
     label.textContent=f.name+' · '+bytes(received)+' / '+bytes(f.size)
   },stop.signal,cid);
   if(stop.signal.aborted)return;
   if(writer)await writer.close();
   else download(f.name,new Blob(chunks),'application/octet-stream');
   finished=true;
   if(label===$('#downText'))closeModal();
   msg('已校验全部分块')
 }catch(e){
   if(e.name!=='AbortError')throw e
 }finally{
   $('#modal').removeEventListener('close',cancel);
   if(writer&&!finished)await writer.abort().catch(()=>{})
 }
}
async function decodedFile(result,expected=result.sha256){
 const raw=atob(result.data), data=new Uint8Array(raw.length);
 for(let i=0;i<raw.length;i++)data[i]=raw.charCodeAt(i);
 const hash=await crypto.subtle.digest('SHA-256',data);
 if(Array.from(new Uint8Array(hash),v=>v.toString(16).padStart(2,'0')).join('')!==expected)
    throw Error('校验值与附件索引不符，已停止下载');
 return data
}
async function readParts(f,consume,signal,cid=contest){
 for(let part=0,at=0;at<f.size;part++){
    const result=await api({op:'downloadPart',file:f.id,part,contest:cid},signal);
    const data=await decodedFile(result);
    if(result.part!==part||data.length!==Math.min(f.partSize,f.size-at))throw Error('附件分块不完整');
    at+=data.length;
    await consume(data,at)
 }
}
async function attachmentData(f){
 if(!f||!(f.readable||f.stored))throw Error('该附件仅登记了名称与大小');
 if(f.partSize)throw Error('请使用分块下载');
 return decodedFile(await api({op:'download',file:f.id}),f.sha256)
}
async function boot(){
 try{
    const info=await api({op:'info'});
    if(!appVersion||info.version!==appVersion){
       locked=true;
       modal('工作台版本不一致','<p>请刷新网页，确认已连接最新的团队服务。</p>',null,true);
       return;
    }
    window.joinedTeam=info.joined;
    if(info.protected!==true)throw Error('请使用开启账号验证的团队服务。');
    if(info.first){
       token='';
       sessionStorage.removeItem('relayToken');
       sessionStorage.removeItem('relaySelected');
       sessionStorage.removeItem('relayContest');
       selected='';contest=1;
    }
    if(!token){
       locked=true;
       loginForm(info.first?'bootstrap':'login')
    }else await sync(true);
 }catch(e){msg(e.message)}
}
boot();
startTeamUpdates();

function chartHTML(chart,text){
 const max=Math.max(...chart.values.map(([,v])=>Number(v)));
 const rows=chart.values.map(([key,n])=>'<div class="barLine"><span title="'+esc(key)+'">'+esc(key)+'</span><progress max="'+max+'" value="'+Number(n)+'"></progress><b>'+esc(n)+'</b></div>').join('');
 const graph='<section class="breakdown"><h3>'+icon('chart',15)+esc(chart.label)+'分组 · '+esc(chart.metric)+'</h3>'+rows+'</section>';
 return text.replace('<span class="src">',graph+'<span class="src">')
}
