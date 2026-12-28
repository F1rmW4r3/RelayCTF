// Render the static documentation without external network access or a user profile.
const {chromium}=require('playwright-core');
const {pathToFileURL}=require('node:url');
const path=require('node:path');
const assert=require('node:assert/strict');
const root=path.join(__dirname,'..','docs');
const output=process.env.RELAY_PREVIEW;
(async()=>{
 const browser=await chromium.launch({executablePath:process.env.CHROME_PATH||'/usr/bin/google-chrome',headless:true});
 try{
   const page=await browser.newPage({viewport:{width:1440,height:1000},reducedMotion:'reduce'});
   const errors=[];
   page.on('pageerror',e=>errors.push(e.message));
   page.setDefaultTimeout(4500);
   await page.route('**/*',r=>r.request().url().startsWith('file:')?r.continue():r.abort());
   await page.goto(pathToFileURL(path.join(root,'index.html')).href);
   await page.evaluate(()=>document.fonts.ready);
   for(const width of [1440,1024,768,390,320]){
     await page.setViewportSize({width,height:width>=768?1000:844});
     const meta=await page.evaluate(()=>[document.documentElement.scrollWidth,Array.from(document.images).every(i=>i.naturalWidth>0)]);
     assert.equal(meta[0],width);
     assert.equal(meta[1],true);
     if(output&&[1440,390].includes(width))await page.screenshot({path:output+'-'+width+'.png'});
   }
   for(const key of ['progress','export','board']){
     await page.click('[data-shot='+key+']');
     await page.locator('#screen').evaluate(img=>img.decode());
     assert((await page.getAttribute('#screen','src')).endsWith(key+'.png'));
     await page.click('#enlarge');
     await page.waitForSelector('#big[open]');
     assert.equal(await page.locator('#big img').evaluate(img=>img.src),await page.locator('#screen').evaluate(img=>img.src));
     await page.keyboard.press('Escape');
   }
   for(const key of ['lan','cloud','local']){
     await page.click('[data-mode='+key+']');
     assert(await page.locator('#'+key).isVisible());
     assert.equal(await page.locator('.guide article:visible').count(),1);
   }
   await page.click('#faq summary');
   assert.equal(await page.locator('#faq details[open]').count(),0);
   assert.deepEqual(errors,[]);
   if(output){
     await page.setViewportSize({width:1240,height:400});
     await page.goto(pathToFileURL(path.join(root,'assets','cover.svg')).href);
     await page.screenshot({path:output+'-cover.png'});
   }
   console.log('Static site OK: images, layout 320–1440px, preview dialog, 3 setups and FAQ');
 }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
