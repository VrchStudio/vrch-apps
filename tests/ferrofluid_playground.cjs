// Run after tools/apps.py build ferrofluid. Pass the preview link to exercise its first-visit import as well.
const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path');
const {chromium} = require('playwright');
const out = process.env.FERRO_OUT || '/tmp/ferro-review';
const pause = ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function run() {
  fs.mkdirSync(out,{recursive:true});
  const browser=await chromium.launch({executablePath:process.env.CHROME || '/usr/bin/google-chrome',
    args:['--autoplay-policy=no-user-gesture-required','--enable-unsafe-swiftshader']});
  try {
    const context=await browser.newContext({viewport:{width:1440,height:900}});
    await context.addInitScript(()=>{
      // Observe the poses the control instance actually sends to the large output.
      const send=MessagePort.prototype.postMessage;
      MessagePort.prototype.postMessage=function(msg,...rest){
        if(msg?.type==='sdk_output' && msg.data?.lobes){window.pose=msg.data;(window.poses||=[]).push({at:performance.now(),...msg.data});}
        return send.call(this,msg,...rest);
      };
      // Controlled audio source at the host capture boundary. All App input goes through the real SDK PCM bridge.
      if(window!==top){
        // Compare the same stereo recording before and after its fader, independently of how loud each note is.
        const connect=AudioBufferSourceNode.prototype.connect;
        window.musicTakes=[];
        AudioBufferSourceNode.prototype.connect=function(volume,...args){
          const output=connect.call(this,volume,...args);
          if(!(volume instanceof GainNode))return output;
          const ctx=this.context,pair=ctx.createChannelMerger(2),probe=ctx.createScriptProcessor(512,2,1);
          const levels=[];window.musicTakes.push(levels);
          connect.call(this,pair,0,0);volume.connect(pair,0,1);pair.connect(probe);probe.connect(ctx.destination);
          probe.onaudioprocess=event=>{
            const dry=event.inputBuffer.getChannelData(0),wet=event.inputBuffer.getChannelData(1);
            let before=0,after=0;
            for(let i=0;i<dry.length;i++){before+=dry[i]*dry[i];after+=wet[i]*wet[i];}
            if(before>1e-5)levels.push([event.playbackTime,Math.sqrt(after/before)]);
          };
          return output;
        };
        const put=CanvasRenderingContext2D.prototype.putImageData;
        CanvasRenderingContext2D.prototype.putImageData=function(...args){(window.paintTimes||=[]).push(performance.now());return put.apply(this,args);};return;
      }
      if(!navigator.mediaDevices)return;
      const Worklet=window.AudioWorkletNode;
      window.AudioWorkletNode=class extends Worklet{
        constructor(ctx,name,opts){super(ctx,name,opts);if(opts?.processorOptions?.mode==='playback'){
          const meter=ctx.createAnalyser();this.connect(meter);window.outputPeak=0;
          window.hostAudio=ctx.createMediaStreamDestination();this.connect(window.hostAudio);const data=new Float32Array(meter.fftSize);
          const tick=()=>{if(ctx.state==='closed')return;meter.getFloatTimeDomainData(data);for(const v of data)window.outputPeak=Math.max(window.outputPeak,Math.abs(v));requestAnimationFrame(tick);};tick();
        }}
      };
      const original=navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
      navigator.mediaDevices.getUserMedia=async spec=>{
        if(!spec.audio||spec.video)return original(spec);
        const ctx=new AudioContext({sampleRate:48000}), dest=ctx.createMediaStreamDestination();
        const osc=ctx.createOscillator(), gain=ctx.createGain();osc.frequency.value=96;gain.gain.value=0;
        osc.connect(gain).connect(dest);osc.start();await ctx.resume();
        window.pattern=(bpm,seconds,hz=96)=>{
          osc.frequency.setValueAtTime(hz,ctx.currentTime);
          const now=ctx.currentTime+.04, p=gain.gain;p.cancelScheduledValues(ctx.currentTime);p.setValueAtTime(0,ctx.currentTime);
          if(bpm===0)return;
          if(bpm===-1){p.setValueAtTime(.39,now);p.setValueAtTime(0,now+seconds);return;}
          for(let t=0;t<seconds-.01;t+=60/bpm){p.setValueAtTime(.55,now+t);p.exponentialRampToValueAtTime(.001,now+t+.09);p.setValueAtTime(0,now+t+.105);}
        };
        window.testTracks=dest.stream.getTracks();return dest.stream;
      };
    });
    const p=await context.newPage(),errors=[];
    p.on('pageerror',e=>errors.push(e.message));
    if(process.argv[2])await p.goto(process.argv[2]);
    else{
      await p.goto('https://dev-3090.vrch.ai/playground');
      const bytes=fs.readFileSync(path.resolve(__dirname,'../dist/ferrofluid/ferrofluid-'+require('../apps/ferrofluid/src/app.json').version+'.vrchapp'));
      const id=await p.evaluate(async text=>{
        const {openLocalProjects}=await import('/scripts/vrch_apps_local_projects.mjs');
        const store=await openLocalProjects();const app=await store.importPackage(Uint8Array.from(atob(text),c=>c.charCodeAt(0)));store.close();return app.projectId;
      },bytes.toString('base64'));
      await p.goto('https://dev-3090.vrch.ai/playground?view=2d&workspace='+id);
    }
    await p.waitForURL('**/playground?**');
    await p.waitForFunction(()=>window.vrchSimulator?.state().project?.name==='Ferrofluid');
    if(await p.locator('#firstRun').isVisible())await p.locator('[data-first-run=close]').click();
    if(await p.locator('#makeClose').isVisible())await p.locator('#makeClose').click();
    const guide=p.locator('#previewMenu').getByRole('button',{name:'Start',exact:true});
    if(await guide.isVisible())await guide.click();
    const find=async output=>{
      for(let i=0;i<100;i++){
        for(const frame of p.frames())if(await frame.evaluate(o=>!!document.querySelector('canvas[aria-label^=Black]')&&(window.VrchApp?.context.role==='output')===o,output).catch(()=>false))return frame;
        await pause(100);
      }throw Error('Missing App frame '+output);
    };
    const app=await find(false);
    const panel=p.locator('#outputPanel'), screenReady=p.locator('#outputPanel:not([hidden]):not([data-pending])');
    await pause(1600);
    if(await panel.isHidden() && await p.locator('#outputButton').isVisible())await p.locator('#outputButton').click();
    try{await screenReady.waitFor({state:'visible',timeout:15000});}
    catch(e){
      console.error('Output state',await p.evaluate(()=>({state:window.vrchSimulator?.state(),panel:document.querySelector('#outputPanel').hidden,button:document.querySelector('#outputButton').hidden,first:document.querySelector('#firstRun').hidden})),errors);
      await p.screenshot({path:path.join(out,'output-wait.png')});throw e;
    }
    const output=await find(true);
    // Read the silver rim on the actual output canvas, including its top edge.
    const rim=await output.evaluate(()=>{
      const c=document.querySelector('canvas'),w=c.width,h=c.height;
      const vertical=h<=w,side=vertical?h:w,ctx=c.getContext('2d');
      const strip=vertical?ctx.getImageData(w>>1,0,1,h):ctx.getImageData(0,h>>1,w,1);
      const margin=reverse=>{
        for(let k=0;k<side*.12;k++){
          const i=4*(reverse?side-1-k:k),[r,g,b]=strip.data.subarray(i,i+3);
          if(Math.min(r,g,b)>74&&Math.max(r,g,b)-Math.min(r,g,b)<14)return k/side;
        }
        return -1;
      };
      return [margin(false),margin(true)];
    });
    assert(rim.every(v=>v>=.022&&v<.065)&&Math.abs(rim[0]-rim[1])<.012,
      'The full outer rim has balanced margins on the output '+JSON.stringify(rim));
    async function shot(name){
      fs.writeFileSync(path.join(out,name+'.png'),Buffer.from(await app.locator('canvas').evaluate(c=>c.toDataURL().split(',')[1]),'base64'));
    }
    const pose=()=>app.evaluate(()=>window.pose);
    const point=async (group,i)=>{
      const e=p.locator('[data-hardware="'+group+'"] button').nth(i);
      await e.scrollIntoViewIfNeeded();
      // Layout transitions temporarily direct hits to <html> while the actuator is still visible.
      await p.waitForFunction(([group,i])=>{
        const el=document.querySelectorAll('[data-hardware="'+group+'"] button')[i],r=el.getBoundingClientRect();
        return el.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2));
      },[group,i]);
      const r=await e.boundingBox();return [r.x+r.width/2,r.y+r.height/2];
    };
    const press=async (i,ms=80)=>{await p.mouse.move(...await point('keys',i));await pause(150);await p.mouse.down();await pause(ms);await p.mouse.up();await pause(150);};
    const encoderPress=async i=>{
      await p.mouse.move(...await point('encoders',i));await pause(480);await p.mouse.down();await pause(90);await p.mouse.up();await pause(90);
    };
    const pressAndSnap=async i=>{await p.mouse.move(...await point('keys',i));await pause(180);await p.mouse.down();};
    const monitor=()=>p.locator('#previewFrame').innerText();
    await pause(850);await shot('01-quiet');
    await app.evaluate(()=>{
      const c=document.querySelector('canvas');const stream=c.captureStream(24);
      const recorder=new MediaRecorder(stream,{mimeType:'video/webm;codecs=vp8',videoBitsPerSecond:1700000});
      const chunks=[];recorder.ondataavailable=e=>chunks.push(e.data);
      window.endFilm=()=>new Promise(resolve=>{recorder.onstop=async()=>{const blob=new Blob(chunks);const reader=new FileReader();reader.onload=()=>resolve(reader.result.split(',')[1]);reader.readAsDataURL(blob);stream.getTracks().forEach(t=>t.stop());};recorder.stop();});
      recorder.start();
    });
    // Observe a fresh, untouched surface. A changed backlight or a playing audio
    // source cannot satisfy this check: measure the silhouette inside the cell.
    await app.evaluate(()=>{window.poses=[];});
    if(process.env.FERRO_DEMO){
      await output.evaluate(()=>{
        const c=document.querySelector('canvas'),rec=new MediaRecorder(c.captureStream(25),{mimeType:'video/webm;codecs=vp8',videoBitsPerSecond:4500000});
        const parts=[];rec.ondataavailable=e=>parts.push(e.data);window.endOutput=()=>new Promise(done=>{
          rec.onstop=()=>{const r=new FileReader();r.onload=()=>done(r.result.split(',')[1]);r.readAsDataURL(new Blob(parts));};rec.stop();
        });rec.start();
      });
    }
    const silhouettes=[];
    for(let i=0;i<(process.env.FERRO_DEMO?16:6);i++){
      const mask=await app.evaluate(()=>{
        const src=document.querySelector('canvas'),c=document.createElement('canvas');c.width=c.height=128;
        const g=c.getContext('2d',{willReadFrequently:true});
        const r=Math.min(src.width*.446,src.height*.462);
        g.drawImage(src,src.width*.5-r,src.height*.484-r,2*r,2*r,0,0,128,128);
        const d=g.getImageData(0,0,128,128).data;
        return Array.from({length:128*128},(_,i)=>{
          const u=(i%128-63.5)/64,v=(Math.floor(i/128)-63.5)/64;
          return u*u+v*v<.93 && d[4*i]<95?1:0;
        });
      });
      if(i===3 && process.env.FERRO_DEMO)fs.writeFileSync(path.join(out,'silent-output.png'),Buffer.from(await output.locator('canvas').evaluate(c=>c.toDataURL().split(',')[1]),'base64'));
      silhouettes.push(mask);if(i===3||i===6)await shot('silent-'+i);
      await pause(1000);
    }
    const pixelsChanged=Math.max(...silhouettes.map(m=>m.reduce((sum,x,i)=>sum+(x!==silhouettes[0][i]),0)));
    const quiet=await app.evaluate(()=>({poses:window.poses.length,noDrive:window.poses.every(p=>p.field===0&&p.spikes===0),
      noInputs:[...document.querySelectorAll('#listen,#groove')].every(b=>b.dataset.live==='false')}));
    assert(quiet.noDrive&&quiet.noInputs&&quiet.poses>5&&pixelsChanged>350,JSON.stringify({quiet,pixelsChanged}));
    if(process.env.FERRO_DEMO){
      fs.writeFileSync(path.join(out,'silent-output.webm'),Buffer.from(await output.evaluate(()=>endOutput()),'base64'));
      fs.writeFileSync(path.join(out,'silent.webm'),Buffer.from(await app.evaluate(()=>endFilm()),'base64'));
    }
    assert.equal(await app.locator('#keys button').first().getAttribute('id'),'groove');
    assert.equal(await app.locator('#pressRow button').nth(2).getAttribute('id'),'strike');
    await encoderPress(2);await app.waitForFunction(()=>window.pose?.spikes>.40,null,{timeout:3500});
    assert.equal(await app.locator('#groove').getAttribute('aria-pressed'),'false');await shot('02-strike');
    await pressAndSnap(2);await pause(330);await shot('03-stretch');await pause(1750);await shot('04-poles');await p.mouse.up();await pause(1800);
    assert((await pose()).field<.05,'held magnet released');
    await press(0);
    const allow=p.locator('#modal').getByRole('button',{name:'Start',exact:true});
    if(await allow.isVisible())await allow.click();
    await app.waitForFunction(()=>document.querySelector('#groove').dataset.live==='true',null,{timeout:12000});
    await app.evaluate(()=>{window.poses=[];window.paintTimes=[];});
    await pause(3900);const grooveStats=await app.evaluate(()=>{
      const intervals=paintTimes.slice(1).map((t,i)=>t-paintTimes[i]).sort((a,b)=>a-b);
      return {peak:Math.max(...poses.map(p=>p.spikes)),medianMs:Math.round(intervals[Math.floor(intervals.length*.5)]),frames:paintTimes.length};
    });
    grooveStats.hostPeak=await p.evaluate(()=>window.outputPeak);assert(grooveStats.hostPeak>.05,'built-in audio reached host speaker node');
    await shot('05-groove');
    const sourceDialog=app.locator('#sourceDialog'),inputChoices=app.locator('#sourceList button:enabled');
    const gainBeforePick=await app.locator('#E1').inputValue();
    const knobDown=async()=>{await p.mouse.move(...await point('encoders',0));await p.mouse.down();};
    const fill=()=>p.waitForFunction(()=>{
      const cell=document.querySelector('[data-monitor-control="E1"]'),bar=cell.querySelector('.apps-monitor-hold');
      const progress=bar.getBoundingClientRect().width/cell.getBoundingClientRect().width;
      return cell.classList.contains('is-holding')&&getComputedStyle(bar).opacity>0&&progress>.03&&progress<.85&&progress;
    });
    // Losing the press before the threshold runs neither the tap nor the hold.
    await knobDown();await fill();await p.evaluate(()=>window.dispatchEvent(new Event('blur')));await p.mouse.up();await pause(550);
    assert.equal(await sourceDialog.isVisible(),false);assert.equal(await app.locator('#listen').getAttribute('data-live'),'false');
    assert.equal(await app.locator('#groove').getAttribute('data-live'),'true');
    await p.waitForFunction(()=>!document.querySelector('[data-monitor-control="E1"]').classList.contains('is-holding'));
    const holdInput=async()=>{
      await knobDown();
      const progress=await (await fill()).jsonValue();
      await Promise.all([sourceDialog.waitFor({state:'visible'}),p.waitForFunction(()=>
        document.querySelector('[data-monitor-control="E1"]').classList.contains('is-held'))]);
      await p.mouse.up();await inputChoices.first().waitFor();
      console.log('PASS E1 shared hold indicator, partial fill',progress.toFixed(2),'then full at menu opening');
    };
    await holdInput();
    await p.locator('#previewFrame').screenshot({path:path.join(out,'input-source.png')});
    assert.equal(await app.locator('#groove').getAttribute('data-live'),'true','Opening input choices preserves music');
    assert.equal(await app.locator('#listen').getAttribute('data-live'),'false','Releasing a hold does not toggle input');
    const chosenBefore=await app.evaluate(async()=>(await VrchApp.audio.devices()).selected);
    await p.mouse.move(...await point('encoders',0));await p.mouse.wheel(0,-100);await pause(190);
    assert.equal(await app.locator('#E1').inputValue(),gainBeforePick,'Browsing sources preserves gain');
    await press(3);await sourceDialog.waitFor({state:'hidden'});
    assert.equal(await app.evaluate(async()=>(await VrchApp.audio.devices()).selected),chosenBefore,'Back preserves the route');
    await holdInput();
    // Inside the picker a deliberately slow confirm is still a single selection.
    await knobDown();await pause(1100);assert.equal(await sourceDialog.isVisible(),true);await p.mouse.up();
    await sourceDialog.waitFor({state:'hidden'});
    assert.equal(await app.locator('#groove').getAttribute('data-live'),'true','Choosing a source preserves the demo');
    console.log('PASS E1 cancel, hold/release without audio toggle, gain preserved, K4 back and slow confirmation');
    // Reverse an audible fade twice. Each press must continue from its current level on the same track.
    const turns=await app.evaluate(async()=>{
      const button=document.querySelector('#groove'),levels=musicTakes.at(-1);
      const count=musicTakes.length,mark=levels.length;
      button.click();await new Promise(r=>setTimeout(r,180));button.click();
      await new Promise(r=>setTimeout(r,360));
      return {count,after:musicTakes.length,levels:levels.slice(mark).map(p=>p[1]),live:button.dataset.live};
    });
    assert.equal(turns.count,1);assert.equal(turns.after,1);assert.equal(turns.live,'true');
    const jump=Math.max(...turns.levels.slice(1).map((v,i)=>Math.abs(v-turns.levels[i])));
    assert(jump<.16&&Math.min(...turns.levels)>.25&&Math.min(...turns.levels)<.85&&turns.levels.at(-1)>.96,
      'A rapid restart reverses the fade before silence and reaches full volume: '+JSON.stringify(turns));
    const stopMark=await app.evaluate(()=>musicTakes[0].length);
    await press(0);await pause(2200);
    const levels=await app.evaluate(()=>musicTakes[0]);
    const rise=levels.find(p=>p[1]>=.9)[0]-levels.find(p=>p[1]>=.1)[0];
    const release=levels.slice(stopMark),fall=release.find(p=>p[1]<=.1)[0]-release.find(p=>p[1]<=.9)[0];
    assert(rise>.18&&rise<.3&&fall>.27&&fall<.45&&release.at(-1)[1]<.002,
      'Smooth start and stop through to silence: '+JSON.stringify({rise,fall,last:release.at(-1)}));
    console.log('Groove PCM fades (10–90% rise, 90–10% fall)',{rise,fall,quiet:release.at(-1)[1]});
    assert.equal(await app.locator('#groove').getAttribute('data-live'),'false');
    if(!process.env.FERRO_DEMO)fs.writeFileSync(path.join(out,'performance.webm'),Buffer.from(await app.evaluate(()=>endFilm()),'base64'));
    assert.match(await app.locator('#groove').innerText(),/K1.*Play/s);
    const report={groove:grooveStats,idle:{pixelsChanged,...quiet}};
    assert.match(await app.locator('#listen').innerText(),/Audio In/);
    await encoderPress(0);if(await allow.isVisible())await allow.click();
    await app.waitForFunction(()=>document.querySelector('#listen').dataset.live==='true');
    await app.waitForFunction(()=>document.querySelector('#signal').textContent.includes('Audio In'));
    const capture=async(bpm,seconds)=>{
      await app.evaluate(()=>{window.poses=[];});await p.evaluate(([b,s])=>window.pattern(b,s),[bpm,seconds]);
      await pause(seconds*1000);return app.evaluate(()=>window.poses.slice());
    };
    const silence=await capture(0,.8);assert(silence.every(v=>v.spikes<.05&&v.field<.05));
    for(const bpm of [75,150]){
      const series=await capture(bpm,4);
      fs.writeFileSync(path.join(out,'pulse-'+bpm+'.json'),JSON.stringify(series.map(v=>[Math.round(v.at),v.spikes])));
      const peaks=[];let valley=0,high=0,rising=false;
      for(const v of series){
        if(!rising){valley=Math.min(valley,v.spikes);if(v.spikes-valley>.18 && v.spikes>.3){peaks.push(v.at);rising=true;high=v.spikes;}}
        else{high=Math.max(high,v.spikes);if(high-v.spikes>.12){rising=false;valley=v.spikes;}}
      }
      report[bpm]={peaks:peaks.length,max:Math.max(...series.map(v=>v.spikes))};
      assert(Math.abs(peaks.length-bpm*4/60)<=1,JSON.stringify(report));
      await pause(800);
    }
    // Count visible liquid silhouettes inside the glass, independently of the model's parcel list.
    const islands=(saveFrame=false)=>app.evaluate(save=>{
      const src=document.querySelector('canvas'),c=document.createElement('canvas');c.width=240;c.height=Math.round(240*src.height/src.width);
      const g=c.getContext('2d',{willReadFrequently:true});g.drawImage(src,0,0,c.width,c.height);
      const w=c.width,h=c.height,r=Math.min(w*.446,h*.462),data=g.getImageData(0,0,w,h).data,mask=new Uint8Array(w*h);
      for(let y=1;y<h-1;y++)for(let x=1;x<w-1;x++){const k=y*w+x,dx=(x-w*.5)/r,dy=(y-h*.484)/r;
        mask[k]=dx*dx+dy*dy<.947 && data[4*k]<118;}
      // Count only visible gaps. Close tiny antialiasing gaps by expanding the black mask
      // one pixel on each side at half resolution before finding connected components.
      const original=mask.slice();
      for(let k=w+1;k<mask.length-w-1;k++){
        if(original[k])for(const off of [-w-1,-w,-w+1,-1,1,w-1,w,w+1])mask[k+off]=1;
      }
      let count=0;
      for(let k=0;k<mask.length;k++){
        if(!mask[k])continue;const stack=[k];mask[k]=0;let area=0;
        while(stack.length){const here=stack.pop();area++;for(const next of [here-1,here+1,here-w,here+w])if(mask[next]){mask[next]=0;stack.push(next);}}
        if(area>45)count++;
      }
      if(save && count>=2)window.splitStill=src.toDataURL().split(',')[1];return count;
    },saveFrame);
    await p.evaluate(()=>window.pattern(-1,24));let separated=false;
    // Count a pinch only after the sustained field reaches the liquid. A curling
    // strand can transiently cross the fluorescence threshold before the note loads.
    await app.waitForFunction(()=>window.pose?.field>.8,null,{timeout:5500});
    const until=Date.now()+8200;
    while(Date.now()<until){
      if(await islands(true)>=2){separated=true;fs.writeFileSync(path.join(out,'06a-pinch-off.png'),Buffer.from(await app.evaluate(()=>splitStill),'base64'));break;}
      await pause(95);
    }
    report.separatedOnTone=separated;
    await pause(800);await shot('06-held-note');
    assert((await pose()).field>.8,'sustained note lifts the liquid');
    const screen=await p.locator('#previewMount').boundingBox();
    async function tilt(x,y){
      const cx=screen.x+screen.width*.5,cy=screen.y+screen.height*.48;
      await p.mouse.move(cx,cy);await pause(130);await p.mouse.down();await p.mouse.move(cx+x*screen.width*.30,cy+y*screen.height*.30,{steps:10});await p.mouse.up();await pause(1800);
    }
    await tilt(1,0);assert((await pose()).field>.8,'音频在转向时保持');
    await p.evaluate(()=>window.pattern(0,0));await pause(2200);await shot('07-right');let current=await pose();
    const centroid=pose=>pose.lobes.reduce(([x,y],[a,b])=>[x+a/pose.lobes.length,y+b/pose.lobes.length],[0,0]).map(v=>+v.toFixed(3));
    report.rejoined=await islands()===1;assert(report.rejoined,'one pool after sound stops');assert(separated,'a visible droplet detaches on sustained input');
    report.right=centroid(current);assert(report.right[0]>.45,'right '+JSON.stringify(report));
    await tilt(0,-1);await shot('08-inverted');report.top=centroid(await pose());assert(report.top[1]<-.45);
    await tilt(-1,0);report.left=centroid(await pose());assert(report.left[0]<-.45);
    await tilt(0,1);report.bottom=centroid(await pose());assert(report.bottom[1]>.45);
    const outPNG=await output.locator('canvas').evaluate(c=>c.toDataURL().split(',')[1]);
    fs.writeFileSync(path.join(out,'09-output.png'),Buffer.from(outPNG,'base64'));
    await encoderPress(0);await pause(350);
    assert(await p.evaluate(()=>testTracks.every(t=>t.readyState==='ended')),'released real capture tracks');
    const flick=async(dx,dy)=>{
      const r=await p.locator('#previewMount').boundingBox(),x=r.x+r.width*.50,y=r.y+r.height*.46;
      await p.mouse.move(x,y);await pause(130);await p.mouse.down();await p.mouse.move(x+r.width*dx,y+r.height*dy,{steps:6});await p.mouse.up();
    };
    await press(1);await app.waitForFunction(()=>window.pose?.space===true);await pause(1900);
    await press(3);await pause(270);
    const centre=centroid(await pose());assert(Math.hypot(...centre)<.075,'zero gravity starts centered');
    await shot('10-zero-g');
    await flick(.19,-.045);await pause(320);const moving=centroid(await pose());
    await pause(320);const coast=centroid(await pose());
    assert(moving[0]>.07 && coast[0]>moving[0]+.045,'a flick coasts after release: '+JSON.stringify({moving,coast}));
    await shot('11-zero-g-coast');
    await press(3);await pause(320);
    // Observe the renderer during the flick as well as after release.
    // Waiting on a Playwright screenshot here can skip the brief impact.
    await app.evaluate(()=>{
      const src=document.querySelector('canvas'),c=document.createElement('canvas');c.width=192;c.height=Math.round(c.width*src.height/src.width);
      const ctx=c.getContext('2d',{willReadFrequently:true});
      const samples=[],start=performance.now();
      function capture(){
        ctx.drawImage(src,0,0,c.width,c.height);
      const w=c.width,h=c.height,r=Math.min(w*.446,h*.462),bytes=ctx.getImageData(0,0,w,h).data;
      let count=0,sx=0,sy=0,xx=0,yy=0;
      for(let y=0;y<h;y++)for(let x=0;x<w;x++){
        const u=(x-w*.5)/r,v=(y-h*.484)/r;
        if(u*u+v*v>.949 || bytes[(y*w+x)*4]>125)continue;
        sx+=u;sy+=v;xx+=u*u;yy+=v*v;count++;
      }
      const ratio=Math.sqrt((xx/count-(sx/count)**2)/(yy/count-(sy/count)**2));
        samples.push({t:performance.now()-start,ratio,pressure:window.pose?.contact?.[2]||0});
        if(performance.now()-start<3700)requestAnimationFrame(capture);
        else window.surfaceTrace=samples;
      }
      window.surfaceTrace=null;capture();
    });
    await flick(.37,0);
    await app.waitForFunction(()=>Array.isArray(window.surfaceTrace),null,{timeout:7000});
    const trace=await app.evaluate(()=>window.surfaceTrace);
    fs.writeFileSync(path.join(out,'surface-trace.json'),JSON.stringify(trace));
    const restRatio=trace[0].ratio,impact=trace.findIndex(v=>v.pressure>.10);
    assert(impact>0,'A lateral flick reaches the wall after release');
    const extension=Math.max(...trace.slice(0,impact+1).map(v=>v.ratio));
    const splat=Math.min(...trace.slice(impact).map(v=>v.ratio));
    assert(extension>1.32 && splat<.78,JSON.stringify({restRatio,extension,splat}));
    report.freeSurface={restRatio,extension,splat};
    await press(3);await pause(360);
    await press(0);await app.waitForFunction(()=>document.querySelector('#groove').dataset.live==='true');await pause(850);
    await press(3);const reset=await pose();
    assert(reset.space && reset.field<.02 && reset.spikes<.02 && Math.hypot(...centroid(reset))<.075,'Reset while the music plays');
    assert.equal(await app.locator('#groove').getAttribute('data-live'),'true');
    await app.waitForFunction(()=>window.pose.field>.14||window.pose.spikes>.18);
    await shot('12-zero-g-music');
    await press(0);await press(1);await app.waitForFunction(()=>window.pose?.space===false);
    await press(3);await pause(260);assert(centroid(await pose())[1]>.7,'Gravity reset returns to the low edge');
    report.zeroG={centre,moving,coast,reset:centroid(reset),audioResumed:true};
    if(process.env.FERRO_DEMO){
      await press(0);
      await app.waitForFunction(()=>document.querySelector('#groove').dataset.live==='true');
      const captureStream=({audio})=>{
        const stream=audio?window.hostAudio.stream:document.querySelector('canvas').captureStream(30);
        const recorder=new MediaRecorder(stream,{mimeType:audio?'audio/webm;codecs=opus':'video/webm;codecs=vp8',videoBitsPerSecond:2500000});
        const parts=[];recorder.ondataavailable=e=>parts.push(e.data);window.stopClip=()=>new Promise(resolve=>{
          recorder.onstop=()=>{const reader=new FileReader();reader.onload=()=>resolve(reader.result.split(',')[1]);reader.readAsDataURL(new Blob(parts));};recorder.stop();
        });
        recorder.start();return Date.now();
      };
      const [videoAt,audioAt]=await Promise.all([output.evaluate(captureStream,{audio:false}),p.evaluate(captureStream,{audio:true})]);
      await pause(3200);await tilt(1,0);await pause(650);
      await press(1);await pause(1150);await flick(-.26,-.12);await pause(1600);
      await press(3);await pause(1650);await press(1);await tilt(0,1);await pause(1100);
      const [video,audio]=await Promise.all([output.evaluate(()=>stopClip()),p.evaluate(()=>stopClip())]);
      fs.writeFileSync(path.join(out,'groove-video.webm'),Buffer.from(video,'base64'));
      fs.writeFileSync(path.join(out,'groove-audio.webm'),Buffer.from(audio,'base64'));
      fs.writeFileSync(path.join(out,'groove-offset.txt'),((audioAt-videoAt)/1000).toFixed(3));await press(0);
    }
    const before=await monitor();
    for(let i=0;i<4;i++){await p.mouse.move(...await point('encoders',i));await pause(120);await p.mouse.wheel(0,-100);await pause(240);}
    const after=await monitor();report.knobs=after;
    for(const value of ['105%','55%','10°'])assert(after.includes(value),after);
    assert.notEqual(before,after);
    // Nested preview coordinates are scaled by the device shell. Exercise Chromium's
    // touchscreen path, including cancellation of an active hold and slider drag.
    const screenElement=p.locator('#previewMount');
    await screenElement.scrollIntoViewIfNeeded();
    await pause(400);
    const cdp=await context.newCDPSession(p);
    await cdp.send('Emulation.setTouchEmulationEnabled',{enabled:true,maxTouchPoints:1});
    async function target(selector,xFraction=.5){
      const [x,y]=await app.locator(selector).evaluate((el,f)=>{
        const r=el.getBoundingClientRect();return [(r.x+r.width*f)/innerWidth,(r.y+r.height/2)/innerHeight];
      },xFraction);
      const mount=await screenElement.boundingBox();
      return {x:mount.x+x*mount.width,y:mount.y+y*mount.height,radiusX:2,radiusY:2};
    }
    const touch=(type,where)=>cdp.send('Input.dispatchTouchEvent',{type,touchPoints:where?[where]:[]});
    const pressTouch=async selector=>{await touch('touchStart',await target(selector));await pause(65);await touch('touchEnd');await pause(180);};
    assert.equal(await app.locator('#controlPanel').isVisible(),false);
    await pressTouch('#panelToggle');assert.equal(await app.locator('#controlPanel').isVisible(),true);
    await pressTouch('#panelToggle');assert.equal(await app.locator('#controlPanel').isVisible(),false);
    await pressTouch('#panelToggle');
    const panelGeometry=()=>app.evaluate(()=>[...document.querySelectorAll('#glass,#knobs,#knobs input,#keys')].map(el=>{
      const r=el.getBoundingClientRect();return [r.x,r.y,r.width,r.height];
    }));
    const restingGeometry=await panelGeometry();
    assert.equal(new Set(restingGeometry.slice(2,6).map(r=>r[1])).size,1,'Four tracks are aligned');
    for(const key of ['E1','E2','E3','E4']){
      const input=app.locator('#'+key),before=await input.inputValue();
      await input.focus();
      for(const end of ['Home','End']){
        await p.keyboard.press(end);
        assert.deepEqual(await panelGeometry(),restingGeometry,key+' changes value without shifting the panel');
      }
      const lo=Number(await input.getAttribute('min')),step=Number(await input.getAttribute('step'));
      await p.keyboard.press('Home');for(let v=lo;v<Number(before);v+=step)await p.keyboard.press('ArrowRight');
    }
    await touch('touchStart',await target('#magnet'));await pause(220);
    assert.equal(await app.locator('#magnet').getAttribute('aria-pressed'),'true');
    await touch('touchCancel');assert.equal(await app.locator('#magnet').getAttribute('aria-pressed'),'false');
    await touch('touchStart',await target('#E3',.12));await touch('touchMove',await target('#E3',.83));await touch('touchEnd');
    await pressTouch('#groove');await app.waitForFunction(()=>document.querySelector('#groove').dataset.live==='true');
    assert.match(await app.locator('#groove').innerText(),/K1.*Stop/s);
    await pressTouch('#strike');assert.equal(await app.locator('#groove').getAttribute('aria-pressed'),'true');
    await pressTouch('#groove');assert.equal(await app.locator('#groove').getAttribute('aria-pressed'),'false');
    const spikeLevel=await app.locator('#E3').inputValue();assert(Number(spikeLevel)>125);
    await pressTouch('#gravity');assert.equal(await app.locator('#gravity').getAttribute('aria-pressed'),'true');
    await pressTouch('#reset');assert.equal(await app.locator('#E3').inputValue(),spikeLevel);
    await pressTouch('#gravity');assert.equal(await app.locator('#gravity').getAttribute('aria-pressed'),'false');
    await encoderPress(1);
    assert.equal(await app.locator('#E2').inputValue(),'85','Encoder preset selects thick fluid');
    await pressTouch('#viscPreset');
    assert.equal(await app.locator('#E2').inputValue(),'20','Touch preset wraps to runny');
    assert.equal(await app.locator('#gravity').getAttribute('aria-pressed'),'false');
    await pressTouch('#gravity');
    await touch('touchStart',await target('canvas',.80));await pause(500);
    const rightPole=(await pose()).poles;
    await touch('touchMove',await target('canvas',.18));await pause(360);
    const leftPole=(await pose()).poles;
    assert(rightPole>.8&&leftPole<-.8,'A held finger steers the magnetic pole across the chamber');
    await touch('touchEnd');await encoderPress(3);await pause(500);
    assert.equal(await app.locator('#latch').getAttribute('aria-pressed'),'true');
    assert((await pose()).manual>.35,'Magnet holds after encoder release');
    await pressTouch('#latch');assert.equal(await app.locator('#latch').getAttribute('aria-pressed'),'false');
    await pressTouch('#latch');await pressTouch('#reset');
    assert.equal(await app.locator('#latch').getAttribute('aria-pressed'),'false','Reset frees a latched magnet');
    assert.equal(await app.locator('#E4').inputValue(),'10','Finger steering preserves the knob angle');
    await pressTouch('#gravity');assert.equal(await app.locator('#gravity').getAttribute('aria-pressed'),'false');
    report.touch={holdCancel:true,slider:spikeLevel,mode:true,resetPreservesKnobs:true,touchPoles:[rightPole,leftPole]};
    await cdp.detach();
    // Replay the same opening phrase at each gain setting. Both the live
    // analyser and the bundled performance cues must respond to this knob.
    if(await app.locator('#groove').getAttribute('data-live')==='true')await press(0);
    const cuePeaks=[];
    for(const key of ['Home','End']){
      await app.locator('#E1').focus();await p.keyboard.press(key);
      await app.evaluate(()=>{window.poses=[];});await press(0);
      await app.waitForFunction(()=>document.querySelector('#groove').dataset.live==='true');
      await pause(2100);
      cuePeaks.push(await app.evaluate(()=>Math.max(...window.poses.map(p=>p.dance?.[19]||0))));
      await press(0);
    }
    assert(cuePeaks[0]>.025&&cuePeaks[1]>2.2*cuePeaks[0],'E1 changes bundled kick pressure '+cuePeaks);
    report.groove.gainPeaks=cuePeaks;
    assert.deepEqual(errors,[]);console.log(JSON.stringify(report,null,2));fs.writeFileSync(path.join(out,'report.json'),JSON.stringify(report,null,2));
  }finally{await browser.close();}
}
run().catch(e=>{console.error(e);process.exitCode=1;});
