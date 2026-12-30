const fs=require('node:fs');
const path=require('node:path');
const {webkit,devices}=require('playwright');
const {installMeter}=require('./mobile_audio_meter.cjs');
const {scenarios}=require('./mobile_audio_scenarios.cjs');
const root=process.env.APP_SOURCE_ROOT||path.resolve(__dirname,'..');
const playground=process.env.PLAYGROUND_URL||'https://vrch.ai/playground';

async function check(entry,official){
  const {slug,version}=entry, scenario=scenarios[slug];
  if(!scenario)throw Error('Register a playable scenario for '+slug);
  const packagePath=official?null:path.join(root,'dist',slug,slug+'-'+version+'.vrchapp');
  const browser=process.env.IOS_SIMULATOR_UDID
    ? await require('./mobile_audio_ios.cjs').launchIOS(playground,packagePath)
    : await webkit.launch({headless:process.env.WEBKIT_HEADED!=='1'});
  const context=await browser.newContext({...devices['iPhone 13'],serviceWorkers:'block'});
  let expired=false;
  let watchdog;
  function armWatchdog(ms){
    clearTimeout(watchdog);
    watchdog=setTimeout(()=>{expired=true;void browser.close().catch(()=>{});},ms);
  }
  armWatchdog(90000);
  let page, app, phase='open Playground';
  const runtime=context.audioRuntime||{platform:process.platform,profile:'iPhone 13',browser:'Playwright WebKit',browserVersion:browser.version()};
  const messages=[];
  try{
    await installMeter(context,scenario.seconds);
    // Playwright WebKit supplies an audible virtual microphone.
    if(scenario.mic)await context.grantPermissions(['microphone']);
    if(scenario.fixture)await scenario.fixture(context);
    page=await context.newPage();
    page.on?.('pageerror',error=>messages.push(error.message));
    page.on?.('console',message=>{if(message.type()==='error')messages.push(message.text());});
    page.setDefaultTimeout?.(7000);
    const url=new URL(context.playgroundURL||playground);url.searchParams.set('view','2d');
    if(official)url.searchParams.set('app',slug);
    await page.goto(url.href,{waitUntil:'domcontentloaded'});
    if(official){
      await page.waitForFunction(expected=>{
        const current=globalThis.vrchSimulator?.state().official;
        return current?.slug===expected.slug&&current.version===expected.version&&current.packageDigest===expected.packageDigest;
      },entry,{timeout:60000});
    }else{
      phase='import candidate';
      // The iPhone driver times out a single script before large packages finish importing.
      await page.evaluate(bytes=>{
        async function importCandidate(){
          const {openLocalProjects}=await import('/scripts/vrch_apps_local_projects.mjs');
          const store=await openLocalProjects();
          try{
            const data=bytes?Uint8Array.from(atob(bytes),c=>c.charCodeAt(0))
              :new Uint8Array(await (await fetch('/__audio/candidate')).arrayBuffer());
            return (await store.importPackage(data)).projectId;
          }finally{store.close();}
        }
        void importCandidate().then(id=>{globalThis.audioCheckImported={id};},
          error=>{globalThis.audioCheckImported={error:String(error)};});
      },context.playgroundURL?null:fs.readFileSync(packagePath).toString('base64'));
      await page.waitForFunction(()=>!!globalThis.audioCheckImported,null,{timeout:60000});
      const imported=await page.evaluate(()=>globalThis.audioCheckImported);
      if(imported.error)throw Error(imported.error);
      phase='open candidate Preview';
      url.searchParams.set('workspace',imported.id);await page.goto(url.href,{waitUntil:'domcontentloaded'});
      const close=page.locator('#makeClose');if(await close.isVisible())await close.click();
      if(entry.visualLibrary){
        phase='answer Preview library prompt';
        // This run plays the bundled track. Leave the test browser's visual library private.
        await page.waitForFunction(()=>globalThis.vrchSimulator?.state().shell?.active ||
          (document.querySelector('#modal:not([hidden]) #modalTitle')?.textContent.trim()==='My Visuals access'),
          null,{timeout:60000});
        const decline=page.locator('#modal:not([hidden]) #modalActions button').filter({hasText:/^Don[’']t allow$/i});
        if(await decline.isVisible())await decline.click();
      }
    }
    phase='wait for App';
    await page.waitForFunction(()=>globalThis.vrchSimulator?.state().shell?.active,null,{timeout:60000});
    const iframe=page.locator('#previewMount iframe');
    app=context.appFrame||await (await iframe.elementHandle()).contentFrame();
    if(context.appFrame){
      for(const surface of [page,app])await surface.evaluate(()=>{
        window.audioCheckGestures=[];
        for(const type of ['pointerdown','pointerup','click','keydown','keyup'])addEventListener(type,event=>{
          const el=event.target.closest?.('button,[data-input]')||event.target;
          window.audioCheckGestures.push([type,el.dataset?.input||el.id||el.tagName,event.isTrusted]);
          if(window.audioCheckGestures.length>15)window.audioCheckGestures.shift();
        },true);
      });
    }
    phase='start sound';
    const t={page,app,hardware:context.hardware||(id=>page.locator('[data-input="'+id+'"]').first())};
    const confirm=page.locator('#modal:not([hidden]) button.is-confirm').filter({hasText:/^(Start|Allow|Enable)$/i});
    const unlock=app.getByRole('button',{name:'Tap to start sound',exact:true});
    const appStart=app.locator('#gate-btn:visible,#audio-gate:visible').first();
    const prompts=[confirm,unlock,appStart];
    async function tapPrompt(control){
      if(control.tapIfVisible){await control.tapIfVisible();return;}
      const rect=await control.boundingBox({timeout:500}).catch(()=>null);
      if(rect)await page.touchscreen.tap(rect.x+rect.width/2,rect.y+rect.height/2);
    }
    async function allowSound(){
      for(const control of prompts)if(await control.isVisible())await tapPrompt(control);
    }
    async function perform(action){
      let finished=false;
      const task=action(t).then(()=>null,error=>error).finally(()=>{finished=true;});
      while(!finished){await allowSound();await page.waitForTimeout(120);}
      const error=await task;if(error)throw error;
    }
    await allowSound();
    // Preview can ask for audio as soon as it starts. Dismiss its sound prompt
    // before tapping the page behind it to unlock media.
    if(context.unlockHost)await context.unlockHost();
    else await page.locator('h1.app-title').tap();
    if(scenario.start)await perform(scenario.start);
    phase='measure playback';
    // Import and first-run dialogs have their own time budget. Observe the whole sound window.
    armWatchdog(60000);
    const deadline=Date.now()+35000;let again=0,snapshot,wakeCount=0,nextWake=Date.now()+1400;
    while(Date.now()<deadline){
      if(!snapshot?.some(s=>s.frames)){
        await allowSound();
        if(context.unlockHost&&wakeCount<2&&Date.now()>=nextWake){
          await context.unlockHost();wakeCount++;nextWake=Date.now()+1800;
        }
      }
      if(scenario.repeat&&Date.now()>=again){await perform(scenario.repeat);again=Date.now()+600;}
      snapshot=await page.evaluate(()=>window.audioCheckSessions);
      const audible=snapshot.filter(s=>s.frames>0);
      if(audible.length>1)return {runtime,status:'interrupted',sessions:audible};
      const reading=audible[0];
      if(reading?.done){
        if(reading.missing)return {runtime,...reading,status:'underrun'};
        if(reading.lastSound<reading.frames-3*reading.rate)return {runtime,...reading,status:'signal-ended'};
        return {runtime,...reading,status:'pass'};
      }
      await page.waitForTimeout(300);
    }
    throw Error('No complete audible window '+JSON.stringify(snapshot));
  }catch(error){
    const host=await page?.evaluate(()=>({listening:window.vrchSimulator?.state().listening,
      keyDisabled:document.querySelector('[data-input="K1"]')?.disabled,
      gestures:window.audioCheckGestures,media:document.querySelector('#modal:not([hidden])')?.innerText})).catch(()=>undefined);
    const state=await app?.evaluate(()=>window.__attractor?.state()||window.__visualsPlayer?.state()?.music||
      [...document.querySelectorAll('#groove,#signal,#gate-msg,#gate-btn')].map(el=>[el.id,el.textContent,el.getAttribute('aria-pressed'),el.dataset.live])).catch(()=>undefined);
    const appGestures=await app?.evaluate(()=>window.audioCheckGestures).catch(()=>undefined);
    const diagnostic=await app?.locator('body').innerText({timeout:1500}).catch(()=>'');
    const dialog=await page?.locator('#modal:visible').allTextContents().catch(()=>[]);
    return {runtime,status:'unverified',phase,error:expired?'Browser or App timed out during '+phase:String(error.message).slice(0,600),diagnostic:diagnostic?.slice(0,600),dialog,host,state,appGestures,messages:[...new Set(messages)].slice(-8)};
  }finally{clearTimeout(watchdog);await context.unrouteAll({behavior:'ignoreErrors'}).catch(()=>{});await browser.close();}
}

(async()=>{
  const args=process.argv.slice(2),official=args[0]==='--official',requested=official?args.slice(1):args;
  if(!official&&requested.length!==1)throw Error('Use <candidate-slug>, or --official [slug ...]');
  let entries;
  if(official){
    const {request}=require('playwright');
    const http=await request.newContext({userAgent:devices['iPhone 13'].userAgent});
    const endpoint=new URL('/playground/github/main/catalog/playground.json',playground);
    const response=await http.get(endpoint.href);
    if(!response.ok())throw Error('Official catalog HTTP '+response.status());
    const catalog=await response.json();await http.dispose();
    entries=catalog.apps.filter(e=>e.capabilities.includes('audio_output')&&(!requested.length||requested.includes(e.slug)));
    if(!entries.length)throw Error('Official catalog contains no matching audio Apps');
    if(requested.some(slug=>!entries.some(e=>e.slug===slug)))throw Error('Unknown official audio App');
    console.log('Official catalog: '+entries.length+' audio Apps selected from '+catalog.apps.length);
  }else{
    const slug=requested[0];
    if(!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug))throw Error('Invalid App slug');
    const manifest=JSON.parse(fs.readFileSync(path.join(root,'apps',slug,'src/app.json')));
    if(!manifest.capabilities.audio_output){console.log(slug+' does not output audio');return;}
    entries=[{slug,version:manifest.version,visualLibrary:manifest.capabilities.visual_library}];
  }
  for(const entry of entries){
    console.error('Testing '+entry.slug+' '+entry.version);
    let result;
    try{result=await check(entry,official);}catch(error){result={status:error.audioEnvironment?'environment-error':'unverified',error:error.message};}
    const row={slug:entry.slug,version:entry.version,packageDigest:entry.packageDigest,...result};
    console.log(JSON.stringify(row));
    if(process.env.AUDIO_REPORT)fs.appendFileSync(process.env.AUDIO_REPORT,JSON.stringify(row)+'\n');
    if(result.status!=='pass')process.exitCode=1;
    if(result.status==='environment-error')break;
  }
})().catch(error=>{console.error(error);process.exitCode=1;});
