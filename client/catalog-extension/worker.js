"use strict";
// No permanent host access. Both tabs are granted explicitly via the toolbar.
const store=chrome.storage.session;
const loadPair=async()=> (await store.get('pair')).pair;
const save=pair=>store.set({pair});
const local=url=>{const u=new URL(url);return u.protocol==='http:'&&['127.0.0.1','localhost'].includes(u.hostname)&&u.pathname==='/'};
const hash=async url=>[...new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(url)))].join('.');
const tabSend=(id,data)=>chrome.tabs.sendMessage(id,data,{frameId:0});
const board=(p,kind,extra={})=>tabSend(p.dest,{side:'board',key:p.key,kind,...extra});
const page=(p,kind,extra={})=>tabSend(p.source,{side:'page',key:p.key,kind,...extra});
const badge=(tabId,text)=>chrome.action.setBadgeText({tabId,text}).catch(()=>{});
let tail=Promise.resolve();
function serialize(fn){
   const op=tail.then(fn);
   tail=op.catch(()=>{});
   return op
}
async function end(p,note){
   await store.remove('pair');
   await Promise.allSettled([board(p,'closed',{note}),badge(p.dest,''),
        ...(p.source?[page(p,'close'),badge(p.source,'')]:[])]);
}
async function allowed(p){
   const tab=await chrome.tabs.get(p.source);
   return !!tab.url&&await hash(tab.url)===p.path
}
async function attach(p){
   if(!await allowed(p)||!await board(p,'alive'))throw Error();
   await chrome.scripting.executeScript({target:{tabId:p.source},files:['catalog.js','source.js']});
   const ok=await page(p,'load',{rule:p.rule,active:p.active,interval:p.interval});
   if(!ok)throw Error();
   await badge(p.source,p.active?'ON':'选')
}
const keyOK=value=>typeof value==='string'&&/^[0-9a-f-]{36}$/.test(value);
const material=(r,kind,payload={})=>tabSend(r.dest,{side:'material',key:r.key,kind,...payload});
async function openDetail(tab,listPage){
   const {receiver:r}=await store.get('receiver');
   if(!r||r.dest===tab.id||!await material(r,'alive').catch(()=>false))return false;
   const nonce=crypto.randomUUID();
   await chrome.scripting.executeScript({target:{tabId:tab.id},files:['catalog.js','detail.js']});
   const [{result:opened}]=await chrome.scripting.executeScript({target:{tabId:tab.id},
      func:(id,same)=>globalThis.relayDetail(id,same),args:[nonce,listPage]});
   if(!opened)return false;
   await store.set({draft:{nonce,source:tab.id,path:await hash(tab.url),key:r.key}});
   return true
}
async function deliver(msg,sender){
   const {receiver:r,draft:d}=await store.get(['receiver','draft']);
   if(!r||!d||d.key!==r.key||msg.nonce!==d.nonce||d.source!==sender.tab.id||!await allowed(d))return false;
   if(typeof msg.title!=='string'||msg.title.length>64||typeof msg.text!=='string'||msg.text.length>4000||
      !Array.isArray(msg.files)||msg.files.length>10||!msg.files.every(f=>f&&typeof f.name==='string'&&typeof f.data==='string')||
      JSON.stringify(msg).length>23000000)return false;
   const meta={};
   for(const [key,max,width] of [['pendingFiles',10,130],['tags',32,52],['hints',14,24]]){
      const values=msg[key]??[];
      if(!Array.isArray(values)||values.length>max||values.some(x=>typeof x!=='string'||!x.trim()||x.length>width))return false;
      if(values.length)meta[key]=values
   }
   if(!await material(r,'clip',{title:msg.title,text:msg.text,files:msg.files,...meta}))return false;
   await store.remove('draft');
   try{
      const target=await chrome.tabs.update(r.dest,{active:true});
      if(target.windowId!==sender.tab.windowId)await chrome.windows.update(target.windowId,{focused:true})
   }catch{}
   return true
}
async function click(tab){
   const p=await loadPair();
   if(!tab.url||!/^https?:\/\//i.test(tab.url))return badge(tab.id,'!');
   if(local(tab.url)){
      const [{result:keys}]=await chrome.scripting.executeScript({target:{tabId:tab.id},func:()=>({
         catalog:document.documentElement.dataset.relayCatalog||'',material:document.documentElement.dataset.relayMaterials||''
      })});
      const key=keys.catalog;
      if(keyOK(keys.material)){
         await chrome.scripting.executeScript({target:{tabId:tab.id},files:['board.js']});
         const receiver={dest:tab.id,key:keys.material};
         if(!await material(receiver,keyOK(key)?'alive':'bound'))return badge(tab.id,'!');
         await store.set({receiver});await store.remove('draft');
         if(!keyOK(key))return badge(tab.id,'接收')
      }
      if(!keyOK(key))return badge(tab.id,'先接入');
      if(p?.key===key&&p.dest===tab.id){await board(p,'alive');return}
      if(p)await end(p,'已绑定其他工作台');
      const next={dest:tab.id,key,source:null,rule:null,active:false,interval:0};
      await chrome.scripting.executeScript({target:{tabId:tab.id},files:['board.js']});
      if(!await board(next,'bound'))return badge(tab.id,'!');
      await save(next);await badge(tab.id,'1')
   }else{
      if((!p||p.active||p.source&&p.source!==tab.id)&&await openDetail(tab,p?.source===tab.id))return;
      if(!p||p.dest===tab.id||!await board(p,'alive'))return badge(tab.id,'先绑定');
      if(p.source&&p.source!==tab.id)return badge(tab.id,'已绑定');
      if(p.active)return badge(tab.id,'ON');
      p.source=tab.id;p.path=await hash(tab.url);p.rule=null;
      await save(p);
      try{await attach(p)}
      catch{await end(p,'无法读取所选页面。请在普通网页中重新绑定。')}
   }
}
chrome.action.onClicked.addListener(tab=>serialize(()=>click(tab)).catch(()=>badge(tab.id,'!')));
async function receive(msg,sender){
   if(sender.id!==chrome.runtime.id||sender.frameId!==0||!sender.tab)return false;
   if(msg.kind==='clip')return deliver(msg,sender);
   const p=await loadPair();
   if(!p||msg.key!==p.key)return false;
   if(sender.tab.id===p.dest&&local(sender.url)){
       if(msg.kind==='stop'){await end(p,'已停止同步');return true}
       if(msg.kind==='start'&&!p.active&&p.rule&&[0,60,180,300].includes(msg.interval)){
          if(!await allowed(p)){await end(p,'题单页已离开，需重新选择。');return false}
          p.active=true;p.interval=msg.interval;
          await save(p);
          await badge(p.source,'ON');await badge(p.dest,'ON');
          if(!await page(p,'start',{interval:p.interval}))throw Error();
          return true
       }
       return false
   }
   if(sender.tab.id!==p.source||!p.source)return false;
   if(!await allowed(p)||msg.reason==='url'){
      await end(p,'题单地址发生变化。请回列表重新绑定，鼠标移到题名后按 Enter，无需打开详情。');return false
   }
   if(msg.kind==='stop'){
      const note=msg.reason==='login'?'题单页出现登录框，完成登录后再绑定。':
                 msg.reason==='layout'?'题单超出数量限制或结构变化，请缩小范围后再选。':'已取消本次网页接入。';
      await end(p,note);return true
   }
   if(!await board(p,'alive')){await end(p,'工作台已关闭');return false}
   if(msg.kind==='selecting'&&!p.active&&!p.rule){
      return !!await board(p,'selecting',{count:msg.count===1?1:0})
   }
   if(msg.kind==='return'&&p.rule&&!p.active){
      try{
         const tab=await chrome.tabs.update(p.dest,{active:true});
         if(tab.windowId!==sender.tab.windowId)await chrome.windows.update(tab.windowId,{focused:true});
         return true
      }catch{return false}
   }
   if(msg.kind==='preview'&&!p.active&&msg.rule){
      p.rule=msg.rule;await save(p);
      await badge(p.source,'预览');
      return !!await board(p,'preview',{rows:msg.rows})
   }
   if(msg.kind==='rows'&&p.active&&p.rule)return !!await board(p,'rows',{rows:msg.rows});
   if(msg.kind==='empty'||msg.kind==='pulse')return !!await board(p,msg.kind);
   if(msg.kind==='reload'&&p.active&&p.rule&&p.interval){
      if((await chrome.tabs.get(p.source)).active)return false;
      const now=Date.now();
      if(now-(p.lastReload||0)<p.interval*1000||!await allowed(p))return false;
      if(!await page(p,'safe'))return false;
      p.lastReload=now;await save(p);
      await chrome.tabs.reload(p.source);
      return true
   }
   return false
}
chrome.runtime.onMessage.addListener((msg,sender,respond)=>{
   serialize(async()=>{
      try{return await receive(msg,sender)}
      catch{
         const p=await loadPair();
         if(p&&p.key===msg.key)await end(p,'连接中断，请重新绑定两个标签页。');
         return false
      }
   }).then(respond,()=>respond(false));
   return true
});
async function forget(id){
   const {receiver,draft}=await store.get(['receiver','draft']);
   if(receiver?.dest===id)await store.remove('receiver');
   if(receiver?.dest===id||draft?.source===id)await store.remove('draft')
}
chrome.tabs.onRemoved.addListener(id=>serialize(async()=>{
   await forget(id);
   const p=await loadPair();
   if(p&&(p.dest===id||p.source===id))await end(p,'所选标签页已关闭。')
}));
chrome.tabs.onUpdated.addListener((id,change)=> {
   if(!change.url&&change.status!=='complete'&&change.status!=='loading')return;
   serialize(async()=>{
      if(change.status==='loading')await forget(id);
      const p=await loadPair();
      if(!p)return;
      if(id===p.dest&&change.status==='loading')return end(p,'工作台已重新加载');
      if(id!==p.source)return;
      if(change.url&&await hash(change.url)!==p.path)return end(p,'题单地址已改变，已停止同步。请返回列表并重新绑定，将鼠标移到题名上按 Enter。');
      if(change.status==='loading'){
         p.reloading=true;await save(p);return
      }
      if(change.status!=='complete'||!p.reloading)return;
      delete p.reloading;await save(p);
      if(!p.active&&p.rule)return end(p,'预览期间题单发生重载，请返回列表重新绑定。');
      if(p.source){
         try{await attach(p)}
         catch{await end(p,'页面已变更或浏览器已收回权限，请重新选择。')}
      }
   })
});
