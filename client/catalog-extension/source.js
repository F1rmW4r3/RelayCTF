"use strict";
(()=>{
 if(globalThis.relayListReader)return;
 globalThis.relayListReader=true;
 const read=globalThis.RelayCatalog;
 let key='',rule=null,first=null,active=false,last='',url='',host,label,observer,interval=0;
 let pending=0,pulse=0,refresh=0,busy=false,empty=false;
 const tell=(kind,other={})=>chrome.runtime.sendMessage({kind,key,...other}).catch(()=>false);
 const valid=()=>key&&url===location.href;
 const hasLogin=()=>[...document.querySelectorAll('input[type="password"]')].some(e=>e.getClientRects().length);
 const safe=()=>!!(valid()&&active&&rule&&!empty&&!hasLogin()&&!document.querySelector('dialog[open],[aria-modal="true"]')&&
      !document.activeElement?.closest('input,textarea,select,form,[contenteditable="true"]')&&document.visibilityState==='hidden');
 let layer,frame,hint,panel,reset,back,stopBtn,current=null,point=null,selecting=false,step=0;
 function close(){
    clearTimeout(pending);clearTimeout(refresh);clearInterval(pulse);
    pending=refresh=pulse=0;observer?.disconnect();observer=null;
    endPick();host?.remove();host=label=layer=panel=null;first=rule=null;
    active=busy=empty=false;key=last='';
    document.removeEventListener('keydown',shortcut,true)
 }
 function stop(reason='cancel'){if(key)tell('stop',{reason});close()}
 function note(txt){if(label)label.textContent=txt}
 function part(tag,css,txt=''){
    const el=document.createElement(tag);el.style.cssText=css;el.textContent=txt;return el
 }
 function btn(txt,action,strong=false){
    const el=part('button','cursor:pointer;border:none;border-radius:8px;padding:8px 12px;white-space:nowrap;font:600 13px/1.5 "Microsoft YaHei",sans-serif;'+(strong?'color:white;background:#285ad4':'color:#294a99;background:#eef3ff'),txt);
    el.type='button';el.onclick=e=>{if(e.isTrusted)action()};return el
 }
 function banner(){
    host=part('div','all:initial!important;position:fixed!important;inset:0!important;z-index:2147483647!important;pointer-events:none!important;');
    const root=host.attachShadow({mode:'closed'});
    layer=part('div','position:fixed;inset:0;pointer-events:auto;cursor:crosshair;background:#28499005;user-select:none;touch-action:pan-y');
    frame=part('div','position:fixed;pointer-events:none;outline:2px solid #285ad4;outline-offset:3px;background:#3678ff18;border-radius:4px');
    frame.hidden=true;layer.hidden=true;
    panel=part('div','position:fixed;left:50%;top:12px;transform:translateX(-50%);pointer-events:auto;display:flex;align-items:center;flex-wrap:wrap;gap:8px;box-sizing:border-box;width:min(585px,calc(100vw - 24px));padding:12px 14px;border:1px solid #aebee9;border-radius:14px;box-shadow:0 5px 24px #1b264126;background:white;color:#253756;font:14px/1.55 "Microsoft YaHei",sans-serif');
    const body=part('div','flex:1 1 255px;min-width:0;overflow-wrap:anywhere');
    const head=part('b','color:#285ad4;font-size:13px','RelayCTF · 网页接入');
    label=part('div','margin-top:3px');label.setAttribute('aria-live','polite');
    hint=part('div','font-size:13px;white-space:nowrap;text-overflow:ellipsis;overflow:hidden;color:#2454bc;margin-top:3px');
    body.append(head,label,hint);
    reset=btn('重选',choose);
    back=btn('回工作台',async()=>{if(!await tell('return'))note('请切回已绑定的工作台核对题单。')},true);
    stopBtn=btn('取消选择',stop);
    panel.append(body,reset,back,stopBtn);root.append(layer,frame,panel);document.documentElement.append(host);
    // Only the extension's shield receives the pointer during selection.
    // A site's link, card or delegated pointer handler is never the hit target.
    const block=e=>{e.preventDefault();e.stopImmediatePropagation()};
    for(const type of ['pointerdown','pointerup','mousedown','mouseup','auxclick','dblclick','contextmenu'])layer.addEventListener(type,block);
    layer.addEventListener('pointermove',e=>{if(e.isTrusted&&selecting)pointAt(e.clientX,e.clientY)});
    layer.addEventListener('pointerleave',clearPoint);
    layer.addEventListener('click',e=>{
       if(!e.isTrusted||!selecting||e.button!==0)return;
       block(e);pointAt(e.clientX,e.clientY);pick(current)
    });
    window.addEventListener('scroll',clearPoint,true);
    window.addEventListener('resize',clearPoint,true)
 }
 function clearPoint(){
    current=point=null;
    if(frame)frame.hidden=true;
    if(hint)hint.textContent=''
 }
 function pointAt(x,y){
    clearPoint();
    if(!selecting||!valid())return;
    point={x,y};
    // Do not look through forms, embedded content or a foreground dialog.
    const elements=document.elementsFromPoint(x,y);
    for(const el of elements){
       if(el===host)continue;
       if(el===document.body||el===document.documentElement||el.closest('input,textarea,select,iframe,form,dialog,[contenteditable="true"]'))break;
       if(!read.visible(el))break;
       const r=el.getBoundingClientRect();
       if(r.height>110||r.width<=0||r.height<=0)break;
       const name=read.title(el);
       if(!name){
          if(el.children.length===0&&!el.innerText?.trim())continue;
          break
       }
       current=el;
       Object.assign(frame.style,{left:r.left+'px',top:r.top+'px',width:r.width+'px',height:r.height+'px'});
       hint.textContent='当前题名　'+name;
       frame.hidden=false;return
    }
    hint.textContent='请把鼠标移到题名文字上'
 }
 function shortcut(e){
    if(!e.isTrusted||e.repeat||!selecting||e.isComposing||e.ctrlKey||e.metaKey||e.altKey)return;
    if(e.key==='Escape'){e.preventDefault();e.stopImmediatePropagation();stop();return}
    if(e.key!=='Enter'||!point||e.target===host)return;
    if(e.target?.closest?.('input,textarea,select,form,[contenteditable="true"]'))return;
    e.preventDefault();e.stopImmediatePropagation();
    const old=current;pointAt(point.x,point.y);
    if(current!==old){note('题目位置有变化，请重新对准题名。');return}
    pick(current)
 }
 function endPick(){
    selecting=false;clearPoint();
    if(layer)layer.hidden=true;
    if(reset)reset.hidden=true;
    window.removeEventListener('scroll',clearPoint,true);
    window.removeEventListener('resize',clearPoint,true)
 }
 function choose(){
    rule=first=null;selecting=true;step++;
    clearPoint();layer.hidden=false;reset.hidden=true;back.hidden=true;
    note('第 1 步　把鼠标移到题名文字，看到蓝框后按 Enter。也可单击蓝框。');
    tell('selecting',{count:0})
 }
 async function pick(el){
    if(!selecting||!valid()||active)return;
    if(hasLogin()){stop('login');return}
    try{
       if(!el||!read.title(el))throw Error('请移到题名文字，看到蓝框再按 Enter。');
       if(first===el)throw Error('第一道已选好，请移到同一排另一道题名。');
       let next=read.tableRule(el);
       if(!next&&!first){
          first=el;reset.hidden=false;
          note('已选「'+read.title(el)+'」。移到同一排另一道题名，再按 Enter。');
          tell('selecting',{count:1});return
       }
       if(!next)next=read.cardsRule(first,el);
       const rows=read.read(next);
       if(!rows.length||(next.kind==='cards'&&rows.length<2))throw Error('未识别出同组题目，请重选同一排两道题名。');
       endPick();rule=next;first=null;
       const now=++step;
       note('已选 '+rows.length+' 题，正在传送预览…');
       const ok=await tell('preview',{rule,rows});
       if(!key||active||step!==now)return;
       if(!ok){note('工作台连接中断。请回工作台重新绑定。');return}
       back.hidden=false;stopBtn.textContent='取消绑定';
       note('识别到 '+rows.length+' 题，尚未导入。请回工作台核对，点「确认并持续同步」。')
    }catch(err){
       note(err.message||'请重新选题名。');reset.hidden=false
    }
 }
 function schedule(delay=600){
    if(pending||!active)return;
    pending=setTimeout(()=>{pending=0;scan()},delay)
 }
 async function scan(){
    if(!active)return;
    if(busy){schedule();return}
    if(!valid()||hasLogin()){stop(valid()?'login':'url');return}
    busy=true;
    try{
       const rows=read.read(rule);
       if(!rows.length){
          if(!empty){empty=true;note('未看到题单，等待列表恢复。');await tell('empty')}
          return
       }
       const digest=JSON.stringify(rows.map(r=>JSON.stringify(r)).sort()),resume=empty;
       empty=false;
       if(digest!==last||resume){
          if(!await tell('rows',{rows})){close();return}
          last=digest;
          note('正在监听 '+rows.length+' 题'+(interval?' · 后台每 '+interval+' 秒刷新':' · 仅页面更新'))
       }
    }catch{stop('layout')}
    finally{busy=false}
 }
 function reloadLater(){
    clearTimeout(refresh);
    if(!active||!interval)return;
    refresh=setTimeout(async()=>{
       if(safe()&&!busy){
          const ok=await tell('reload');
          if(ok)return
       }
       reloadLater()
    },interval*1000)
 }
 function observe(seconds){
    endPick();back.hidden=true;stopBtn.textContent='停止同步';panel.style.width='min(390px,calc(100vw - 24px))';
    active=true;interval=seconds;last='';
    observer?.disconnect();
    observer=new MutationObserver(()=>schedule());
    observer.observe(document.documentElement,{childList:true,subtree:true,characterData:true,
      attributes:true,attributeFilter:['hidden','class','style','aria-hidden']});
    note('正在等待列表…');schedule(300);reloadLater()
 }
 function open(m){
    close();
    if(hasLogin()||!document.body)return false;
    key=m.key;url=location.href;
    banner();document.addEventListener('keydown',shortcut,true);
    if(m.rule&&m.active){rule=m.rule;observe(m.interval)}
    else choose();
    pulse=setInterval(async()=>{
       if(!valid()||hasLogin()){stop(valid()?'login':'url');return}
       if(!await tell(empty?'empty':'pulse')){close();return}
       schedule()
    },20000);
    return true
 }
 chrome.runtime.onMessage.addListener((m,sender,reply)=>{
    if(sender.id!==chrome.runtime.id||m.side!=='page')return;
    if(m.kind==='load'){reply(open(m));return}
    if(!key||m.key!==key)return;
    if(m.kind==='safe'){reply(safe());return}
    if(m.kind==='close'){close();reply(true);return}
    if(m.kind==='start'&&rule&&valid()){observe(m.interval);reply(true);return}
    reply(false)
 })
})();
