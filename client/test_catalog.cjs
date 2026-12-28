// Isolated protocol and DOM fixtures for the shipped extension, demo and workbench.
// No extension installation, account, external requests, model calls or dependencies.
'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const {webcrypto:crypto}=require('node:crypto');
const load=name=>fs.readFileSync(__dirname+'/'+name,'utf8');
const manifest=JSON.parse(load('catalog-extension/manifest.json'));
assert.deepEqual(manifest.permissions,['activeTab','scripting','storage']);
assert(!manifest.host_permissions&&!manifest.content_scripts);
const plain=x=>JSON.parse(JSON.stringify(x));
const activated=[],callbacks={},data={},reloads=[],badges=[],writes=[],timers=new Map(),tabs={},listeners={1:[],2:[],3:[]};
const urls={1:'http://127.0.0.1:18181/?v=0.12.0',2:'https://example.invalid/board#topics',3:'https://example.invalid/other'};
const store={get:async()=>structuredClone(data),set:async v=>Object.assign(data,structuredClone(v)),remove:async k=>delete data[k]};
const event=k=>({addListener:fn=>callbacks[k]=fn});
const runtimeId='local-simulation';
function msg(id,k,payload={}){
  return new Promise(resolve=>callbacks.receive({kind:k,key:data.pair?.key,...payload},
    {id:runtimeId,tab:{id},frameId:0,url:urls[id]},resolve));
}
const worker=vm.createContext({URL,TextEncoder,crypto,chrome:{
  runtime:{id:runtimeId,onMessage:event('receive')},storage:{session:store},
  action:{onClicked:event('click'),setBadgeText:async m=>badges.push(m.text)},
  scripting:{executeScript:async spec=>{
    const id=spec.target.tabId;
    if(spec.func)return [{result:vm.runInContext('('+spec.func.toString()+')',tabs[id])(...(spec.args||[]))}];
    for(const f of spec.files)vm.runInContext(load('catalog-extension/'+f),tabs[id]);
    return [];
  }},
  tabs:{onRemoved:event('remove'),onUpdated:event('update'),
    get:async id=>({id,url:urls[id],active:tabs[id].document.visibilityState==='visible'}),
    update:async (id,m)=>{activated.push(id);assert(m.active);return {}},reload:async id=>reloads.push(id),
    sendMessage:async(id,m)=>{
      let result;
      for(const fn of listeners[id])fn(structuredClone(m),{id:runtimeId},r=>result=r);
      return result
    }
  }
}});
vm.runInContext(load('catalog-extension/worker.js'),worker);
const drain=async()=>{for(let i=0;i<3;i++){await vm.runInContext('tail',worker);await new Promise(r=>setImmediate(r))}};
const click=async id=>{await callbacks.click({id,url:urls[id]});await drain()};
const fire=async ms=>{
  for(const [id,t] of [...timers])if(t.ms===ms){
    if(!t.loop)timers.delete(id);
    await t.fn()
  }
  await drain()
};
class Element{
  constructor(tag,txt=''){this.tagName=tag.toUpperCase();this.textContent=txt;this.children=[];this.style={};this.dataset={};this.classList={toggle(){}}}
  get innerText(){return String(this.textContent)||this.children.map(c=>c.innerText).join('\n')}
  get cells(){return this.children}
  get rows(){return this._rows??this.children}
  set rows(n){this._rows=n}
  get cellIndex(){return this.parentElement.children.indexOf(this)}
  append(...items){for(const e of items){this.children.push(e);e.parentElement=this}}
  replaceChildren(...items){this.children=[];this.append(...items)}
  contains(n){return n===this||this.children.some(c=>c.contains(n))}
  closest(sel){
    if(sel==='td'||sel==='table')return this.tagName===sel.toUpperCase()?this:this.parentElement?.closest(sel);
    return (this.hidden||this.blocked)?this:this.parentElement?.closest(sel)
  }
  querySelector(){return null}
  querySelectorAll(sel){return this.children.flatMap(c=>[c,...c.querySelectorAll('*')]).filter(c=>sel==='*'||sel.toUpperCase().split(',').includes(c.tagName))}
  getClientRects(){return this.hidden?[]:[1]}
  setAttribute(){}
  focus(){}
  addEventListener(name,fn){(this.events??={})[name]=fn}
  removeEventListener(name,fn){if(this.events?.[name]===fn)delete this.events[name]}
  getBoundingClientRect(){return {width:115,height:23,left:25,top:65}}
  attachShadow(){return this.shadow=new Element('section')}
  remove(){if(this.parentElement)this.parentElement.children=this.parentElement.children.filter(c=>c!==this)}
}
let timer=0;
function makeTab(id){
  const controls={},ev={};
  const $=sel=>controls[sel]??=new Element('div');
  const doc={documentElement:new Element('html'),body:new Element('body'),visibilityState:'visible',
      createElement:t=>new Element(t),querySelectorAll:()=>[],querySelector:sel=>sel.startsWith('#')?$(sel):null,
      addEventListener:(k,fn)=>ev[k]=fn,removeEventListener:(k,fn)=>{if(ev[k]===fn)delete ev[k]},
      dispatchEvent:e=>ev[e.type]?.(e)};
  doc.documentElement.append(doc.body);
  const ctx=vm.createContext({document:doc,crypto,console,location:new URL(urls[id]),sessionStorage:{},$,ev,
    setTimeout:(fn,ms)=>{timers.set(++timer,{fn,ms});return timer},
    setInterval:(fn,ms)=>{timers.set(++timer,{fn,ms,loop:true});return timer},
    clearTimeout:k=>timers.delete(k),clearInterval:k=>timers.delete(k),
    MutationObserver:class{constructor(fn){this.fn=fn}observe(){ctx.mutate=this.fn}disconnect(){ctx.mutate=()=>{}}},
    URL,Blob,File,atob,AbortController,Uint8Array,TextDecoder,
    FileReader:class{async readAsDataURL(b){this.result='data:;base64,'+Buffer.from(await b.arrayBuffer()).toString('base64');this.onload()}},
    CustomEvent:class{constructor(type,m){Object.assign(this,{type},m)}preventDefault(){if(this.cancelable)this.defaultPrevented=true}},
    getComputedStyle:n=>({visibility:'visible',opacity:n.transparent?'0':'1'}),
    chrome:{runtime:{id:runtimeId,onMessage:{addListener:fn=>listeners[id].push(fn)},
      sendMessage:m=>msg(id,m.kind,m)}}});
  ctx.window={addEventListener(){},removeEventListener(){}};
  return tabs[id]=ctx
}
const work=makeTab(1),source=makeTab(2),control=work.$;
const titles=new Set();
Object.assign(work,{window:{addEventListener(){}},token:'test',contest:1,locked:false,
  board:{contest:1,team:'演示',user:{uid:1,role:'队长'}},canManage:()=>work.board.user.role==='队长',
  readonly:()=>false,icon:()=>'',esc:s=>String(s),badge:s=>s,msg(){},opts:arr=>arr.join(' '),cats:['Misc','其他','Web','IoT','Reverse','AI','Crypto','待确认'],
  modal:()=>control('#modal').open=true,closeModal:()=>control('#modal').open=false,
  api:async m=>{
      assert(m.op==='batchAdd'&&m.contest===1);
      const added=[];
      for(const row of m.rows){
        assert.deepEqual(Object.keys(row).sort(),['category','points','title']);
        if(!titles.has(row.title)){titles.add(row.title);added.push(row.title)}
      }
      writes.push(plain(m.rows));return {added,skipped:m.rows.length-added.length}
  },sync:async()=>{}
});
vm.runInContext(load('ui/batches.js'),work);
const header=new Element('thead'),table=new Element('table'),head=new Element('tr'),body=source.$('#rows');
head.append(...['题名','分类','分值'].map(s=>new Element('th',s)));
header.append(head);table.append(header,body);table.tHead=header;table.tBodies=[body];
source.document.body.append(table);
vm.runInContext(load('ui/catalog-demo.js'),source);
const overlay=()=>source.document.documentElement.children.at(-1);
const move=(el)=>{
  const host=overlay();
  source.document.elementsFromPoint=()=>[host,el,source.document.body];
  const shield=host.shadow.children[0];
  shield.events.pointermove({clientX:30,clientY:76,isTrusted:true});
  return shield
};
const evt=(key)=>({key,isTrusted:true,clientX:30,clientY:76,button:0,target:source.document.body,preventDefault(){this.blocked=true},stopImmediatePropagation(){this.stopped=true}});
async function start(interval=0){
  control('#webCatalog').onclick();control('#catalogBegin').onclick();
  await click(1);assert(data.pair&&!data.pair.active&&!data.pair.source);
  await click(2);assert.equal(data.pair.source,2);
  const target=body.rows[0].cells[0];
  const count=writes.length;
  const shield=move(target);
  assert(!shield.hidden);
  assert.equal(overlay().shadow.children[1].hidden,false);
  shield.events.click({...evt(),isTrusted:false});
  assert(!data.pair.rule);
  for(const type of ['pointerdown','mousedown','pointerup','mouseup','click']){
     const e=evt();shield.events[type](e);
     assert(e.blocked&&e.stopped);
  }
  await drain();
  assert(shield.hidden);
  assert.match(control('#catalogPane').innerHTML,/确认并持续同步/);
  assert.equal(writes.length,count);
  assert(!await msg(2,'rows',{rows:writes[0]}));
  assert(!await msg(1,'start',{interval:1}));
  assert(!await msg(3,'start',{interval:60}));
  assert(!await msg(1,'start',{key:'wrong',interval:0}));
  control('#catalogTime').value=String(interval);control('#catalogStart').onclick();await drain();
  assert(data.pair?.active);
  await fire(300);
  assert.equal(writes.length,count+1)
}
async function change(button){
  source.$(button).onclick();source.mutate();await fire(600)
}
async function testDetail(){
  const saved=[],notices=[];
  // Only the isolated integration test specifies a temporary local HTTP server.
  const port=process.env.RELAY_TEST_DETAIL_PORT;
  async function api(op,p={}){
    assert(/^\d{1,5}$/.test(port));
    const host='http://127.0.0.1:'+port;
    const r=await fetch(host+'/api',{method:'POST',redirect:'error',
        headers:{'Content-Type':'application/json',Origin:host,'X-Relay-Session':process.env.RELAY_TEST_DETAIL_ID},
        body:JSON.stringify({contest:1,op,...p})});
    const out=await r.json();
    assert.equal(r.status,200,JSON.stringify(out.error));
    return out
  }
  work.closeModal();
  const original=port?await api('read'):{contest:1,user:{uid:4,name:'模拟队员',role:'队员'},tasks:[
    {id:'a',title:'记录甲',category:'Misc',points:'60',version:1,desc:'',files:[]},
    {id:'b',title:'记录乙',category:'IoT',points:'10',version:4,desc:'旧描述',files:[]}]};
  const a=original.tasks.find(t=>t.title==='记录甲'),b=original.tasks.find(t=>t.title==='记录乙');
  Object.assign(work,{sectionOf:f=>f.section||'problem',fileSections:{problem:'题目附件'},board:original,selected:a.id,tab:'notes',focus:'',opened:null,bytes:String,
    current:()=>work.board.tasks.find(t=>t.id===work.selected),msg:s=>notices.push(s),
    form:s=>s,render(){},pane(){},modal:(title,html,fn)=>{control('#modal').open=true;work.confirmDraft=fn},
    asBase64:async f=>Buffer.from(await f.arrayBuffer()).toString('base64'),
    act:async(op,p)=>{
      saved.push(plain({op,...p}));
      if(port)work.board=await api(op,p);
      work.closeModal();return true
    }
  });
  work.window=work;
  vm.runInContext(load('ui/materials.js'),work);
  work.refreshMaterialBinding();
  await click(1);
  assert(data.receiver&&data.receiver.dest===1);
  const src=makeTab(3);
  const h=new Element('h1','记录乙'),des=new Element('p','这是题面。');
  const anchor=href=>Object.assign(new Element('a','下载'),{href});
  const links=['https://example.invalid/public/report.txt','https://example.invalid/public/data.zip',
               'https://other.invalid/ignore.txt','https://example.invalid/data.zip?q=private','http://example.invalid/file.zip'].map(anchor);
  let modal=false,selection='',login=false;
  const find=s=>s==='a[href]'?links:s.includes('.challenge-title')?[h]:s.includes('.problem-description')?[des]:[];
  const dialog=Object.assign(new Element('section'),{querySelectorAll:find});
  src.document.querySelectorAll=s=>s.includes('.el-dialog,')?(modal?[dialog]:[]):find(s);
  src.window.getSelection=()=>({isCollapsed:!selection,toString:()=>selection});
  const requests=[];
  src.fetch=async(url,o)=>{
    requests.push({url,...o});
    return new Response(login?'<html>test</html>':url.endsWith('.zip')?new Uint8Array([1,0,255,7]):'上午记录',
       {headers:{'Content-Type':'application/octet-stream'}})
  };
  const show=async()=>{
    await click(3);
    const host=src.document.documentElement.children.at(-1);
    host.isConnected=true;
    const panel=host.shadow.children[0],boxes=panel.children.filter(n=>n.tagName==='LABEL').map(e=>e.children[0]);
    assert.equal(boxes.length,2);assert(boxes.every(e=>!e.checked));
    return {boxes,send:panel.children.at(-1),status:panel.children.at(-2),desc:panel.children[3]}
  };
  const confirm=()=>work.confirmDraft({title:control('#matTitle').value,category:control('#matCategory').value,
    points:control('#matPoints').value,desc:control('#matDesc').value});
  const p=await show();assert.equal(p.desc.value,'这是题面。');
  p.boxes.forEach(e=>e.checked=true);
  await p.send.onclick({isTrusted:false});assert.equal(requests.length,0);
  const nonce=data.draft.nonce;
  assert(!await msg(2,'clip',{nonce,text:'未授权',title:'',files:[]}));
  await p.send.onclick({isTrusted:true});await drain();
  assert.equal(requests.length,2);
  for(const r of requests){
    assert.equal(r.credentials,'omit');assert.equal(r.mode,'same-origin');assert.equal(r.redirect,'error');
    assert.equal(r.referrerPolicy,'no-referrer')
  }
  assert(!data.draft,p.status.textContent);
  assert(!await msg(3,'clip',{nonce,text:'过期',title:'',files:[]}));
  assert.equal(activated.at(-1),1);assert.equal(saved.length,0);
  assert(!JSON.stringify(data).includes('这是题面'));
  assert.equal(control('#matTarget').value,b.id);
  assert.equal(control('#matDesc').value,'旧描述\n\n这是题面。');
  if(port)assert.equal((await api('read')).rev,original.rev);
  await confirm();
  assert.equal(saved[0].id,b.id);assert.equal(saved[0].op,'materials');
  assert.equal(saved[0].materials[1].data,'AQD/Bw==');
  if(port){
    const fresh=await api('task',{id:b.id});
    assert.equal(fresh.desc,'旧描述\n\n这是题面。');assert.equal(fresh.files.length,2);
    for(const f of fresh.files){
      const back=await api('download',{file:f.id});
      assert.equal(back.data,saved[0].materials.find(x=>x.name===f.name).data)
    }
  }
  modal=true;selection='手选可见段落';h.textContent='记录甲';login=true;
  const q=await show();assert.equal(q.desc.value,selection);
  q.boxes[0].checked=true;
  await q.send.onclick({isTrusted:true});assert.match(q.status.textContent,/无法公开读取/);assert(!control('#modal').open);
  q.boxes[0].checked=false;await q.send.onclick({isTrusted:true});
  assert.equal(control('#matTarget').value,a.id);assert.equal(control('#matDesc').value,selection);
  control('#matCategory').value='IoT';await confirm();assert.equal(saved.length,2);
  if(port)assert.equal((await api('task',{id:a.id})).category,'IoT');
  const file=new File(['第三份资料'],'附表.txt');
  work.ev.drop({preventDefault(){},dataTransfer:{types:['Files'],files:[file]}});
  assert.match(control('#matQueue').innerHTML,/附表.txt/);
  work.closeModal();
  work.ev.paste({preventDefault(){},clipboardData:{files:[],getData:()=>'粘贴的题面'}});
  assert.match(control('#matDesc').value,/粘贴的题面/);
  const pick=control('#matTarget');
  pick.value=b.id;pick.onchange();assert.match(control('#matDesc').value,/旧描述/);
  pick.value=a.id;pick.onchange();assert.match(control('#matDesc').value,/粘贴的题面/);
  work.closeModal();
  const stale=await show();work.contest=2;work.refreshMaterialBinding();
  await stale.send.onclick({isTrusted:true});assert.match(stale.status.textContent,/未送达/);assert.equal(saved.length,2);
  await callbacks.remove(1);await drain();assert(!data.receiver&&!data.draft);
  work.contest=1;work.refreshMaterialBinding();await click(1);
  const downloadedBefore=requests.length;
  const titleLabel=new Element('div','题目信息'),titleText=new Element('div','记录甲');
  titleLabel.nextElementSibling=titleText;
  const tagLabel=new Element('p','Tag'),tagList=new Element('div','Web\nREVERSE\n线索标签\nWeb');
  tagLabel.nextElementSibling=tagList;
  const rich=new Element('div','示例可见题面');
  const exampleButton=name=>Object.assign(new Element('button'),{
    getAttribute:key=>key==='aria-label'?'下载 '+name:'',
    closest:s=>s==='[aria-label="附件"]'?true:null
  });
  const firstButton=exampleButton('待补.txt'),hiddenButton=exampleButton('隐藏.txt');
  hiddenButton.hidden=true;
  const missingButtons=[firstButton,firstButton,hiddenButton,exampleButton('../bad.txt')];
  let shownRich=[rich];
  src.location=new URL('https://www.ctfplus.cn/problem-detail/1/description');
  urls[3]=src.location.href;
  src.document.title='记录甲 | CTF+';
  src.document.querySelectorAll=s=>s==='div,p'?[titleLabel]:s==='p'?[tagLabel]:
      s.includes('.mario-rich-text-content')&&s.includes('[contenteditable="false"]')?shownRich:
      s.includes('[aria-label="附件"] button')?missingButtons:[];
  selection='';
  const plusPanel=async()=>{
     await click(3);const host=src.document.documentElement.children.at(-1);
     host.isConnected=true;
     const panel=host.shadow.children[0];
     return {name:panel.children[2].value,body:panel.children[3].value,send:panel.children.at(-1),
       names:panel.children.filter(el=>el.tagName==='LABEL').map(el=>el.children[1].innerText)}
  };
  const panel=await plusPanel();
  assert.equal(panel.name,'记录甲');assert.equal(panel.body,'示例可见题面');
  assert.deepEqual(panel.names,['待补.txt']);
  await panel.send.onclick({isTrusted:true});await drain();
  assert.equal(requests.length,downloadedBefore);
  assert.equal(control('#matTarget').value,a.id);
  assert.match(control('#matLabels').innerHTML,/线索标签/);
  assert.match(control('#matMissing').innerHTML,/待补.txt/);
  assert.equal(control('#matCategory').value,port?'IoT':'Misc');
  assert(!JSON.stringify(data).includes('待补.txt'));
  work.closeModal();
  selection='单独选择';assert.equal((await plusPanel()).body,'单独选择');
  selection='';shownRich=[rich,new Element('div','另一段')];
  assert.equal((await plusPanel()).body,'');
  shownRich=[rich];src.location=new URL('https://elsewhere.invalid/problem-detail/1/description');urls[3]=src.location.href;
  assert.equal((await plusPanel()).body,'');
  await callbacks.remove(1);await drain();
  console.log('PASS CTF+ readonly text, named button deduplication, category hints, no extra requests and explicit selection');
  console.log('PASS detail page and dialog, explicit labels, selection, public files, HTML rejection, preview, scope'+(port?' + live HTTP download':''))
}
(async()=>{
  await click(2);assert(!data.pair);
  await start();
  assert.deepEqual(writes[0],[{title:'晨间记录',category:'Misc',points:'100'},{title:'雨量统计',category:'Misc',points:'150'}]);
  assert(!JSON.stringify(data).includes('晨间记录')&&!JSON.stringify(data).includes('example.invalid'));
  assert(!await msg(2,'reload'));
  const reader=source.RelayCatalog;
  assert.throws(()=>reader.tableRule(body.rows[0].cells[1]));
  head.cells[0].textContent='价格';assert.equal(reader.read(data.pair.rule).length,0);head.cells[0].textContent='题名';
  await change('#next');assert.equal(titles.size,4);
  await change('#again');assert.equal(writes.length,2);
  body.replaceChildren();source.mutate();await fire(600);assert.match(control('#webCatalog').innerHTML,/等待列表/);
  await change('#next');assert.equal(titles.size,5);
  await change('#reset');assert.equal(titles.size,5);
  const group=new Element('div');source.document.body.append(group);
  function card(txt){
    const e=new Element('article'),name=new Element('h3',txt);
    e.append(name,new Element('span','2461'),new Element('small','Misc'),new Element('b','115 pts'));group.append(e);return name
  }
  const first=card('A'),second=card('B');
  card('hidden').hidden=true;card('ignored').parentElement.transparent=true;
  card('https://example.invalid/');card('C').blocked=true;
  const rule=reader.cardsRule(first,second);
  assert.deepEqual(plain(reader.read(rule)),['A','B'].map(title=>({title,category:'Misc',points:'115'})));
  assert.throws(()=>reader.cardsRule(first,first));
  const extra=new Element('span','Web'),description=new Element('div','示例说明');
  const parent=first.parentElement;
  parent.append(extra,description);
  parent.querySelector=s=>s.includes('.statement')?description:null;
  assert.deepEqual(plain(reader.read(rule)[0]),{title:'A',category:'待确认',points:'115',options:['Misc','Web'],desc:'示例说明'});
  extra.matches=sel=>sel.includes('.category');
  assert.equal(reader.read(rule)[0].category,'Web');
  description.hidden=true;assert(!reader.read(rule)[0].desc);
  extra.remove();description.remove();delete parent.querySelector;
  const oldLocation=source.location;
  source.location=new URL('https://www.ctfplus.cn/learning/problem/problem-bank');
  const labels=['Web','REVERSE','misc','CRYPTO','MISC','AI','入门','Web'];
  const rendered=labels.map(v=>new Element('li',v));parent.append(...rendered);
  const revised=plain(reader.read(rule)[0]);
  assert.equal(revised.category,'待确认');
  assert.deepEqual(revised.options,['Web','Reverse','Misc','Crypto','AI']);
  assert.deepEqual(revised.tags,labels.slice(0,-1));
  rendered.forEach(el=>el.remove());source.location=oldLocation;
  const saved=data.pair.key;
  control('#catalogStop').onclick();await drain();assert(!data.pair);
  assert(!await msg(2,'rows',{key:saved,rows:writes[0]}));
  control('#webCatalog').onclick();control('#catalogBegin').onclick();await click(1);await click(2);
  const before=writes.length;
  move(first);source.ev.keydown(evt('Enter'));await drain();
  assert(!data.pair.rule);
  assert.match(overlay().shadow.children[2].innerText,/已选「A」/);
  source.ev.keydown(evt('Enter'));await drain();
  assert(!data.pair.rule);
  move(second);const enter=evt('Enter');source.ev.keydown(enter);await drain();
  assert(enter.blocked&&enter.stopped);
  assert.equal(data.pair.rule.kind,'cards');
  callbacks.update(2,{status:'complete'});await drain();
  assert(data.pair&&data.pair.rule.kind==='cards');
  assert.match(control('#catalogPane').innerHTML,/115 pts/);
  assert(!control('#catalogPane').innerHTML.includes('2461'));
  assert.equal(before,writes.length);
  await overlay().shadow.children[2].children[2].onclick({isTrusted:true});await drain();
  assert.deepEqual(activated,[1]);
  assert.equal(before,writes.length);
  control('#catalogStop').onclick();await drain();
  assert(!data.pair);
  control('#webCatalog').onclick();control('#catalogBegin').onclick();await click(1);await click(2);
  move(first);source.ev.keydown(evt('Escape'));await drain();
  assert(!data.pair);
  console.log('PASS two-card Enter, repeated first, mouse shield, score precedence, return, preview-only and Esc');
  await start(60);
  await fire(60000);assert.equal(reloads.length,0);
  source.document.visibilityState='hidden';
  await fire(60000);assert.deepEqual(reloads,[2]);
  callbacks.update(2,{status:'loading'});callbacks.update(2,{status:'complete'});await drain();await fire(300);
  assert.equal(listeners[2].length,1);
  assert(!await msg(2,'reload'));
  await change('#next');assert.equal(writes.at(-1).length,4);
  callbacks.update(2,{url:'https://example.invalid/other'});await drain();
  assert(!data.pair&&!work.document.documentElement.dataset.relayCatalog);
  await start();
  work.contest=2;work.window.refreshCatalog();await drain();assert(!data.pair);
  work.contest=1;work.window.refreshCatalog();await start();
  await callbacks.remove(2);await drain();assert(!data.pair);
  work.board.user.role='队员';work.window.refreshCatalog();assert(control('#webCatalog').hidden);
  await testDetail();
  console.log('PASS extension fixtures: bind, preview, 2-4-5, reorder, empty, cards, scope, background refresh, stop, role and contest')
})().catch(e=>{console.error(e);process.exitCode=1});
