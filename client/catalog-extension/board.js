"use strict";
(()=>{
   if(globalThis.relayBoardHook)return;
   globalThis.relayBoardHook=true;
   const current=()=>document.documentElement.dataset.relayCatalog;
   chrome.runtime.onMessage.addListener((m,sender,reply)=>{
      if(sender.id===chrome.runtime.id&&m.side==='material'&&m.key&&m.key===document.documentElement.dataset.relayMaterials){
         if(m.kind==='alive'){reply(true);return}
         const event=new CustomEvent('relay-materials-in',{detail:JSON.stringify(m),cancelable:true});
         document.dispatchEvent(event);
         reply(event.defaultPrevented===true);
         return
      }
      if(sender.id!==chrome.runtime.id||m.side!=='board'||!m.key||m.key!==current())return;
      if(m.kind!=='alive')document.dispatchEvent(new CustomEvent('relay-catalog-in',{detail:JSON.stringify(m)}));
      if(m.kind==='selecting'||m.kind==='bound'){
         const pane=document.querySelector('#catalogPane');
         const steps=pane?.querySelectorAll?.('.watchCard p');
         if(steps?.length===3){
            steps[1].textContent=m.kind==='bound'?'到已登录的题单页，点相同的扩展图标。移到题名文字上，看到蓝框后按 Enter，卡片列表请再选同排另一道。':
               m.count?'已选第 1 道。请将鼠标移到同排另一道题名，看到蓝框后再按 Enter。':'扩展已打开。将鼠标移到题名文字，看到蓝框后按 Enter。';
            steps[2].textContent='看到识别数量后点「回工作台」，核对题单后点「确认并持续同步」。';
            const cancel=pane.querySelector('#catalogStop');if(cancel)cancel.textContent='取消本次绑定'
         }
      }
      reply(true)
   });
   document.addEventListener('relay-catalog-out',e=>{
      const m=JSON.parse(e.detail);
      if(!current()||m.key!==current()||!['start','stop'].includes(m.kind))return;
      chrome.runtime.sendMessage(m).then(ok=>{
         if(m.kind==='start'&&m.key===current())document.dispatchEvent(new CustomEvent('relay-catalog-in',
           {detail:JSON.stringify({key:m.key,kind:ok?'started':'closed',note:'未连接题单，请重新选择。'})}))
      }).catch(()=>{})
   })
})();
