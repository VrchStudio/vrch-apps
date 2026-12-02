// Run the real device-mode Player and App. The test changes only its own temporary IMU CLI fixture.
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),assert=require('node:assert/strict');
const {chromium}=require('playwright');
const {spawn,execFileSync}=require('node:child_process'), readline=require('node:readline');
(async()=>{
  const repo=path.resolve(__dirname,'..'),pages=process.env.VRCH_PAGES_ROOT||path.resolve(repo,'../vrch-web-viewer-pages');
  const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'ferro-imu-'));
  const pack=process.env.FERRO_PACKAGE||path.join(repo,'dist','ferrofluid','ferrofluid-'+require('../apps/ferrofluid/src/app.json').version+'.vrchapp');
  const src=path.join(tmp,'app');fs.mkdirSync(src);
  execFileSync('unzip',['-q',pack,'-d',src]);
  const child=spawn('python3',[pages+'/tests/vrch_apps_player_browser_driver.py','--audio-only','--imu','--app-source='+src],{env:{...process.env,TMPDIR:tmp}});
  child.stderr.on('data',v=>process.stderr.write(v));
  const finished=new Promise(resolve=>child.once('close',resolve));
  let browser;
  try{
    const config=await new Promise((ok,no)=>{readline.createInterface({input:child.stdout}).once('line',line=>ok(JSON.parse(line)));child.once('exit',c=>no(Error('driver '+c)));});
    const fixture=path.join(tmp,fs.readdirSync(tmp).find(f=>f.startsWith('vrch-apps-player-browser-')),'imu-fixture');
    const cli=path.join(fixture,'driver'),src=fs.readFileSync(cli,'utf8');
    // Only the private OS test sensor is configurable. The Player, runtime, IMU reader and SDK run unchanged.
    assert(src.includes("'xyz': [1, -2, 9.8]"));fs.writeFileSync(cli,src.replace("'xyz': [1, -2, 9.8]","'xyz': config.get('accel', [1, -2, 9.8])"));
    const sample=(a,mode='valid',gyro=[0,0,0])=>{fs.writeFileSync(fixture+'/next.json',JSON.stringify({delay:.02,accel:a,mode,gyro}));fs.renameSync(fixture+'/next.json',fixture+'/config.json');};
    sample([0,9.80665,0]);
    browser=await chromium.launch({executablePath:'/usr/bin/google-chrome',args:['--autoplay-policy=no-user-gesture-required','--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream']});
    const page=await browser.newPage({ignoreHTTPSErrors:true,viewport:{width:480,height:480}});
    page.on('pageerror',e=>console.log('Page error',e.message));
    await page.goto(config.url);
    const card=page.locator('article,li,.app-card').filter({hasText:'Ferrofluid'}).getByRole('button',{name:'Launch',exact:true});
    const button=await card.count()===1?card:page.getByRole('button',{name:'Launch',exact:true});
    await button.click();
    const allow=page.getByRole('dialog').getByRole('button',{name:'Launch',exact:true});
    const screen=page.locator('#screen:not([hidden]) iframe');
    await Promise.race([screen.waitFor({state:'visible'}),allow.waitFor({state:'visible'})]);
    if(await allow.isVisible())await allow.click();
    await screen.waitFor({state:'visible'});
    const app=page.frames().find(f=>f.url().includes('/r/'));await app.waitForSelector('canvas');
    const start=page.getByRole('dialog').getByRole('button',{name:'Start',exact:true});if(await start.count())await start.click();
    assert.equal(await app.evaluate(()=>VrchApp.context.mode),'device');
    const centroid=()=>app.evaluate(()=>{
      const c=document.querySelector('canvas'),g=c.getContext('2d'),{data}=g.getImageData(0,0,c.width,c.height);
      const r=Math.min(c.width*.446,c.height*.462),cx=c.width*.5,cy=c.height*.484;let sx=0,sy=0,n=0;
      for(let y=0;y<c.height;y+=2)for(let x=0;x<c.width;x+=2){const u=(x-cx)/r,v=(y-cy)/r;
        if(u*u+v*v<.91 && data[(y*c.width+x)*4]<85){sx+=u;sy+=v;n++;}}
      return [sx/n,sy/n].map(v=>+v.toFixed(3));
    });
    const samples=[];
    for(const [name,a,axis,sign] of [['bottom',[0,9.8,0],1,1],['right',[-9.8,0,0],0,1],['top',[0,-9.8,0],1,-1],['left',[9.8,0,0],0,-1],['flat',[0,0,9.8],0,0]]){
      sample(a);await page.waitForTimeout(1600);
      // Average the visible mass over a reach/retraction while it sits on the new low edge.
      const poses=[];for(let i=0;i<8;i++){poses.push(await centroid());await page.waitForTimeout(420);}
      const xy=[0,1].map(i=>poses.reduce((sum,p)=>sum+p[i],0)/poses.length);samples.push({name,xy});
      assert(sign?xy[axis]*sign>.40 && xy[axis]*sign>Math.abs(xy[1-axis]):Math.hypot(...xy)<.18,JSON.stringify(samples));
    }
    await app.locator('#panelToggle').click();
    await app.locator('#gravity').click();
    assert.equal(await app.locator('#gravity').getAttribute('aria-pressed'),'true');
    sample([0,9.80665,0]);await page.waitForTimeout(300);
    await app.locator('#reset').click();await page.waitForTimeout(500);
    const still=await centroid();assert(Math.hypot(...still)<.09,JSON.stringify(still));
    const shake=[];
    for(const sign of [1,-1]){
      await app.locator('#reset').click();await page.waitForTimeout(350);
      sample([sign*6,9.80665,0]);await page.waitForTimeout(240);sample([0,9.80665,0]);
      // Observe the free flight after the hand stops. A strong shake can
      // already have reached the wall at the old pair of fixed sample times.
      const released=Date.now(),flight=[];
      while(Date.now()-released<2250){
        const xy=await centroid();flight.push({t:Date.now()-released,xy});
        await page.waitForTimeout(35);
      }
      const first=flight.find(v=>v.t>=80&&-sign*v.xy[0]>.10&&-sign*v.xy[0]<.52);
      const later=first&&flight.find(v=>v.t>=first.t+85&&-sign*(v.xy[0]-first.xy[0])>.04);
      assert(first&&later,JSON.stringify({sign,flight}));
      const wall=Math.max(...flight.map(sample=>-sign*sample.xy[0]));
      const settled=-sign*flight.at(-1).xy[0];
      assert(wall>.52&&wall-settled>.035,'The drop returns from the glass after impact');
      shake.push({sign,pushed:first.xy,drift:later.xy,afterReleaseMs:[first.t,later.t]});
    }
    const multiAxis={};
    const g0=9.80665;
    sample([0,0,g0]);await page.waitForTimeout(450);
    for(const [name,ax,ay] of [['up',0,-6],['down',0,6],['diagonal',5,4.4]]){
      await app.locator('#reset').click();await page.waitForTimeout(820);
      const origin=await centroid();
      sample([ax,ay,g0]);await page.waitForTimeout(225);sample([0,0,g0]);
      await page.waitForTimeout(270);const end=await centroid();
      const dx=end[0]-origin[0],dy=end[1]-origin[1];
      multiAxis[name]=[origin,end];
      assert((!ax||-Math.sign(ax)*dx>.12)&&Math.sign(ay)*dy>.14,
        'Free '+name+' shake: '+JSON.stringify(multiAxis[name]));
    }
    await app.locator('#reset').click();await page.waitForTimeout(880);
    const scanSurface=()=>app.evaluate(()=>{
      const canvas=document.querySelector('canvas'),probe=document.createElement('canvas'),size=104;
      probe.width=probe.height=size;
      const ctx=probe.getContext('2d',{willReadFrequently:true}),r=Math.min(canvas.width*.446,canvas.height*.462);
      ctx.drawImage(canvas,canvas.width*.5-r,canvas.height*.484-r,2*r,2*r,0,0,size,size);
      const data=ctx.getImageData(0,0,size,size).data,mask=new Uint8Array(size*size);
      let iron=0,largest=0;
      for(let y=1;y<size-1;y++)for(let x=1;x<size-1;x++){
        const i=y*size+x,rx=(x+.5)*2/size-1,ry=(y+.5)*2/size-1;
        if(rx*rx+ry*ry<.91&&data[i*4]*.29+data[i*4+1]*.59+data[i*4+2]*.12<86){mask[i]=1;iron++;}
      }
      for(let i=0;i<mask.length;i++)if(mask[i]){
        const stack=[i];let count=0;mask[i]=0;
        while(stack.length){
          const q=stack.pop();count++;
          for(const k of [q-size-1,q-size,q-size+1,q-1,q+1,q+size-1,q+size,q+size+1]){
            if(mask[k]){mask[k]=0;stack.push(k);}
          }
        }
        largest=Math.max(largest,count);
      }
      return {connected:largest/Math.max(1,iron),area:iron};
    });
    const footprint=[];
    const observe=async ms=>{
      const until=Date.now()+ms;
      while(Date.now()<until){
        footprint.push((await scanSurface()).area);
        await page.waitForTimeout(Math.min(23,Math.max(0,until-Date.now())));
      }
    };
    const reversals=[];
    for(const sign of [1,-1,1]){
      sample([8*sign,0,g0]);await observe(350);sample([0,0,g0]);
      await observe(210);reversals.push(await centroid());
    }
    multiAxis.reversals=reversals;
    const orderedArea=footprint.slice().sort((a,b)=>a-b);
    multiAxis.reversalArea={min:orderedArea[0],median:orderedArea[Math.floor(orderedArea.length/2)],
      max:orderedArea.at(-1),ratio:orderedArea[0]/orderedArea[Math.floor(orderedArea.length/2)]};
    assert(multiAxis.reversalArea.ratio>=.80,
      'Liquid spreads along the glass on reversal '+JSON.stringify(multiAxis.reversalArea));
    assert(reversals[1][0]>reversals[0][0]+.16&&reversals[2][0]<reversals[1][0]-.13,
      'Continuous left-right-left shake: '+JSON.stringify(reversals));
    const fast=[];
    await app.locator('#reset').click();sample([0,g0,0]);await page.waitForTimeout(950);
    const fastStart=Date.now(),rate=3.25;
    while(Date.now()-fastStart<2500){
      const t=(Date.now()-fastStart)/1000,phase=2*Math.PI*rate*t;
      // Project gravity through a turning wrist, then add a 3.25 Hz
      // hand stroke. SDK acceleration is m/s², angular velocity is rad/s.
      const wrist=2*Math.PI*.80*t,theta=.31*Math.sin(wrist);
      const accel=[g0*Math.sin(theta)+16*Math.sin(phase)+.08*Math.sin(47*t),
        g0*Math.cos(theta)+2.5*Math.cos(phase+.48),.12*Math.cos(31*t)];
      const gyro=[0,0,.31*2*Math.PI*.80*Math.cos(wrist)+.012*Math.sin(37*t)];
      sample(accel,'valid',gyro);
      fast.push({t,accel,gyro,xy:await centroid(),...await scanSurface()});await page.waitForTimeout(21);
    }
    const steady=fast.filter(q=>q.t>.30),avg=steady.reduce((a,q)=>a+q.xy[0],0)/steady.length;
    const coeff=fn=>steady.reduce((a,q)=>a+(q.xy[0]-avg)*fn(2*Math.PI*rate*q.t),0);
    const amplitude=2*Math.hypot(coeff(Math.cos),coeff(Math.sin))/steady.length;
    const shares=steady.map(q=>q.connected).sort((a,b)=>a-b);
    multiAxis.fast={rateHz:rate,screenAmplitude:amplitude,frames:fast.length,
      connectedMin:shares[0],connectedP10:shares[Math.floor(.1*shares.length)]};
    assert(amplitude>.009,'The visible fluid follows rapid coupled motion '+JSON.stringify(multiAxis.fast));
    assert(multiAxis.fast.connectedP10>.85&&shares[0]>.62,'One liquid mass survives repeated strokes '+JSON.stringify(multiAxis.fast));
    sample([0,g0,0]);await app.locator('#gravity').click();
    await page.waitForTimeout(450);await app.locator('#reset').click();await page.waitForTimeout(1100);
    const supported=[await centroid()];
    for(const [force,ms] of [[14,175],[-14,340]]){
      // Magnitude is above the gravity estimator's 1.28g limit. Any visible
      // lateral response comes from the shake itself, with a fixed low edge.
      sample([force,g0,0]);await page.waitForTimeout(ms);sample([0,g0,0]);
      await page.waitForTimeout(95);supported.push(await centroid());
    }
    multiAxis.supported=supported;
    assert(supported[0][0]-supported[1][0]>.045&&supported[2][0]-supported[1][0]>.12,
      'Gravity pool sloshes across the resting glass: '+JSON.stringify(supported));
    console.log(JSON.stringify({multiAxis}));
    await app.locator('#gravity').click();
    sample([0,-9.80665,0]);await page.waitForTimeout(450);await app.locator('#reset').click();await page.waitForTimeout(1000);
    const inverted=await centroid();assert(Math.hypot(...inverted)<.09,JSON.stringify(inverted));
    // Switching gravity and gathering while inverted used to collapse the
    // entire visible shell for two frames. Sample the rendered cell across
    // both actions, including its old and new resting footprints.
    await app.evaluate(()=>{
      const glass=document.querySelector('canvas'),probe=document.createElement('canvas');
      probe.width=probe.height=100;const g=probe.getContext('2d',{willReadFrequently:true});
      const radius=Math.min(glass.width*.446,glass.height*.462),x=glass.width*.5-radius,y=glass.height*.484-radius;
      window.returnAreas=[];window.sampleGather=true;
      function sample(){
        g.drawImage(glass,x,y,2*radius,2*radius,0,0,100,100);
        const image=g.getImageData(0,0,100,100).data;let area=0;
        for(let y=1;y<99;y++)for(let x=1;x<99;x++){
          if((x-49.5)**2+(y-49.5)**2<47**2&&image[4*(y*100+x)+1]<76)area++;
        }
        window.returnAreas.push(area);
        if(window.sampleGather)requestAnimationFrame(sample);
      }
      sample();
    });
    await app.locator('#gravity').click();await app.locator('#reset').click();await page.waitForTimeout(700);
    const areas=await app.evaluate(()=>{window.sampleGather=false;return window.returnAreas;});
    const retained=Math.min(...areas)/Math.max(1,Math.min(areas[0],areas.at(-1)));
    assert(retained>.45,'The liquid stays visible through inverted Gather: '+JSON.stringify({retained,areas}));
    const normal=await centroid();assert(normal[1]<-.45&&Math.abs(normal[0])<.18,JSON.stringify(normal));
    console.log(JSON.stringify({shake,zeroGInverted:inverted,gravityInverted:normal,invertedVisibleFraction:retained}));
    console.log(JSON.stringify({samples,reads:fs.readFileSync(fixture+'/calls.txt','utf8').trim().split('\n').length}));
  }finally{
    if(browser)await browser.close();child.stdin.end();await finished;
    fs.rmSync(tmp,{recursive:true,force:true});
  }
})().catch(e=>{console.error(e);process.exitCode=1;});
