// Build the App first. Set PLAYGROUND_URL to test another host, or OFFICIAL=1
// to exercise the released App directly through its Playground link.
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {webkit,devices}=require('playwright');
const version=require('../apps/ferrofluid/src/app.json').version;
const playground=process.env.PLAYGROUND_URL||'https://vrch.ai/playground';

// Observe the final host queue and stereo waveform. The recording contains
// intentional rests, so silent samples alone cannot identify a missing block.
const meterSource=`const renderAudio=VrchAppsPCM.prototype.process;
VrchAppsPCM.prototype.process=function(inputs,outputs){
  if(this.mode!=='playback'||this.closed)return renderAudio.call(this,inputs,outputs);
  const ready=this.queue.reduce((n,frame)=>n+frame.samples.length/this.channels,0)-this.offset;
  const active=renderAudio.call(this,inputs,outputs);
  if(ready||this.measured){
    const size=outputs[0][0].length;
    this.measured=(this.measured||0)+size;
    this.missing=(this.missing||0)+Math.max(0,size-ready);
    for(const channel of outputs[0])for(const value of channel)this.peak=Math.max(this.peak||0,Math.abs(value));
    if(this.measured%8192<size)this.port.postMessage({type:'ferro-meter',frames:this.measured,missing:this.missing,peak:this.peak});
  }
  return active;
};`;

(async()=>{
  const browser=await webkit.launch();
  try{
    const context=await browser.newContext({...devices['iPhone 13'],serviceWorkers:'block'});
    await context.addInitScript(()=>{
      if(window!==top)return;
      localStorage.setItem('vrch-playground-first-run','seen');
      const Native=AudioWorkletNode;
      window.AudioWorkletNode=class extends Native{
        constructor(ctx,name,options){
          super(ctx,name,options);
          if(options?.processorOptions?.mode!=='playback')return;
          const session=window.ferroSession=(window.ferroSession||0)+1;
          this.port.addEventListener('message',({data})=>{
            if(data?.type==='ferro-meter')window.ferroOutput={...data,session};
          });
          this.port.start();
        }
      };
    });
    await context.route(/vrch_apps_audio_worklet_v1\.js(?:\?|$)/,async route=>{
      const response=await route.fetch();
      await route.fulfill({response,body:(await response.text())+'\n'+meterSource});
    });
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
    await page.waitForFunction(()=>window.ferroOutput?.frames>=48000*12,null,{timeout:25000});
    const output=await page.evaluate(()=>window.ferroOutput);
    assert(output.peak>.1,'No audible music at the host output');
    assert.equal(output.missing,0,'Missing samples at the host output: '+JSON.stringify(output));
    console.log('Host speaker output',output);
    await play.tap();
    await app.locator('#groove[aria-pressed=false]').waitFor({state:'attached'});
    await page.waitForTimeout(750);
    await play.tap();await app.locator('#groove[data-live=true]').waitFor({state:'attached'});
    await page.waitForFunction(previous=>window.ferroOutput?.session>previous&&window.ferroOutput.peak>.1,output.session);
  }finally{await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
