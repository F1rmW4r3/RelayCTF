'use strict';
const previews={
  board:['含多人认领、复核人与三类附件的题目详情页','每题都能找到认领人、复核人、附件和队友笔记。'],
  progress:['比赛概览中展示各分类的完成度与分数','队长能按分类查看待认领的题数、完成情况与得分。'],
  export:['按需勾选题面、笔记和附件的交接窗口','只勾选要交接的资料，导出 Markdown 或带附件原件的 ZIP。']
};
const get=s=>document.querySelector(s);
const big=get('#big');
function switcher(key,select){
  const group=[...document.querySelectorAll('[data-'+key+']')];
  group.forEach((button,index)=>{
    button.onclick=()=>{
      for(const other of group)other.setAttribute('aria-pressed',String(other===button));
      select(button.dataset[key]);
    };
    button.onkeydown=event=>{
      const step={ArrowRight:1,ArrowDown:1,ArrowLeft:-1,ArrowUp:-1}[event.key];
      if(!step)return;
      event.preventDefault();
      const next=group[(index+step+group.length)%group.length];
      next.focus();
      next.click();
    }
  });
}
switcher('shot',key=>{
  get('#screen').src='assets/'+key+'.png';
  get('#screen').alt=previews[key][0];
  get('#legend').textContent=previews[key][1];
});
get('#enlarge').onclick=()=>{
  get('#big img').src=get('#screen').src;
  get('#big img').alt=get('#screen').alt;
  big.showModal();
};
big.onclick=e=>{if(e.target===big)big.close()};
switcher('mode',key=>{
  for(const article of document.querySelectorAll('.guide article'))article.hidden=article.id!==key;
});
for(const button of document.querySelectorAll('.command button')){
  const code=button.previousElementSibling;
  button.onclick=async()=>{
    try{
      await navigator.clipboard.writeText(code.textContent);
      button.textContent='已复制';
    }catch{
      const range=document.createRange();
      range.selectNodeContents(code);
      const selection=window.getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
      button.textContent='已选中，请手动复制';
    }
    setTimeout(()=>button.textContent='复制',2300);
  };
}
