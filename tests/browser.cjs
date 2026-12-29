// Run via browser.py with Node, playwright-core and Chrome. All test data are temporary.
const {chromium}=require('playwright-core'),assert=require('node:assert/strict'),fs=require('node:fs');
(async()=>{
 const browser=await chromium.launch({executablePath:process.env.CHROME_PATH||'/usr/bin/google-chrome',headless:true});
 try{
 const page=await browser.newPage({viewport:{width:1366,height:890},acceptDownloads:true});
 const errors=[];
 page.setDefaultTimeout(12000);
 page.on('pageerror',e=>{console.log('pageerror',e.message);errors.push(e.message)});
 await page.route('**/*',r=>new URL(r.request().url()).hostname==='127.0.0.1'?r.continue():r.abort());
 await page.goto('http://127.0.0.1:'+process.env.RELAY_TEST_PORT+'/');
 const click=s=>page.locator(s).first().click();
 await page.fill('input[name=name]','测试队长');
 await page.fill('input[name=password]',process.env.RELAY_TEST_PASSWORD);
 await click('#mb .save');
 await click('[data-do=review]');
 await page.waitForSelector('.reviewBadge');
 await click('[data-do=reviewers]');
 await page.locator('.ownerRow').filter({hasText:'队员小林'}).locator('input').check();
 await click('#mb .save');
 await page.locator('.reviews .ownerNames').filter({hasText:'队员小林'}).waitFor();
 await click('[data-do=review]');
 await page.locator('.reviews .ownerNames').filter({hasText:/^队员小林$/}).waitFor();
 assert.equal(await page.locator('[data-do=assign] .ownerNames').innerText(),'测试队长');
 await page.selectOption('#state',{label:'已复核'});
 assert.equal(await page.locator('.item').count(),1);
 await page.selectOption('#state',{label:'未复核'});
 assert.equal(await page.locator('.item').count(),0);
 await page.selectOption('#state',{value:''});
 const big=Buffer.alloc(17*1024*1024+203,0x73);
 for(const [section,name,buffer] of [['problem','数据.csv',Buffer.from('n,v\n1,2')],['wp','说明.md',Buffer.from('## 完整说明')],['review','复核结果.zip',big]]){
    await click('[data-section='+section+']');
    assert.equal(await page.inputValue('#matSection'),section);
    await page.setInputFiles('#matFiles',{name,mimeType:'application/octet-stream',buffer});
    await click('#mb .save');
    await page.waitForSelector('[data-group='+section+'] [data-download]',{timeout:30000});
 }
 const done=page.waitForEvent('download',{timeout:30000});
 await click('[data-group=review] [data-download]');
 const result=await done;
 assert((await fs.promises.readFile(await result.path())).equals(big));
 await click('[data-do=pack]');
 await click('#selectFiles');
 const zipped=page.waitForEvent('download',{timeout:30000});
 await click('#zipPack');
 const archive=await zipped;
 require('node:child_process').execFileSync('python3',['-c',`import sys,zipfile
with zipfile.ZipFile(sys.argv[1]) as z:
 assert z.testzip() is None and len(z.namelist())==4
 assert {p.split('/')[1] for p in z.namelist() if p.startswith('attachments/')}=={'problem','review','wp'}
`,await archive.path()]);
 await click('#modal [data-do=close]');
 await click('[data-group=wp] .moveFile');
 await click('[data-dest=problem]');
 await page.waitForFunction(()=>document.querySelectorAll('[data-group=problem] .file').length===2);
 await click('[data-group=problem] .moveFile');
 await click('[data-dest=wp]');
 await page.waitForSelector('[data-group=wp] [data-download]');
 await page.reload();
 await page.waitForSelector('.reviewBadge');
 assert.equal(await page.locator('.fileModules .file').count(),3);
 if(process.env.RELAY_SHOT)await page.screenshot({path:process.env.RELAY_SHOT});
 await click('#quickDeliver');
 await page.setInputFiles('#matFiles',[
    {name:'接力_WP.md',mimeType:'text/plain',buffer:Buffer.from('draft')},
    {name:'对话.txt',mimeType:'text/plain',buffer:Buffer.from('discussion')}
 ]);
 assert.equal(await page.inputValue('#matTitle'),'接力');
 await page.fill('#deliverNote','请整理第一版');
 await page.selectOption('#flow-editor',{label:'队员小林'});
 await page.selectOption('#flow-checker',{label:'测试队长'});
 const shot=async suffix=>{if(process.env.RELAY_SHOT)await page.screenshot({path:process.env.RELAY_SHOT.replace('.png','-'+suffix+'.png')})};
 await page.check('#deliverSolved input');
 await shot('quick');
 await click('#mb .save');
 await page.locator('h1').filter({hasText:'接力'}).waitFor();
 assert.equal(await page.locator('[data-group=wp] .file').count(),2);
 assert.equal(await page.locator('[data-do=status] .status').innerText(),'已完成');
 assert.equal(await page.locator('.noteId').innerText(),'#1');
 await click('#quickDeliver');
 await page.selectOption('#matTarget',{index:1});
 await page.selectOption('#matSection','review');
 await page.setInputFiles('#matFiles',{name:'终版.zip',mimeType:'application/zip',buffer:Buffer.from('test')});
 await page.fill('#deliverNote','已核对，待收录');
 await click('#mb .save');
 await page.waitForSelector('[data-group=review] .file');
 await click('[data-manage-flow]');
 await page.selectOption('#flow-stage',{label:'已收录'});
 await page.selectOption('#flow-pack',{index:1});
 await click('#mb .save');
 await page.waitForSelector('.approvedPack');
 await shot('handoff');
 await page.selectOption('#state',{label:'WP 已收录'});
 assert.equal(await page.locator('.item').count(),1);
 await page.selectOption('#state',{value:''});
 const remove=async target=>{
    await click(target);await click('#mb .save');
    await page.waitForSelector('#modal',{state:'hidden'})
 };
 await remove('[data-removal=deleteNote][data-key="1"]');
 assert.equal(await page.locator('.noteId').innerText(),'#2');
 await remove('[data-group=review] [data-removal=deleteFile]');
 assert.equal(await page.locator('.approvedPack').count(),0);
 await remove('[data-removal=deleteTask]');
 await page.locator('h1').filter({hasText:'数据整理'}).waitFor();
 await click('#profile');await click('#adminOpen');await click('[data-admin-view=trash]');
 await page.waitForSelector('[data-restore]');
 assert.equal(await page.locator('[data-restore]').count(),3);
 await shot('admin');
 for(let remaining=2;remaining>=0;remaining--){
    await click('[data-restore]');await click('#mb .save');
    await page.waitForSelector('#adminPanel');
    assert.equal(await page.locator('[data-restore]').count(),remaining)
 }
 await click('[data-admin-view=audit]');
 await page.locator('.auditRow').filter({hasText:'恢复笔记'}).waitFor();
 await click('#modal [data-do=close]');
 await page.locator('.item').filter({hasText:'接力'}).click();
 assert.equal(await page.locator('.noteId').count(),2);
 assert.equal(await page.locator('.fileModules .file').count(),3);
 await page.setViewportSize({width:390,height:844});
 await click('[data-pane=detail]');
 await page.waitForSelector('#detail .reviews');
 assert(await page.locator('#detail').evaluate(el=>el.scrollWidth<=el.clientWidth+1));
 await click('#profile');await click('#adminOpen');
 await page.waitForSelector('#adminPanel');
 assert(await page.locator('#modal').evaluate(el=>el.scrollWidth<=el.clientWidth+1));
 await click('#modal [data-do=close]');
 await click('[data-pane=list]');
 await click('#quickDeliver');
 assert(await page.locator('#modal').evaluate(el=>el.scrollWidth<=el.clientWidth+1));
 await click('#modal [data-do=close]');
 await click('[data-pane=detail]');
 await remove('[data-removal=deleteTask]');
 await page.locator('h1').filter({hasText:'数据整理'}).waitFor();
 await remove('[data-removal=deleteTask]');
 await page.waitForSelector('#detail [data-do=create]');
 assert.deepEqual(errors,[]);
 console.log('Browser OK: login, reviewers, filters, 3 sections, 17 MiB byte comparison, ZIP, move, quick delivery, approval, deletion, admin recovery, reload and mobile layout');
 } finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
