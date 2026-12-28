"use strict";
// All decisions here are presentational. Discovery never authorizes a topic or sends a message.
const accessUI=(()=>{
 const clients=['deepseek','zcode','codex','claude'];
 const titles={zcode:'ZCode',deepseek:'DeepSeek Harness',codex:'Codex',claude:'Claude Code',deepseek_api:'DeepSeek API'};
 const short=c=>c==='deepseek'?'Harness':titles[c];
 const storageKey=()=>'relay-agent-'+(board?.user?.uid||board?.user?.name||me||'local');
 const memory=new Map();
 function preference(){
    const k=storageKey();
    let value=memory.get(k);
    try{value=value||window.localStorage?.getItem(k)}catch{}
    return clients.includes(value)?value:''
 }
 function remember(c){
    if(!clients.includes(c))return;
    const k=storageKey();memory.set(k,c);
    try{window.localStorage?.setItem(k,c)}catch{}
 }
 const target=()=>preference()||'deepseek';
 const selector=()=>'<select data-agent-target aria-label="读取资料的客户端">'+clients.map(c=>'<option value="'+c+'" '+(c===target()?'selected':'')+'>'+short(c)+'</option>').join('')+'</select>';
 const remoteHint='网页可直接进行团队协作。使用个人 Agent 时，在自己的电脑运行 IP 测试版 join.bat 或 sh join.sh，输入 '+location.origin+' 并登录。';
 const localButton='<button class="link localOnly" data-access="local">使用本地检索与统计</button>';
 const home=(env,isRemote)=>{
   const detected=clients.filter(c=>env?.available?.[c]).map(c=>titles[c]);
   const note=!env?'正在检测本机客户端…':env.error?'检测暂未完成，选择入口可重试':detected.length?'本机已发现 '+detected.join('、'):'未发现本机命令，可使用已配置的 MCP 客户端';
   const row=(id,symbol,title,detail,badge='')=>'<button class="accessOption" data-access="'+id+'"><span class="providerIcon">'+icon(symbol,19)+'</span><span><strong>'+title+'</strong>'+badge+'<small>'+detail+'</small></span><span aria-hidden="true">›</span></button>';
   return '<div class="accessStart"><h3>选择接入方式</h3>'+
    (isRemote?'<p class="accessNotice">'+remoteHint+'</p>':
     '<p>选择你已有的客户端或密钥。打开设置不会消耗模型额度。</p>'+
     row('desktop','team','使用我的桌面 Agent','ZCode、Codex、Claude Code、DeepSeek Harness。沿用客户端已有模型。','<em>推荐</em>')+
     row('key','spark','使用 API Key','使用 DeepSeek API 额度，直接在网页收取回复。')+
     '<p class="detectText" role="status">'+esc(note)+'</p>')+
    '<div class="localFoot">'+localButton+'<small>无需模型，对话对队友可见</small></div></div>'
 };
 const recommended=env=>preference()||(env?.desktop==='matched'?'deepseek':clients.find(c=>env?.available?.[c])||'deepseek');
 const progress=(number,title,html)=>'<section class="setupStep"><span class="stepNo">'+number+'</span><div><h3>'+title+'</h3>'+html+'</div></section>';
 function guide(env,cfg){
   const port=Number(cfg.port||env.port);
   const plan=cfg.setup||{},status=plan.status||env.desktop;
   const note=plan.existed===false?'将新建桌面补丁文件，记录原先没有该文件的状态。':'写入前自动备份桌面配置，保留已有模型和其他插件。';
   switch(status){
     case 'matched':return ['桌面配置已匹配','本机端口 '+port+'。如果刚完成接入，请重新打开 Harness 使配置生效。'];
     case 'different':return ['更新旧版接入','请先退出 Harness。仅更新旧版 RelayCTF 接入项的路径和端口（'+port+'）。'+note];
     case 'conflict':return ['配置存在冲突','发现重复或改动过的 RelayCTF 配置，已保留原文件。请在高级选项中核对。'];
     case 'manual':return ['发现手动配置','请核对 relay_notes 的项目路径及端口 '+port+'。已保留手动配置，无需重复添加。'];
     case 'no_profile':return ['先打开一次 Harness','启动桌面端完成初始化，退出后点「重新检测」。'];
     case 'missing':return ['连接 Harness 桌面端','请先退出 Harness。将为本机端口 '+port+' 添加 relay_notes。'+note];
     default:return ['请核对桌面配置','无法安全确认现有格式，已停止自动写入。请在高级选项中核对路径和端口 '+port+'。']
   }
 }
 function clientGuide(c,cfg){
    const title=titles[c],s=cfg.setup?.status;
    const file={zcode:'~/.zcode/cli/config.json',codex:'CODEX_HOME 下的 config.toml',claude:'用户级 .claude.json'}[c];
    const next=c==='zcode'?'更新后请新建对话，或在当前任务输入 /reload。':'更新后请重新打开客户端。';
    if(s==='matched')return ['配置已匹配',next+' 连接后可直接在客户端提问。'];
    if(s==='no_profile')return ['先打开一次 '+title,'在本机完成初始化，再点「重新检测」。也可以展开高级选项手动接入。'];
    if(s==='fallback')return ['检测到共享 MCP 配置','为保留 .agents/mcp.json 中的服务，请先核对 ZCode 的导入设置。未自动写入。'];
    if(s==='conflict')return ['已有自定义配置','请在高级选项中核对同名服务。已保留原内容。'];
    if(s==='missing'||s==='different')return [s==='missing'?'连接 '+title:'更新 '+title+' 接入','请先退出 '+title+'。将更新 '+file+' 中的 relay_notes，所有工作区可用。保留原有模型和其他服务。'+next];
    return ['手动接入 '+title,'在高级选项查看配置。自动写入需要可识别的用户配置。']
 }
 function setupControls(cfg){
    const plan=cfg.setup;
    if(!plan?.ticket||!['install','update'].includes(plan.operation))return '';
    return '<div class="setupButtons"><button id="pairDesktop" class="primary">'+icon('add',16)+(plan.operation==='install'?'一键接入':'一键更新接入')+'</button><small>不会自动授权题目或使用模型</small></div>'
 }
 function restoreControls(cfg,c){
    const plan=cfg.setup;
    if(!plan?.ticket||plan.operation!=='restore')return '';
    if(c!=='deepseek')return '<details class="restorePanel"><summary>恢复接入前的配置</summary><p>请先退出 '+titles[c]+'。恢复上次更改并撤销这个客户端的资料授权，其他客户端不受影响。</p><button class="outline" id="restoreDesktop">确认恢复并撤销授权</button></details>';
    const detail=plan.existed?'恢复接入前备份的桌面配置。':'移除本次新建的桌面补丁文件。';
    return '<details class="restorePanel"><summary>恢复接入前的配置</summary><p>请先退出 Harness。'+detail+'同时撤销本机 Harness 的题目授权和待答问题，保留聊天记录。若配置内容发生变化，将停止恢复。</p><button class="outline" id="restoreDesktop">确认恢复并撤销授权</button></details>'
 }
 function notice(receipt,c){
   if(!receipt)return '';
   const restored=receipt.operation==='restore';
   if(c!=='deepseek')return '<div class="setupSuccess" role="status"><b>'+(restored?'已恢复原配置，已撤销资料授权':'配置已写入')+'</b><p>'+esc(titles[c])+' 重新加载后生效。'+(restored?'':'请在下方选择读取范围。')+'</p></div>';
   return '<div class="setupSuccess" role="status"><b>'+icon('check',16)+(restored?'已恢复接入前的配置':'配置已写入')+'</b><p>'+
     (restored?'本机 Harness 题目授权已撤销。重新打开客户端后生效。':'现在打开 Harness，然后在下方选择下方的读取范围。')+
     '</p><details><summary>'+(restored?'使用的备份':'查看本机备份位置')+'</summary><p>桌面配置目录下的 <code>'+esc(receipt.backup)+'</code>。'+
     (receipt.existed?'备份含原始配置，请只保存在本机。':'原先没有补丁文件，已记录该状态。')+'</p></details></div>'
 }
 const actions=(c,info,task,pendingSetup)=>{
   const here=info.linked===task.id;
   const name=board.tasks.find(t=>t.id===info.linked)?.title||'其他比赛的题目';
   let body='<div class="grantTarget">'+esc(task.title)+'</div>';
   if(here&&info.scope)body+='<p class="grantState">当前仅开放'+(info.scope.mode==='notes'?'本题全部共享笔记（实时）':'勾选的 '+info.scope.items.length+' 项资料')+'。</p>';
   if(here)body+='<p class="grantState">'+(info.seen?'最近调用 '+when(info.seen):'本题已授权，等待客户端首次读取')+'</p>';
   if(info.linked&&!here)body+='<p class="oldLink">当前授权给「'+esc(name)+'」。切换会撤回原题的授权。</p>';
   {
      const chosen=materialChoices.get(contest+'/'+task.id)?.size||0;
      body+='<div class="grantButtons">'+
       (chosen?'<button id="pickLink" class="primary">只读勾选的 '+chosen+' 项</button>':'')+
       '<button id="notesLink" class="'+(chosen||pendingSetup?'outline':'primary')+'">只读本题全部笔记</button>'+
       (info.linked?'<button class="link" id="unlink">撤销授权</button>':'')+
       '</div><p>所选资料固定在本次版本，附件只含清单。全部笔记包括后续新增的记录。切换范围会替换已有授权。</p><details class="manualSetup"><summary>更多授权范围</summary>';
   }
   body+='<p>允许查询本题全部共享笔记、活动和分工，并可向个人会话写入草稿。</p>'+
    '<label class="grantCheck"><input type="checkbox" class="check" id="allowStatement" '+(here&&!info.scope&&info.statement?'checked':'')+'>同时允许主动读取题面</label>'+
    '<div class="grantButtons"><button class="'+(pendingSetup?'outline':'primary')+'" id="setLink" >'+(here&&!info.scope?'查看连接':info.scope?'授权笔记、活动与分工':info.linked?'改为授权本题':'仅授权当前题目')+'</button>'+
    '</div></details>';
   return body;
 };
 function advanced(c,cfg,route,info){
   const harness=c==='deepseek',usingMcp=route==='mcp';
   const guideText=harness?'一键接入后无需手动添加。需要手动配置时，将下方内容追加到桌面端 cordis.patch.yml。':c==='zcode'?'ZCode 设置 → MCP 服务器 → 新建 → JSON，粘贴完整配置并保存。新建会话或输入 /reload。':c==='codex'?'将下方片段合并到 Codex 的 config.toml，保留已有配置，再重启客户端。':'将下方配置合并到可信项目的 .mcp.json，保留已有的 mcpServers 条目，再重启客户端。';
   const directTest=info.cli?'<button class="outline" id="clientCheck">检测本机客户端</button><div id="clientReport" role="status"></div>':'';
   const switcher=(!harness&&info.cli)?'<button class="link" data-transport="'+(usingMcp?'cli':'mcp')+'">'+(usingMcp?'改用本机直连':'改用 MCP 转接')+'</button>':'';
   return '<details class="connectMore"><summary>高级选项</summary><div class="advancedBody">'+
     (usingMcp?restoreControls(cfg,c):'')+switcher+directTest+(c==='codex'&&info.cli?'<label class="field" hidden id="modelChoice">直连模型 · 仅当前页面<select id="codexModel" aria-label="Codex 直连模型"></select></label>':'')+
     (usingMcp?(harness?'<button id="checkBridge" class="outline">检查 MCP 通道</button><div id="diag" role="status"></div>':'')+'<details class="manualSetup"><summary>手动配置 MCP</summary><p>'+guideText+'</p><pre>'+esc(cfg.text)+'</pre><button class="outline" id="copyConfig">复制配置</button></details>':'')+
      '</div></details>';
 }
 function settings({mode,c,env,task,info,cfg,route,receipt}){
   const key=mode==='key',dsh=c==='deepseek',mcp=route==='mcp';
   const option=(kind,title)=>'<button data-mode="'+kind+'" aria-pressed="'+(kind===mode)+'">'+title+'</button>';
   const choices=(key?['deepseek_api','deepseek']:clients).map(id=>{
      const disabled=key&&id==='deepseek'&&!env.available?.deepseek;
      const title=key?(id==='deepseek_api'?'DeepSeek API':'通过 Harness'):titles[id];
      return '<button data-provider="'+id+'" aria-pressed="'+(id===c)+'" '+(disabled?'disabled title="未发现本机 Harness 命令"':'')+'>'+title+'</button>'
   }).join('');
   let html='<div class="connectionSetup"><div class="accessModes" role="group" aria-label="接入方式">'+option('desktop','使用我的桌面 Agent')+option('key','使用 API Key')+'</div>'+
      '<div class="providerRow" role="group" aria-label="选择客户端">'+choices+'</div>';
   if(key){
     const desc=env.keyReady?'已检测到本机环境变量 DEEPSEEK_API_KEY。':'发送预览时填写本次调用的密钥。无需把密钥发到聊天中。';
     html+=progress(1,'使用 DeepSeek API 额度','<p>'+(dsh?'通过本机 Harness 的独立临时会话调用，桌面登录与此方式分开。':'从本机直接调用 DeepSeek API，无需安装桌面客户端。')+'</p>'+
      '<div class="providerStatus">模型 · '+esc(info.model||'deepseek-flash')+'</div>')+
      progress(2,env.keyReady?'密钥已配置':'确认发送时填写密钥','<p>'+desc+' 点击发送会将文字交给 api.deepseek.com 并使用额度，默认先预览。</p>'+
      (dsh&&info.linked?'<p class="oldLink">原有桌面授权仍生效，可在桌面入口撤销。</p>':'')+
      '<button class="primary" id="useDirect">进入网页对话</button>');
   }else{
     const seen=info.linked===task.id&&info.seen;
     const discovered=env.available?.[c]?(c==='zcode'?'已发现 ZCode 桌面端或用户目录':'已发现本机命令'):'未发现本机命令，可使用 MCP';
     html+='<div class="providerStatus"><span>'+esc(discovered)+'</span><button class="link" id="rescan">重新检测</button></div>';
     if(mcp){
       if(info.cli&&['codex','claude'].includes(c))html+='<button class="link" data-transport="cli">改在网页对话 · 使用本机账号</button>';
       const [title,hint]=dsh?guide(env,cfg):clientGuide(c,cfg);
       const called=seen&&(cfg.setup?.status||env.desktop)==='matched';
       html+=notice(receipt,c);
       html+=progress(1,called?'客户端已调用本题工具':title,'<p>'+(called?'上次调用时间 '+when(info.seen)+'。更换设备或目录后请重新核对配置。':hint)+'</p>'+
        setupControls(cfg)+(dsh?'<div class="setupTest"><button id="testHarness" class="link">验证本地收发</button><span id="harnessReport" role="status">用临时资料测试插件，不调用模型。</span></div>':'<div class="setupTest"><button id="testReader" class="link">检查读取工具</button><span id="readerReport" role="status">仅自检本机 MCP 通道，不调用模型。</span></div>'))+
        progress(2,'确认授权范围',actions(c,info,task,['install','update'].includes(cfg.setup?.operation)))+
        progress(3,'在桌面端使用已有模型','<p>直接在 '+titles[c]+' 里问「读取 RelayCTF 当前资料，哪些记录还需要核对？」回复和追问都在客户端里。</p>');
     }else{
       html+=progress(1,'使用本机 '+titles[c],'<p>使用本机命令和客户端账号，请先在客户端完成登录。可在高级选项检查登录状态。</p>')+
        progress(2,'在网页收取回复','<p>使用客户端的模型额度。默认先预览资料，也可在当前会话开启直接发送。</p><button id="useDirect" class="primary">进入网页对话</button>');
     }
     if(!mcp&&info.linked)html+='<div class="oldLink">仍有桌面 MCP 授权。<button class="link" data-transport="mcp">查看授权</button></div>';
     html+=advanced(c,cfg,route,info);
   }
   return html+'<div class="accessBottom">'+localButton+'</div></div>';
 }
 return {home,recommended,remoteHint,settings,clients,short,titles,selector,target,remember};
})();
