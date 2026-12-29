"use strict";
// A selection belongs to the current tab and task. Never include chat or activity.
const materialChoices=new Map();
function quickPick(id,label){
 return '<input type="checkbox" class="quickPick" data-quick="'+esc(id)+'" aria-label="选择资料 · '+esc(label)+'" title="选入本题资料">';
}
function bindQuickPicks(t){
 const key=contest+'/'+t.id;
 const chosen=materialChoices.get(key)||new Set();
 if(!t.desc)chosen.delete('desc');
 const valid=new Set([...t.notes.map((n,i)=>'n'+(n.seq??(i+1))),...t.files.map(f=>'f'+f.id)]);
 for(const id of chosen)if(/^[nf]/.test(id)&&!valid.has(id))chosen.delete(id);
 function reflect(){
   if(current()?.id!==t.id)return;
   if($('#packCount'))$('#packCount').textContent=chosen.size?' · '+chosen.size:'';
   all('[data-quick]').forEach(el=>el.checked=chosen.has(el.dataset.quick));
   window.showSharing?.();
 }
 all('[data-quick]').forEach(el=>el.onchange=()=>{
    if(el.checked)chosen.add(el.dataset.quick);else chosen.delete(el.dataset.quick);
    materialChoices.set(key,chosen);
    reflect();
 });
 reflect();
}
async function copyMaterial(text){
 try{
   await navigator.clipboard.writeText(text);
   if($('#modal').open&&$('#packStatus'))$('#packStatus').textContent='已复制所选文字与附件清单';
   else msg('已复制')
 }catch{
   if($('#modal').open&&$('#packPreview')){
     $('#packPreview').parentElement.open=true;
     $('#packPreview').select();
     $('#packStatus').textContent='浏览器未允许直接复制，已选中文本，请手动复制。';
   }else{
     modal('复制内容','<textarea readonly rows="8">'+esc(text)+'</textarea>');
     $('#mb textarea').select();
   }
 }
}
function packName(s){
 return Array.from(s.split(/[\\/]/).pop().replace(/[\\/:*?"<>|\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/g,'-')).slice(0,80).join('').replace(/^[. ]+|[. ]+$/g,'')||'file'
}
function materialData(t,choices){
 // Render arbitrary user content as literal text, including Markdown links and HTML.
 const block=value=>String(value).split(/\r\n?|\n/).map(line=>'    '+line).join('\n');
 const notes=t.notes.map((n,i)=>({...n,num:n.seq??(i+1)})).filter(n=>choices.has('n'+n.num));
 const files=t.files.filter(f=>choices.has('f'+f.id)).map((f,i)=>({...f,path:f.readable||f.stored?'attachments/'+sectionOf(f)+'/'+String(i+1).padStart(2,'0')+'-'+packName(f.name):''}));
 const lines=['# 题目资料',block(t.title+' · '+t.category+' · '+t.points+' pts · v'+t.version)];
 const desc=choices.has('desc')&&!!t.desc, progress=choices.has('progress');
 if(desc)lines.push('## 题面',block(t.desc));
 if(progress)lines.push('## 进度',block(t.status+' · '+ownerText(t)+' · 复核人 '+reviewedBy(t)));
 if(notes.length)lines.push('## 共享笔记',...notes.map(n=>block('#'+n.num+' · '+n.by+' · '+n.kind+' · '+n.time+'\n'+n.body)));
 if(files.length)lines.push('## 附件清单',...files.map(f=>block(sectionName(f)+' · '+f.name+' · '+f.size+' B · '+(f.path||'仅登记，无原件')+(f.sha256?'\nSHA-256 '+f.sha256:''))));
 return {text:lines.join('\n\n')+'\n',files,notes,count:Number(desc)+Number(progress)+files.length+notes.length};
}

// Standard uncompressed ZIP, UTF-8 filenames, one local header per member.
const crcTable=Uint32Array.from({length:256},(_,i)=>{
 let v=i;for(let k=0;k<8;k++)v=(v>>>1)^((v&1)?0xedb88320:0);return v>>>0;
});
function crcStep(crc,raw){
 for(let j=0;j<raw.length;j++)crc=(crc>>>8)^crcTable[(crc^raw[j])&255];
 return crc
}
function storedZip(entries){
 const enc=new TextEncoder(),parts=[],directory=[];
 let offset=0,dirSize=0;
 const now=new Date(),date=(now.getFullYear()-1980)<<9|(now.getMonth()+1)<<5|now.getDate();
 const time=now.getHours()<<11|now.getMinutes()<<5|now.getSeconds()>>1;
 for(const [path,raw,checksum] of entries){
   const filename=enc.encode(path),size=raw.size??raw.length;
   const crc=checksum??crcStep(0xffffffff,raw);
   const local=new DataView(new ArrayBuffer(30)),central=new DataView(new ArrayBuffer(46));
   local.setUint32(0,0x04034b50,true);local.setUint16(4,20,true);local.setUint16(6,0x800,true);
   local.setUint16(10,time,true);local.setUint16(12,date,true);local.setUint32(14,~crc,true);
   local.setUint32(18,size,true);local.setUint32(22,size,true);local.setUint16(26,filename.length,true);
   central.setUint32(0,0x02014b50,true);central.setUint16(4,20,true);
   new Uint8Array(central.buffer).set(new Uint8Array(local.buffer,4),6);
   central.setUint32(42,offset,true);
   parts.push(local.buffer,filename,raw);directory.push(central.buffer,filename);
   offset+=30+filename.length+size;dirSize+=46+filename.length;
 }
 const end=new DataView(new ArrayBuffer(22));
 end.setUint32(0,0x06054b50,true);end.setUint16(8,entries.length,true);end.setUint16(10,entries.length,true);
 end.setUint32(12,dirSize,true);end.setUint32(16,offset,true);
 return new Blob([...parts,...directory,end.buffer],{type:'application/zip'});
}
async function packageData(data,onFile){
 const entries=[['handoff.md',new TextEncoder().encode(data.text)]];
 const stored=data.files.filter(f=>f.path);
 if(stored.reduce((sum,f)=>sum+f.size,0)>1024**3)throw Error('交接 ZIP 原件合计上限为 1 GiB，请分批选择');
 for(const [i,file] of stored.entries()){
   onFile(i+1,stored.length);
   if(file.partSize){
     const parts=[];
     let crc=0xffffffff;
     await readParts(file,(chunk,received)=>{
        onFile(i+1,stored.length,received,file.size);
        crc=crcStep(crc,chunk);
        parts.push(new Blob([chunk]))
     });
     entries.push([file.path,new Blob(parts),crc])
   }else{
     const bytes=await attachmentData(file);
     entries.push([file.path,new Blob([bytes]),crcStep(0xffffffff,bytes)])
   }
 }
 return storedZip(entries)
}
function openHandoff(){
 const t=current();if(!t)return;
 const key=contest+'/'+t.id;
 const choices=materialChoices.get(key)||new Set();
 materialChoices.set(key,choices);
 const check=(id,title,subtitle='')=>'<label class="pickRow"><input type="checkbox" class="check" data-pick="'+esc(id)+'" '+(choices.has(id)?'checked':'')+'><span><b>'+esc(title)+'</b>'+(subtitle?'<small>'+esc(subtitle)+'</small>':'')+'</span></label>';
 const files=t.files.map(f=>check('f'+f.id,sectionName(f)+' · '+f.name,f.readable||f.stored?bytes(f.size):'仅登记 · 无原件')).join('');
 const summary='<div class="packHeading"><b>'+esc(t.title)+'</b><small>v'+t.version+'</small><button class="link" id="clearPack">清空选择</button></div>';
 const filters='<div class="packFilters"><input type="search" aria-label="筛选笔记" id="findNote" placeholder="搜索笔记、作者或 #编号">'+
  '<select id="packKind" aria-label="筛选记录类型"><option value="">全部标记</option>'+opts(kinds)+'</select></div>';
 modal('选择资料','<div class="handoff">'+summary+
   '<button id="packRefresh" hidden>本题已有更新，点击刷新并保留选择</button>'+
   '<div id="packScroll"><div class="basicPicks">'+(t.desc?check('desc','题面'):'')+check('progress','进度、认领与复核人')+'</div>'+
   (files?'<div class="row packHead"><b>附件 · '+t.files.length+'</b><button id="selectFiles" class="link">全选附件</button></div><div class="filePicks">'+files+'</div>':'')+
   (t.notes.length?'<div class="row packHead"><b id="pickTotal">共享笔记</b><button class="link" id="selectNotes">全选筛选结果</button></div>'+filters+'<div id="notePicks"></div>':'')+
   '<details id="packDetails"><summary>预览文字与附件清单</summary><textarea readonly rows="7" id="packPreview" aria-label="资料预览"></textarea></details></div>'+
   '<small id="packStatus" role="status"></small><div class="packActions">'+accessUI.selector()+'<button class="primary" id="sharePack">供所选客户端读取</button><button class="outline" id="copyPack">'+icon('copy',15)+'复制文字</button><button class="outline" id="savePack">导出 MD</button><button class="outline" id="zipPack">'+icon('download',15)+'下载 ZIP</button></div>'+
   '<small class="packHint">仅读取题名、勾选的文字和附件清单，替换该客户端上次的授权。ZIP 另含选中的附件原件。</small></div>');
 const panel=$('.handoff'),status=$('#packStatus'),refresh=$('#packRefresh');
 let data,filtered=[],busy=false;
 const active=()=>$('#modal').open&&$('.handoff')===panel;
 window.handoffChanged=()=>{
    if(!active())return;
    const latest=current();
    const ids=new Set(latest?.notes.map((n,i)=>n.seq??(i+1)));
    if(latest?.id!==t.id||t.notes.some((n,i)=>!ids.has(n.seq??(i+1)))||
       t.files.some(f=>!latest.files.some(v=>v.id===f.id))){
       closeModal();
       msg('资料已移除，请重新选择要交接的内容');
       return
    }
    refresh.hidden=latest.version===t.version
 };
 refresh.onclick=openHandoff;
 function update(){
   data=materialData(t,choices);
   bindQuickPicks(t);
   $('#packPreview').value=data.text;
   $('#packScroll').inert=busy;
   $('#clearPack').disabled=refresh.disabled=busy;
   const originals=data.files.filter(f=>f.path);
   status.textContent='已选 '+data.count+' 项 · '+data.notes.length+' 条笔记 · '+originals.length+' 个原件（'+bytes(originals.reduce((s,f)=>s+f.size,0))+'）';
   for(const id of ['#sharePack','#copyPack','#savePack','#zipPack'])$(id).disabled=!data.count||busy;
   if(files)$('#selectFiles').textContent=t.files.every(f=>choices.has('f'+f.id))?'取消全选':'全选附件';
   if(t.notes.length){
     $('#selectNotes').disabled=!filtered.length;
     $('#selectNotes').textContent=filtered.length&&filtered.every(k=>choices.has(k))?'取消筛选结果':'全选筛选结果';
   }
 }
 function mark(ids){
   const clear=ids.every(id=>choices.has(id));
   for(const id of ids)clear?choices.delete(id):choices.add(id);
   all('[data-pick]').forEach(el=>el.checked=choices.has(el.dataset.pick));
   update();
 }
 function showNotes(){
   const matches=noteMatches(t,$('#findNote').value,'',$('#packKind').value);
   filtered=matches.map(n=>'n'+n.num);
   $('#pickTotal').textContent='共享笔记 · '+matches.length+' / '+t.notes.length;
   $('#notePicks').innerHTML=matches.map(n=>check('n'+n.num,'#'+n.num+' · '+n.by+' · '+n.kind+' · '+when(n.time),n.body)).join('')||'<small>没有匹配的笔记</small>';
   update();
 }
 panel.onchange=e=>{
   const el=e.target,id=el.dataset.pick;if(!id)return;
   el.checked?choices.add(id):choices.delete(id);update()
 };
 if(files)$('#selectFiles').onclick=()=>mark(t.files.map(f=>'f'+f.id));
 if(t.notes.length){
    $('#findNote').oninput=$('#packKind').onchange=showNotes;
    $('#selectNotes').onclick=()=>mark(filtered);
    showNotes();
 }else update();
 $('#clearPack').onclick=()=>mark([...choices]);
 const name='Relay-'+packName(t.title)+'-v'+t.version;
 $('#sharePack').onclick=async()=>{
   if(busy||!active())return;
   busy=true;update();
   try{await window.shareMaterials(t,[...choices],panel)}
   catch(e){if(active())msg(e.message)}
   finally{busy=false;if(active())update()}
 };
 $('#copyPack').onclick=()=>copyMaterial(data.text);
 $('#savePack').onclick=()=>download(name+'.md',data.text);
 $('#zipPack').onclick=async()=>{
   const snapshot=data;
   busy=true;update();
   try{
     const zip=await packageData(snapshot,(n,total,received,size)=>{
        if(!active())throw Error('已取消');
        status.textContent='正在校验附件 '+n+' / '+total+(size?' · '+bytes(received)+' / '+bytes(size):'');
     });
     if(active())download(name+'.zip',zip,'application/zip');
   }catch(e){if(active())msg(e.message)}
   finally{busy=false;if(active())update()}
 };
 $('#clearPack').focus({preventScroll:true});
}
