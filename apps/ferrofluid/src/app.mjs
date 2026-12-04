import {bufferedGroove} from './buffered-groove.mjs';
import {Ear, Fluid, Motion, screenGravity} from './fluid.mjs';
import {bindInputSource} from './input-source.mjs';
import {openChamber} from './display.mjs';

const sdk = window.VrchApp;
const output = sdk.context.role === 'output';
const device = sdk.context.mode === 'device';
const canvas = document.querySelector('canvas');
// Without a selectable silent sink the App context and the host speaker have independent clocks.
const useHostClock=typeof globalThis.AudioContext?.prototype.setSinkId!=='function';
const chamber = await openChamber(canvas,output,useHostClock);
const fluid = new Fluid(crypto.getRandomValues(new Uint32Array(1))[0]/4294967296);
const ear = new Ear();
const motion = new Motion();
let resetAt = -Infinity;
const controls = {E1:100,E2:50,E3:100,E4:0};
const knobs = {
  E1:['Audio gain',5,20,300], E2:['Viscosity',5,0,100],
  E3:['Spikes',5,0,180], E4:['Pole angle',10,-180,180]
};
let source = 'off', session = null, errorFor = '', errorText = '', ready = false, closed = false;
const fadeInSeconds=.30, fadeOutSeconds=.45;
const outputDrainSeconds=.08; // The host PCM bridge can queue three 20 ms blocks.
let fadingGroove=null;
let strikeAt = -Infinity, lastPCM = -Infinity, held = false, touched = false, gesture = null;
let remotePose = null, showOutput = false, forcePaint = true, forceSend = false;
let lastTime = 0, lastPaint = 0, lastSend = 0, lastStamp = '', lastRemote = '';
let timer = 0, raf = 0, edited = false, saveTimer = 0, saveQueue = Promise.resolve();
const down = new Set();
let inputSource;
const buttons = {input:document.querySelector('#listen'), groove:document.querySelector('#groove')};
const round = n => Math.round(n * 1000) / 1000;

const $=selector=>document.querySelector(selector);
const unit=k=>k==='E4'?'°':'%';
let glassPlayed=false,touchPole=0;
let latched=false,padHeld=false,noticeTimer,flashTimer,angleAt=-Infinity,signalStamp='';
function note(text,duration=1100){
  const el=$('#notice');el.hidden=false;el.textContent=text;
  clearTimeout(noticeTimer);noticeTimer=setTimeout(()=>{el.hidden=true;},duration);
}
function signal(now){
  const level=session?.live?Math.max(ear.hit,ear.hold)*Math.exp(-Math.max(0,now-lastPCM-100)/120):0;
  const active=level>.035;
  const label=errorFor?errorText:source==='off'?'':!session?.live?(source==='input'?'Opening input…':'Starting groove…'):
    source==='input'?(active?'Audio In · signal':'Audio In · quiet'):'♫ Slip Current';
  $('#meter').dataset.signal=String(active);$('#signal').hidden=!label;
  if(label===signalStamp)return;
  $('#signal span').textContent=signalStamp=label;
}
function buildSliders(){
  for(const [k,[name,step,min,max]] of Object.entries(knobs)){
    const label=document.createElement('label');
    label.innerHTML='<span class="param"><kbd>'+k+'</kbd><output></output><span>'+name+'</span></span>';
    const slider=document.createElement('input');slider.type='range';slider.id=k;slider.min=min;slider.max=max;slider.step=step;
    slider.setAttribute('aria-label',k+' '+name);
    slider.oninput=()=>setParam(k,Number(slider.value));
    label.append(slider);$('#knobs').append(label);
  }
}
function setParam(k,value){
  const [,step,min,max]=knobs[k];
  controls[k]=Math.max(min,Math.min(max,Math.round(value/step)*step));
  if(k==='E1'&&source==='off')note('Audio gain · Audio In & Groove');
  if(k==='E4'){
    angleAt=performance.now();
    if(!pulling())note('Hold K3 or press E4 to pull',900);
  }
  scheduleSave();refresh();
}
function cycleViscosity(){
  const presets=[[20,'Runny'],[50,'Balanced'],[85,'Thick']];
  const [value,name]=presets.find(([v])=>v>controls.E2)||presets[0];
  setParam('E2',value);note(name+' · viscosity '+value+'%');
}
function latchMagnet(){
  latched=!latched;angleAt=performance.now();forceSend=true;
  note(latched?'Magnet locked · turn E4':'Magnet released');refresh();
}
function pulling(){return held||padHeld||touched||latched;}
function strike(){
  strikeAt=performance.now();$('#strike').dataset.flash='true';clearTimeout(flashTimer);
  flashTimer=setTimeout(()=>{delete $('#strike').dataset.flash;},280);
}

