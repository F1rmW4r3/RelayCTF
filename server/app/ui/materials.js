"use strict";
(()=>{
 const LIMIT=512*1024*1024;
 const ready=()=>!!(token&&!locked&&board?.contest===contest&&!readonly());
 const root=document.documentElement.dataset;
 const identity=()=>ready()?contest+'|'+board.user.uid+'|'+board.user.name:'';
 let scope='';
 window.refreshMaterialBinding=()=>{
    const next=location.protocol==='http:'&&['127.0.0.1','localhost'].includes(location.hostname)?identity():'';
    if(next===scope)return;
    scope=next;
    delete root.relayMaterials;
    if(scope)root.relayMaterials=crypto.randomUUID()
 };
 window.refreshMaterialBinding();
 const join=(old,value)=>!value||old.trim()===value.trim()||old.trim().endsWith('\n\n'+value.trim())?old:[old,value].filter(Boolean).join('\n\n');
 const editable=e=>e.target?.closest?.('input,textarea,select,[contenteditable=true]');
 const hasFiles=e=>Array.from(e.dataTransfer?.types||[]).includes('Files');
 const limit=files=>files.length>10?'每批最多 10 个文件':files.some(f=>f.size>LIMIT)?'单个附件不能超过 512 MiB':'';
 const clean=v=>String(v||'').trim().normalize('NFKC').toLowerCase().replace(/\s+/g,' ');
 async function prepare(files,task,section,active,staged,signal){
    const progress=$('#matProgress'), total=files.reduce((n,f)=>n+f.size,0);
    let sent=0;
    const payload=[];
    function paint(label){
       progress.innerHTML='<span>'+esc(label)+' · '+bytes(sent)+' / '+bytes(total)+'</span><progress max="'+(total||1)+'" value="'+sent+'"></progress>'
    }
    for(const f of files){
       if(!active())return;
       const name=f.name.trim();
       if(!name||name.length>130||/[\\/\u0000-\u001f]/.test(name))throw Error('请检查文件名，最多 130 字');
       paint(name);
       if(f.size<=1024*1024){
          payload.push({name,data:await asBase64(f)});
          sent+=f.size;
          continue
       }
       const info=await api({op:'uploadStart',name,section,size:f.size,id:task?.id||''},signal);
       staged.push(info.upload);
       if(!Number.isSafeInteger(info.partSize)||info.partSize<1)throw Error('服务器不支持分块上传');
       for(let at=0,index=0;at<f.size;at+=info.partSize,index++){
          if(!active())return;
          const end=Math.min(f.size,at+info.partSize);
          const data=await asBase64(f.slice(at,end));
          for(let retry=0;;retry++){
             if(!active())return;
             try{
                const ack=await api({op:'uploadPart',upload:info.upload,part:index,data},signal);
                if(ack.received!==end)throw Error('分块上传进度不一致，请重试');
                break
             }catch(e){
                if(!active()||retry>=3||!(e instanceof TypeError||[429,502,503,504].includes(e.status)))throw e;
                paint('重试第 '+(index+1)+' 块');
                await new Promise(resolve=>setTimeout(resolve,600*2**retry+Math.random()*300))
             }
          }
          sent+=end-at;paint(name)
       }
       payload.push({name,upload:info.upload})
    }
    if(files.length)paint('正在保存');
    return payload
 }
 window.openMaterials=(task,config={})=>{
    if(!ready())return;
    const start=identity(), files=[], drafts=new Map();
    const incoming=config.incoming||'', suggested=config.suggest||'';
    const choose=config.dropped, choices=new Map(board.tasks.map(t=>[t.id,t]));
    const distinct=(a,b)=>[...new Set([...(a||[]),...(b||[])])];
    let loading=false,saving=false,missing=[];
    const sourceTags=config.tags||[],sourceHints=config.hints||[];
    const incomingFiles=config.pendingFiles||[];
    const quick=config.quick, only=config.filesOnly, initialSection=config.section||'problem';
    const html='<div id="matForm" class="'+(quick?'quickDelivery':only?'onlyUploads':'')+'">'+
       (quick?'<small>题名即可建题，题面和分值可稍后补。也可直接向已有题目提交材料。</small>':'')+
       (only||quick?'<label class="field deliverDest">'+(only?esc(task.title)+' · ':'')+'保存到<select id="matSection">'+
          Object.entries(fileSections).map(([key,label])=>'<option value="'+key+'" '+(key===initialSection?'selected':'')+'>'+label+'</option>').join('')+'</select></label>':'')+
       (choose?'<label class="field">资料归属 · '+esc(board.team||'当前比赛')+'<select id="matTarget">'+
       '<option value="">新建题目</option>'+board.tasks.map(t=>'<option value="'+esc(t.id)+'">'+esc(t.title)+' · '+esc(t.category)+' · '+esc(t.points)+' pts</option>').join('')+'</select></label>':'')+
       '<div class="matFields"><label class="field">题名<input id="matTitle" name="title" maxlength="64" required autocomplete="off" placeholder="填写题名"></label>'+
       '<label class="field">分类<select id="matCategory" name="category">'+opts(cats)+'</select></label>'+
       '<label class="field">分值<input id="matPoints" name="points" required maxlength="6" pattern="[0-9]{1,6}" inputmode="numeric"></label></div>'+
       '<div id="matLabels"></div>'+
       '<label class="field">题面<textarea name="desc" id="matDesc" rows="6" placeholder="粘贴题面，或从下方导入文本"></textarea></label>'+
       '<div class="matActions"><button type="button" class="link" id="matRead">导入 TXT / MD</button>'+
       '<input type="file" hidden id="matDoc" accept=".txt,.md"><button type="button" class="link" id="matReplace" hidden>仅用新题面</button>'+
       '<span id="matCount" class="muted"></span></div>'+
       '<div id="matMissing"></div>'+(only||quick?'':'<b>题目附件</b>')+
       (quick?'<label class="field">交接笔记 · 可选<textarea name="initialNote" id="deliverNote" rows="2" maxlength="4000" placeholder="进展、需要队友处理的事，或留空"></textarea></label>'+
       '<div id="deliverRoles"></div><small id="deliverTip"></small>':'')+
       '<button type="button" id="matDrop">拖入附件，或点击多选文件<small>单个最多 512 MiB，每个模块 10 个。同名同内容自动跳过。</small></button>'+
       '<input type="file" id="matFiles" hidden multiple><div id="matQueue"></div><div id="matProgress" role="status"></div><div class="muted" id="matExisting"></div>'+
       (quick?'<label id="deliverSolved"><input type="checkbox" class="check" name="solved"> 本题已解出，标记为已完成（无人认领时由我认领）</label>':'')+
       '<label id="matClaim"><input type="checkbox" class="check" name="claim">同时认领新题</label>'+
       '<details class="matHelp"><summary>如何从详情页带回题面和附件？</summary><p>收起本窗口，先在本机工作台点一次扩展，再到详情页或弹窗点同一个扩展。选择部分文字可替换自动识别的题面。勾选可读的公开附件，带回这里预览。需要登录的文件请自行下载后拖入。确认前请去除私人信息。</p></details></div>';
    modal(quick?'快速交接':only?'上传附件':choose?'核对导入资料':task?'题面与附件':'新建题目',form(html,'确认共享'),async p=>{
       if(loading||saving)return msg('正在读取文件，请稍候');
       const target=task, section=(only||quick)?$('#matSection').value:'problem';
       if(only&&!files.length)return msg('请先选择要上传的文件');
       if(!only&&!target&&!p.title.trim())return msg('请填写题名');
       if(!target&&board.tasks.some(t=>clean(t.title)===clean(p.title)&&t.category===p.category))
          return msg('此分类已有同名题目，请选择已有题目或修改题名');
       if(!target&&choose&&board.tasks.some(t=>clean(t.title)===clean(p.title))&&!$('#matNewCopy')?.checked){
          const info=$('#matExisting');
          info.innerHTML='<label><input type="checkbox" id="matNewCopy" class="check"> 确认新建另一道同名题</label>';
          return msg('已存在同名题目。请在「资料归属」选择已有题目，或勾选确认新建。')
       }
       if(!only&&!quick&&Array.from(p.desc).length>4000)return msg('题面最多 4000 字，可将长文本作为附件');
       const pendingFiles=missing.filter(name=>!files.some(f=>f.name===name));
       if(pendingFiles.length>10)return msg('请将待补清单缩减至 10 项以内');
       const extra={};
       if(quick){
          const roles=readRoles(), prev=target?.handoff;
          extra.solved=!!p.solved;
          if(roles.editor&&roles.editor===roles.checker)return msg('整理人和复核人请选不同队员');
          if(prev&&(roles.editor!==prev.editor||roles.checker!==prev.checker)){
             if(prev.stage==='已收录')return msg('如需重新安排已收录的材料，请从题目内更新交接阶段');
             extra.handoff={...roles,stage:prev.stage}
          }else if(!prev&&(roles.editor||roles.checker||(files.length&&section!=='problem'))){
             extra.handoff={...roles,stage:section==='review'?'待复核':'待整理'}
          }
          if(target&&!files.length&&!p.initialNote.trim()&&!extra.handoff&&!extra.solved)return msg('请添加笔记、附件或指定交接人');
       }
       saving=true;
       const block=$('#matForm');
       block.inert=true;
       const staged=[], cid=contest, stop=new AbortController(), dialog=$('#modal');
       const active=()=>!stop.signal.aborted&&start===identity()&&dialog.open&&$('#matForm')===block;
       const cancel=()=>stop.abort();
       dialog.addEventListener('close',cancel);
       let saved=false;
       try{
          const materials=await prepare(files,target,section,active,staged,stop.signal);
          if(!active()||!materials)return;
          if(quick){
             const packet={section,materials,initialNote:p.initialNote,...extra};
             if(target)Object.assign(packet,{id:target.id,version:target.version});
             else Object.assign(packet,{quick:true,title:p.title,category:p.category,points:'0',claim:p.claim});
             saved=await act(target?'deliver':'create',packet,{dismiss:true,text:target?'交接已补充':'已建题并共享'});
             return
          }
          if(only){
             saved=await act('addFiles',{id:target.id,section,materials},{dismiss:true,text:fileSections[section]+'已保存'});
             return
          }
          const latest=target&&board.tasks.find(t=>t.id===target.id);
          if(target&&(!latest||['title','category','points','desc'].some(k=>latest[k]!==target[k])))
             return msg('队友已更新题面、分类或分值。请先复制草稿，关闭后重新核对。');
          if(target&&JSON.stringify(target.pendingFiles||[])!==JSON.stringify(latest.pendingFiles||[]))
             return msg('待补清单已由队友更新，请重新打开核对。');
          const payload={...p,materials,pendingFiles,...(sourceTags.length?{tags:sourceTags}:{}),
             ...(sourceHints.length?{hints:sourceHints}:{}),...(target?{id:target.id,version:latest.version}:{})};
          saved=await act(target?'materials':'create',payload,{dismiss:true});
          if(!saved)return;
          if(target&&target.id!==selected){selected=target.id;opened=null;focus='';tab='notes';render(true);pane('detail')}
          msg(pendingFiles.length?'资料已保存，仍有 '+pendingFiles.length+' 个附件待补':'题目资料已保存')
       }catch(e){
          if(active())msg(e.message||'上传未完成，请重试')
       }finally{
          dialog.removeEventListener('close',cancel);
          saving=false;block.inert=false;
          if(active())$('#matProgress').textContent='';
          if(!saved)for(const upload of staged){
             try{await api({op:'uploadAbort',contest:cid,upload})}catch{}
          }
       }
    });
    const title=$('#matTitle'), cat=$('#matCategory'), pts=$('#matPoints'), desc=$('#matDesc');
    const count=()=>{
       const n=Array.from(desc.value).length;
       $('#matCount').textContent=n+' / 4000';
       $('#matCount').classList.toggle('warn',n>4000)
    };
    function pendingView(){
       const panel=$('#matMissing');
       panel.innerHTML=missing.length?'<div class="matReminder"><b>原站附件</b>'+
          missing.map((name,i)=>{
             const added=files.some(f=>f.name===name);
             return '<div class="matFileRow"><span>'+esc(name)+'</span>'+(added?'<small class="matReady">已选择</small>':
             '<small>待补</small><button type="button" class="link" data-omit="'+i+'">移除提醒</button>')+'</div>'
          }).join('')+'<small>保存后仅缺失的文件名会列入待补清单。请从原网页下载，再拖入同名文件。</small></div>':'';
       for(const el of panel.querySelectorAll('[data-omit]'))el.onclick=()=>{missing.splice(Number(el.dataset.omit),1);pendingView()}
    }
    const fill=t=>{
       task=t;
       const d=drafts.get(t?.id||'');
       title.value=d?.title??t?.title??suggested;
       const hints=distinct(t?.hints,sourceHints), tags=distinct(t?.tags,sourceTags);
       const suggestion=hints.length===1?hints[0]:'待确认';
       cat.value=d?.category??(t?.category&&t.category!=='待确认'?t.category:suggestion);
       const labels=$('#matLabels');
       labels.innerHTML=(hints.length?'<div class="matHint">'+(hints.length>1?'候选分类':'分类建议')+'　'+
          hints.map((v,i)=>'<button type="button" class="matPick" data-choose-cat="'+i+'">'+esc(v)+'</button>').join('')+'</div>':'')+
          (tags.length?'<div class="rawLabels"><small>原始标签</small>'+tags.map(v=>'<span>'+esc(v)+'</span>').join('')+'</div>':'');
       const syncChips=()=>{for(const el of labels.querySelectorAll('[data-choose-cat]')){
          const value=hints[Number(el.dataset.chooseCat)];
          el.setAttribute('aria-pressed',String(value===cat.value));
          el.onclick=()=>{cat.value=value;syncChips()}
       }};
       cat.onchange=syncChips;syncChips();
       missing=(d?.missing||distinct(t?.pendingFiles,incomingFiles)).filter(n=>!t?.files?.some(f=>sectionOf(f)==='problem'&&f.name===n&&(f.stored||f.readable)));
       pendingView();
       pts.value=d?.points??t?.points??'0';
       desc.value=d?.desc??join(t?.desc||'',incoming);
       $('#matClaim').hidden=!!t;
       const existing=()=>{
          const section=(only||quick)?$('#matSection').value:'problem';
          const n=t?.files.filter(f=>sectionOf(f)===section).length||0;
          $('#matExisting').textContent=t?fileSections[section]+'已有 '+n+' / 10 个，原文件保留。':''
       };
       existing();
       if(quick){
          const h=t?.handoff;
          $('#deliverSolved').hidden=t?.status==='已完成';
          $('#deliverSolved input').checked=false;
          $('#deliverRoles').innerHTML=rolesHTML(h);
          for(const key of ['editor','checker']){
             const el=$('#flow-'+key);
             if(h?.[key]&&!board.people.includes(h[key])){
                el.add(new Option(h[key]+'（已停用）',h[key],true,true))
             }
             el.disabled=h?.stage==='已收录'
          }
          for(const el of [title,cat,pts,desc])el.disabled=!!t;
          $('#matForm .matFields').hidden=!!t;
          const tip=()=>{
            const section=$('#matSection').value;
            $('#deliverTip').textContent=({wp:'初稿、AI 会话、修改稿可一起上传。请先移除会话中的个人信息和密钥。',review:'上传核对后的终版压缩包。指定复核人可在题目中确认收录。',problem:'原始题目附件。题面可在「导入资料」中补充。'})[section];
            existing()
          };
          $('#matSection').onchange=tip;tip()
       }else if(only)$('#matSection').onchange=existing;
       $('#matReplace').hidden=!(incoming&&t?.desc&&incoming.trim()!==t.desc.trim());
       count()
    };
    if(choose){
       const select=$('#matTarget');
       select.value=task?.id||'';
       select.onchange=()=>{
          drafts.set(task?.id||'',{title:title.value,category:cat.value,points:pts.value,desc:desc.value,missing:[...missing]});
          fill(choices.get(select.value))
       }
    }
    fill(task);
    if(only)for(const el of [title,cat,pts,desc])el.disabled=true;
    desc.oninput=count;
    $('#matReplace').onclick=()=>{desc.value=incoming;count()};
    $('#matRead').onclick=()=>$('#matDoc').click();
    $('#matDoc').onchange=async e=>{
       const f=e.target.files[0];e.target.value='';
       if(!f||saving||loading)return;
       if(f.size>65536||!/\.(txt|md)$/i.test(f.name))return msg('请选择 64 KiB 内的 UTF-8 文本');
       const origin=task;
       try{
          loading=true;
          const value=new TextDecoder('utf-8',{fatal:true}).decode(await f.arrayBuffer());
          if(origin!==task||desc!==$('#matDesc'))return;
          if(value.includes('\0'))throw Error();
          desc.value=join(desc.value,value.trim());count()
       }catch{msg('请使用 UTF-8 纯文本文件')}finally{loading=false}
    };
    function paint(){
       pendingView();
       const queue=$('#matQueue');
       queue.innerHTML=files.map((f,i)=>'<div><span>'+esc(f.name)+'</span><small>'+bytes(f.size)+'</small><button type="button" data-remove-file="'+i+'" class="link">移除</button></div>').join('');
       for(const el of queue.querySelectorAll('[data-remove-file]'))el.onclick=()=>{files.splice(Number(el.dataset.removeFile),1);paint()}
    }
    function add(items){
       if(saving)return;
       const next=Array.from(items);
       const problem=limit([...files,...next]);
       if(problem)return msg(problem);
       if(quick&&!task&&!title.value.trim()&&next.length){
          title.value=next[0].name.replace(/\.[^.]+$/,'').replace(/[-_ ]+(wp|writeup|初稿|修改稿|终版|会话)$/i,'').slice(0,64)
       }
       files.push(...next);paint()
    }
    const picker=$('#matFiles'), panel=$('#matForm');
    picker.onchange=()=>{add(picker.files);picker.value=''};
    $('#matDrop').onclick=()=>picker.click();
    panel.ondragover=e=>{if(hasFiles(e)){e.preventDefault();panel.classList.add('drag')}};
    panel.ondragleave=()=>panel.classList.remove('drag');
    panel.ondrop=e=>{if(hasFiles(e)){e.preventDefault();e.stopPropagation();panel.classList.remove('drag');add(e.dataTransfer.files)}};
    panel.onpaste=e=>{if(e.clipboardData?.files.length){e.preventDefault();e.stopPropagation();add(e.clipboardData.files)}};
    add(config.files||[]);
    if(config.filesOnly)$('#matDrop').focus()
 };
 document.addEventListener('dragover',e=>{if(ready()&&hasFiles(e))e.preventDefault()});
 document.addEventListener('drop',e=>{
    if(!ready()||!hasFiles(e))return;
    e.preventDefault();
    if(!$('#modal').open)openMaterials(current(),{files:e.dataTransfer.files,dropped:true})
 });
 document.addEventListener('paste',e=>{
    if(!ready()||$('#modal').open||editable(e)||!e.clipboardData)return;
    const files=e.clipboardData.files, incoming=files.length?'':e.clipboardData.getData('text/plain').trim();
    if(!incoming&&!files.length)return;
    e.preventDefault();openMaterials(current(),{incoming,files,dropped:true})
 });
 document.addEventListener('relay-materials-in',e=>{
    if(!ready()||!scope||scope!==identity()||typeof e.detail!=='string'||e.detail.length>23000000)return;
    try{
       const m=JSON.parse(e.detail);
       if(!m.key||m.key!==root.relayMaterials)return;
       if(m.kind==='bound'){
          e.preventDefault();
          msg('已绑定。到详情页再点扩展，可先选中需要的文字。');
          return
       }
       if(m.kind!=='clip'||typeof m.title!=='string'||m.title.length>64||typeof m.text!=='string'||m.text.length>4000||
          !Array.isArray(m.files)||m.files.length>10)return;
       const pendingFiles=m.pendingFiles??[],tags=m.tags??[],hints=m.hints??[];
       if(!Array.isArray(pendingFiles)||pendingFiles.length>10||pendingFiles.some(n=>typeof n!=='string'||!n.trim()||n.length>130||/[\\/:*?"<>|\p{Cc}\p{Cf}\p{Cs}]/u.test(n))||
          !Array.isArray(tags)||tags.length>32||tags.some(t=>typeof t!=='string'||!t.trim()||t.length>52)||
          !Array.isArray(hints)||hints.length>cats.length||hints.some(v=>!cats.includes(v)||v==='待确认')||
          (!m.text.trim()&&!m.files.length&&!pendingFiles.length))return;
       if($('#modal').open&&!$('#catalogDone'))return;
       const files=m.files.map(f=>{
          if(!f||typeof f.name!=='string'||!f.name||f.name.length>130||/[\\/\u0000-\u001f]/.test(f.name)||typeof f.data!=='string')throw Error();
          return new File([Uint8Array.from(atob(f.data),c=>c.charCodeAt(0))],f.name)
       });
       if(limit(files))return;
       const matches=board.tasks.filter(t=>clean(t.title)===clean(m.title));
       const target=matches.length===1?matches[0]:m.title?undefined:current();
       openMaterials(target,{incoming:m.text,files,suggest:m.title,dropped:true,pendingFiles,tags,hints});
       e.preventDefault()
    }catch{msg('无法读取资料，请重新选择或直接拖入附件')}
 })
})();
