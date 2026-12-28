"use strict";
(()=>{
 const labels=accessUI.titles;
 const isAPI=c=>c==='deepseek_api';
 const keyStatus=info=>info.configured?'使用本机环境变量中的密钥':'每次发送时输入密钥';
 const pick=$('#agentPick'),channel=$('#channel'),area=$('#dialogue'),question=$('#ask textarea');
 const active=()=>pick.value, room=()=>active()+'_'+selected+'_'+(selectedInfo().sid||'main');
 const state={tid:'',rev:0,clients:{}},scratch={},preferred={},reports={};
 let codexModel='',catalog=null;
 function showModels(){
   const field=$('#modelChoice');
   if(!field||!catalog?.models?.length)return;
   if(!catalog.models.some(m=>m.id===codexModel))codexModel='';
   field.hidden=false;
   const select=$('#codexModel');
   select.innerHTML='<option value="">沿用本机配置'+(catalog.configured?' · '+esc(catalog.configured):'')+'</option>'+
     catalog.models.map(m=>'<option value="'+esc(m.id)+'">'+esc(m.id)+(m.default?' · 客户端推荐':'')+'</option>').join('');
   select.value=codexModel;
   select.onchange=()=>{codexModel=select.value;if(active()==='codex')conversation()};
 }
 function runDetails(m){
   const parts=[m.model,m.seconds!=null?m.seconds+' 秒':'',m.tokens?m.tokens.toLocaleString()+' tokens':''].filter(Boolean);
   return parts.length?'<div class="runDetails">'+esc(parts.join(' · '))+'</div>':'';
 }
 const selectedInfo=(c=active())=>state.tid===selected?state.clients[c]||{}:{};
 let remote=false, loading=false,lastView='',live=null;
 const status=(c,info)=>info.seen?'最近调用 '+when(info.seen):info.linked?'等待客户端首次读取':'尚未授权';
 const formatTime=()=>new Date().toISOString();
 const card=(iconKey,title,text)=>'<div class="agentTip">'+icon(iconKey,18)+'<div><b>'+esc(title)+'</b><p>'+esc(text)+'</p></div></div>';
 async function desk(action,p={},c=active(),tid=selected){
    const packet={contest,action,client:c,tid,sid:state.tid===tid?state.clients[c]?.sid:undefined,...p};
    const res=await fetch('/desk',{method:'POST',headers:{'X-Relay-Session':token,'X-Relay-UI':'1','Content-Type':'application/json'},body:JSON.stringify(packet)});
    const body=await res.json();
    if(body.remote){remote=true;unwatch();state.rev=0;return {clients:{},rev:0}}
    if(!res.ok)throw Error(body.error||'无法连接本机工作台');
    return body
 }
 function apply(b,tid){
   if(tid!==selected||b.same||!b.clients)return;
   if(state.tid===tid&&state.rev>b.rev)return;
   Object.assign(state,b,{tid}); window.joinedTeam=!!b.joined;
   updateSharing(b.clients,b.rev);
   if(!home&&!$('#bot').hidden&&active()!=='local')window.serveAgent();
 }
 async function refresh(force=false){
    const tid=selected;
    if(!board||!tid||remote||loading)return;
    loading=true;
    try{apply(await desk('state',{rev:force||state.tid!==tid?-1:state.rev}),tid)}
    catch(e){$('#agentInfo').textContent='本机工作台暂不可用。'}
    finally{loading=false;if(tid!==selected&&!remote)refresh(true)}
 }
 function unwatch(){
   if(live)live.abort();
   live=null
 }
 async function watch(c,tid,sid){
   const k=room();
   if(live?.key===k)return;
   unwatch();
   const ctrl=new AbortController();ctrl.key=k;live=ctrl;
   try{
     const response=await fetch('/desk',{method:'POST',signal:ctrl.signal,headers:{'X-Relay-Session':token,'Content-Type':'application/json','X-Relay-UI':'1'},body:JSON.stringify({action:'watch',tid,client:c,sid})});
     if(!response.ok||!response.body)return;
     const reader=response.body.getReader(),dec=new TextDecoder();
     let rest='';
     for(;;){
       const {value,done}=await reader.read();if(done||live!==ctrl||room()!==k)break;
       rest+=dec.decode(value,{stream:true});
       const lines=rest.split('\n');rest=lines.pop();
       for(const line of lines){
         if(!line)continue;
         const frame=JSON.parse(line);
         if(!frame.running){await refresh(true);return}
         const bubble=$('#liveText');
         if(bubble&&frame.partial&&frame.rev>=state.rev){
           const pinned=area.scrollHeight-area.scrollTop-area.clientHeight<85;
           bubble.textContent=frame.partial;
           if(pinned)area.scrollTop=area.scrollHeight;
         }
       }
     }
   }catch(e){if(e.name!=='AbortError')$('#agentInfo').textContent='流连接中断，正在同步会话。'}
   finally{if(live===ctrl)live=null}
 }
 const activeSession=()=>selectedInfo().sessions?.find(s=>s.id===selectedInfo().sid);
 function sessionRow(info){
   $('#sessions').hidden=remote||!current()||!info.sid;
   if($('#sessions').hidden)return;
   const select=$('#threadSelect');
   select.innerHTML=info.sessions.map(s=>'<option value="'+esc(s.id)+'">'+(s.saved?'★ ':'')+esc(s.name)+(s.busy?' · 处理中':'')+'</option>').join('');
   select.value=info.sid;
   $('#threadEdit').title=info.saved?'已在本机保存 · 管理会话':'临时会话 · 管理会话';
 }
 async function manage(action,p={}){
   const tid=selected,c=active(),k=room();
   const b=await desk(action,p,c,tid);
   if(['delete','clear'].includes(action))delete scratch[k];
   if($('#modal').open)closeModal();
   apply(b,tid);
 }
 function editSession(create=false){
   const info=selectedInfo(),s=activeSession();
   if(!s)return;
   const saveLabel=info.saved?'取消本机保存':'在本机保存';
   const body='<label class="field">会话名称<input required maxlength="40" name="name" value="'+(create?'':esc(s.name))+'" placeholder="例如，赛前交接"></label>';
   const extra=create?'<p>会话的消息和草稿独立。共享笔记可在发送前取消附带。</p>':
     '<div class="saveChoice"><b>'+(info.saved?'已保存在本机':'临时会话')+'</b><p>'+(info.saved?'已保存的消息将在重启后恢复。取消保存会删除本地副本，当前消息仍在内存中。':'重启工作台后清除。选择保存会在个人电脑的数据库内保留最近 32 条消息。')+'</p><button id="keepSession" class="outline">'+saveLabel+'</button></div>'+
     (s.id!=='main'?'<button class="danger link" id="deleteSession">删除会话</button>':'');
   modal(create?'新建个人会话':'管理个人会话',form(body,create?'新建会话':'保存名称')+extra,p=>manage(create?'new':'rename',{name:p.name}));
   if(!create){
     $('#keepSession').onclick=()=>{if(info.saved)modal('取消本机保存',form('<p>将移除该会话的磁盘副本。当前对话保留至程序退出。</p>','确认取消'),()=>manage('save',{keep:false}));else manage('save',{keep:true}).catch(e=>msg(e.message))};
     if(s.id!=='main')$('#deleteSession').onclick=()=>modal('删除个人会话',form('<p>将删除“'+esc(s.name)+'”及其本机记录，不影响团队笔记。</p>','确认删除'),()=>manage('delete'));
   }
 }
 $('#threadSelect').onchange=e=>manage('switch',{target:e.target.value}).catch(e=>{msg(e.message);refresh(true)});
 $('#threadNew').onclick=()=>editSession(true);
 $('#threadEdit').onclick=()=>editSession(false);
 function localUI(){
   unwatch();$('#sessions').hidden=true;$('#useContext').hidden=true;$('#cite').hidden=true;
   $('#shortcut').textContent='去重统计';$('#shortcut').dataset.q='按整行去重，统计表格';
   $('#agentInfo').textContent='本地规则与检索 · 不调用外部模型';
   $('#agentInfo').className='';
   $('#include').hidden=true;$('#useDesc').hidden=true;$('#useText').hidden=true;channel.hidden=true;
   $('#askbox .hint').textContent='本地助手对话对队友可见';
   question.placeholder='问本题数据，或输入关键词检索…';
   question.setAttribute('aria-label','问本地助手');
   $('#ask button.primary').disabled=false;
 }
 const grants={};
 let shareRev=-1,updating=false,sharing=false;
 const recipient=accessUI.target;
 const shortName=accessUI.short;
 const grant=c=>grants[c]||{};
 function chooseClient(c){
    if(!accessUI.clients.includes(c))return;
    accessUI.remember(c);
    all('[data-agent-target]').forEach(el=>el.value=c);
    window.showSharing()
 }
 document.addEventListener('change',e=>{
    if(e.target?.dataset?.agentTarget!==undefined)chooseClient(e.target.value);
 });
 const picked=()=>[...(materialChoices.get(contest+'/'+selected)||[])];
 function grantText(info){
   const s=info.scope;
   if(!s)return '共享笔记、活动和分工'+(info.statement?'、题面':'');
   if(s.mode==='notes')return '全部笔记 · 实时';
   const names=s.items.map(i=>i==='desc'?'题面':i==='progress'?'进度':i.startsWith('n')?'#'+i.slice(1):'附件清单');
   return '已选 '+names.length+' 项 · '+names.slice(0,5).join('、')+(names.length>5?'…':'')+' · v'+s.version;
 }
 function grantTitle(info){
    return info.scope?.title||board.tasks.find(t=>t.id===info.linked)?.title||'其他比赛的题目'
 }
 function updateSharing(clients,rev){
    if(rev<shareRev)return;
    shareRev=rev;
    for(const c of accessUI.clients){
       const info=clients[c];
       if(info)grants[c]={linked:info.linked,scope:info.scope,grantId:info.grantId,seen:info.seen,statement:info.statement};
    }
    window.showSharing();
 }
 window.syncSharing=async()=>{
    if(!token||!board||remote||locked||updating)return;
    updating=true;
    try{
      const c=recipient(),b=await desk('sharing',{},c,'');
      if(b.grants)updateSharing(b.grants,b.rev);
      else if(remote)window.showSharing()
    }catch{}finally{updating=false}
 };
 function grantRow(c,t){
    const info=grant(c);
    if(!info.linked)return '';
    const who=' data-client="'+c+'"';
    return '<div class="shareRow"><span><b>'+shortName(c)+'</b> 可读'+(info.linked===t.id?'本题':'「'+esc(grantTitle(info))+'」')+' · '+esc(grantText(info))+
      (info.seen?' · 最近调用 '+when(info.seen):' · 等待客户端读取')+'</span>'+
      '<button class="link" data-agent-action="status"'+who+'>查看</button><button class="link" data-agent-action="unshare"'+who+'>撤销授权</button></div>';
 }
 window.showSharing=()=>{
    const el=$('#quickBar'),t=current();
    if(!el||!t)return;
    const c=recipient(),shareInfo=grant(c),label=shortName(c);
    const ids=picked(),s=shareInfo.scope,here=shareInfo.linked===t.id;
    const same=here&&s?.mode==='picked'&&s.version===t.version&&ids.length===s.items.length&&ids.every(i=>s.items.includes(i));
    const liveNotes=$('#liveNotes');
    if(liveNotes){
       liveNotes.hidden=!!ids.length||remote;
       const action=here&&s?.mode==='notes'?'<span>正在共享本题全部笔记</span>':'<button class="link" data-agent-action="allNotes">'+icon('spark',14)+'只读本题全部笔记</button>';
       const html=accessUI.selector()+action;
       if(liveNotes.innerHTML!==html)liveNotes.innerHTML=html;
    }
    const linked=accessUI.clients.map(client=>grantRow(client,t)).join('');
    el.hidden=!ids.length&&!linked;
    if(el.hidden)return;
    const selection=ids.length?'<div class="shareRow"><b>已勾选 '+ids.length+' 项'+(ids.some(i=>i.startsWith('f'))?' · 附件仅清单':'')+'</b>'+
      (!remote?accessUI.selector()+(same?'<span>已共享</span>':'<button class="primary" data-agent-action="picked">'+icon('spark',15)+(shareInfo.linked?'替换 '+label+' 资料':'供 '+label+' 读取')+'</button>'):'')+
      '<button class="link" data-agent-action="copyPicked">复制所选</button><button class="link" data-agent-action="unpick">清空勾选</button></div>':'';
    const html=selection+linked;
    if(el.innerHTML!==html)el.innerHTML=html;
 };
 window.addEventListener?.('focus',()=>window.syncSharing());
 window.shareMaterials=async(t,ids,panel=null,mode='picked',fromSetup=false,c=recipient())=>{
   if(sharing||!t||t.id!==selected||locked||!accessUI.clients.includes(c))return;
   if(mode==='picked'&&!ids.length)throw Error('请先勾选要共享的资料。');
   const tid=t.id,check=()=>!locked&&tid===selected&&(!panel||$('#modal').open&&$('.handoff')===panel)
      &&(fromSetup?fromSetup.live():recipient()===c);
   const before=fromSetup?fromSetup.grantId||'':grant(c).grantId||'';
   sharing=true;
   try{
      if(!fromSetup){
        if(c==='deepseek'){
           const env=await scan();
           if(!check())return;
           if(remote)throw Error(accessUI.remoteHint);
           if(env?.error){inventory=null;throw Error(env.error)}
           if(!['matched','manual'].includes(env.desktop))return await setup('desktop',c,'mcp');
        }else{
           const cfg=await desk('config',{},c,tid);
           if(!check())return;
           if(remote)throw Error(accessUI.remoteHint);
           if(cfg.setup?.status!=='matched'&&(!grant(c).seen||cfg.setup?.operation))return await setup('desktop',c,'mcp');
        }
      }
      if(shareRev<0){
         const snapshot=await desk('sharing',{},c,'');
         if(!check())return;
         if(!snapshot.grants)throw Error(accessUI.remoteHint);
         updateSharing(snapshot.grants,snapshot.rev)
      }
      if(before!==(grant(c).grantId||''))throw Error('授权已变化，请核对当前资料后重试。');
      const b=await desk('share',{mode,items:ids,version:t.version,expectedGrant:before},c,tid);
      if(!b.clients?.[c])throw Error(accessUI.remoteHint);
      if(!check()){updateSharing(b.clients,b.rev);return}
      apply(b,tid);
      chooseClient(c);
      if(panel||fromSetup)closeModal();
      if(fromSetup)openRoute(c,'mcp');
      msg('已授权。直接在 '+labels[c]+' 里问「读取 RelayCTF 当前资料，哪些记录待核实？」');
   }catch(e){window.syncSharing();throw e}finally{sharing=false}
 };
 async function unshare(c,info){
    const tid=selected;
    try{apply(await desk('revoke',{expectedGrant:info.grantId||'',expectedLink:info.linked||''},c,tid),tid)}
    finally{window.syncSharing()}
 }
 function desktopPanel(t,c,info){
   unwatch();lastView='';
   $('#sessions').hidden=true;$('#askbox').hidden=true;
   const here=!!t&&info.linked===t.id;
   $('#agentInfo').textContent=remote?'请通过本机网页连接':state.tid!==selected?'正在检查授权…':here?status(c,info):info.linked?'仍在共享「'+grantTitle(info)+'」':'尚未授权';
   $('#agentInfo').className=here&&info.seen?'connected':'';
   const buttons='<div class="grantButtons"><button class="outline" data-agent-action="setup">查看授权范围</button>'+
      (info.linked?'<button class="link" data-agent-action="revokeClient">撤销授权</button>':'')+'</div>';
   const guide=here?card('spark','直接在 '+labels[c]+' 里问','「读取 RelayCTF 当前资料，按笔记编号列出待核实项。」之后在同一对话继续追问。')+
      '<div class="shareScope"><strong>'+esc(t.title)+'</strong><p>'+esc(grantText(info))+'</p><small>客户端读取时才会取得资料。回复留在客户端，模型调用使用其额度。</small></div>':
      card('team','选择要共享的资料','勾选题面或笔记，选择 '+labels[c]+' 后开放读取。也可以只开放本题的全部共享笔记。');
   area.innerHTML=!t?'<div class="empty">请选择一道题目。</div>':remote?card('team','在个人电脑上使用 Agent',accessUI.remoteHint):
      state.tid!==selected?'<div class="empty">正在读取本机授权…</div>':'<div class="opening desktopPanel">'+guide+
      '<div class="grantButtons"><button class="outline" data-agent-action="selectMaterials">选择资料</button>'+
          (!here||info.scope?.mode==='picked'?'<button class="primary" data-agent-action="allNotes" data-client="'+c+'">只读本题全部笔记</button>':'')+'</div>'+
      buttons+(c==='deepseek'?'<button class="link webChat" data-access="key">在网页提问并接收回复 · API Key</button>':'')+'</div>';
   return true;
 }
 window.serveAgent=()=>{
   const t=current();
   $('#skipPreview').hidden=true;
   if(home){showHome();return true}
   $('#clientName').textContent=labels[active()]||'本地助手';
   $('#routeName').textContent=active()==='local'?'本地检索':channel.value==='mcp'?'桌面读取':isAPI(active())||active()==='deepseek'?'API Key':'本机直连';
   if(t&&active()!=='local'&&state.tid!==selected&&!loading&&!remote)refresh(true);
   if(active()==='local'){localUI();lastView='';return false}
   const c=active(),info=selectedInfo();
   if(channel.value==='mcp')return desktopPanel(t,c,info);
   const fast=$('#sendOnce'),fastKey=room()+'_'+channel.value+'_'+codexModel;
   if(fast.dataset.room!==fastKey){fast.dataset.room=fastKey;fast.checked=false}
   $('#skipPreview').hidden=!(info.configured||c==='codex'||c==='claude');
   sessionRow(info);
   $('#useContext').hidden=false;
   $('#cite').hidden=false;
   $('#include').hidden=false;
   $('#useDesc').hidden=!t?.desc;
   const f=t?.files.find(f=>f.id===focus&&f.readable);
   $('#useText').hidden=!f;
   $('#useText span').textContent=f?f.name:'';
   if($('#withText').dataset.file!==f?.id){$('#withText').checked=false;$('#withText').dataset.file=f?.id||''}
   if($('#withDesc').dataset.task!==selected){$('#withDesc').checked=false;$('#withDesc').dataset.task=selected}
   const remoteHint=accessUI.remoteHint;
   const label=isAPI(c)||c==='deepseek'?info.model+' · '+keyStatus(info):c==='codex'&&codexModel?'直连 · '+codexModel:'使用本机客户端账号和额度';
   $('#agentInfo').textContent=remote?'请通过本机网页连接':state.tid!==selected?'正在读取连接信息…':label;
   $('#agentInfo').className='';
   $('#askbox').hidden=!t||remote||state.tid!==selected;
   $('#shortcut').textContent='待核实项';$('#shortcut').dataset.q='请按来源列出待核实项，并注明负责人。';
   $('#askbox .hint').textContent=(info.saved?'已保存在本机':'临时会话')+' · 存为笔记后团队才可见';
   question.placeholder='直接提问，或输入 @ 引用队友、笔记和题面…';question.setAttribute('aria-label','给 '+labels[c]+' 的协作问题');
   $('#scope').innerHTML=icon('team',15)+' 接入设置';
   $('#ask button.primary').disabled=!!(info.running||info.pending||remote);
   if(question.value!==(scratch[room()]||''))question.value=scratch[room()]||'';
   if(!t){area.innerHTML='<div class="empty">请选择一道题目。</div>';return true}
   const rows=info.messages||[];
   const prev=lastView, pinned=area.scrollHeight-area.scrollTop-area.clientHeight<85;
   lastView=JSON.stringify([room(),rows.length,rows.at(-1)?.time,info.pending,info.running]);
   if(remote)area.innerHTML=card('team','在个人电脑上使用 Agent',remoteHint);
   else if(state.tid!==selected)area.innerHTML='<div class="empty">正在读取本题的私人会话…</div>';
   else if(!rows.length){
      area.innerHTML='<div class="opening">'+card('spark',labels[c]+' · '+t.title,
        (c==='deepseek'?'网页直接调用本机 Harness，需要 DeepSeek API Key。':'')+'试试问「最近三条共享笔记里，有哪些结论还需要核对？」')+
        '<button class="outline" data-q="请整理本题交接摘要，区分已确认与待核实的记录。">整理本题交接</button></div>'
   }else area.innerHTML=rows.map((m,i)=>'<article class="msg '+esc(m.kind)+'"><div class="notehead">'+(m.kind==='user'?ava(me||'我'):icon('spark',17))+'<b>'+esc(m.by)+'</b><span class="route">'+esc(m.via)+'</span><small>'+when(m.time)+'</small></div><div class="bubble">'+esc(m.body)+
      (m.sources?.length?'<span class="src">'+icon('file',14)+esc(m.sources.join(' · '))+'</span>':'')+'</div>'+
      runDetails(m)+(m.kind==='bot'?'<div class="compact"><button class="link" data-private-note="'+i+'">'+icon('save',14)+'存为笔记</button><button class="link" data-private-copy="'+i+'">'+icon('copy',14)+'复制</button></div>':'')+'</article>').join('')+
      (info.pending?'<button class="outline" data-agent-action="cancel">撤回旧版待答消息</button>':info.running?'<article class="msg live"><div class="notehead">'+icon('spark')+'<b>'+labels[c]+'</b><span class="route">生成中</span><button class="stopNow" data-agent-action="stop" '+(info.stopping?'disabled':'')+'>'+(info.stopping?'正在停止':'停止生成')+'</button></div><div id="liveText" class="bubble">'+esc(info.partial||'正在等待首段文字…')+'</div></article>':'<button class="link clear-private" data-agent-action="clear">清空当前会话</button>');
   if(info.running)watch(c,selected,info.sid);else unwatch();
   if(prev!==lastView||info.running&&pinned)area.scrollTop=area.scrollHeight;
   return true
 };
 window.rememberDraft=v=>scratch[room()]=v;
 const cite=typed=>{
   if(!current()||active()==='local'||remote)return;
   const k=room();
   chooseReference(question,v=>scratch[k]=v,typed)
 };
 $('#cite').onclick=()=>cite(false);
 question.addEventListener('input',e=>{
   if(!e.isComposing&&e.data==='@'&&/(?:^|[\s，。！？、])@$/.test(question.value.slice(0,question.selectionStart)))cite(true);
 });
 async function copyValue(value){
    try{await navigator.clipboard.writeText(value);return true}
    catch{modal('复制内容','<textarea rows="7" readonly>'+esc(value)+'</textarea>');$('#mb textarea').select();return false}
 }
 let home=true, inventory=null, scanning=null, setupRevision=0;
 function showHome(){
    $('.agentBlock').hidden=true;
    $('#askbox').hidden=true;
    $('#connect').hidden=true;
    if(!current()){
      area.innerHTML='<div class="empty">请先在工作区选择一道题目，再选择接入方式。</div>';
      return;
    }
    area.innerHTML=accessUI.home(inventory,remote);
    if(!inventory&&!scanning&&!remote){
       scan().then(()=>{if(home&&!$('#bot').hidden)showHome()})
    }
 }
 async function scan(){
    if(scanning)return scanning;
    scanning=desk('connections',{},'deepseek','').then(result=>{
       if(!remote)inventory=result;
       return inventory;
    }).catch(e=>{
       inventory={available:{},error:e.message};
       return inventory;
    }).finally(()=>{scanning=null});
    return scanning;
 }
 function openRoute(c,route){
    ++setupRevision;
    home=false;
    $('#sendOnce').checked=false;
    pick.value=c;
    channel.value=route;
    if(route==='mcp')chooseClient(c);
    preferred[c]=route;
    $('#connect').hidden=false;
    $('.agentBlock').hidden=false;
    if($('#modal').open)closeModal();
    if($('#bot').hidden)pane('bot');else conversation();
    if(c!=='local')refresh(true)
 }
 async function setup(mode,client,transport,receipt){
    if(!current())return msg('请先选择题目');
    if(mode==='local'){openRoute('local','');return}
    const id=++setupRevision,tid=selected;
    const wasOpen=$('#modal').open;
    const matching=()=>id===setupRevision&&tid===selected&&!locked&&(!wasOpen||$('#modal').open);
    const activeMode=isAPI(active())||active()==='deepseek'&&channel.value==='cli'?'key':'desktop';
    mode=mode||activeMode;
    const env=await scan();
    if(!matching())return;
    if(remote)return modal('在自己的电脑上接入',card('team','请从本机网页打开',accessUI.remoteHint));
    if(env?.error){inventory=null;return msg(env.error)}
    const keep=!home&&active()!=='local'&&activeMode===mode;
    const c=client||(keep?active():mode==='key'?'deepseek_api':accessUI.recommended(env));
    const route=mode==='key'?(isAPI(c)?'api':'cli'):!['codex','claude'].includes(c)||!env.available?.[c]?'mcp':transport||(keep&&active()===c?preferred[c]:null)||'mcp';
    const b=await desk('state',{rev:-1},c,tid);
    if(!matching())return;
    if(remote)return modal('请从本机网页打开','<p>'+accessUI.remoteHint+'</p>');
    apply(b,tid);
    const info=selectedInfo(c);
    if(mode==='key'&&c==='deepseek'&&!info.cli)return msg('未检测到 Harness 命令，请使用 DeepSeek API。');
    const cfg=route==='mcp'?await desk('config',{},c,tid):null;
    if(!matching())return;
    const shown=current(),items=picked();
    modal('接入设置',accessUI.settings({mode,c,env,task:shown,info,cfg,route,receipt}));
    const root=$('.connectionSetup');
    const liveDialog=()=>matching()&&$('#modal').open&&$('.connectionSetup')===root;
    const actOn=(selector,fn)=>{
      const target=$(selector);
      if(!target)return;
      target.onclick=async()=>{
        if(!liveDialog())return;
        target.disabled=true;
        try{await fn()}catch(e){if(liveDialog())msg(e.message)}
        finally{target.disabled=false}
      }
    };
    const rerender=(m,who,via)=>setup(m,who,via).catch(e=>msg(e.message));
    all('[data-mode]').forEach(el=>el.onclick=()=>rerender(el.dataset.mode));
    all('[data-provider]').forEach(el=>el.onclick=()=>rerender(mode,el.dataset.provider));
    all('[data-transport]').forEach(el=>el.onclick=()=>rerender('desktop',c,el.dataset.transport));
    actOn('#rescan',()=>rerender(mode,c,route));
    actOn('#useDirect',()=>openRoute(c,route));
    if(mode==='key')return;
    if(c==='codex')showModels();
    if($('#clientReport'))$('#clientReport').textContent=reports[c]||'只检查连接，不发送问题。';
    actOn('#clientCheck',async()=>{
       const target=$('#clientReport');target.textContent='检测中…';
       const result=await desk('diagnose',{},c,tid);
       if(!liveDialog())return;
       target.textContent=reports[c]=result.text;
       if(c==='codex'&&result.models){catalog=result;showModels()}
       if(active()===c)conversation()
    });
    if(route!=='mcp')return;
    const here=info.linked===tid;
    {
      const fromSetup={grantId:info.grantId,live:liveDialog};
      actOn('#pickLink',()=>window.shareMaterials(shown,items,null,'picked',fromSetup,c));
      actOn('#notesLink',()=>window.shareMaterials(shown,[],null,'notes',fromSetup,c));
    }
    if(here&&!info.scope)$('#allowStatement').onchange=()=>$('#setLink').textContent=$('#allowStatement').checked!==!!info.statement?'更新授权':'查看连接';
    if(cfg.setup?.ticket){
      const plan=cfg.setup;
      const selector=plan.operation==='restore'?'#restoreDesktop':'#pairDesktop';
      actOn(selector,async()=>{
        const changeButton=$(selector);
        const label=changeButton.textContent;
        changeButton.textContent=plan.operation==='restore'?'正在恢复…':'正在备份并写入…';
        root.inert=true;
        try{
          const result=await desk(c==='deepseek'?'harnessSetup':'clientSetup',{ticket:plan.ticket,operation:plan.operation},c,tid);
          if(remote||!result.operation)throw Error('本机工作台已切换，请重新登录。');
          inventory=null;
          if(liveDialog())await setup('desktop',c,'mcp',result);
          else if(!$('#modal').open)msg('已更新 '+labels[c]+' 配置，请重新打开客户端。')
        }catch(e){
          if($('#modal').open&&$('.connectionSetup')===root){
            changeButton.textContent=label;
            changeButton.hidden=true;
            msg(e.message+' 请点「重新检测」后再操作。')
          }
        }finally{root.inert=false}
      });
    }
    if(c!=='deepseek')actOn('#testReader',async()=>{
       const out=$('#readerReport');out.textContent='正在检查本机通道…';
       try{out.textContent=(await desk('probe',{},c,tid)).text+' 客户端实际读取后会显示最近调用。'}
       catch(e){out.textContent=e.message}
    });
    if(c==='deepseek')actOn('#testHarness',async()=>{
       const out=$('#harnessReport');out.textContent='正在用虚构笔记测试收发…';
       try{out.textContent=(await desk('checkHarness',{},c,tid)).text}
       catch(e){out.textContent=e.message}
    });
    actOn('#copyConfig',async()=>{if(await copyValue(cfg.text)&&liveDialog())$('#copyConfig').textContent='已复制'});
    actOn('#checkBridge',async()=>{
       const result=$('#diag');result.textContent='正在检查…';
       try{result.textContent=(await desk('probe',{},c,tid)).text}catch(e){result.textContent=e.message}
    });
    actOn('#setLink',async()=>{
       const statement=$('#allowStatement').checked;
       if(!here||info.scope||statement!==!!info.statement){
          const b=await desk('enable',{statement,expectedLink:info.linked||'',expectedGrant:info.grantId||''},c,tid);
          apply(b,tid);
       }
       if(liveDialog()){openRoute(c,'mcp');msg(here&&info.seen&&statement===!!info.statement?'已进入本题会话':'已授权当前题目，等待客户端调用')}
    });
    actOn('#unlink',async()=>{
       const result=await desk('revoke',{expectedLink:info.linked||'',expectedGrant:info.grantId||''},c,tid);
       apply(result,tid);
       if(liveDialog())await setup('desktop',c,'mcp');
    });
 }

 function publish(value){
    const tid=selected, c=active();
    modal('存为团队笔记',form('<p>仅分享下方文字，队友可见。保存前请核对内容。</p><textarea name="body" required maxlength="4000" rows="8">'+esc('['+labels[c]+'] '+value)+'</textarea>','确认发布'),async p=>{
      tab='notes';
      if(await act('note',{id:tid,kind:'笔记',body:p.body},{dismiss:true,text:'已保存到共享记录'}))pane('detail')
    })
 }
 let sending=false;
 window.sendAgent=async(body,submitted=false)=>{
    const tid=selected,c=active(),info=selectedInfo(),k=room(),route=channel.value;
    if(route==='mcp')return msg('请在 '+labels[c]+' 中直接提问。');
    if(sending||info.pending||info.running)return msg('当前问题尚未答复。');
    if(remote||state.tid!==tid||!info.sid){await refresh(true);return}
    const fast=submitted&&question.value===body&&!$('#skipPreview').hidden&&$('#sendOnce').checked;
    const unchanged=()=>!locked&&tid===selected&&active()===c&&k===room()&&channel.value===route;
    sending=true;
    try{
      const model=c==='codex'&&route==='cli'&&codexModel?codexModel:undefined;
      const d=await desk('preview',{body,route,model,notes:$('#withNotes').checked,statement:$('#withDesc').checked,attachment:$('#withText').checked&&!$('#useText').hidden?focus:null,context:$('#withHistory').checked},c,tid);
      if(!unchanged()||!d.ticket)return;
      const harnessDirect=c==='deepseek'&&route==='cli';
      const keyField=(isAPI(c)||harnessDirect)&&!info.configured?
        '<label class="field">DeepSeek API Key · 仅本次调用<input id="apiKey" type="password" autocomplete="off" maxlength="512" spellcheck="false" required></label>':'';
      async function deliver(review){
        if(!unchanged())throw Error('会话已切换，请重新预览。');
        const input=review?$('#apiKey'):null,apiKey=input?.value;
        if(input)input.value='';
        const b=await desk('send',{ticket:d.ticket,apiKey},c,tid);
        if(!b.clients?.[c])throw Error('请重新登录本机工作台。');
        if(scratch[k]===body)scratch[k]='';
        if(review&&unchanged()&&$('#modal').open&&$('#mt').textContent==='发送给 '+labels[c])closeModal();
        apply(b,tid);
      }
      if(fast&&question.value!==body)return;
      if(fast&&!keyField&&$('#sendOnce').checked&&!$('#modal').open)return await deliver(false);
      const text=harnessDirect?'本机 Harness 将通过 '+info.model+' 把这些文字发往 api.deepseek.com。'+keyStatus(info)+'，可能产生费用。独立临时会话，不调用工具。':isAPI(c)?
       '将使用 '+info.model+' 把以下内容发送到 api.deepseek.com，可能产生费用。'+keyStatus(info)+'。':
       '将交给本机 '+labels[c]+' 的'+(d.model?'模型 '+d.model:'默认模型')+'，使用该客户端的配置、登录和额度，可能产生费用。'+(c==='codex'?'本次使用只读临时线程。':'本次禁用内置工具。');
      modal('发送给 '+labels[c],form(questionPreview(d.packet)+'<p class="sendHint">'+esc(text)+' 预览 3 分钟内有效。</p>'+keyField,'确认发送'),()=>deliver(true));
      if(keyField)$('#modal').addEventListener('close',()=>$('#apiKey')?.remove(),{once:true});
    }catch(e){msg(e.message)}
    finally{sending=false}
 };
 $('#connect').onclick=()=>setup().catch(e=>msg(e.message));
 const localHelp=$('#help').onclick;
 $('#help').onclick=()=>!home&&active()==='local'?localHelp():modal('在哪里提问','<p><b>在自己的客户端里问</b>　勾选题面或笔记，选择 ZCode、Codex、Claude Code 或 Harness 并开放读取。直接问「读取 RelayCTF 当前资料，哪些笔记待核实？」需要跟进新增笔记时，选「只读本题全部笔记」。</p><p>桌面端通过 relay_context 读取授权资料。切换题目、客户端或清空勾选不会替换授权，请使用「撤销授权」停止后续读取。已被客户端读取的内容仍在其会话中。</p><p><b>在网页里问</b>　使用 DeepSeek API Key 或本机直连的 Codex、Claude Code。默认先预览，开启「本会话直接发送」后按回车即可发送并使用额度。用 @ 指定引用。回复只有确认存为笔记后才发给团队。</p>');
 document.addEventListener('click',async e=>{
   const el=e.target.closest('button');if(!el)return;
   const d=el.dataset,info=selectedInfo(),tid=selected;
   try{
      if(d.access)await setup(d.access);
      if(d.agentAction==='picked')await window.shareMaterials(current(),picked());
      if(d.agentAction==='selectMaterials'){chooseClient(active());openHandoff()}
      if(d.agentAction==='allNotes'){
         if(d.client)chooseClient(d.client);
         await window.shareMaterials(current(),[],null,'notes')
      }
      if(d.agentAction==='status'&&accessUI.clients.includes(d.client))openRoute(d.client,'mcp');
      if(d.agentAction==='unshare'){
         const c=d.client||recipient();
         if(accessUI.clients.includes(c))await unshare(c,grant(c))
      }
      if(d.agentAction==='revokeClient')await unshare(active(),info);
      if(d.agentAction==='unpick'){materialChoices.set(contest+'/'+tid,new Set());bindQuickPicks(current())}
      if(d.agentAction==='copyPicked'&&picked().length)await copyMaterial(materialData(current(),new Set(picked())).text);
      if(d.privateNote!==undefined)publish(info.messages[Number(d.privateNote)].body);
      if(d.privateCopy!==undefined&&await copyValue(info.messages[Number(d.privateCopy)].body))msg('已复制');
      if(d.agentAction==='cancel')apply(await desk('cancel'),tid);
      if(d.agentAction==='stop')await manage('stop');
      if(d.agentAction==='setup')await setup();
      if(d.agentAction==='clear')modal('清空当前会话',form('<p>仅清空这一条会话及其本机保存的消息，团队笔记将保留。</p>','确认清空'),()=>manage('clear'))
   }catch(e){msg(e.message)}
 });
 if(current()){window.showSharing();window.syncSharing();if(!$('#bot').hidden)conversation()}
 window.onAssistantPanel=visible=>{if(!visible){unwatch();setupRevision++}else if(!home&&board&&active()!=='local')refresh(true)};
 setInterval(()=>{if(!document.hidden&&!home&&!$('#bot').hidden&&active()!=='local'&&board&&!remote)refresh()},1800);
})();