function refresh() {
  if (!ready || output || closed) return;
  $('#silent').disabled=source==='off'&&!errorFor;$('#silent').textContent=errorFor?'Dismiss':source==='off'?'Silent':'■ Stop sound';
  for (const [mode, button] of Object.entries(buttons)) {
    button.dataset.live = String(source === mode && !!session?.live);
    button.setAttribute('aria-pressed', String(source === mode));
    button.querySelector('span, strong').textContent = errorFor === mode ? (mode==='input'?'Retry input':'Retry groove') : source===mode ? (mode==='input'?'■ Stop input':'■ Stop') : mode==='input'?'Audio In':'▶ Play';
    button.title = errorFor===mode?'Tap to retry':source===mode?'Press again to stop':mode==='input'?'Press E1 to toggle Audio In. Hold to choose the input source.':'Press K1 to play Slip Current · original electronic funk';
  }
  const modeButton=document.querySelector('#gravity');
  $('#magnet').setAttribute('aria-pressed',String(pulling()));
  signal(performance.now());
  modeButton.setAttribute('aria-pressed',String(fluid.space));modeButton.querySelector('strong').textContent=fluid.space?'Zero G · On':'Zero G · Off';
  $('#latch').setAttribute('aria-pressed',String(latched));
  $('#latch span').textContent=latched?'Unlock':'Lock magnet';
  $('#latch').title=latched?'Release the magnetic pull':'Keep pulling while turning the pole';
  $('#viscPreset').title='Cycle runny, balanced and thick viscosity';
  $('#gestureHint').hidden=glassPlayed&&!fluid.space&&$('#controlPanel').hidden;
  const move=fluid.space?(device?'Shake':'Flick')+' to drift':device?'Tilt to pour':'Drag to tilt';
  $('#gestureHint').textContent=move+' · hold to pull';
  const states = {};
  for (const [key,[label]] of Object.entries(knobs)){
    const slider=document.getElementById(key),formatted=controls[key]+unit(key);
    slider.value=controls[key];slider.setAttribute('aria-valuetext',formatted);slider.parentElement.querySelector('output').textContent=formatted;
    slider.parentElement.dataset.idle=String(key==='E1'&&source==='off');
    states[key]={label,value:formatted};
  }
  Object.assign(states,{
    K1:{label:errorFor==='groove'?'Retry':source==='groove'?'Stop':'Play',value:'Tap',pressed:source==='groove'}, K2:{label:'Zero G',value:fluid.space?'On':'Off',pressed:fluid.space},
    K3:{label:'Magnet',value:pulling()?'On':'Hold',pressed:pulling()}, K4:{label:'Reset',value:'Tap'}
  });
  if(!$('#controlPanel').hidden){
    for(const key of ['K1','K2','K3','K4'])Object.assign(states[key],{label:'',value:''});
  }
  if(inputSource?.open()){
    for(const key of Object.keys(states))states[key]={label:'',value:'',pressed:false};
    states.E1={label:'Source',value:'Select'};states.K4={label:'Back',value:'Tap'};
  }
  void sdk.monitor.set(states).catch(()=>{});
}

