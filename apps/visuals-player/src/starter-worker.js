/* Visuals Player starter audio worker, started only for works that declare the Vibing Art starter audio profile. It runs
   VrchStarterAudio.Analyzer over a built-in track's decoded mono sound and returns each analysis hop as 10 bytes:
   amplitude, eight bands and the beat. It starts from a blob that also holds vrch_pages_starter_audio.js (see music.js). */
(() => {
  'use strict';
  const {Analyzer} = self.VrchStarterAudio, HOP = 512, SIZE = 10;
  const jobs = new Map();
  const byte = value => Math.max(0, Math.min(255, Math.round(value * 255)));
  self.onmessage = ({data}) => {
    if (data?.type === 'drop') { jobs.delete(data.job); return; }
    if (data?.type !== 'starter') return;
    let job = jobs.get(data.job);
    if (!job) {
      if (data.start !== 0) return;
      jobs.set(data.job, job = {analyzer: new Analyzer(data.rate), samples: 0, hops: 0});
    }
    const mono = new Float32Array(data.mono), out = new Uint8Array((Math.floor((job.samples % HOP + mono.length) / HOP)) * SIZE);
    const first = job.hops;
    // Push up to each hop boundary so every completed analysis is kept, as a live reader would see it then.
    for (let at = 0; at < mono.length;) {
      const end = Math.min(mono.length, at + HOP - job.samples % HOP);
      job.analyzer.push(mono, at, end);
      job.samples += end - at; at = end;
      if (job.samples % HOP === 0) {
        const frame = job.analyzer.snapshot(), base = (job.hops - first) * SIZE;
        for (let i = 0; i < SIZE; i++) out[base + i] = byte(frame[i]);
        job.hops++;
      }
    }
    if (data.last) jobs.delete(data.job);
    self.postMessage({type: 'starter', job: data.job, first, last: data.last, frames: out.buffer}, [out.buffer]);
  };
  self.postMessage({type: 'ready'});
})();
