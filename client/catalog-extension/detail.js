"use strict";
(()=>{
 if(globalThis.relayDetail)return;
 const visible=e=>{
    if(!e?.getClientRects().length||e.closest('[hidden],[aria-hidden=true],form,nav,aside,footer,[inert]'))return false;
    for(let n=e;n&&n!==document.body;n=n.parentElement){
       const s=getComputedStyle(n);
       if(s.visibility!=='visible'||s.opacity==='0'||s.display==='none'||s.contentVisibility==='hidden')return false
    }
    return true
 };
 const shown=(root,sel)=>Array.from(root.querySelectorAll(sel)).filter(visible);
 const max=16*1024*1024;
 const catalogue=globalThis.RelayCatalog;
 const plusPage=()=>/^(?:www\.)?ctfplus\.cn$/i.test(location.hostname)&&/^\/problem-detail\/[0-9]+\/description\/?$/.test(location.pathname);
 const strip=v=>(v||'').trim().replace(/\s+/g,' ');
 function plusMetadata(area){
    const rich=shown(area,'.mario-rich-text-content .tiptap.ProseMirror[role="textbox"][contenteditable="false"]')
       .filter(e=>!e.closest('[contenteditable=true], [inert]')&&!e.querySelector('input,textarea,[contenteditable=true]'));
    const pageName=strip(document.title).replace(/\s*\|\s*CTF\+\s*$/i,'');
    const titles=shown(area,'div,p').filter(e=>strip(e.innerText)==='题目信息')
       .map(e=>e.nextElementSibling).filter(visible).map(e=>strip(e.innerText))
       .filter(v=>v&&v.length<=64&&v===pageName);
    const matching=pageName&&pageName.length<=64&&shown(area,'div,p,span,h2,h3').some(e=>
       !e.children.length&&!e.closest('.ProseMirror')&&strip(e.innerText)===pageName);
    const name=titles[0]||(matching?pageName:'');
    const sections=shown(area,'p').filter(e=>strip(e.innerText)==='Tag'&&!e.closest('.ProseMirror'))
       .map(e=>e.nextElementSibling).filter(visible);
    const labels=sections.length===1?catalogue.labelsFrom(sections[0].innerText.split(/\r?\n/)):[];
    return {name,rich:rich.length===1?rich[0]:null,labels}
 }
 function manualFiles(area,publicNames,plus){
    const names=new Set();
    const buttons=shown(area,'[aria-label="附件"] button,[aria-label="Attachments"] button,.attachments button,.attachment-list button,button[aria-label^="下载 "],button[aria-label^="Download "]');
    for(const b of buttons){
       if(names.size>=10)break;
       const label=strip(b.getAttribute('aria-label')||b.innerText);
       const match=/^(?:下载(?:附件)?|download)\s*[:：]?\s+(.+)$/i.exec(label);
       const file=match?.[1]?.trim();
       if(!file||file.length>130||/[\p{Cc}\p{Cf}\p{Cs}\\/:*?"<>|]/u.test(file)||!/\.[a-z0-9]{1,12}$/i.test(file)||publicNames.has(file))continue;
       if(plus&&!b.closest('[aria-label="附件"]'))continue;
       if(b.closest('.ProseMirror,[contenteditable=true]'))continue;
       names.add(file)
    }
    return [...names]
 }
 function filesIn(root){
    const list=new Map();
    for(const a of shown(root,'a[href]')){
       if(list.size===30)break;
       try{
          const u=new URL(a.href);
          if(u.protocol!=='https:'||u.origin!==location.origin||u.username||u.password||u.search||u.hash)continue;
          const name=decodeURIComponent(u.pathname.split('/').pop());
          if(!name||name.length>130||/[\u0000-\u001f\\/:*?"<>|]/.test(name)||
             !/\.(zip|rar|7z|tar|gz|xz|bz2|png|jpg|jpeg|pdf|csv|txt|md|json|bin|dat|log|wav|mp3|pcapng|pcap)$/i.test(name))continue;
          list.set(u.href,name)
       }catch{}
    }
    return list
 }
 async function read(url,remaining){
    const cancel=new AbortController(), timer=setTimeout(()=>cancel.abort(),18000);
    try{
       const res=await fetch(url,{credentials:'omit',mode:'same-origin',redirect:'error',referrerPolicy:'no-referrer',cache:'no-store',signal:cancel.signal});
       if(res.status!==200||!res.body||/html|javascript|svg/i.test(res.headers.get('content-type')||''))throw Error();
       if(Number(res.headers.get('content-length'))>remaining)throw Error();
       const stream=res.body.getReader(),parts=[];
       let size=0;
       while(true){
          const {value,done}=await stream.read();
          if(done)break;
          size+=value.byteLength;
          if(size>remaining)throw Error();
          parts.push(value)
       }
       const file=new Blob(parts);
       if(!size||/<(?:!doctype\s+html|html|body|head|form|script|meta)\b/i.test(await file.slice(0,1024).text()))throw Error();
       const data=await new Promise((ok,fail)=>{
          const r=new FileReader();
          r.onload=()=>ok(r.result.split(',')[1]);r.onerror=fail;
          r.readAsDataURL(file)
       });
       return {data,size}
    }finally{clearTimeout(timer);cancel.abort()}
 }
 let host;
 globalThis.relayDetail=(nonce,listPage)=>{
    const selection=window.getSelection();
    const sensitive=node=>node?.parentElement?.closest('input,textarea,form,[contenteditable=true],[hidden],[aria-hidden=true]');
    const selected=selection&&!selection.isCollapsed&&!sensitive(selection.anchorNode)&&!sensitive(selection.focusNode)&&
       !document.activeElement?.closest('input,textarea,[contenteditable=true]')?selection.toString().trim():'';
    const dialog=shown(document,'[role="dialog"],dialog[open],.el-dialog,.ant-modal-content,.n-modal,.modal.show,.v-dialog--active').at(-1);
    if(listPage&&!dialog&&!selected)return false;
    const area=dialog||document;
    const statements=shown(area,'.challenge-description,.problem-description,.challenge-statement,.problem-statement,.statement,.problem-content,[data-problem-description]');
    const headings=shown(area,'.challenge-title,.problem-title,.el-dialog__title,.ant-modal-title,h1');
    const plus=!dialog&&plusPage();
    const found=plus?plusMetadata(area):null;
    const title=found?.name||(headings.length===1?headings[0].innerText.trim():'');
    const statement=found?.rich||(statements.length===1?statements[0]:null);
    const description=selected||statement?.innerText.trim()||'';
    const tags=found?.labels||[],hints=catalogue.hintsFor(tags);
    const files=filesIn(dialog||statement?.closest('article,main')||document.querySelector('main')||document);
    const manual=manualFiles(area,new Set(files.values()),plus);
    host?.remove();
    const box=host=document.createElement('div');
    box.style.cssText='all:initial!important;position:fixed!important;top:12px!important;right:12px!important;z-index:2147483647!important';
    const shadow=box.attachShadow({mode:'closed'});
    function el(tag,txt,css){
       const e=document.createElement(tag);e.textContent=txt||'';e.style.cssText=css||'';return e
    }
    const panel=el('section','','box-sizing:border-box;width:min(380px,94vw);max-height:90vh;overflow:auto;padding:18px;border:1px solid #d6dff0;border-radius:16px;background:#fff;color:#192742;box-shadow:0 12px 40px #13255030;font:14px/1.6 system-ui,sans-serif');
    const close=el('button','关闭','float:right;background:none;border:0;color:#405579;cursor:pointer;padding:4px');
    const heading=el('strong','RelayCTF · 带回资料','font-size:16px');
    const field='display:block;width:100%;border:1px solid #cad4e5;color:#16243e;background:white;box-sizing:border-box;border-radius:8px;font:14px/1.55 system-ui,sans-serif;padding:8px;margin:10px 0';
    const input=el('input','',field), text=el('textarea','',field+';resize:vertical');
    input.maxLength=64;input.value=title.length<=64?title:'';input.placeholder='题名，可在工作台选择归属';
    input.setAttribute('aria-label','题名');
    text.rows=6;text.value=description;text.placeholder='未识别题面，请粘贴，或在页面选中文字后再点扩展。';
    text.setAttribute('aria-label','核对题面');
    const tip=el('div','','font-size:12px;color:#5c6982');
    const update=()=>{tip.textContent=text.value.length+' / 4000 字 · 请先删除个人信息、私有地址和密钥。'};
    text.oninput=update;update();
    panel.append(close,heading,input,text,tip);
    if(tags.length){
       panel.append(el('div','原始标签　'+tags.join(' · '),'font-size:12px;overflow-wrap:anywhere;color:#435572;margin:8px 0'));
       panel.append(el('div',hints.length===1?'分类建议　'+hints[0]:hints.length?'请在工作台确认分类　'+hints.join(' / '):'主分类待确认','font-size:13px;color:#365ac1'))
    }
    const reminders=[];
    if(manual.length){
       panel.append(el('strong','待补附件 · '+manual.length,'display:block;margin-top:12px;color:#8c5400'));
       for(const filename of manual){
          const line=el('label','','display:flex;align-items:center;gap:6px;margin-top:5px;overflow-wrap:anywhere');
          const check=el('input');check.type='checkbox';check.checked=true;
          line.append(check,el('span',filename));panel.append(line);reminders.push({check,filename})
       }
       panel.append(el('div','仅带回勾选的文件名。在原网页下载后拖入工作台即可。','font-size:12px;color:#85530c;margin-top:5px'))
    }
    const options=[];
    if(files.size)panel.append(el('strong','可选的同站文件','display:block;margin-top:10px'));
    for(const [url,name] of files){
       const line=el('label','','display:flex;align-items:center;gap:6px;padding-top:6px;overflow-wrap:anywhere');
       const check=el('input');check.type='checkbox';check.checked=false;
       line.append(check,el('span',name));panel.append(line);options.push({check,name,url})
    }
    const help=el('div',manual.length&&!files.size?'':(files.size?'仅勾选公开附件，每批合计 16 MiB。':'未找到同站公开附件链接。')+'需登录或只有下载按钮时，请自行下载，再拖入工作台。','font-size:13px;color:#536281;margin-top:10px');
    const status=el('div','','font-size:13px;color:#a04310;margin-top:8px');
    status.setAttribute('role','status');
    const send=el('button','带回工作台预览','width:100%;border:0;padding:11px;border-radius:9px;color:white;background:#315ddd;font:bold 14px system-ui;cursor:pointer');
    close.onclick=e=>{if(e.isTrusted)box.remove()};
    send.onclick=async e=>{
       if(!e.isTrusted||send.disabled||!box.isConnected)return;
       const picked=options.filter(o=>o.check.checked);
       const value=text.value.trim(), name=input.value.trim();
       if(value.length>4000||name.length>64||picked.length>10){status.textContent='请缩短题面或题名，附件最多 10 个。';return}
       const pendingFiles=reminders.filter(o=>o.check.checked).map(o=>o.filename);
       if(!value&&!picked.length&&!pendingFiles.length){status.textContent='请先填写题面或勾选附件。';return}
       send.disabled=true;
       try{
          const files=[];
          let remaining=max;
          for(const item of picked){
             status.textContent='正在读取 '+item.name;
             let result;
             try{result=await read(item.url,remaining)}
             catch{status.textContent=item.name+' 无法公开读取或超出限额。取消勾选后可先带回题面，再手动拖入文件。';return}
             if(!box.isConnected)return;
             remaining-=result.size;files.push({name:item.name,data:result.data})
          }
          status.textContent='正在打开工作台预览…';
          if(!await chrome.runtime.sendMessage({kind:'clip',nonce,title:name,text:value,files,pendingFiles,tags,hints}))throw Error();
          box.remove()
       }catch{status.textContent='未送达。请收起其他编辑窗口，在工作台和本页依次重新点扩展。'}
       finally{send.disabled=false}
    };
    panel.append(help,status,send);shadow.append(panel);
    (dialog?.matches?.('dialog:modal')?dialog:document.documentElement).append(box);
    return true
 }
})();