function disposeAudio(run) {
  if (!run) return;
  run.buffered?.stop();
  try { run.player?.stop(); } catch {}
  run.player?.disconnect();
  run.volume?.disconnect();
  run.node?.disconnect();
  if (run.port) void run.port.close().catch(()=>{});
  if (run.ctx && run.ctx.state!=='closed') void run.ctx.close().catch(()=>{});
}
function takeFadingGroove() {
  if(!fadingGroove)return null;
  const {run,timer,finish}=fadingGroove;
  fadingGroove=null;clearTimeout(timer);finish();
  return run;
}
function rampGroove(run,level,seconds) {
  if(run.buffered){run.buffered.fade(level,seconds);return;}
  const now=run.ctx.currentTime, gain=run.volume.gain;
  const current=gain.value;
  gain.cancelAndHoldAtTime(now);
  // Anchor the new ramp here even if the last automation event ended many bars ago.
  gain.setValueAtTime(current,now);
  gain.linearRampToValueAtTime(level,now+seconds);
}
function stopAudio(smooth=true) {
  const old=session;session=null;source='off';
  if(smooth&&old?.live&&(old.buffered||old.volume&&old.ctx.state==='running')){
    rampGroove(old,0,fadeOutSeconds);
    let finish;
    const quiet=new Promise(resolve=>{finish=resolve;});
    const timer=setTimeout(()=>{
      disposeAudio(takeFadingGroove());ear.reset();lastPCM=-Infinity;
    },1000*(fadeOutSeconds+outputDrainSeconds));
    fadingGroove={run:old,timer,quiet,finish};
  }else{
    disposeAudio(old);
    if(!smooth)disposeAudio(takeFadingGroove());
    if(!fadingGroove){ear.reset();lastPCM=-Infinity;}
  }
}
function failure(mode, run, error) {
  if(fadingGroove?.run===run){disposeAudio(takeFadingGroove());ear.reset();lastPCM=-Infinity;return;}
  if (session !== run) return;
  stopAudio(false); errorFor = mode;
  const denied = ['permission_denied','permission_required','io_not_authorized','NotAllowedError','capability_denied'].includes(error?.code || error?.name);
  errorText = error?.code==='interaction_required' ? 'Menu → Start audio' : denied ? (mode==='input'?'Input blocked':'Audio blocked') : (mode==='input'?'Input unavailable':'Groove unavailable');
  refresh();
}
async function toggleAudio(mode) {
  const same = mode===source;
  stopAudio(); errorFor = ''; errorText = '';
  if (same || closed) { refresh(); return; }
  if(mode==='groove'&&(fadingGroove?.run.buffered||fadingGroove?.run.ctx?.state==='running')){
    session=takeFadingGroove();source=mode;
    rampGroove(session,1,fadeInSeconds);refresh();return;
  }
  const run = {}; session = run; source = mode; refresh();
  try {
    if(fadingGroove){await fadingGroove.quiet;if(session!==run)return;}
    if (mode==='input') {
      const port = await sdk.audio.openInput({channels:1,echoCancellation:false});
      if (session!==run) { void port.close().catch(()=>{}); return; }
      run.port = port;
      port.onData(samples=>{
        if (session!==run) return;
        ear.hear(samples, controls.E1/100); lastPCM=performance.now();
      });
    } else {
      const ctx=useHostClock?new OfflineAudioContext(2,1,48000):
        (run.ctx=new AudioContext({sampleRate:48000,sinkId:{type:'none'}}));
      if(!useHostClock)void ctx.resume().catch(()=>{});
      const port = await sdk.audio.openOutput({channels:2});
      if (session!==run) { void port.close().catch(()=>{}); return; }
      run.port = port;
      const [response,bassScore]=await Promise.all([fetch('assets/groove.mp3'),fetch('assets/groove-bass.json').then(r=>r.json())]);
      run.bassScore=bassScore;
      if (!response.ok) throw Error('Groove unavailable');
      const buffer = await ctx.decodeAudioData(await response.arrayBuffer());
      if (session!==run) return;
      run.samples=buffer.getChannelData(0);run.right=buffer.numberOfChannels>1?buffer.getChannelData(1):null;run.frame=0;
      if(useHostClock){
        run.buffered=bufferedGroove(port,buffer,fadeInSeconds,e=>failure(mode,run,e));
      }else{
        const node=await port.createNode(ctx);
        if(session!==run){node.disconnect();return;}
        run.node=node;
        const player = run.player = ctx.createBufferSource();
        const volume=run.volume=ctx.createGain();
        volume.gain.value=0;
        player.buffer=buffer;player.loop=true;player.connect(volume).connect(node);
        run.started=ctx.currentTime+.03;
        volume.gain.setValueAtTime(0,run.started);
        volume.gain.linearRampToValueAtTime(1,run.started+fadeInSeconds);
        player.start(run.started);
        await ctx.resume();
      }
      if (session!==run) return;
    }
    run.port.onError(e=>failure(mode,run,e));
    run.live = true; refresh();
  } catch (e) { failure(mode,run,e); }
}

