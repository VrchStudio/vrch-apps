const fs=require('node:fs');
const {launchIOS}=require('./mobile_audio_ios.cjs');
const {installMeter}=require('./mobile_audio_meter.cjs');
const origin='https://vrch.ai/playground';
const records=[];
const save=()=>fs.writeFileSync('retest.json',JSON.stringify(records,null,2));
async function run(mode,count){
  const browser=await launchIOS(origin,null);
  try{
    const ctx=await browser.newContext(), page=await ctx.newPage(),app=ctx.appFrame;
    if(mode==='meter')await installMeter(ctx,12);
    for(let trial=1;trial<=count;trial++){
      const row={mode,trial,runtime:ctx.audioRuntime,stages:[]};records.push(row);save();
      try{
        const u=new URL(mode==='meter'?ctx.playgroundURL:origin);
        u.searchParams.set('app','ferrofluid');if(mode==='meter')u.searchParams.set('view','2d');
        await page.goto(u.href);
        await page.waitForFunction(()=>window.vrchSimulator?.state().official?.slug==='ferrofluid'&&window.vrchSimulator.state().shell?.active,null,{timeout:60000});
        await app.locator('#pressRow:not([hidden])').waitFor();
        await page.evaluate(()=>{
          const probe=window.audioRetest={inputs:[],peak:0,first:null};
          for(const type of ['pointerdown','pointerup','click','keydown'])addEventListener(type,e=>{
            probe.inputs.push({type,target:e.target.closest?.('[data-input]')?.dataset.input||e.target.closest?.('button')?.textContent?.trim().slice(0,30)||e.target.tagName,trusted:e.isTrusted,ms:performance.now()});
          },true);
          const connect=AudioNode.prototype.connect;
          AudioNode.prototype.connect=function(...args){
            const result=connect.apply(this,args);
            if(args[0]===this.context.destination&&this instanceof GainNode){
              const a=this.context.createAnalyser();a.fftSize=2048; const samples=new Float32Array(a.fftSize);
              connect.call(this,a);
              setInterval(()=>{a.getFloatTimeDomainData(samples);let peak=0;for(const v of samples)peak=Math.max(peak,Math.abs(v));
                if(peak>.0001&&probe.first===null)probe.first=performance.now();probe.peak=Math.max(peak,probe.peak);},70);
            }
            return result;
          };
        });
        const click=control=>control.click({delay:90});
        const stage=async(name,wait=3500)=>{
          await page.waitForTimeout(wait);
          const host=await page.evaluate(()=>({t:performance.now(),...window.audioRetest,sessions:window.audioCheckSessions,
            dialog:document.querySelector('#modal:not([hidden])')?.innerText,onboarding:!document.getElementById('firstRun').hidden,
            listening:window.vrchSimulator.state().listening,official:window.vrchSimulator.state().official?.version}));
          const screen=await app.evaluate(()=>({signal:document.querySelector('#signal')?.textContent,groove:document.querySelector('#groove')?.getAttribute('aria-pressed'),
            overlay:[...document.querySelectorAll('button')].some(b=>b.textContent==='Tap to start sound'&&b.getBoundingClientRect().width>0)}));
          row.stages.push({name,host,screen});save();return host.peak>.0001||host.sessions?.some(s=>s.frames>0);
        };
        await stage('open without interaction');
        if(row.stages.at(-1).host.onboarding){
          await click(page.locator('[data-first-run="close"]'));await stage('dismiss introduction');
          if(row.stages.at(-1).host.onboarding)throw Error('Introduction still covering K1');
        }
        const projected=await page.evaluate(()=>window.vrchSimulator.state().view==='3d'&&!!document.querySelector('#hardwareShell').k4e4Model);
        if(projected){
          await page.evaluate(()=>document.querySelector('#hardwareShell').scrollIntoView({block:'center'}));
          await page.waitForTimeout(350);
          const point=await page.evaluate(()=>document.querySelector('#hardwareShell').k4e4Model.locate('K1'));
          if(!point)throw Error('Visible model K1 is missing');
          row.k1Point=point;save();await ctx.tapViewport(point.x,point.y);
        }else await click(ctx.hardware('K1'));
        let audible=await stage('one K1 pointer press');
        if(!audible)audible=await stage('wait without touching again',6000);
        if(!audible){
          const last=row.stages.at(-1);
          const confirm=page.locator('#modal:not([hidden]) button.is-confirm').filter({hasText:/^(Start|Allow|Enable)$/i});
          if(await confirm.isVisible()){await click(confirm);audible=await stage('visible host consent tap');}
          if(!audible){
            const overlay=app.getByRole('button',{name:'Tap to start sound',exact:true});
            if(await overlay.isVisible()){await click(overlay);await stage('visible sound prompt tap');}
            else {await click(app.locator('canvas').first());await stage('tap App canvas');}
          }
        }
        if(mode==='meter')await stage('playback window',12000);
      }catch(e){row.error=e.message;save();}
      console.log(JSON.stringify(row));
    }
  }finally{await browser.close();}
}
(async()=>{await run('public',3);})().catch(e=>{console.error(e);process.exitCode=1;});
