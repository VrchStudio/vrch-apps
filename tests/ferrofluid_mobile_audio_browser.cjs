// Build the App first. Set PLAYGROUND_URL to test another host, or OFFICIAL=1
// to exercise the released App directly through its Playground link.
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {webkit,devices}=require('playwright');
const version=require('../apps/ferrofluid/src/app.json').version;
const playground=process.env.PLAYGROUND_URL||'https://vrch.ai/playground';

const {installMeter}=require('./mobile_audio_meter.cjs');

(async()=>{
  const browser=await webkit.launch();
  try{
    const context=await browser.newContext({...devices['iPhone 13'],serviceWorkers:'block'});
    await installMeter(context);
    const page=await context.newPage();
    const url=new URL(playground);url.searchParams.set('view','2d');
    if(process.env.OFFICIAL)url.searchParams.set('app','ferrofluid');
    await page.goto(url.href);
    if(!process.env.OFFICIAL){
      const pack=fs.readFileSync(path.resolve(__dirname,'../dist/ferrofluid/ferrofluid-'+version+'.vrchapp'));
      const id=await page.evaluate(async base64=>{
        const {openLocalProjects}=await import('/scripts/vrch_apps_local_projects.mjs');
        const store=await openLocalProjects();
        try{return (await store.importPackage(Uint8Array.from(atob(base64),c=>c.charCodeAt(0)))).projectId;}
        finally{store.close();}
      },pack.toString('base64'));
      url.searchParams.set('workspace',id);await page.goto(url.href);
      const close=page.locator('#makeClose');if(await close.isVisible())await close.click();
    }else{
      await page.waitForFunction(expected=>globalThis.vrchSimulator?.state().official?.version===expected,version,{timeout:60000});
    }
    const app=page.frameLocator('#previewMount iframe');
    await app.locator('#groove[aria-pressed]').waitFor({state:'attached'});
    const play=page.locator('[data-input="K1"]').first();
    await play.tap();
    const permission=page.locator('#modal button').filter({hasText:/^Start$/i}).first();
    await Promise.race([permission.waitFor(),app.locator('#groove[data-live=true]').waitFor({state:'attached'})]);
    if(await permission.isVisible())await permission.tap();
    await app.locator('#groove[data-live=true]').waitFor({state:'attached'});
    await page.waitForFunction(()=>window.audioCheckSessions.some(s=>s.done),null,{timeout:25000});
    const output=await page.evaluate(()=>window.audioCheckSessions.find(s=>s.done));
    assert(output.peak>.1,'No audible music at the host output');
    assert.equal(output.missing,0,'Missing samples at the host output: '+JSON.stringify(output));
    console.log('Host speaker output',output);
    const sessions=await page.evaluate(()=>window.audioCheckSessions.length);
    await play.tap();
    await app.locator('#groove[aria-pressed=false]').waitFor({state:'attached'});
    await page.waitForTimeout(750);
    await play.tap();await app.locator('#groove[data-live=true]').waitFor({state:'attached'});
    await page.waitForFunction(previous=>window.audioCheckSessions.slice(previous).some(s=>s.peak>.1),sessions);
  }finally{await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
