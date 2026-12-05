// Loaded by WebDriver into the Playground before the App receives sound permission.
// The tap is a parallel sink. The original output still goes to the selected device.
function monitorOutput(expectedMode) {
  const Native = AudioWorkletNode;
  const report = window.desktopAudio = {mode: null};
  function installProbe() {
    class Probe extends AudioWorkletProcessor {
    constructor() { super(); this.frames=0; this.quiet=0; this.longest=0; this.peak=0; }
    process(inputs) {
      if(this.done)return false;
      const [channels] = inputs;
      if (!channels?.length && !this.frames) return true;
      const size=channels?.[0]?.length || 128;
      let peak=0;
      for(const channel of channels || []) for(const sample of channel) peak=Math.max(peak,Math.abs(sample));
      if(!this.frames && peak<.0001)return true;
      this.frames+=size;this.peak=Math.max(this.peak,peak);
      this.quiet=peak<1e-7?this.quiet+size:0;this.longest=Math.max(this.longest,this.quiet);
      if(this.frames>=sampleRate*12){
        this.done=true;
        this.port.postMessage({seconds:this.frames/sampleRate,peak:this.peak,longestSilenceMs:this.longest*1000/sampleRate});
        return false;
      }
      return true;
    }
  }
    registerProcessor('desktop-output-probe',Probe);
  }
  window.AudioWorkletNode=class extends Native {
    constructor(ctx,name,options){
      super(ctx,name,options);
      if(options?.processorOptions?.mode!==expectedMode)return;
      report.mode=expectedMode;
      const code='('+installProbe.toString()+')()';
      const url=URL.createObjectURL(new Blob([code],{type:'text/javascript'}));
      ctx.audioWorklet.addModule(url).then(()=>{
        const tap=new Native(ctx,'desktop-output-probe',{numberOfInputs:1,numberOfOutputs:0});
        tap.port.onmessage=e=>Object.assign(report,e.data);this.connect(tap);
      }).catch(e=>report.error=String(e)).finally(()=>URL.revokeObjectURL(url));
    }
  };
}
function cameraFixture() {
  const devices=navigator.mediaDevices,original=devices.getUserMedia.bind(devices);
  const log=window.testCameraLog=[];
  const list=devices.enumerateDevices.bind(devices);
  Object.defineProperty(devices,'enumerateDevices',{configurable:true,value:async()=>[
    ...await list(),{kind:'videoinput',deviceId:'fixture-camera',label:'Gesture fixture',groupId:'fixture'}]});
  const canvases=new WeakMap();
  // Desktop Safari may suspend autoplay for a canvas stream without a physical
  // capture grant. Deliver the fixture's actual bitmaps as an input track.
  if(!window.MediaStreamTrackProcessor)window.MediaStreamTrackProcessor=class {
    constructor({track}){
      const canvas=canvases.get(track);
      if(!canvas)throw Error('Expected the fixture camera track');
      this.readable=new ReadableStream({async pull(controller){
        await new Promise(resolve=>setTimeout(resolve,66));
        controller.enqueue(await createImageBitmap(canvas));
      }});
    }
  };
  Object.defineProperty(devices,'getUserMedia',{configurable:true,value:async constraints=>{
    if(!constraints.video)return original(constraints);
    log.push('requested');
    const c=document.createElement('canvas');c.width=320;c.height=240;
    const ctx=c.getContext('2d');let frame=0;
    const timer=setInterval(()=>{ctx.fillStyle=++frame%2?'#777':'#888';ctx.fillRect(0,0,320,240);},66);
    ctx.fillRect(0,0,320,240);
    addEventListener('pagehide',()=>clearInterval(timer),{once:true});
    try{const stream=c.captureStream(15);const track=stream.getVideoTracks()[0];canvases.set(track,c);log.push(track.readyState);return stream;}
    catch(error){log.push(String(error));throw error;}
  }});
}
function holdGesture() {
  // A reproducible detector result, upstream of the packaged note gate, voice mapping and host synth.
  const notes=window.testNoteHistory=[];
  const note=document.getElementById('note');
  new MutationObserver(()=>notes.push([Math.round(performance.now()),note.textContent])).observe(note,{childList:true});
  const fingers=[[0,0,0],[-.2,.2,0],[-.4,.4,0],[-.6,.6,0],[-.8,.8,0]];
  for(const x of [-.37,-.12,.12,.37])for(const y of [.45,.7,.95,1.2])fingers.push([x,y,0]);
  const fist=fingers.map((p,i)=>[0,5,17].includes(i)?p:[0,.4,0]);
  const hands=['Left','Right'].map((handedness,i)=>({handedness,confidence:1,world_landmarks:i?fingers:fist,
    landmarks:fingers.map(([x,y,z])=>[(i?.7:.3)+x*.2,.45+y*.2,z])}));
  function detector(hands) {
    self.onmessage=({data:m})=>{
      if(m.type==='init' && m.kind==='hand'){
        self.postMessage({type:'ready'});
        let frameId=0;
        setInterval(()=>self.postMessage({type:'result',generation:m.generation,sourceRevision:0,
          captureEpoch:performance.timeOrigin+performance.now(),durationMs:0,frameId:++frameId,
          sourceWidth:320,sourceHeight:240,tracks:hands}),50);
      }else if(m.type==='frame')m.bitmap?.close?.();
    };
  }
  const Original=Worker;
  window.Worker=function(url,...options){
    if(!String(url).startsWith('blob:'))return new Original(url,...options);
    const src='('+detector.toString()+')('+JSON.stringify(hands)+')';
    const fixture=URL.createObjectURL(new Blob([src],{type:'text/javascript'}));
    const worker=new Original(fixture,...options);
    worker.addEventListener('message',event=>{
      if(event.data.type==='result')event.data.capturedAtMs=event.data.captureEpoch-performance.timeOrigin;
    });
    return worker;
  };
}