function attackAt(run,key,milliseconds){
  const onsets=run.bassScore[key];
  let i=run[key]??-2;
  if(i>=0&&milliseconds<onsets[i])i=-2;
  while(i+2<onsets.length&&onsets[i+2]<=milliseconds)i+=2;
  run[key]=i;
  return i<0 ? [2,0] : [(milliseconds-onsets[i])*.001,onsets[i+1]/100];
}
function pressureAt(age,strength,release){
  const attack=Math.min(1,age/.032);
  return strength*attack*attack*(3-2*attack)*Math.exp(-Math.max(0,age-.036)/release);
}
function kickStroke(age,strength){
  const ramp=x=>{const t=Math.max(0,Math.min(1,x));return t*t*(3-2*t);};
  const strike=ramp(age/.024)*(1-ramp((age-.047)/.162));
  const rebound=ramp((age-.157)/.080)*(1-ramp((age-.236)/.117));
  return strength*(strike-(.095+.105*strength)*rebound);
}
function grooveTime(run) {
  return run.buffered?.seconds??(run.ctx.currentTime-run.started);
}
function readGroove(run) {
  if (!run?.live || !run.buffered && run.ctx.state !== 'running') return;
  const played = Math.floor(grooveTime(run)*48000/960);
  // Follow the actual audio clock; skip obsolete beats after a suspended frame.
  run.frame = Math.max(run.frame,played-5);
  for (;run.frame<played;run.frame++) {
    const samples = run.samples, start = (run.frame*960)%samples.length;
    const end = Math.min(start+960,samples.length);
    ear.hear(samples.subarray(start,end),controls.E1/100,run.right?.subarray(start,end));
    if (end-start<960) ear.hear(samples.subarray(0,960-end+start),controls.E1/100,run.right?.subarray(0,960-end+start));
    lastPCM = performance.now();
  }
}

function scheduleSave() {
  edited = true; clearTimeout(saveTimer);
  saveTimer = setTimeout(()=>{
    const settings = {...controls,space:fluid.space};
    saveQueue = saveQueue.then(()=>sdk.data.set('knobs',settings)).catch(()=>{});
  },220);
}
function changeGravity() {
  fluid.setSpace(!fluid.space);motion.clear();forceSend=true;
  scheduleSave();refresh();
}
function resetFluid() {
  if(gesture){clearTimeout(gesture.timer);gesture=null;}
  latched=touched=held=padHeld=false;strikeAt=-Infinity;resetAt=performance.now();
  fluid.reset();motion.clear();forcePaint=forceSend=true;refresh();note(fluid.space?'Reset · centre':'Reset · low edge');
}
function key(event) {
  if(inputSource?.hardware(event))return;
  const k = event.control;
  if (event.type==='rotate' && knobs[k]) {
    setParam(k,controls[k]+knobs[k][1]*event.delta);return;
  }
  if (event.type==='up'||event.type==='cancel') {
    down.delete(k); if(k==='K3'){held=false;refresh();} return;
  }
  if(event.type!=='down'||down.has(k))return;
  down.add(k);
  if(k==='E2')cycleViscosity();
  if(k==='K2')changeGravity();
  if(k==='E3')strike();
  if(k==='E4')latchMagnet();
  if(k==='K4')resetFluid();
  if(k==='K1')void toggleAudio('groove');
  if(k==='K3'){held=true;note('Turn E4 to steer the magnet',1500);refresh();}
}

