"use strict";
const rounds=[
 [['晨间记录','Misc',100],['雨量统计','Misc',150]],
 [['图书目录','Misc',200],['青山车站','其他',250]],
 [['晚间记录','Misc',300]]
];
let count=Math.min(3,Math.max(1,Number(sessionStorage.relayDemo)||1)),reverse=false;
function paintDemo(){
 const data=rounds.slice(0,count).flat();
 document.querySelector('#rows').replaceChildren(...(reverse?data.reverse():data).map(row=>{
    const tr=document.createElement('tr');
    for(const field of row){const cell=document.createElement('td');cell.textContent=field;tr.append(cell)}
    return tr
 }));
 document.querySelector('#status').textContent='已发布 '+count+' 批 · 当前 '+data.length+' 题';
 const next=document.querySelector('#next');next.disabled=count===rounds.length;
 next.textContent=next.disabled?'已全部发布':'发布第 '+(count+1)+' 批';
 sessionStorage.relayDemo=String(count)
}
document.querySelector('#next').onclick=()=>{if(count<rounds.length){count++;paintDemo()}};
document.querySelector('#again').onclick=()=>{reverse=!reverse;paintDemo()};
document.querySelector('#reset').onclick=()=>{count=1;reverse=false;paintDemo()};
paintDemo();
const demoDialog=document.querySelector('#example');
document.querySelector('#openExample').onclick=()=>demoDialog.showModal();
document.querySelector('#closeExample').onclick=()=>demoDialog.close();
if(location.search==='?example=morning'){
 document.querySelector('main').innerHTML='<header><strong>RelayCTF</strong><span>详情页演示</span></header><h1>晨间记录</h1>'+
 '<p class="problem-description">整理上午的观测记录，按日期列出各站点的温度和天气情况。每条记录保留原来的计量单位。</p>'+
 '<footer>点浏览器工具栏的 RelayCTF 扩展，检查题名和题面。也可以先选中一段文字再点扩展。</footer>'
}
