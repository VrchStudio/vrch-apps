const {launchIOS}=require('./mobile_audio_ios.cjs');
const {installMeter}=require('./mobile_audio_meter.cjs');
const fs=require('node:fs');
(async()=>{
  const browser=await launchIOS('https://vrch.ai/playground',null);
  try{
    const ctx=await browser.newContext();await installMeter(ctx,12);
    const page=await ctx.newPage(),app=ctx.appFrame;
    const url=new URL(ctx.playgroundURL);url.searchParams.set('app','ferrofluid');url.searchParams.set('view','2d');
    await page.goto(url.href);
    await page.waitForFunction(()=>window.vrchSimulator?.state().official?.slug==='ferrofluid'&&window.vrchSimulator?.state().shell?.active,null,{timeout:60000});
    await app.locator('#pressRow:not([hidden])').waitFor();
    const snapshots=[];
    async function observe(stage){
      await page.waitForTimeout(3000);
      const host=await page.evaluate(()=>({sessions:window.audioCheckSessions,listed:window.vrchSimulator.state().official.version,listening:window.vrchSimulator.state().listening,dialog:document.querySelector('#modal:not([hidden])')?.innerText}));
      const screen=await app.evaluate(()=>({signal:document.querySelector('#signal')?.textContent, soundPrompt:Array.from(document.querySelectorAll('button')).find(b=>b.textContent==='Tap to start sound')?.textContent}));
      const record={stage,host,screen};snapshots.push(record);
      fs.writeFileSync('startup.json',JSON.stringify(snapshots,null,2));console.log(JSON.stringify(record));
      return host.sessions.some(s=>s.frames>0);
    }
    await observe('Open official link, no interaction');
    await ctx.hardware('K1').tap();
    if(await observe('K1 only'))return;
    const consent=page.locator('#modal:not([hidden]) button.is-confirm').filter({hasText:/^(Start|Allow|Enable)$/i});
    if(await consent.isVisible()){await consent.tapIfVisible();if(await observe('Confirm visible host prompt'))return;}
    const overlay=app.getByRole('button',{name:'Tap to start sound',exact:true});
    if(await overlay.isVisible()){await overlay.tapIfVisible();await observe('Tap visible App sound prompt');}
  }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
