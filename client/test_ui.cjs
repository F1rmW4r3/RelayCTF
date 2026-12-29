// Presentation tests in Node without browser extensions, network, accounts or user data.
'use strict';
const fs=require('node:fs'), vm=require('node:vm'), assert=require('node:assert/strict');
const controls={}, events={}, timers=[];
let boxes=[],quick=[];
function node(s) {
  return controls[s]??={id:s.slice(1),textContent:'',value:'',dataset:{},innerHTML:'',hidden:false,
    options:[],querySelectorAll:()=>[],classList:{toggle(){},add(){},remove(){}},setAttribute(){},insertAdjacentHTML(){},addEventListener(){},
    focus(){},setSelectionRange(a,b){this.selectionStart=a;this.selectionEnd=b},querySelector:sub=>node(s+' '+sub),showModal(){this.open=true},close(){this.open=false}};
}
const dom={documentElement:{dataset:{version:'0.13.0'}},body:node('body'),querySelector:s=>s==='#findOwner'?null:node(s),
  querySelectorAll:s=>s==='[data-quick]'?quick:s==='[data-owner]'?boxes:s==='[data-owner]:checked'?boxes.filter(x=>x.checked):[],
  addEventListener:(event,f)=>(events[event]??=[]).push(f)};
const context=vm.createContext({document:dom,console,sessionStorage:{},location:{protocol:'http:'},Blob,TextEncoder,atob,crypto:require('node:crypto').webcrypto,
  FormData:class{[Symbol.iterator](){return [][Symbol.iterator]()}}, setTimeout:fn=>timers.push(fn),
  clearTimeout(){},setInterval(){},fetch:async()=>({ok:true,json:async()=>({})})});
