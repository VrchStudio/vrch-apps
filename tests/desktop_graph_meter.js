(function(source){
    
    const proto=Object.getPrototypeOf(new OfflineAudioContext(1,128,48000).audioWorklet);
    const add=proto.addModule;
    proto.addModule=async function(url,...args){
      if(!String(url).includes('/vrch_apps_audio_worklet_v1.js'))return add.call(this,url,...args);
      const response=await fetch(url);
      if(!response.ok)throw Error('Host worklet '+response.status);
      const blob=URL.createObjectURL(new Blob([await response.text(),'\n',source],{type:'text/javascript'}));
      try{return await add.call(this,blob,...args);}finally{URL.revokeObjectURL(blob);}
    };
    localStorage.setItem('vrch-playground-first-run','seen');
    window.audioCheckSessions = [];
    const Native = window.AudioWorkletNode;
    window.AudioWorkletNode = class extends Native {
      constructor(ctx,name,options) {
        super(ctx,name,options);
        if (!['playback','synth','media'].includes(options?.processorOptions?.mode)) return;
        const session = {frames:0};
        window.audioCheckSessions.push(session);
        this.port.addEventListener('message', ({data}) => {
          if (data?.type === 'mobile-audio-check') Object.assign(session,data);
        });
        this.port.start();
      }
    };
})("\nconst render = VrchAppsPCM.prototype.process;\nVrchAppsPCM.prototype.process = function(inputs, outputs) {\n  if (!['playback','synth','media'].includes(this.mode) || this.closed || this.audioCheck?.done) return render.call(this, inputs, outputs);\n  const queued = this.mode==='playback' ? this.queue.reduce((n, block) => n + block.samples.length / this.channels, 0) - this.offset : 0;\n  const active = render.call(this, inputs, outputs);\n  const out = outputs[0];\n  if (!out?.length) return active;\n  const state = this.audioCheck ||= {frames:0, missing:0, gaps:0, longest:0, streak:0, peak:0, lastSound:0};\n  let peak = 0;\n  for (const channel of out) for (const v of channel) peak = Math.max(peak, Math.abs(v));\n  if (!state.frames && peak < .0001) return active;\n  const size = out[0].length;\n  // A file supplies rendered input. An instrument supplies samples directly\n  // and may intentionally rest. The scenario checks the expected audible note.\n  let ready=size;\n  if(this.mode==='playback')ready=queued;\n  else if(this.mode==='media')ready=inputs[0]?.[0]?.length||0;\n  else if(this.voice?.target>0 && this.voice.level>0 && this.voice.sustain>0 &&\n          this.voice.partials.some(value=>value!==0) && peak===0)ready=0;\n  const missing = Math.max(0, size - ready);\n  if (missing) {\n    if (!state.streak || ready > 0) { state.gaps++; state.streak = 0; }\n    state.streak += missing; state.longest = Math.max(state.longest, state.streak);\n  } else state.streak = 0;\n  state.frames += size; state.missing += missing;\n  state.peak = Math.max(state.peak, peak);\n  if (peak >= .0001) state.lastSound = state.frames;\n  if (state.frames >= 12 * sampleRate) state.done = true;\n  if (state.done || state.frames % 8192 < size) this.port.postMessage({type:'mobile-audio-check', ...state, rate:sampleRate});\n  return active;\n};");
