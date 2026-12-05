(function(source){
if(window.graphReadings)return;
window.graphReadings=[];
const proto=Object.getPrototypeOf(new OfflineAudioContext(1,128,48000).audioWorklet);
const add=proto.addModule;
proto.addModule=async function(url,...args){
  if(!String(url).includes('apps-audio-worklet-v1.js'))return add.call(this,url,...args);
  const response=await fetch(url);if(!response.ok)throw Error('SDK audio worklet '+response.status);
  const code=await response.text();
  return add.call(this,'data:text/javascript;charset=utf-8,'+encodeURIComponent(code+'\n'+source),...args);
};
const Native=AudioWorkletNode;
window.AudioWorkletNode=class extends Native{
  constructor(ctx,name,options){
    super(ctx,name,options);
    if(options?.processorOptions?.mode!=='local-output')return;
    const session={frames:0};window.graphContext=ctx;window.graphReadings.push(session);
    this.port.addEventListener('message',({data})=>{
       if(data?.type==='graph-state')session.debug=data;
       if(data?.type==='mobile-audio-check')Object.assign(session,data);
    });this.port.start();
  }
};
})("\nconst render = VrchAppsPCM.prototype.process;\nVrchAppsPCM.prototype.process = function(inputs, outputs) {\n  if (!['playback','synth','media','local-output'].includes(this.mode) || this.closed || this.audioCheck?.done) return render.call(this, inputs, outputs);\n  const queued = this.mode==='playback' ? this.queue.reduce((n, block) => n + block.samples.length / this.channels, 0) - this.offset : 0;\n  const active = render.call(this, inputs, outputs);\n  const out = outputs[0];\n  if (!out?.length) return active;\n  const state = this.audioCheck ||= {frames:0, missing:0, gaps:0, longest:0, streak:0, peak:0, lastSound:0};\n  let peak = 0;\n  for (const channel of out) for (const v of channel) peak = Math.max(peak, Math.abs(v));\n  if(this.mode==='local-output' && currentFrame%8192===0)this.port.postMessage({type:'graph-state',gain:this.routeGain,quantum:currentFrame,peak,input:inputs[0]?.length});if (!state.frames && peak < .0001) return active;\n  const size = out[0].length;\n  // A file supplies rendered input. An instrument supplies samples directly\n  // and may intentionally rest. The scenario checks the expected audible note.\n  let ready=size;\n  if(this.mode==='playback')ready=queued;\n  else if(this.mode==='media'||this.mode==='local-output')ready=inputs[0]?.[0]?.length||0;\n  else if(this.voice?.target>0 && this.voice.level>0 && this.voice.sustain>0 &&\n          this.voice.partials.some(value=>value!==0) && peak===0)ready=0;\n  const missing = Math.max(0, size - ready);\n  if (missing) {\n    if (!state.streak || ready > 0) { state.gaps++; state.streak = 0; }\n    state.streak += missing; state.longest = Math.max(state.longest, state.streak);\n  } else state.streak = 0;\n  state.frames += size; state.missing += missing;\n  state.peak = Math.max(state.peak, peak);\n  if (peak >= .0001) state.lastSound = state.frames;\n  if (state.frames >= 12 * sampleRate) state.done = true;\n  if (state.done || state.frames % 8192 < size) this.port.postMessage({type:'mobile-audio-check', ...state, mode:this.mode, rate:sampleRate});\n  return active;\n};");
