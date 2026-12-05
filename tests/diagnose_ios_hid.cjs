const fs=require('node:fs');
const exec=require('node:util').promisify(require('node:child_process').execFile);
const {playgroundMirror}=require('./mobile_audio_ios.cjs');
const {installMeter}=require('./mobile_audio_meter.cjs');
const wait=ms=>new Promise(r=>setTimeout(r,ms)),udid=process.env.IOS_SIMULATOR_UDID;
(async()=>{
  const m=await playgroundMirror('https://vrch.ai/playground',null),c=m.context;
  const rows=[];let latest,aim='idle',trial;
  c.observe=s=>{if(s.trial===trial)latest=s;return aim;};
  await installMeter(c,12);
  await c.addInitScript(()=>{
    if(top!==self)return;
    const trial=Number(new URLSearchParams(location.search).get('trial'));
    if(trial===1)localStorage.removeItem('vrch-playground-first-run');
    let mark,previous,locked=false;const events=[];
    for(const type of ['pointerdown','pointerup','click'])addEventListener(type,e=>events.push([type,e.target.closest?.('[data-input]')?.dataset.input||e.target.tagName,e.isTrusted]),true);
    setInterval(async()=>{
      if(locked||!window.vrchSimulator?.state().shell?.active)return;locked=true;
      try{
        const state=window.vrchSimulator.state(),onboarding=!document.getElementById('firstRun').hidden;
        const s={trial,view:state.view,official:state.official?.version,digest:state.official?.packageDigest,onboarding,modal:document.querySelector('#modal:not([hidden])')?.innerText,
          events:events.slice(-10),listening:state.listening,clock:performance.now(),sessions:window.audioCheckSessions,screenWidth:screen.width};
        const aim=await (await fetch('/__audio/observation?s='+encodeURIComponent(JSON.stringify(s)))).text();
        if(!mark){mark=document.createElement('div');mark.style.cssText='position:fixed;z-index:2147483647;width:16px;height:16px;background:#00ff70;box-shadow:inset 0 0 0 3px #ff00ff;pointer-events:none';document.body.append(mark);}
        let el=aim==='intro'?document.querySelector('[data-first-run="close"]'):aim==='K1'?document.querySelector('[data-input="K1"]'):aim==='confirm'?document.querySelector('#modal button.is-confirm'):aim==='screen'?document.querySelector('#previewMount iframe'):null;
        const shell=document.querySelector('#hardwareShell'),mesh=aim==='K1'&&state.view==='3d'&&shell.k4e4Model;
        if(mesh)el=shell;
        if(el&&aim!==previous)el.scrollIntoView({block:'center',inline:'nearest',behavior:'instant'});previous=aim;
        const r=el?.getBoundingClientRect(),point=mesh?shell.k4e4Model.locate('K1'):(r&&{x:r.x+r.width/2,y:r.y+r.height/2});
        mark.style.display=point?'block':'none';
        if(point){mark.style.left=point.x-8+'px';mark.style.top=point.y-8+'px';}
      }finally{locked=false;}
    },350);
  });
  try{
    for(trial=1;trial<=4;trial++){
      latest=null;aim='idle';const row={trial,stages:[]};rows.push(row);
      const save=()=>fs.writeFileSync('hid.json',JSON.stringify(rows,null,2));
      async function stage(name,ms){await wait(ms);row.stages.push({name,...latest});save();}
      async function tap(target){
        aim=target;await wait(1500);
        const png='trial-'+trial+'-'+target+'.png';
        await exec('xcrun',['simctl','io',udid,'screenshot',png]);
        const {stdout}=await exec('python-axes/bin/python',['tests/diagnostic_marker.py',png,String(latest.screenWidth)]);
        const [x,y]=stdout.trim().split(' ');await exec(process.env.AXE,['tap','-x',x,'-y',y,'--udid',udid]);aim='idle';
      }
      try{
        const u=new URL(c.playgroundURL);u.searchParams.set('app','ferrofluid');u.searchParams.set('trial',trial);if(trial%2===0)u.searchParams.set('view','2d');
        await exec('xcrun',['simctl','openurl',udid,u.href]);let end=Date.now()+65000;
        while(!latest?.official&&Date.now()<end)await wait(500);
        if(!latest?.official)throw Error('Official page did not report ready');
        await stage('open',2500);
        if(latest.onboarding){await tap('intro');await stage('close intro',1800);if(latest.onboarding)throw Error('Intro stayed open');}
        await tap('K1');await stage('K1',4000);
        if(!latest.sessions.some(s=>s.frames)){await stage('wait no contact',6000);
          if(!latest.sessions.some(s=>s.frames)){let t=latest.modal?'confirm':'screen';await tap(t);await stage(t,4500);}}
        await stage('after playback',13500);
      }catch(e){row.error=String(e.message);save();}
      console.log(JSON.stringify(row));
    }
  }finally{m.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
