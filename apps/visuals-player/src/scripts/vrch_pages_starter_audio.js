// Vibing Art's version-one audio features for visuals that request them.
(function (root) {
  'use strict';
  const fftSize = 1024, hop = 512, rmsSize = 2048;
  const limits = [1, 3, 7, 14, 47, 93, 140, 280, 466];
  const signal = 'audio.vibingart.v1.features';
  let fftTables;

  function tables() {
    if (fftTables) return fftTables;
    const window = new Float64Array(fftSize), reverse = new Uint16Array(fftSize);
    const cos = new Float64Array(fftSize / 2), sin = new Float64Array(fftSize / 2);
    for (let i = 0; i < fftSize; i++) {
      const angle = Math.PI * 2 * i / fftSize;
      window[i] = .8165 * (1 - Math.cos(angle));
      reverse[i] = (reverse[i >> 1] >> 1) | ((i & 1) << 9);
      if (i < cos.length) { cos[i] = Math.cos(angle); sin[i] = -Math.sin(angle); }
    }
    fftTables = {window, reverse, cos, sin};
    return fftTables;
  }

  class Analyzer {
    constructor(rate) {
      this.rate = rate;
      this.ring = new Float32Array(rmsSize);
      this.re = new Float64Array(fftSize);
      this.im = new Float64Array(fftSize);
      this.raw = new Float64Array(9);
      this.peaks = new Float64Array(9).fill(.005);
      this.floors = new Float64Array(9);
      this.levels = new Float64Array(9);
      this.history = new Float64Array(20);
      this.frames = this.count = 0;
      this.lastBeat = -Infinity;
      this.beat = false;
    }
    // Append successive mono samples; FFT alignment is independent of the display clock.
    push(samples, start = 0, end = samples.length) {
      for (let i = start; i < end; i++) {
        this.ring[this.count++ & (rmsSize - 1)] = samples[i];
        if (!(this.count % hop)) this.analyze();
      }
    }
    analyze() {
      const {re, im, ring, raw} = this;
      const {window, reverse, cos, sin} = tables();
      const read = i => ring[(this.count - fftSize + i) & (rmsSize - 1)];
      let mean = 0, squares = 0;
      for (let i = 0; i < fftSize; i++) mean += read(i);
      for (let i = 0; i < rmsSize; i++) squares += ring[i] * ring[i];
      mean /= fftSize;
      raw[0] = 5 * Math.sqrt(squares / rmsSize);
      for (let i = 0; i < fftSize; i++) { re[reverse[i]] = (read(i) - mean) * window[i]; im[reverse[i]] = 0; }
      for (let width = 2; width <= fftSize; width *= 2) {
        const half = width / 2, step = fftSize / width;
        for (let i = 0; i < fftSize; i += width) for (let j = 0; j < half; j++) {
          const a = i + j, b = a + half, k = step * j;
          const x = cos[k] * re[b] - sin[k] * im[b], y = sin[k] * re[b] + cos[k] * im[b];
          re[b] = re[a] - x; im[b] = im[a] - y; re[a] += x; im[a] += y;
        }
      }
      for (let band = 0; band < 8; band++) {
        let sum = 0;
        for (let i = limits[band]; i < limits[band+1]; i++) sum += re[i]*re[i] + im[i]*im[i];
        raw[band+1] = 8*Math.sqrt(sum*2/(fftSize*(limits[band+1]-limits[band])));
      }
      this.frames++;
      let maxPeak = 0;
      for (let i = 0; i < 9; i++) {
        const x = raw[i];
        const p = this.peaks[i] = x > this.peaks[i] ? x : Math.max(.005, this.peaks[i]*.99984);
        const f = this.floors[i];
        if (x < f) this.floors[i] = x;
        else if ((x-f)/Math.max(.001,p-f) < .3) this.floors[i] = Math.min(p*.5,f*.99992+x*.00008);
        maxPeak = Math.max(maxPeak,p);
      }
      for (let i = 0; i < 9; i++) {
        const span = this.peaks[i]-this.floors[i];
        const n = span >= .05 && maxPeak >= .05 && this.frames >= 94 ? Math.min(1,Math.max(0,(raw[i]-this.floors[i])/span)) : 0;
        const level = this.levels[i], target = Math.max(0,(n-.08)/.92);
        this.levels[i] += (target-level)*(i ? (target>level ? .90 : .55) : (target>level ? .65 : .16));
      }
      const amplitude = this.levels[0], now = this.count/this.rate;
      this.history[(this.frames-1)%this.history.length] = amplitude;
      const average = this.history.reduce((sum,x)=>sum+x,0)/Math.min(this.frames,this.history.length);
      this.beat = amplitude > 1.4*average && this.peaks[0]-this.floors[0] >= .05 && now-this.lastBeat >= .11;
      if (this.beat) this.lastBeat = now;
    }
    snapshot() { return [...this.levels,Number(this.beat)]; }
  }

  // Read the trailing PCM only when a consumer asks for this profile. Multiple
  // scenes sampling the same audio graph share the clock, analysis, and history.
  const sources = new WeakMap();
  function liveFrame(node) {
    const rate = node.context.sampleRate, end = Math.round(node.context.currentTime * rate);
    let state = sources.get(node);
    if (!state) {
      const tap = node.context.createAnalyser();
      tap.fftSize = 8192;
      node.connect(tap);
      state = {tap, data:new Float32Array(tap.fftSize), analyzer:new Analyzer(rate), end};
      sources.set(node,state);
    }
    let size = end - state.end;
    if (size < 0 || size > state.data.length) { state.analyzer = new Analyzer(rate); size = 0; }
    if (size > 0) {
      state.tap.getFloatTimeDomainData(state.data);
      state.analyzer.push(state.data,state.data.length-size);
    }
    state.end = end;
    return state.analyzer.snapshot();
  }

  function attach(sample,node) {
    if (node) Object.defineProperty(sample,'readStarterAudio',{configurable:true,value:()=>liveFrame(node)});
    return sample;
  }
  // An absent texture samples as zero on existing renderers. The valid flag
  // distinguishes fallback from a ready profile producing silence.
  function createView(effect, THREE) {
    if (!effect.definition.signals.some(s => s.type === 'texture' && s.id === signal)) return null;
    const pixels=new Float32Array(12);
    const texture=new THREE.DataTexture(pixels,3,1,THREE.RGBAFormat,THREE.FloatType);
    texture.magFilter=texture.minFilter=THREE.NearestFilter;
    texture.generateMipmaps=false;
    let lastDraw=-Infinity, energy=0, tick=0;
    function reset() { lastDraw=-Infinity; energy=0; tick=0; pixels.fill(0); texture.needsUpdate=true; }
    function update(now, audio) {
      const features=audio?.starter_v1 ?? audio?.readStarterAudio?.();
      if (!features || features.length !== 10) {
        if (pixels[11]) { reset(); effect.setSignalTexture(signal,texture); }
        return;
      }
      // A serializable source frame can follow the work to its independent output.
      if (!audio.starter_v1) audio.starter_v1=features;
      if (Array.isArray(audio.starter_v1_draw) && audio.starter_v1_draw.length === 2 && audio.starter_v1_draw.every(Number.isFinite)) {
        [tick,energy]=audio.starter_v1_draw;
      } else if (now < lastDraw || now-lastDraw >= 1/60-.001) {
        tick=features[9] ? 1 : 0;
        energy=.97*energy+.3*tick;
        lastDraw=now;
      }
      const master=effect.instance.modulation_master.audio;
      const strength=master.enabled ? Number(master.strength ?? master.gain ?? 1) : 0;
      const gain=master.band_gains || {low:1,mid:1,high:1};
      for (let i=0; i<8; i++) pixels[i]=features[i+1]*strength*(i<2?gain.low:i<5?gain.mid:gain.high);
      pixels[8]=features[0]*strength; pixels[9]=tick*strength;
      pixels[10]=energy*strength; pixels[11]=1;
      effect.setSignalTexture(signal,texture);
      audio.onStarterDraw?.(tick,energy);
    }
    return {update,reset};
  }
  const api = {Analyzer,signal,attach,liveFrame,createView};
  root.VrchStarterAudio=api;
  if (typeof module==='object' && module.exports) module.exports=api;
})(globalThis);