context.window=context;
const run=code=>vm.runInContext(code,context);
const load=f=>fs.readFileSync(__dirname+'/ui/'+f,'utf8');
run(load('app.js'));
node('#bot').hidden=true;
run(load('workspace.js'));
run(load('handoff.js'));
run(load('management.js'));
run(load('references.js'));
run(load('team.js').replace('\nboot();','\n'));
run(load('materials.js'));
run("me='阿乔';selected='a';board={team:'演练',people:['小林','阿乔','小苏'],contests:[{}],user:{role:'队员'},tasks:[{id:'a',version:4,title:'入库',owners:['小林','阿乔'],owner:'小林',status:'进行中',category:'Misc',points:'80',desc:'',files:[],notes:[],events:[],chat:[]}]}");
node('#state').value='我负责的';
run('list();detail()');
assert.match(node('#items').innerHTML,/小林、阿乔/);
assert.match(node('#detail').innerHTML,/退出协作/);
assert.match(run('taskMd(current())'),/认领人 小林、阿乔/);
node('#search').value='阿乔';
run('list()');assert.equal(node('#amount').textContent,1);
run("me='小苏';list();detail()");assert.equal(node('#amount').textContent,0);
assert.match(node('#detail').innerHTML,/加入协作/);
run("board.user.role='访客';detail()");
assert.doesNotMatch(node('#detail').innerHTML,/加入协作|退出协作/);
run("board.user.role='队员';me='阿乔'");
boxes=[true,true,false].map((checked,i)=>({checked,dataset:{owner:String(i)}}));
run("choose('assign')");
assert.equal(node('#selectedOwners').textContent,'已选 2 人');
boxes[0].checked=false;boxes[2].checked=true;boxes[2].onchange();
assert.equal(node('#ownerChange').textContent,'新增 小苏 · 移除 小林');
run("act=async(op,p)=>{window.params=JSON.stringify({op,...p});return true}");
const submit=()=>node('#mb form').onsubmit({preventDefault(){}});
(async()=>{
  await submit();
  assert.deepEqual(JSON.parse(context.params),{op:'assign',id:'a',owners:['阿乔','小苏'],version:4});
  await run('leaveTask(current())');
  assert.deepEqual(JSON.parse(context.params).owners,['小林']);
  run("current().owners=['阿乔'];leaveTask(current())");
  assert.match(node('#mb').innerHTML,/确认清空认领人/);
  await submit();assert.equal(JSON.parse(context.params).clearOwners,true);
  run("current().owners=[];detail()");
  assert.match(node('#detail').innerHTML,/我来认领/);
  run("current().owners=['小林','阿乔','小苏','小安'];detail()");
  assert.match(node('#detail').innerHTML,/\+1/);
  node('#agentPick').value='local';
  const inventory={available:{deepseek:true,codex:true,claude:false},port:18765,desktop:'missing',windows:true};
  const ds={cli:true,messages:[],sessions:[],sid:'one',linked:'',model:'deepseek-flash'};
  let rev=5;
  const requestsMade=[],shares=[];
  const mockClient=async(url,opts)=>{
    const p=JSON.parse(opts.body);
    requestsMade.push(p.action);
    if(p.action==='harnessSetup'){
      assert.equal(p.client,'deepseek');
      assert.equal(p.ticket,'ui-test-only');
      assert.ok(!('path' in p || 'port' in p || 'text' in p || 'command' in p));
      inventory.desktop=p.operation==='restore'?'missing':'matched';
      if(p.operation==='restore'){ds.linked='';ds.seen='';rev++}
      return {ok:true,json:async()=>({operation:p.operation,backup:'.relayctf-backups/synthetic',existed:true})}
    }
    if(p.action==='enable'){ds.linked=p.tid;ds.statement=p.statement;ds.scope=null;ds.grantId='full';rev++}
    if(p.action==='share'){
       shares.push(p);
       assert.equal(p.expectedGrant,ds.grantId||'');
       ds.linked=p.tid;ds.statement=false;ds.grantId='limited'+rev;
       ds.scope={mode:p.mode,items:p.items,version:p.version,title:'入库'};rev++
    }
    if(p.action==='revoke'){ds.linked='';ds.seen='';ds.scope=null;ds.grantId='';rev++}
    const data=p.action==='connections'?inventory:['state','enable','share','revoke'].includes(p.action)?
              {rev,clients:{deepseek:{...ds},deepseek_api:{model:'deepseek-flash',sid:'api',sessions:[],messages:[]},codex:{cli:true},claude:{cli:false}}}:
              p.action==='config'?{port:18765,text:'- insert:',setup:{status:inventory.desktop,
              operation:inventory.desktop==='matched'?'restore':inventory.desktop==='different'?'update':'install',ticket:'ui-test-only',existed:true}}:{text:'收发通过'};
    return {ok:true,json:async()=>data};
  };
  context.fetch=mockClient;
  run(load('connections.js'));
  run(load('agents.js'));
  const chooseAccess=kind=>events.click.at(-1)({target:{closest:()=>({dataset:{access:kind}})}});
  const settle=async()=>new Promise(r=>setImmediate(r));
  assert.equal(node('#bot').hidden,true);
  assert.deepEqual(requestsMade,[]);
  node('#toggleBot').onclick();await settle();
  assert.equal(node('#bot').hidden,false);
  assert.match(node('#dialogue').innerHTML,/使用我的桌面 Agent/);
  assert.match(node('#dialogue').innerHTML,/使用 API Key/);
  assert.match(node('#dialogue').innerHTML,/已发现 DeepSeek Harness、Codex/);
  assert.deepEqual(requestsMade,['connections']);
  node('#closeBot').onclick();assert.equal(node('#bot').hidden,true);
  node('#toggleBot').onclick();await settle();
  await chooseAccess('desktop');
  assert.match(node('#mb').innerHTML,/一键接入/);
  assert.doesNotMatch(node('#mb').innerHTML,/connect-harness\.bat/);
  assert.ok(!requestsMade.includes('harnessSetup'));
  await node('#pairDesktop').onclick();
  assert.match(node('#mb').innerHTML,/配置已写入/);
  assert.match(node('#mb').innerHTML,/恢复接入前的配置/);
  assert.match(node('#mb').innerHTML,/桌面配置已匹配/);
  assert.doesNotMatch(node('#mb').innerHTML,/id="pairDesktop"/);
  assert.equal(requestsMade.filter(x=>x==='harnessSetup').length,1);
  assert.equal(ds.linked,'');
  assert.ok(!requestsMade.includes('send'));
  await node('#restoreDesktop').onclick();
  assert.match(node('#mb').innerHTML,/已恢复接入前的配置/);
  assert.match(node('#mb').innerHTML,/一键接入/);
  await node('#pairDesktop').onclick();
  assert.match(node('#mb').innerHTML,/验证本地收发/);
  assert.match(node('#mb').innerHTML,/仅授权当前题目/);
  assert.match(node('#mb').innerHTML,/<details class="connectMore"><summary>高级选项/);
  assert.doesNotMatch(node('#mb').innerHTML,/id="apiKey"|id="useDirect"/);
  await node('#testHarness').onclick();
  assert.equal(node('#harnessReport').textContent,'收发通过');
  assert.ok(!requestsMade.includes('enable'));
  node('#allowStatement').checked=false;
  await node('#setLink').onclick();await settle();
  assert.equal(node('#channel').value,'mcp');
  assert.equal(node('#agentPick').value,'deepseek');
  assert.equal(ds.statement,false);
  assert.match(node('#agentInfo').textContent,/等待客户端首次读取/);
  let sample='';
  context.navigator={clipboard:{writeText:async value=>{sample=value}}};
  const clickAgent=action=>events.click.at(-1)({target:{closest:()=>({dataset:{agentAction:action}})}});
  assert.match(node('#dialogue').innerHTML,/直接在 DeepSeek Harness 里问/);
  assert.doesNotMatch(node('#dialogue').innerHTML,/复制示例问题|收件箱|复制交接请求/);
  assert.equal(node('#askbox').hidden,true);
  assert.equal(sample,'');
  ds.seen='2026-03-12T09:32:20Z';rev++;
  await node('#connect').onclick();
  assert.match(node('#mb').innerHTML,/客户端已调用本题工具/);
  await node('#unlink').onclick();
  assert.equal(ds.linked,'');
  assert.equal(node('#askbox').hidden,true);
  assert.match(node('#dialogue').innerHTML,/查看授权范围/);
  await chooseAccess('key');
  assert.match(node('#mb').innerHTML,/确认发送时填写密钥/);
  assert.doesNotMatch(node('#mb').innerHTML,/id="setLink"|connect-harness|id="apiKey"/);
  await node('#useDirect').onclick();await settle();
  assert.equal(node('#channel').value,'api');
  assert.equal(node('#agentPick').value,'deepseek_api');
  await chooseAccess('local');
  assert.equal(node('#agentPick').value,'local');
  assert.match(node('#agentInfo').textContent,/本地规则/);
  await chooseAccess('desktop');
  await node('#setLink').onclick();await settle();
  assert.ok(!requestsMade.includes('send'));
  assert.equal(run("accessUI.recommended({available:{codex:true}})"),'deepseek');
  run("board.user.uid='different'");
  assert.equal(run("accessUI.recommended({available:{codex:true}})"),'codex');
  run("delete board.user.uid");
  assert.match(run('accessUI.home(null,true)'),/join.bat/);
  const setupView=(props={})=>run('accessUI.settings('+JSON.stringify({mode:'desktop',env:inventory,c:'deepseek',route:'mcp',task:{title:'<试验>',id:'a'},info:{},cfg:{text:'<config>'},...props})+')');
  assert.match(setupView({env:{...inventory,port:18766}}),/18766/);
  const previewSetup=(status,operation)=>setupView({cfg:{text:'',port:20112,setup:{status,operation,ticket:'sample'}}});
  assert.match(previewSetup('different','update'),/一键更新接入/);
  assert.match(previewSetup('missing','install'),/20112/);
  assert.doesNotMatch(previewSetup('conflict',''),/id="pairDesktop"/);
  assert.doesNotMatch(previewSetup('manual',''),/id="pairDesktop"/);
  assert.doesNotMatch(previewSetup('unknown',''),/id="pairDesktop"/);
  assert.doesNotMatch(previewSetup('matched',''),/id="restoreDesktop"/);
  assert.match(setupView({env:{...inventory,desktop:'different'}}),/更新旧版接入/);
  assert.match(setupView({env:{...inventory,desktop:'matched'}}),/桌面配置已匹配/);
  assert.match(setupView({info:{linked:'other'}}),/切换会撤回原题/);
  assert.doesNotMatch(setupView(),/<试验>|<config>/);
  assert.match(setupView({route:'cli',c:'codex',info:{cli:true}}),/改用 MCP 转接/);
  assert.match(setupView({route:'mcp',c:'claude',info:{cli:false}}),/手动配置 MCP/);
  assert.match(setupView({mode:'key',route:'cli',env:{...inventory,keyReady:true}}),/密钥已配置/);
  run("current().notes=[{by:'小林',kind:'待核实',body:'归还时间',time:'2026-01-01T12:30:00Z'},{by:'阿乔',kind:'笔记',body:'已登记',time:'2026-01-01T12:31:00Z'}]");
  assert.equal(run("noteMatches(current(),'归还','小林','待核实')[0].num"),1);
  assert.equal(run("noteMatches(current(),'归还','阿乔','')").length,0);
  node('#channel').value='cli';
  run('conversation()');
  node('#ask textarea').value='根据 ';
  node('#cite').onclick();
  node('#refBy').value='小林';
  node('#refBy').onchange();
  assert.equal(node('#refTotal').textContent,'共 1 条');
  node('#citePerson').onclick();
  assert.equal(node('#ask textarea').value,'根据 @队友[小林] ');
  const packet={'协作摘要':{'题名':'书架','类型':'Misc','状态':'进行中','负责人':'小林'},'整理要求':'复查 <test>','共享笔记':[{'编号':2,'作者':'阿乔','记录':'<img>','时间':'2026-01-01T12:31:00Z'}],'活动记录':[],'近期对话':[]};
  const html=run('questionPreview('+JSON.stringify(packet)+')');
  assert.ok(html.indexOf('复查 &lt;test&gt;')<html.indexOf('共享笔记'));
  assert.match(html,/<details class="packetData"><summary>查看完整 JSON/);
  assert.doesNotMatch(html,/<img>|<test>/);
  node('#channel').value='cli';
  context.fetch=async()=>({ok:true,json:async()=>({ticket:'preview',packet})});
  node('#channel').value='mcp';
  run('closeModal();conversation()');
  let attempted=false;
  const previewOnly=context.fetch;
  context.fetch=async()=>{attempted=true;throw Error('should not make a request')};
  await context.sendAgent('复查 <test>');
  assert.equal(attempted,false);
  assert.equal(node('#askbox').hidden,true);
  assert.equal(node('#modal').open,false);
  context.fetch=previewOnly;
  node('#channel').value='cli';
  await context.sendAgent('复查 <test>');
  assert.match(node('#mb').innerHTML,/你的问题/);
  assert.match(node('#mb').innerHTML,/独立临时会话/);
  assert.match(node('#mb').innerHTML,/id="apiKey"/);
  assert.doesNotMatch(node('#mb').innerHTML,/发送到个人收件箱/);
  // A deliberate opt-in can skip the modal on direct mode with a configured key.
  run("closeModal()");
  ds.configured=true;rev++;
  context.fetch=mockClient;
  await chooseAccess('desktop');
  run("closeModal();conversation()");
  assert.equal(node('#skipPreview').hidden,false);
  assert.equal(node('#sendOnce').checked,false);
  node('#sendOnce').checked=true;
  node('#ask textarea').value='直接发';
  context.rememberDraft('直接发');
  const direct=[];
  context.fetch=async(url,opts)=>{
     const p=JSON.parse(opts.body);direct.push(p.action);
     assert.equal(p.route||'cli','cli');
     if(p.action==='preview')return {ok:true,json:async()=>({ticket:'opaque',packet})};
     assert.equal(p.ticket,'opaque');
     assert.equal(p.apiKey,undefined);
     return {ok:true,json:async()=>({rev:++rev,clients:{deepseek:{...ds}}})}
  };
  await Promise.all([context.sendAgent('直接发',true),context.sendAgent('直接发',true)]);
  assert.deepEqual(direct,['preview','send']);
  assert.equal(node('#modal').open,false);
  assert.equal(node('#ask textarea').value,'');
  context.fetch=mockClient;
  run("board.rev=5;board.contest=1;board.user.name=me;current().desc='说明';current().chat=[{body:'不带对话'}];current().files=[{id:'1',name:'../清单.txt',size:3,stored:true},{id:'2',name:'单独登记',size:10},{id:'3',name:'不带此项'}]");
  run("toggleAssistant(false);render(true);openHandoff()");
  assert.match(node('#detail').innerHTML,/选择资料/);
  assert.match(node('#overview').innerHTML,/比赛进度/);
  assert.match(node('#quickFilters').innerHTML,/我的/);
  assert.equal(node('#sharePack').disabled,true);
  assert.doesNotMatch(node('#packPreview').value,/说明/);
  node('.handoff').onchange({target:{dataset:{pick:'desc'},checked:true}});
  node('#findNote').value='小林';node('#findNote').oninput();
  node('#selectNotes').onclick();
  node('.handoff').onchange({target:{dataset:{pick:'f1'},checked:true}});
  node('.handoff').onchange({target:{dataset:{pick:'f2'},checked:true}});
  const preview=node('#packPreview').value;
  assert.match(preview,/说明/);assert.match(preview,/小林/);assert.match(preview,/仅登记/);
  assert.doesNotMatch(preview,/已登记|不带对话|不带此项|认领人/);
  run("openHandoff()");
  assert.equal(node('#packPreview').value,preview);
  const raw=run("materialData(current(),new Set(['desc','n1','f1','f2']))");
  assert.equal(raw.count,4);
  assert.doesNotMatch(raw.files[0].path,/\.\.|\\/);
  assert.equal(raw.files[1].path,'');
  const requests=[];
  context.fetch=async(url,opts)=>{
    const p=JSON.parse(opts.body);requests.push(p.file);
    return {ok:true,json:async()=>({data:'YWJj',sha256:require('node:crypto').createHash('sha256').update('abc').digest('hex')})}
  };
  const zip=await context.packageData(raw,()=>{});
  assert.deepEqual(requests,['1']);
  const archive=Buffer.from(await zip.arrayBuffer());
  assert.equal(archive.readUInt32LE(0),0x04034b50);
  assert.equal(archive.readUInt16LE(archive.length-12),2);
  if(process.argv[2])fs.writeFileSync(process.argv[2],archive,{flag:'wx'});
  raw.files[0].sha256='0'.repeat(64);
  await assert.rejects(context.packageData(raw,()=>{}),/校验值/);
  node('#clearPack').onclick();assert.equal(node('#zipPack').disabled,true);
  run("drafts.a={text:'未发的草稿',kind:'待核实'}");
  dom.activeElement=node('#noteInput');dom.activeElement.setSelectionRange(1,3);
  run("window.originBoard=board;receiveUpdate(board,{...board,online:['阿乔'],rev:6,base:5,order:['b','a'],tasks:[{...current(),id:'b',version:1},{...current(),version:5}]})");
  assert.equal(run("board.tasks[0].id"),'b');
  assert.equal(run('current().version'),5);
  assert.equal(node('#packRefresh').hidden,false);
  assert.match(node('#detail').innerHTML,/未发的草稿/);
  assert.equal(dom.activeElement.selectionStart,1);assert.equal(dom.activeElement.selectionEnd,3);
  assert.match(node('#leftfoot').innerHTML,/在线 1/);
  assert.equal(run("mergeUpdate(board,{rev:7,contest:1,base:5,order:[],tasks:[]})"),null);
  assert.equal(run("mergeUpdate(board,{rev:7,contest:1,base:6,order:['bad'],tasks:[]})"),null);
  assert.equal(run("mergeUpdate(board,{rev:7,contest:1,base:6,order:['a'],tasks:[]}).tasks[0]===current()"),true);
  assert.equal(run("mergeUpdate(board,{rev:3,contest:1})===board"),true);
  assert.equal(run("mergeUpdate(board,{rev:9,contest:2})===board"),true);
  quick=[{checked:false,dataset:{quick:'n1'}},{checked:false,dataset:{quick:'f1'}}];
  run("materialChoices.clear();detail()");
  quick.forEach(el=>{el.checked=true;el.onchange()});
  assert.equal(node('#packCount').textContent,' · 2');
  run('closeModal()');
  context.fetch=mockClient;
  const countBefore=requestsMade.length;
  assert.match(node('#quickBar').innerHTML,/Harness 资料|供 Harness 读取/);
  await clickAgent('picked');
  assert.deepEqual(requestsMade.slice(countBefore),['connections','share']);
  assert.equal(node('#modal').open,false);
  assert.deepEqual(shares.at(-1).items,['n1','f1']);
  assert.equal(shares.at(-1).version,5);
  assert.equal(shares.at(-1).mode,'picked');
  assert.equal(sample,'');
  assert.match(node('#quickBar').innerHTML,/#1、附件清单/);
  assert.doesNotMatch(node('#quickBar').innerHTML,/说明|已登记/);
  await clickAgent('copyPicked');
  assert.match(sample,/归还时间/);
  assert.doesNotMatch(sample,/说明|已登记/);
  await clickAgent('unshare');
  assert.equal(ds.linked,'');
  run('openHandoff()');
  assert.match(node('#packPreview').value,/归还时间/);
  assert.match(node('#packPreview').value,/清单.txt/);
  assert.doesNotMatch(node('#packPreview').value,/说明|已登记/);
  await node('#sharePack').onclick();
  assert.equal(node('#modal').open,false);
  assert.deepEqual(shares.at(-1).items,['n1','f1']);
  run('openHandoff()');
  node('#clearPack').onclick();
  assert.equal(quick[0].checked,false);
  assert.equal(quick[1].checked,false);
  run("closeModal()");
  await clickAgent('allNotes');
  assert.equal(shares.at(-1).mode,'notes');
  assert.equal(ds.linked,'a');
  run("selected='b';detail()");
  assert.equal(ds.linked,'a');
  assert.match(node('#quickBar').innerHTML,/「入库」/);
  assert.equal(node('#packCount').textContent,'');
  inventory.desktop='different';
  run("materialChoices.set(contest+'/b',new Set(['n1']));detail()");
  await clickAgent('picked');
  assert.equal(ds.linked,'a');
  assert.match(node('#mb').innerHTML,/只读勾选的 1 项/);
  assert.match(node('#mb').innerHTML,/一键更新接入/);
  await node('#pairDesktop').onclick();
  assert.equal(ds.linked,'a');
  await node('#pickLink').onclick();await settle();
  assert.equal(ds.linked,'b');
  assert.deepEqual(shares.at(-1).items,['n1']);
  assert.equal(node('#askbox').hidden,true);
  assert.ok(!requestsMade.includes('send')&&!requestsMade.includes('preview'));
  // Desktop selection and authorizations are independent. No model or clipboard.
  const slots={deepseek:{...ds},zcode:{},codex:{cli:true},claude:{cli:true}};
  const controlsUsed=[];
  const ready={codex:true,claude:true,deepseek:true,zcode:false};
  const priorClipboard=sample;
  const chooseRecipient=c=>events.change.at(-1)({target:{dataset:{agentTarget:''},value:c}});
  const revokeRecipient=c=>events.click.at(-1)({target:{closest:()=>({dataset:{agentAction:'unshare',client:c}})}});
  context.fetch=async(url,opts)=>{
     const p=JSON.parse(opts.body),c=p.client;
     controlsUsed.push([c,p.action]);
     const info=slots[c];
     let data;
     if(p.action==='connections')data={...inventory,desktop:'matched',available:{...ready,zcode:true}};
     else if(p.action==='config')data={text:'local',port:18765,setup:ready[c]?{status:'matched'}:{status:'missing',ticket:'test',operation:'install'}};
     else if(p.action==='clientSetup'){
        assert.equal(c,'zcode');assert.equal(p.operation,'install');assert.equal(p.ticket,'test');
        assert.ok(!('path' in p||'command' in p));
        ready[c]=true;data={operation:'install',existed:false}
     }else{
        if(p.action==='share'||p.action==='revoke'){
           assert.equal(p.expectedGrant,info.grantId||'');
           slots[c]=p.action==='share'?{...info,linked:p.tid,grantId:c+rev,scope:{mode:p.mode,items:p.items,version:p.version,title:'入库'}}:{};
           rev++
        }
        data={rev,clients:JSON.parse(JSON.stringify(slots))}
     }
     return {ok:true,json:async()=>data}
  };
  chooseRecipient('zcode');
  assert.match(node('#quickBar').innerHTML,/供 ZCode 读取/);
  await clickAgent('picked');
  assert.match(node('#mb').innerHTML,/连接 ZCode/);
  assert.match(node('#mb').innerHTML,/一键接入/);
  assert.equal(slots.zcode.linked,undefined);
  await node('#pairDesktop').onclick();
  assert.match(node('#mb').innerHTML,/配置已匹配/);
  assert.match(node('#mb').innerHTML,/\/reload/);
  await node('#pickLink').onclick();await settle();
  assert.equal(slots.zcode.linked,'b');
  assert.equal(node('#askbox').hidden,true);
  assert.match(node('#dialogue').innerHTML,/直接在 ZCode 里问/);
  for(const client of ['codex','claude']){
     chooseRecipient(client);
     assert.equal(slots[client].linked,undefined);
     await clickAgent('picked');
     assert.equal(slots[client].linked,'b');
     assert.deepEqual(slots[client].scope.items,['n1']);
  }
  for(const word of ['ZCode','Harness','Codex','Claude Code'])assert.ok(node('#quickBar').innerHTML.includes('<b>'+word+'</b> 可读'));
  await revokeRecipient('zcode');
  assert.equal(slots.zcode.linked,undefined);
  assert.equal(slots.claude.linked,'b');
  assert.equal(run('accessUI.target()'),'claude');
  run("board.user.uid='another'");
  assert.equal(run('accessUI.target()'),'deepseek');
  run('delete board.user.uid');
  assert.equal(run('accessUI.target()'),'claude');
  assert.equal(priorClipboard,sample);
  assert.ok(controlsUsed.every(([,a])=>!['preview','send','harnessSetup'].includes(a)));
  run("token='test';contest=board.contest=1;board.contests=[{}];board.user.role='队员';board.archived=false;locked=false;edit(current())");
  assert.match(node('#mb').innerHTML,/确认共享/);
  assert.equal(node('#matTitle').value,run('current().title'));
  assert.equal(node('#matDesc').value,run('current().desc')||'');
  run('closeModal();attach()');
  assert.match(node('#mb').innerHTML,/拖入附件/);
  run('closeModal();edit()');
  assert.equal(node('#matCategory').value,'待确认');
  run('closeModal()');
  console.log('OK: real workbench modal, edit, attach and new entry');
  console.log('OK: four-client picker, local account preferences, ZCode setup, independent grants and revocation');
  console.log('OK: picked-only and live notes, no clipboard or inbox, direct opt-in, no duplicate send, grant stays on original task');
  console.log('OK: one-click install, restore, conflict, dynamic port, choice of desktop/API/local, detection, grants, revoke, no auto-send, owners, Harness controls, selector, verified ZIP, privacy, draft and update merge');
})().catch(e=>{console.error(e);process.exitCode=1});
