"use strict";
let online=[];
function renderPresence(){
 if(!board)return;
 const people=board.roster?.filter(u=>!u.disabled).map(u=>u.name)??board.people;
 const here=people.filter(n=>online.includes(n));
 const names=[...here,...people.filter(n=>!online.includes(n))];
 $('#members').innerHTML=names.slice(0,4).map(n=>'<span class="presence '+(here.includes(n)?'here':'')+'">'+ava(n)+'</span>').join('');
 $('#members').title='在线成员 · '+(here.join('、')||'暂无');
 $('#leftfoot').innerHTML='<button id="onlineTeam" title="最近 45 秒在工作台活动的成员"><i></i>在线 '+here.length+' / '+people.length+'</button><span>'+esc(board.user.role)+' · v'+appVersion+'</span>';
 $('#onlineTeam').onclick=accountPanel;
}
function renderOverview(){
 const el=$('#overview'),tasks=board.tasks;
 el.hidden=!board.contests.length;
 const done=tasks.filter(t=>t.status==='已完成').length;
 el.innerHTML='<span class="row"><span>比赛进度</span><b>'+score()+' pts</b></span>'+
  '<progress aria-label="已完成题数" max="'+(tasks.length||1)+'" value="'+done+'"></progress>'+
  '<span class="row"><span>已录入 '+tasks.length+' · 完成 '+done+'</span><span>查看概览 ›</span></span>';
}
$('#overview').onclick=()=>{
 const tasks=board.tasks;
 const rows=cats.map(c=>{
    const group=tasks.filter(t=>t.category===c);
    const finished=group.filter(t=>t.status==='已完成');
    if(!group.length)return '';
    return '<tr><td>'+badge(c)+'</td><td>'+group.filter(t=>t.status==='待认领').length+'</td><td>'+finished.length+' / '+group.length+'</td><td>'+finished.reduce((s,t)=>s+Number(t.points),0)+'</td></tr>'
 }).join('');
 modal('比赛概览','<h3>'+esc(board.team)+'</h3><small>只统计已录入题目，正式成绩以赛事平台为准。</small><p>'+tasks.length+' 题 · 累计 '+score()+' pts · 待复核 '+tasks.filter(t=>t.status==='待复核').length+' 题 · 已标记复核 '+tasks.filter(t=>t.reviewers?.length).length+' 题</p>'+
  (rows?'<table class="summaryTable"><thead><tr><th>类型</th><th>待认领</th><th>已完成</th><th>得分</th></tr></thead><tbody>'+rows+'</tbody></table>':'')+
  '<button id="manageContest" class="outline subAction">比赛管理</button>');
 $('#manageContest').onclick=contestPanel;
};
function renderFilters(st){
 const allTasks=board.tasks;
 const tabs=[['','全部',allTasks.length],['我负责的','我的',allTasks.filter(t=>ownersOf(t).includes(me)).length],['待认领','待认领',allTasks.filter(t=>t.status==='待认领').length]];
 $('#quickFilters').innerHTML=tabs.map(([k,name,n])=>'<button data-filter="'+k+'" aria-pressed="'+(st===k)+'">'+name+' <span>'+n+'</span></button>').join('');
 all('[data-filter]').forEach(el=>el.onclick=()=>{$('#state').value=el.dataset.filter;list()});
}
const narrowScreen=window.matchMedia?.('(max-width:940px)');
function toggleAssistant(show){
 const bot=$('#bot');
 if(show===!bot.hidden)return;
 bot.hidden=!show;
 $('main').classList.toggle('withBot',show);
 $('#toggleBot').setAttribute('aria-expanded',String(show));
 if(!show&&$('main').dataset.view==='bot'){
   $('main').dataset.view='detail';
   all('#mobile button').forEach(b=>b.classList.toggle('active',b.dataset.pane==='detail'));
 }
 if(show&&board)conversation();
 window.onAssistantPanel?.(show);
}
$('#toggleBot').onclick=()=>toggleAssistant($('#bot').hidden);
$('#closeBot').onclick=()=>toggleAssistant(false);
document.addEventListener('keydown',e=>{
 if(e.key==='Escape'&&!e.defaultPrevented&&!$('#modal').open&&!e.isComposing)toggleAssistant(false)
});
narrowScreen?.addEventListener('change',e=>{
 if(e.matches&&!$('#bot').hidden)pane('bot')
});

// Reconstruct a complete board before exposing it to the UI.
function mergeUpdate(prior,packet){
 if(packet.contest!==prior.contest||packet.rev<=prior.rev)return prior;
 const {base,order,online:_,...next}=packet;
 if(base===undefined)return next;
 if(base!==prior.rev||!Array.isArray(order)||new Set(order).size!==order.length)return null;
 const byID=new Map([...prior.tasks,...packet.tasks].map(t=>[t.id,t]));
 next.tasks=order.map(id=>byID.get(id));
 return next.tasks.every(Boolean)?next:null;
}
function receiveUpdate(prior,packet){
 if(locked||!board||board.contest!==prior.contest)return;
 online=packet.online||[];
 if(packet.same||pending||board.rev!==prior.rev){renderPresence();return}
 const next=mergeUpdate(board,packet);
 if(!next)return sync(true);
 if(next===board)return;
 const before=current(),permissions=board.archived!==next.archived||!!board.contests.length!==!!next.contests.length;
 notifyChanges(board,next);
 board=next;
 me=board.user.name;
 if(!current())selected=board.tasks[0]?.id||'';
 render(permissions||before?.id!==current()?.id||before?.version!==current()?.version);
}
function startTeamUpdates(){
 let delay=0,active=false,scheduled;
 const schedule=ms=>{clearTimeout(scheduled);scheduled=setTimeout(tick,ms)};
 async function tick(){
    if(active)return;
    if(document.hidden||locked||pending||!token)return schedule(500);
    if(!board){await sync(true);return schedule(board?0:1800)}
    active=true;
    const prior=board,controller=new AbortController();
    const timeout=setTimeout(()=>controller.abort(),24000);
    try{
       const versions=Object.fromEntries(prior.tasks.map(t=>[t.id,t.version]));
       const packet=await api({op:'watch',rev:prior.rev,versions,online},controller.signal);
       await receiveUpdate(prior,packet);
       $('#connection').textContent='实时同步';
       $('#connection').className='connection';
       delay=0;
    }catch{
       if(!locked){
         await sync();
         delay=Math.min(9000,delay*2||1800);
         $('#connection').textContent='正在重连';
         $('#connection').className='connection error';
       }
    }finally{
       clearTimeout(timeout);
       active=false;
       schedule(delay);
    }
 }
 document.addEventListener('visibilitychange',()=>{if(!document.hidden&&!active)schedule(0)});
 schedule(0);
}
