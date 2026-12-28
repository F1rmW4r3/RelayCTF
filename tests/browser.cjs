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
 await page.setViewportSize({width:390,height:844});
 await click('[data-pane=detail]');
 await page.waitForSelector('#detail .reviews');
 assert(await page.locator('#detail').evaluate(el=>el.scrollWidth<=el.clientWidth+1));
 assert.deepEqual(errors,[]);
 console.log('Browser OK: login, reviewers, filters, 3 sections, 17 MiB byte comparison, ZIP, move, reload and mobile layout');
 } finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
