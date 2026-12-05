// Attach a passive counter to the real host playback worklet. Count absent
// frames, including partial quanta; valid zero-valued PCM is a musical rest.
const meterSource = `
const render = VrchAppsPCM.prototype.process;
VrchAppsPCM.prototype.process = function(inputs, outputs) {
  if (!['playback','synth','media'].includes(this.mode) || this.closed || this.audioCheck?.done) return render.call(this, inputs, outputs);
  if (!this.waitForListen) {
    this.waitForListen=true;
    this.port.addEventListener('message', e=>{if(e.data?.type==='listen-arm')this.listenEnabled=true;});
    this.port.start(); this.port.postMessage({type:'listen-ready'});
  }
  if (!this.listenEnabled) return render.call(this,inputs,outputs);
  const ready = this.queue.reduce((n, block) => n + block.samples.length / this.channels, 0) - this.offset;
  const active = render.call(this, inputs, outputs);
  const out = outputs[0];
  if (!out?.length) return active;
  if (!this.listenChannels) {
    this.listenChannels=out.map(()=>new Float32Array(WINDOW_SECONDS * sampleRate + 2048));
    this.listenGaps=[];
  }
  const state = this.audioCheck ||= {frames:0, missing:0, gaps:0, longest:0, streak:0, peak:0, lastSound:0};
  let peak = 0;
  for (const channel of out) for (const v of channel) peak = Math.max(peak, Math.abs(v));
  if (!state.frames && peak < .0001) return active;
  const size = out[0].length, missing = this.mode==='playback'?Math.max(0,size-ready):(peak===0?size:0);
  if (missing) {
    if (!state.streak || ready > 0) { state.gaps++; state.streak = 0; }
    state.streak += missing; state.longest = Math.max(state.longest, state.streak);
  } else state.streak = 0;
  for (let ch=0;ch<out.length;ch++) this.listenChannels[ch].set(out[ch],state.frames);
  if (missing) {
    const start=state.frames+size-missing, end=state.frames+size, last=this.listenGaps[this.listenGaps.length-1];
    if (last && last[1]===start) last[1]=end;
    else this.listenGaps.push([start,end]);
  }
  state.frames += size; state.missing += missing;
  state.peak = Math.max(state.peak, peak);
  if (peak >= .0001) state.lastSound = state.frames;
  if (state.frames >= WINDOW_SECONDS * sampleRate) state.done = true;
  if (state.done) this.port.postMessage({type:'listen-output',channels:this.listenChannels,frames:state.frames,gaps:this.listenGaps},this.listenChannels.map(c=>c.buffer));
  if (state.done || state.frames % 8192 < size) this.port.postMessage({type:'mobile-audio-check', ...state, rate:sampleRate});
  return active;
};`;

async function installMeter(context, seconds=12) {
  if(!Number.isInteger(seconds)||seconds<1)throw Error('Invalid measurement duration');
  await context.route(/\/vrch_apps_audio_worklet_v1\.js(?:\?|$)/, async route => {
    const response = await route.fetch();
    if (!response.ok()) throw Error('Cannot load the Playground audio worklet: '+response.status());
    await route.fulfill({response, body:(await response.text())+'\n'+meterSource.replaceAll('WINDOW_SECONDS',String(seconds))});
  });
  await context.addInitScript(() => {
    if (window !== top) return;
    localStorage.setItem('vrch-playground-first-run','seen');
    window.audioCheckSessions = [];
    const ports=[];
    let armed=false;
    window.armAudioRecording=()=>{armed=true;for(const p of ports)p.postMessage({type:'listen-arm'});};
    const Native = window.AudioWorkletNode;
    window.AudioWorkletNode = class extends Native {
      constructor(ctx,name,options) {
        super(ctx,name,options);
        if (!['playback','synth','media'].includes(options?.processorOptions?.mode)) return;
        const session = {frames:0};
        window.audioCheckSessions.push(session);
        this.port.addEventListener('message', ({data}) => {
          if (data?.type === 'listen-ready') { ports.push(this.port); if(armed)this.port.postMessage({type:'listen-arm'}); }
          if (data?.type === 'listen-output') window.listenOutput=data;
          if (data?.type === 'mobile-audio-check') Object.assign(session,data);
        });
        this.port.start();
      }
    };
  });
}
module.exports = {installMeter};
