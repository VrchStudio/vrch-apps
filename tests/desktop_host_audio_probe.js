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
// Inject only the camera peripheral at the SDK input boundary. Safari CI has
// no physical camera. The App still opens and plays its actual host instrument.
function cameraFixture() {
  const bridge=window.__vrchAppBootstrap.port;
  const forward=bridge.postMessage.bind(bridge);
  const canvas=document.createElement('canvas');
  canvas.width=320;canvas.height=240;
  const ctx=canvas.getContext('2d');
  bridge.postMessage=(request,...rest)=>{
    if(request.method!=='camera.open' && request.method!=='camera.close')return forward(request,...rest);
    const {id,generation}=request;
    let result={};
    if(request.method==='camera.open'){
      const ports=new MessageChannel(),camera=ports.port1;
      result={id:'fixture-camera',generation,port:camera,width:320,height:240,frameRate:15};
      let sequence=0,busy=false;
      const timer=setInterval(async()=>{
        if(busy)return;
        busy=true;
        try{
          ctx.fillStyle=++sequence%2?'#777':'#888';ctx.fillRect(0,0,320,240);
          const frame=await createImageBitmap(canvas);
          camera.dispatchEvent(new MessageEvent('message',{data:{type:'frame',generation,sequence,frame}}));
        }finally{busy=false;}
      },66);
      ports.port2.onmessage=({data})=>{if(data.type==='close'){clearInterval(timer);ports.port2.close();}};
      addEventListener('pagehide',()=>clearInterval(timer),{once:true});
    }
    queueMicrotask(()=>bridge.dispatchEvent(new MessageEvent('message',{data:{type:'sdk_result',id,generation,result}})));
  };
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