async function readMotion() {
  if (closed) return;
  let interval=55;
  try {
    const sample = await sdk.imu.read();
    if (closed) return;
    const gravity = screenGravity(sample);
    if(sample.state==='valid' && sample.completed_ns!==lastStamp){
      lastStamp=sample.completed_ns;
      if(gravity)fluid.gravity(...gravity);
      const impulse=motion.read(sample);
      if(impulse){
        if(fluid.space){
          fluid.nudge(1.24*impulse.x-.55*impulse.tiltX,1.24*impulse.y-.55*impulse.tiltY,impulse.z,impulse.roll*2);
          fluid.spin=Math.max(-4,Math.min(4,fluid.spin+impulse.roll*1.7));
        }else fluid.nudge(impulse.x,impulse.y,impulse.z,impulse.roll);
      }
    }
    if (sample.state!=='valid') interval=850;
  } catch { interval=1000; }
  if (!closed) timer=setTimeout(readMotion,interval);
}

function attachTouch() {
  function aim(x,y){
    const r=canvas.getBoundingClientRect();
    const dx=x-r.left-.5*r.width,dy=y-r.top-.484*r.height;
    if(Math.hypot(dx,dy)>4)touchPole=Math.atan2(dx,-dy);
  }
  canvas.addEventListener('pointerdown',event=>{
    if(gesture)return;
    gesture={id:event.pointerId,x:event.clientX,y:event.clientY,lastX:event.clientX,lastY:event.clientY,moved:false};
    canvas.setPointerCapture(event.pointerId);
    touchPole=controls.E4*Math.PI/180;aim(event.clientX,event.clientY);
    gesture.timer=setTimeout(()=>{touched=true;glassPlayed=true;refresh();},220);
  });
  canvas.addEventListener('pointermove',event=>{
    if(!gesture || gesture.id!==event.pointerId)return;
    const dx=event.clientX-gesture.x,dy=event.clientY-gesture.y,d=Math.hypot(dx,dy);
    if(touched){aim(event.clientX,event.clientY);gesture.moved=true;forceSend=true;return;}
    if(d<9)return;
    glassPlayed=true;gesture.moved=true;clearTimeout(gesture.timer);
    if(!device){
      if(fluid.space){
        const size=Math.max(1,Math.min(canvas.clientWidth,canvas.clientHeight));
        fluid.nudge((event.clientX-gesture.lastX)*4/size,(event.clientY-gesture.lastY)*4/size);
      }else fluid.gravity(dx/d,dy/d);
    }
    gesture.lastX=event.clientX;gesture.lastY=event.clientY;
  });
  const end=event=>{
    if(gesture?.id!==event.pointerId)return;
    if(event.type==='pointerup'){glassPlayed=true;if(!gesture.moved&&!touched)strike();}
    clearTimeout(gesture.timer);gesture=null;touched=false;refresh();
  };
  for(const event of ['pointerup','pointercancel','lostpointercapture'])canvas.addEventListener(event,end);
  $('#strike').onclick=strike;
  const pad=$('#magnet');
  const release=()=>{if(padHeld){padHeld=false;refresh();}};
  pad.onpointerdown=e=>{pad.setPointerCapture(e.pointerId);padHeld=true;refresh();};
  pad.onkeydown=e=>{if(e.key===' '||e.key==='Enter'){e.preventDefault();padHeld=true;refresh();}};
  pad.onkeyup=e=>{if(e.key===' '||e.key==='Enter')release();};
  pad.onblur=release;
  for(const type of ['pointerup','pointercancel','lostpointercapture'])pad.addEventListener(type,release);
  addEventListener('blur',()=>{down.clear();held=padHeld=touched=false;clearTimeout(gesture?.timer);gesture=null;refresh();});
  $('#viscPreset').onclick=cycleViscosity;$('#gravity').onclick=changeGravity;
  $('#latch').onclick=latchMagnet;$('#reset').onclick=resetFluid;
  $('#silent').onclick=()=>{stopAudio();errorFor=errorText='';refresh();};
  inputSource=bindInputSource(sdk,{toggle:()=>void toggleAudio('input'),refresh,notify:note});
  buttons.groove.onclick=()=>void toggleAudio('groove');
  // In a scaled nested preview Chromium can retarget a tap's compatibility
  // click. Use the actual finger's release position; ordinary clicks and
  // keyboard activation keep their native button behaviour.
  for(const button of document.querySelectorAll('button')){
    let finger;
    button.addEventListener('touchstart',e=>{finger=e.touches.length===1?e.changedTouches[0]:null;},{passive:true});
    button.addEventListener('touchcancel',()=>{finger=null;});
    button.addEventListener('touchend',e=>{
      e.preventDefault();
      const end=Array.from(e.changedTouches).find(t=>t.identifier===finger?.identifier);
      if(end && button!==pad && Math.hypot(end.clientX-finger.clientX,end.clientY-finger.clientY)<12 &&
        button.contains(document.elementFromPoint(end.clientX,end.clientY)))button.click();
      finger=null;
    },{passive:false});
  }

}

