"use strict";
(()=>{
 const host=location.protocol==='http:'&&['127.0.0.1','localhost'].includes(location.hostname);
 const button=$('#webCatalog'),root=document.documentElement;
 let pair=null,ended='',logs=[],interval=0;
 const usable=()=>!!(host&&token&&board&&board.contest===contest&&!locked&&canManage()&&!readonly());
 const live=p=>!!p&&p===pair&&p.cid===contest&&p.uid===board?.user?.uid&&usable();
 const clock=()=>new Date().toLocaleTimeString('zh-CN',{hour12:false});
 function send(kind){
    if(pair)document.dispatchEvent(new CustomEvent('relay-catalog-out',{detail:JSON.stringify({kind,key:pair.key,interval})}))
 }
 function finish(note,emit=true){
    const p=pair;
    if(p){
       if(emit)send('stop');
       clearTimeout(p.retry);clearTimeout(p.timeout);clearInterval(p.liveness);
       delete root.dataset.relayCatalog;
       pair=null
    }
    ended=note;
    paint()
 }
 function initiate(){
    if(!usable())return;
    if(pair)finish('');
    ended='';logs=[];interval=0;
    const key=crypto.randomUUID();
    const p=pair={key,cid:contest,uid:board.user.uid,phase:'waiting',rows:[],queue:[],total:0,at:Date.now()};
    root.dataset.relayCatalog=key;
    p.liveness=setInterval(()=>{
       if(!live(p)){if(pair===p)finish('本场接入已结束。');return}
       if(p.phase==='waiting')return;
       const stale=Date.now()-p.at>95000;
       if(p.stale!==stale){p.stale=stale;paint()}
    },15000);
    paint()
 }
 function start(){
    const p=pair;
    if(!live(p)||p.phase!=='preview'||!p.rows.length)return;
    interval=Number($('#catalogTime').value||0);
    if(![0,60,180,300].includes(interval))return;
    p.descriptions=!!$('#catalogDesc')?.checked;
    p.rows=payload(p,p.rows,true);
    p.phase='starting';paint();send('start');
    p.timeout=setTimeout(()=>{
       if(pair===p&&p.phase==='starting')finish('扩展无响应，请检查两个标签页并重新接入。')
    },10000)
 }
 function payload(p,rows,review=false){
    return rows.map((r,i)=>{
       const category=review&&p.choices?.[i]||r.category;
       return {title:r.title,points:r.points,category,...(category!==r.category?{sourceCategory:r.category}:{}),
         ...(r.tags?.length?{tags:r.tags}:{}),
         ...(r.options?.length?{hints:r.options}:r.tags?.length&&r.category!=='待确认'?{hints:[r.category]}:{}),
         ...(p.descriptions&&r.desc?{desc:r.desc}:{})}
    })
 }
 function status(p){
    if(!p)return ended?'同步已停':'网页接入';
    if(p.stale)return '检查连接';
    return ({waiting:'等待绑定',bound:'等待选题',preview:'预览题单',starting:'正在连接',running:'同步中',empty:'等待列表',retry:'重新连接'})[p.phase]
 }
 function paint(){
    const p=pair;
    button.hidden=!usable();
    if(button.hidden)return;
    button.classList.toggle('monitoring',!!p);
    button.innerHTML=icon('table',15)+'<span>'+status(p)+'</span><small>'+(p?'新增 '+p.total+' 题':'分批发题')+' ›</small>';
    if(!$('#modal').open||!$('#catalogPane'))return;
    const panel=$('#catalogPane');
    const card=(head,body)=>'<section class="watchCard"><b>'+head+'</b><p>'+body+'</p></section>';
    const main='<div class="watchCaption"><b>'+esc(board.team)+'</b><span>'+status(p)+'</span></div>';
    const logHtml='<div class="watchHistory">'+logs.map(l=>'<div><small>'+esc(l.at)+'</small><span>'+esc(l.text)+'</span></div>').join('')+'</div>';
    const stop='<button class="link danger" id="catalogStop">停止接入</button>';
    const help='<details class="watchHelp"><summary>安装或升级浏览器扩展</summary><p>已安装旧版请先停用。请在 Chrome 或 Edge 打开扩展管理，开启开发者模式，选择「加载已解压的扩展程序」，选中项目内的 <code>catalog-extension</code> 文件夹，固定「RelayCTF 题单同步」。工作台和比赛网页需位于同一浏览器的同一个用户配置中。升级后刷新两个页面。</p></details>';
    let body='';
    if(!p){
       body=(ended?'<p class="watchWarning">'+esc(ended)+'</p>':'')+card('将已发布的题名同步给全队','支持网页表格和同一组重复卡片。需使用队长账号，确认赛事允许同步。先本机预览，再决定是否导入。')+
         help+'<p><a href="/catalog-demo.html" target="_blank" rel="noopener">打开分批发题演示页 ↗</a>　建议在单独的测试比赛中体验。</p><button class="primary watchMain" id="catalogBegin">开始绑定标签页</button>'+logHtml;
    }else if(p.phase==='waiting'||p.phase==='bound'){
       body=card(p.phase==='waiting'?'1　绑定这个工作台':'1　工作台已绑定',p.phase==='waiting'?'在本页点击浏览器工具栏上的「RelayCTF 题单同步」扩展图标。':'请保持本页打开，现在切换到比赛的题单标签页。')+
        card('2　到比赛网页选择题名','登录并打开本场题目列表，点击同一个扩展图标。鼠标移到题名上按 Enter，卡片列表再选同排另一道。')+
        card('3　回到此处预览','确认识别范围正确后再开启同步。核对分类，可带入列表明示的题面。详情页题面和本地文件可从「导入资料」补全。')+help+stop;
    }else if(p.phase==='preview'){
       const rows=p.rows;
       const count=rows.filter(r=>r.desc).length;
       const check=rows.filter((r,i)=>(p.choices[i]||r.category)==='待确认').length;
       body='<p>识别到 <b>'+rows.length+' 题</b> · <span id="matPending">'+check+'</span> 题待确认。可直接调整分类，已有题面不会被替换。</p>'+
         '<div class="watchRows">'+rows.map((r,i)=>{
            const cat=p.choices[i]||r.category;
            return '<div><strong>'+esc(r.title)+(r.options?.length?'<small>候选分类　'+r.options.map(esc).join(' / ')+'</small>':'')+'</strong>'+
             '<select aria-label="'+esc(r.title)+' 的分类" class="'+(cat==='待确认'?'warn':'')+'" data-cat-row="'+i+'">'+opts(cats,cat)+'</select><small>'+esc(r.points)+' pts</small>'+
             (r.tags?.length?'<details><summary>原始标签 · '+r.tags.length+'</summary><p>'+r.tags.map(esc).join(' · ')+'</p></details>':'')+
             (r.desc?'<details><summary>查看题面 · '+r.desc.length+' 字</summary><p>'+esc(r.desc)+'</p></details>':'')+'</div>'
         }).join('')+'</div>'+
         '<label class="catalogDesc"><input type="checkbox" id="catalogDesc" class="check" '+(count?'checked':'')+'>同步列表中可见的题面（当前 '+count+' 题），仅补空白</label>'+
         (!count?'<p>未识别到明示的题面字段。同步后可在详情页点扩展自动识别。只带部分文字时先选中段落。</p>':'')+
         '<label class="field">更新方式<select id="catalogTime"><option value="0">监听网页变化 · 不主动刷新</option><option value="60">每 1 分钟刷新后台题单页</option><option value="180">每 3 分钟刷新后台题单页</option><option value="300">每 5 分钟刷新后台题单页</option></select></label>'+
         '<p>有动态推送的网页保留默认选项。仅在赛事允许时选择定时刷新。请单独开一个题单标签页并放在后台，避免丢失表单内容。浏览器休眠会延迟同步。</p>'+
         '<div class="watchActions"><button id="catalogStart" class="primary">确认并持续同步</button><button class="link" id="catalogAgain">重新选择</button>'+stop+'</div>';
    }else{
       const mode=interval?'监听更新，后台每 '+interval+' 秒刷新':'仅监听已显示的网页变化';
       body=card('本次新增 '+p.total+' 题',mode+'。同名同分类自动跳过，不会清空认领和笔记。')+
         (p.stale?'<p class="watchWarning">未收到最近心跳，请查看题单标签页或重新接入。</p>':'')+
         (p.phase==='empty'?'<p class="watchWarning">列表为空或结构变化，已暂停刷新。保留已有题目。列表恢复时继续。</p>':'')+
         (p.phase==='retry'?'<p class="watchWarning">连接中断，正在重试本批题单。</p>':'')+
         logHtml+'<p>收起面板后，可另开详情页或弹窗，点扩展核对题面和待补附件。请保留两个标签页，关闭工作台、切换比赛或离开题单地址会结束本次同步。</p>'+
         '<div class="watchActions"><button id="catalogDone" class="outline">收起面板</button>'+stop+'</div>'
    }
    panel.innerHTML=main+body;
    if(p?.phase==='preview'){
       for(const el of panel.querySelectorAll?.('[data-cat-row]')||[])el.onchange=()=>{
          p.choices[el.dataset.catRow]=el.value;
          el.classList.toggle('warn',el.value==='待确认');
          $('#matPending').textContent=p.rows.filter((r,i)=>(p.choices[i]||r.category)==='待确认').length
       }
    }
    for(const [id,fn] of Object.entries({catalogBegin:initiate,catalogAgain:initiate,catalogStart:start,
          catalogStop:()=>finish('已停止，已导入的题目和团队记录保留。'),catalogDone:closeModal})){
       const el=$('#'+id);if(el)el.onclick=fn
    }
 }
 async function flush(p){
    if(!live(p)||p.busy||p.retry||!p.queue.length)return;
    p.busy=true;
    try{
       const result=await api({op:'batchAdd',contest:p.cid,rows:p.queue[0]});
       if(!live(p))return;
       p.queue.shift();
       if(p.phase==='retry')p.phase='running';
       const n=result.added.length;
       p.total+=n;
       logs.unshift({at:clock(),text:'新增 '+n+' 题 · 补全或修正 '+(result.updated||0)+' 题 · 跳过 '+result.skipped+' 题'+(n?' · '+result.added.slice(0,3).join('、'):'')});
       logs=logs.slice(0,6);paint();
       if(n||result.updated)await sync()
    }catch(err){
       if(!live(p))return;
       if(err instanceof TypeError||err.name==='AbortError'||/暂时不可用|无法连接团队/.test(err.message)){
          p.phase='retry';paint();
          p.retry=setTimeout(()=>{p.retry=0;flush(p)},6000)
       }else finish('同步停止。'+err.message)
    }finally{
       p.busy=false;
       if(live(p)&&p.queue.length&&!p.retry)flush(p)
    }
 }
 const validRows=rows=>Array.isArray(rows)&&rows.length>0&&rows.length<=200&&rows.every(r=>r&&
    Object.keys(r).every(k=>['title','category','points','desc','options','tags'].includes(k))&&
    (r.desc===undefined||typeof r.desc==='string'&&r.desc.length<=4000)&&
    (r.tags===undefined||Array.isArray(r.tags)&&r.tags.length<=32&&r.tags.every(t=>typeof t==='string'&&t.length>0&&t.length<=52))&&
    (r.options===undefined||Array.isArray(r.options)&&r.options.length<=cats.length&&r.options.every(c=>cats.includes(c)))&&
    typeof r.title==='string'&&r.title.trim()&&Array.from(r.title).length<=64&&
    cats.includes(r.category)&&typeof r.points==='string'&&/^[0-9]{1,6}$/.test(r.points));
 document.addEventListener('relay-catalog-in',event=>{
    const p=pair;
    if(!live(p)||typeof event.detail!=='string'||event.detail.length>2200000)return;
    let m;try{m=JSON.parse(event.detail)}catch{return}
    if(!m||m.key!==p.key)return;
    p.at=Date.now();
    if(p.stale){p.stale=false;paint()}
    if(m.kind==='closed'){finish(String(m.note||'连接关闭。').slice(0,120),false);return}
    if(m.kind==='bound'&&p.phase==='waiting'){p.phase='bound';paint();return}
    if(m.kind==='pulse')return;
    if(m.kind==='preview'&&['bound','preview'].includes(p.phase)&&validRows(m.rows)){
       p.rows=m.rows;p.choices=[];p.phase='preview';paint();
       if(!$('#modal').open)msg('网页题单已就绪，请点「预览题单」核对。');
       return
    }
    if(p.phase==='starting'&&m.kind==='rows'&&validRows(m.rows)){
       p.latest=payload(p,m.rows);return
    }
    if(m.kind==='started'&&p.phase==='starting'){
       clearTimeout(p.timeout);p.phase='running';p.queue.push(p.rows);p.last=JSON.stringify(p.rows);
       if(p.latest&&JSON.stringify(p.latest)!==p.last){
          p.queue.push(p.latest);p.last=JSON.stringify(p.latest)
       }
       p.latest=null;paint();flush(p);return
    }
    if(!['running','empty','retry'].includes(p.phase))return;
    if(m.kind==='empty'){p.phase='empty';paint();return}
    if(m.kind!=='rows'||!validRows(m.rows))return;
    if(p.phase==='empty'){p.phase='running';paint()}
    const cleaned=payload(p,m.rows),signature=JSON.stringify(cleaned);
    if(signature===p.last)return;
    if(p.queue.length>=12){finish('题单变化过快，请核对页面后重新连接。');return}
    p.last=signature;p.queue.push(cleaned);flush(p)
 });
 button.onclick=()=>{
    if(!usable())return;
    modal('网页题单同步','<div id="catalogPane"></div>');paint()
 };
 window.refreshCatalog=()=>{
    if(pair&&!live(pair))finish('比赛或账号已变化。');
    else if(!pair||button.hidden!==!usable())paint()
 };
 window.addEventListener('pagehide',()=>{if(pair)finish('标签页已关闭。')});
 paint()
})();