function pack(pose) {
  return {...(pose.slosh?.some(v=>Math.abs(v)>.001)?{slosh:pose.slosh.map(round)}:{}),...(pose.gather<1?{gather:round(pose.gather)}:{}),tap:round(pose.tap||0),viscosity:round(pose.viscosity??.5),intentTime:round(pose.intentTime??pose.life),landing:(pose.landing||[]).map(round),jet:(pose.jet||[]).map(round),release:round(pose.release||0),slope:round(pose.slope??1),dance:(pose.dance||[]).map(round),space:pose.space===true,life:round(pose.life||0),manual:round(pose.manual||0),guide:round(pose.guide||0),poles:round(pose.poles||0),low:round(pose.low||0),air:round(pose.air||0),...(pose.points?{bud:(pose.bud||[]).map(round),flight:(pose.flight||[]).map(round),strain:(pose.strain||[]).map(round),contact:(pose.contact||[]).map(round),points:pose.points.map(p=>p.map(round)),impact:round(pose.impact)}:{}),angle:round(pose.angle),field:round(pose.field),spikes:round(pose.spikes),crown:pose.crown??1,
    lobes:pose.lobes.map(lobe=>lobe.map(round))};
}
function frame(now) {
  if (closed) return;
  raf=requestAnimationFrame(frame);
  if (now-lastPaint<1000/32 && !forcePaint) return;
  let pose;
  if (output) {
    if(!forcePaint)return;
    pose=remotePose || fluid.pose();
  } else {
    const groove=session?.samples?session:fadingGroove?.run;
    readGroove(groove);signal(now);
    const fresh=(groove?.buffered?.gain??groove?.volume?.gain.value??1)*Math.exp(-Math.max(0,now-lastPCM-85)/100);
    const response=Math.min(1,Math.max(0,(now-resetAt-270)/420));
    const hit=response*Math.max(ear.hit*fresh,Math.min(1,Math.exp(-(now-strikeAt-68)/245)));
    const sustain=response*Math.max(ear.hold*fresh,pulling()?1:0);
    let score=null;
    if(groove?.live){
      const secs=Math.max(0,grooveTime(groove))%(groove.samples.length/48000);
      const map=groove.bassScore,frame=2*Math.min(map.notes.length/2-1,Math.floor(secs/map.frameSeconds));
      const [lo,hi]=map.range,ms=secs*1000;
      const [age,force]=attackAt(groove,'attacks',ms);
      const [kickAge,kickStrength]=attackAt(groove,'lowHits',ms);
      const [snareAge,snareStrength]=attackAt(groove,'backbeats',ms);
      const gain=controls.E1/100;
      const sensitivity=gain<=1?gain:1+.46*(1-Math.exp(1-gain));
      score={beat:secs*map.bpm/60,age,force:force*sensitivity,kickBeat:(ms/1000-kickAge)*map.bpm/60,
        kick:kickStroke(kickAge,kickStrength)*sensitivity,edge:pressureAt(kickAge,kickStrength,.042)*sensitivity,
        snare:pressureAt(snareAge,snareStrength,.078)*sensitivity,note:Math.max(-1,Math.min(1,2*(map.notes[frame]-lo)/Math.max(1,hi-lo)-1)),voiced:map.notes[frame+1]/100};
    }
    let dt=Math.min(.12,(now-lastTime)/1000);
    while(dt>.00001) {
      const step=Math.min(fluid.space?.009:.016,dt);
      fluid.step(step,hit,sustain,controls.E2/100,touched?touchPole:controls.E4*Math.PI/180,ear.color,pulling(),ear,response*fresh,score);
      dt-=step;
    }
    pose=fluid.pose();
    pose.gather=Math.min(1,(now-resetAt)/820);
    pose.tap=response*Math.exp(-Math.max(0,now-strikeAt)/145);
    pose.crown=controls.E3/100;pose.guide=Math.max(pose.manual,Math.max(0,1-(now-angleAt)/1600));
  }
  lastTime=lastPaint=now;
  const snapshot=pack(pose), stamp=JSON.stringify(snapshot);
  const publishEvery=1000/30;
  if(!output && (forceSend||showOutput&&now-lastSend>=publishEvery-.65) && (forceSend||lastRemote!==stamp)){
    sdk.output.publish(snapshot);lastRemote=stamp;
    lastSend=forceSend||now-lastSend>2*publishEvery?now:lastSend+publishEvery;forceSend=false;
  }
  if(forcePaint||stamp!==painted) {chamber.draw(snapshot);painted=stamp;forcePaint=false;}
}
let painted='';
new ResizeObserver(()=>{forcePaint=true;}).observe(canvas);
if (output) {
  sdk.output.onMessage(({kind,data})=>{
    if(kind==='state' && data?.lobes?.length===fluid.lobes.length){remotePose=data;forcePaint=true;}
  });
} else {
  sdk.output.onPresence(({active})=>{showOutput=active===true;forceSend=showOutput;});
}
await sdk.ready(); ready=true;
chamber.draw(remotePose||fluid.pose());
if(!output) {
  await sdk.monitor.toast(false);
  buildSliders();$('header').hidden=$('#pressRow').hidden=false;
  $('#panelToggle').onclick=()=>{
    const panel=$('#controlPanel');panel.hidden=!panel.hidden;
    $('#panelToggle').setAttribute('aria-expanded',String(!panel.hidden));forcePaint=true;refresh();
  };
  attachTouch();sdk.controls.onEvent(key);refresh();forceSend=true;
  void sdk.data.get('knobs').then(({value})=>{
    if(edited||!value)return;
    if(value.space===true){fluid.setSpace(true);fluid.reset();forceSend=true;}
    for(const [k,[,step,lo,hi]] of Object.entries(knobs)){
      if(Number.isFinite(value[k]))controls[k]=Math.max(lo,Math.min(hi,Math.round(value[k]/step)*step));
    }
    refresh();
  }).catch(()=>{});
  if(device)void readMotion();
}
raf=requestAnimationFrame(frame);
addEventListener('pagehide',()=>{
  closed=true;clearTimeout(timer);clearTimeout(gesture?.timer);clearTimeout(saveTimer);
  cancelAnimationFrame(raf);chamber.close?.();stopAudio(false);
  if(device&&!output)void sdk.imu.close().catch(()=>{});
});

