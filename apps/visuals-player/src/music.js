/* Visuals Player sound. Three sources: the built-in tracks, the host audio input (microphone or line in, as chosen
   in the host's Device audio settings) and Silent. The tracks are music by independent artists under free licenses
   (music/index.json, licenses/SOURCES.txt). Music starts sounding as soon as the App opens; where the browser waits for
   a first interaction, and while Silent, a clock plays the tracks without output for the picture to follow. Audio
   features always come from the sound itself through the shared VrchImageAudio.computeSceneSignalSample, as in Live
   Console: a worker reads them from each track's decoded sound, and from Mic / Line in as it plays. */
(() => {
  'use strict';
  const {SR, FFT, MIN_DB, MAX_DB, Spectrum, SongFeatures} = VisualsSpectrum;
  const HOST_LATENCY_S = 0.03, RETRY_MS = 3000, KEEP_TRACKS = 2, READ_MS = 12;
  // Sound never starts or stops abruptly: muting, unmuting, starting and leaving Music fade the level.
  const FADE_S = 0.6, START_FADE_S = 0.5, STOP_FADE_S = 0.4;
  // The features of a track are read in a worker from its decoded sound, mixed to mono, a second first and then 4 s at a time.
  const WORKER_FILES = ['scripts/vrch_pages_image_audio_reactivity.js', 'spectrum.js', 'features-worker.js'], CHUNK_S = 4;
  // A work with the Vibing Art starter audio profile reads its own analysis of each track in a separate worker, started
  // only for such a work: one 10-byte frame per 512-sample hop, about 0.9 KB per second of track.
  const STARTER_FILES = ['scripts/vrch_pages_starter_audio.js', 'starter-worker.js'], HOP = 512, STARTER_SIZE = 10;
  const stale = () => Object.assign(Error('stale'), {code: 'stale'});
  const loudness = features => Number(features?.v2_raw_energy ?? features?.rms) || 0;
  // A moment of silence (a 10 ms WAV) that a tap plays on the audio element being opened, before its track has arrived.
  let silence = '';
  function silentUrl() {
    if (silence) return silence;
    const samples = 480, bytes = new DataView(new ArrayBuffer(44 + samples * 2)), text = (at, value) => [...value].forEach((c, i) => bytes.setUint8(at + i, c.charCodeAt(0)));
    text(0, 'RIFF'); bytes.setUint32(4, 36 + samples * 2, true); text(8, 'WAVEfmt '); bytes.setUint32(16, 16, true); bytes.setUint16(20, 1, true); bytes.setUint16(22, 1, true);
    bytes.setUint32(24, SR, true); bytes.setUint32(28, SR * 2, true); bytes.setUint16(32, 2, true); bytes.setUint16(34, 16, true); text(36, 'data'); bytes.setUint32(40, samples * 2, true);
    return silence = URL.createObjectURL(new Blob([bytes.buffer], {type: 'audio/wav'}));
  }

  // A classic Worker made from this package's own scripts: an opaque frame cannot start one from a package URL. The blob
  // URL is released once the worker has reported that it is running.
  async function featureWorker(files = WORKER_FILES) {
    const texts = await Promise.all(files.map(file => fetch(file).then(response => {
      if (!response.ok) throw Error(file + ' HTTP ' + response.status);
      return response.text();
    })));
    const url = URL.createObjectURL(new Blob(['self.window = self;', ...texts].map(text => text + '\n;\n'), {type: 'text/javascript'}));
    try { return {worker: new Worker(url), url}; } catch (error) { URL.revokeObjectURL(url); throw error; }
  }

  // A track's starter frames: at each point of the track, the latest completed analysis hop, as a live reader sees it.
  class StarterTrack {
    constructor(length) { this.hops = Math.max(0, Math.floor(length / HOP)); this.bytes = new Uint8Array(this.hops * STARTER_SIZE); this.ready = 0; }
    add(first, bytes) {
      const count = Math.min(Math.floor(bytes.length / STARTER_SIZE), this.hops - first);
      if (first < 0 || count <= 0) return;
      this.bytes.set(bytes.subarray(0, count * STARTER_SIZE), first * STARTER_SIZE); this.ready = Math.max(this.ready, first + count);
    }
    at(seconds) {
      const index = Math.min(Math.floor(seconds * SR / HOP) - 1, this.hops - 1);
      if (index < 0) return new Array(STARTER_SIZE).fill(0);
      if (index >= this.ready) return null;
      return Array.from(this.bytes.subarray(index * STARTER_SIZE, (index + 1) * STARTER_SIZE), value => value / 255);
    }
  }

  class VisualsMusic {
    // tracks: [{id, title, label, artist, file, duration, sections: [seconds]}]; external: an output surface that follows a controller.
    constructor({sdk, tracks, external = false, onChange = () => {}, onSection = () => {}, onAdvance = () => {}}) {
      this.sdk = sdk; this.tracks = tracks; this.external = external === true; this.onChange = onChange; this.onSection = onSection; this.onAdvance = onAdvance;
      this.source = 'music'; this.index = 0; this.loaded = new Map(); this.retired = []; this.spectrum = new Spectrum();
      this.anchor = {index: 0, offset: 0, at: performance.now()};
      this.output = null; this.opening = null; this.epoch = 0; this.retryAt = 0; this.error = null;
      this.input = null; this.relayed = null; this.held = null; this.lastFeatures = null; this.lastAt = -1; this.readAt = -Infinity; this.reads = 0; this.section = -1; this.hidden = false;
      this.muted = false; this.poked = false; this.retries = 0; this.retryTimer = 0; this.pending = null; this.primed = new WeakSet();
      this.worker = null; this.workerStart = null; this.jobs = 0; this.analysing = new Map();
      this.starter = false; this.starterWorker = null; this.starterStart = null; this.starterJobs = new Map();
      this.trim();
    }

    get audible() { return !!this.output?.playing; }
    get title() { const track = this.tracks[this.index]; return track?.label || track?.title || ''; }
    state() { return {source: this.source, index: this.index, title: this.title, audible: this.audible, muted: this.muted, level: this.output ? Math.round(this.output.gain.gain.value * 1000) / 1000 : 0, position: this.position(performance.now()), error: this.error?.code || null}; }

    // Muted, the track keeps playing at no level, so unmuting fades it back in time with the picture.
    setMuted(muted) {
      this.muted = muted === true;
      if (this.output) this.fade(this.output, this.level(), FADE_S);
      this.onChange(this.state());
    }
    level() { return this.muted ? 0 : 1; }
    // An exponential approach from wherever the level is now, so a fade can turn around halfway.
    fade(output, target, seconds) {
      const gain = output.gain.gain, now = output.ctx.currentTime, from = gain.value;
      gain.cancelScheduledValues(now); gain.setValueAtTime(from, now);
      gain.setTargetAtTime(target, now, seconds / 4); gain.setValueAtTime(target, now + seconds);
    }

    // A track is its file, fetched once as a blob (the App's opaque frame cannot hand its own package URL to Web Audio),
    // and its audio features, filled in by the worker shortly after the file arrives. The decoded sound is let go once
    // it has been handed over; the picture follows the features whether or not sound is playing.
    load(index) {
      const track = this.tracks[index];
      if (!track) return Promise.resolve(null);
      if (!this.loaded.has(index)) {
        const entry = {features: null, sound: null, job: 0, blob: null, pending: null};
        entry.blob = fetch(track.file).then(response => {
          if (!response.ok) throw Error('Track HTTP ' + response.status);
          return response.blob();
        });
        entry.blob.catch(() => { if (this.loaded.get(index) === entry) this.loaded.delete(index); });
        entry.pending = entry.blob.then(blob => this.analyse(entry, blob)).then(() => entry);
        this.loaded.set(index, entry);
        this.analyseStarter(entry);
      }
      return this.loaded.get(index).pending;
    }
    async sound(index) {
      if (!this.loaded.has(index)) void this.load(index).catch(() => {});
      const entry = this.loaded.get(index);
      if (!entry) return null;
      if (!entry.sound) entry.sound = entry.blob.then(blob => URL.createObjectURL(blob)).catch(error => { entry.sound = null; throw error; });
      return entry.sound;
    }
    // Decodes the track and hands it to the worker in mono chunks; the features arrive in order as the worker reads them.
    async analyse(entry, blob) {
      const decoded = await new OfflineAudioContext(1, 1, SR).decodeAudioData(await blob.arrayBuffer());
      if (![...this.loaded.values()].includes(entry)) return;
      const worker = await this.ensureWorker();
      const features = entry.features = new SongFeatures(decoded.duration), job = entry.job = ++this.jobs;
      this.analysing.set(job, entry);
      const channels = Array.from({length: decoded.numberOfChannels}, (_, c) => decoded.getChannelData(c)), share = 1 / channels.length;
      for (let start = 0, size = SR; start < decoded.length; start += size, size = SR * CHUNK_S) {
        if (this.analysing.get(job) !== entry) return;
        const count = Math.min(size, decoded.length - start), mono = new Float32Array(count), last = start + count >= decoded.length;
        for (const data of channels) for (let i = 0; i < count; i++) mono[i] += data[start + i] * share;
        worker.postMessage({type: 'analyse', job, start, frames: features.frames, last, mono: mono.buffer}, [mono.buffer]);
        if (!last) await new Promise(resolve => setTimeout(resolve, 0));
      }
    }
    ensureWorker() {
      if (this.workerStart) return this.workerStart;
      this.workerStart = featureWorker().then(({worker, url}) => {
        this.worker = worker;
        worker.onmessage = ({data}) => {
          if (data?.type === 'ready') URL.revokeObjectURL(url);
          else if (data?.type === 'features') {
            const entry = this.analysing.get(data.job);
            entry?.features.add(data.first, new Uint8Array(data.features));
            if (data.last) this.analysing.delete(data.job);
          }
        };
        worker.onerror = () => URL.revokeObjectURL(url);
        return worker;
      });
      this.workerStart.catch(() => { this.workerStart = null; });
      return this.workerStart;
    }
    forget(entry) {
      if (entry.starter) { this.starterJobs.delete(entry.starter.job); this.starterWorker?.postMessage({type: 'drop', job: entry.starter.job}); entry.starter = null; }
      if (!entry.job || this.analysing.get(entry.job) !== entry) return;
      this.analysing.delete(entry.job);
      this.worker?.postMessage({type: 'drop', job: entry.job});
    }

    // Works with the starter audio profile follow their own analysis of the kept tracks; other works never start it.
    setStarter(on) {
      this.starter = on === true;
      if (this.starter) for (const entry of this.loaded.values()) this.analyseStarter(entry);
    }
    analyseStarter(entry) {
      if (!this.starter || entry.starter || !entry.blob) return;
      const job = ++this.jobs, state = entry.starter = {job, track: null};
      this.starterJobs.set(job, entry);
      const live = () => this.starterJobs.get(job) === entry && entry.starter === state;
      void (async () => {
        const decoded = await new OfflineAudioContext(1, 1, SR).decodeAudioData(await (await entry.blob).arrayBuffer());
        if (!live()) return;
        const worker = await this.ensureStarterWorker();
        if (!live()) return;
        state.track = new StarterTrack(decoded.length);
        const channels = Array.from({length: decoded.numberOfChannels}, (_, c) => decoded.getChannelData(c)), share = 1 / channels.length;
        for (let start = 0, size = SR; start < decoded.length; start += size, size = SR * CHUNK_S) {
          if (!live()) return;
          const count = Math.min(size, decoded.length - start), mono = new Float32Array(count), last = start + count >= decoded.length;
          for (const data of channels) for (let i = 0; i < count; i++) mono[i] += data[start + i] * share;
          worker.postMessage({type: 'starter', job, rate: SR, start, last, mono: mono.buffer}, [mono.buffer]);
          if (!last) await new Promise(resolve => setTimeout(resolve, 0));
        }
      })().catch(() => { if (live()) { this.starterJobs.delete(job); entry.starter = null; } });
    }
    ensureStarterWorker() {
      if (this.starterStart) return this.starterStart;
      this.starterStart = featureWorker(STARTER_FILES).then(({worker, url}) => {
        this.starterWorker = worker;
        worker.onmessage = ({data}) => {
          if (data?.type === 'ready') URL.revokeObjectURL(url);
          else if (data?.type === 'starter') {
            const entry = this.starterJobs.get(data.job);
            if (entry?.starter?.job === data.job) entry.starter.track?.add(data.first, new Uint8Array(data.frames));
            if (data.last) this.starterJobs.delete(data.job);
          }
        };
        worker.onerror = () => URL.revokeObjectURL(url);
        return worker;
      });
      this.starterStart.catch(() => { this.starterStart = null; });
      return this.starterStart;
    }
    // Keep the current and next tracks. A dropped track's sound is released once nothing plays it.
    trim() {
      const keep = new Set(Array.from({length: Math.min(KEEP_TRACKS, this.tracks.length)}, (_, step) => (this.index + step) % this.tracks.length));
      for (const [key, entry] of [...this.loaded]) if (!keep.has(key)) { this.loaded.delete(key); this.forget(entry); if (entry.sound) this.retired.push(entry.sound); }
      this.releaseSounds();
      // An output picture loads a track's features only when it follows that track (Mic / Line in arrives relayed).
      if (this.external) return;
      void this.load(this.index).then(() => this.load((this.index + 1) % this.tracks.length)).catch(() => {});
    }
    releaseSounds() {
      const playing = this.output?.url || null, retired = this.retired;
      this.retired = [];
      for (const pending of retired) void pending.then(url => { if (url === playing) this.retired.push(pending); else URL.revokeObjectURL(url); }, () => {});
    }
    duration(index) { return this.loaded.get(index)?.features?.duration || this.tracks[index]?.duration || 180; }

    // Track position in seconds at performance time 'now'.
    position(now) {
      const output = this.output;
      if (output?.playing) return Math.max(0, output.audio.currentTime - output.latency);
      return Math.max(0, this.anchor.offset + (now - this.anchor.at) / 1000);
    }
    // Moves the silent clock to the next track at the end of the current one.
    advance(now) {
      if (this.output?.playing) return;
      let guard = 0;
      const from = this.index;
      while (this.position(now) >= this.duration(this.index) && guard++ < 8) {
        const end = this.anchor.at + (this.duration(this.index) - this.anchor.offset) * 1000;
        this.setTrack((this.index + 1) % this.tracks.length, 0, end);
      }
      if (this.index !== from) this.onAdvance(this.index);
    }
    setTrack(index, offset = 0, at = performance.now(), announce = true) {
      const changed = index !== this.index;
      this.index = index; this.anchor = {index, offset, at}; this.section = -1;
      if (changed) this.trim();
      if (announce) this.onChange(this.state());
    }

    // Audio features for the picture at performance time 'now' (null while nothing can be read yet).
    features(now) {
      if (now === this.lastAt) return this.lastFeatures;
      this.lastAt = now;
      if (this.source === 'input') {
        if (this.relayed || !this.input?.analyser) { this.lastFeatures = this.relayed; return this.lastFeatures; }
        // One analyser reading per display refresh, for the picture and the output relay alike.
        if (!this.lastFeatures || now - this.readAt >= READ_MS || now < this.readAt) {
          this.lastFeatures = this.spectrum.readAnalyser(this.input.analyser); this.readAt = now; this.reads++;
          this.hold(this.lastFeatures);
        }
        return this.lastFeatures;
      }
      this.advance(now);
      if (this.external && !this.loaded.has(this.index)) void this.load(this.index).catch(() => {});
      const features = this.loaded.get(this.index)?.features;
      if (!features) { this.lastFeatures = null; return null; }
      const position = this.position(now);
      this.watchSections(position);
      this.lastFeatures = features.at(position);
      if (this.starter && this.lastFeatures) {
        const frame = this.loaded.get(this.index)?.starter?.track?.at(position);
        if (frame) this.lastFeatures.starter_v1 = frame;
      }
      return this.lastFeatures;
    }
    // The picture's features: with Mic / Line in, the loudest reading since the picture last drew. The input is read
    // every display refresh, but a picture drawing fewer frames than that would otherwise miss short hits between them.
    picture(now) {
      const features = this.features(now);
      let picture = features;
      if (this.source === 'input' && this.held) { picture = this.held; this.held = null; }
      // A starter work reads the input's own PCM analysis when the picture asks for it.
      if (this.starter && this.source === 'input' && picture && this.input?.analyser) VrchStarterAudio.attach(picture, this.input.analyser);
      return picture;
    }
    hold(features) { if (features && (!this.held || loudness(features) >= loudness(this.held))) this.held = features; }
    watchSections(position) {
      const sections = this.tracks[this.index]?.sections || [];
      let current = -1;
      for (let i = 0; i < sections.length; i++) if (sections[i] <= position) current = i;
      if (current !== this.section) {
        const changed = this.section >= 0 && current > this.section;
        this.section = current;
        if (changed) this.onSection({index: this.index, section: current, at: sections[current]});
      }
    }

    // Sound starts when the App opens. Where the browser needs a gesture first, the next interaction ('force') starts it,
    // also one that arrives while an attempt is still failing; other failures retry by themselves, further apart each time.
    wake(force = false) {
      if (this.external || this.source !== 'music' || this.output || this.hidden) return;
      if (this.opening) { if (force) { this.poked = true; this.prime(); } return; }
      if ((!force || this.error?.code !== 'interaction_required') && performance.now() < this.retryAt) return;
      clearTimeout(this.retryTimer);
      this.retryAt = performance.now() + RETRY_MS; this.poked = false;
      const playing = this.play();
      if (force) this.prime();
      void playing.then(() => { this.retries = 0; }, error => {
        if (error?.code === 'stale') return;
        if (this.poked) { this.poked = false; this.retryAt = 0; this.wake(true); return; }
        if (this.error?.code === 'interaction_required') return;
        this.retryTimer = setTimeout(() => { this.retryAt = 0; this.wake(); }, Math.min(8000, 1000 * 2 ** this.retries++));
      });
    }
    // WebKit lets an audio element start later (once its track has downloaded, which takes seconds on a slow connection)
    // only if it was played during a tap. A tap therefore plays the element being opened, silence until its track is set,
    // and resumes its context; Chrome and Firefox let the frame play after any tap, so there it changes nothing.
    prime() {
      const pending = this.pending;
      if (!pending) return;
      void pending.ctx.resume().catch(() => {});
      const audio = pending.audio;
      if (this.primed.has(audio)) return;
      if (!audio.getAttribute('src')) audio.src = silentUrl();
      void audio.play().then(() => { this.primed.add(audio); if (audio.src === silentUrl()) audio.pause(); }, () => {});
    }
    async play() {
      const epoch = ++this.epoch;
      this.opening = (async () => {
        const ctx = new AudioContext({sampleRate: SR, latencyHint: 'playback', sinkId: {type: 'none'}});
        // The element exists from the first moment, so a tap during the opening can prime it.
        const audio = new Audio(); audio.preload = 'auto';
        this.pending = {ctx, audio};
        let handle = null, output = null;
        try {
          void ctx.resume().catch(() => {});
          handle = await this.sdk.audio.openOutput({channels: 2});
          if (epoch !== this.epoch) throw stale();
          const sink = await handle.createNode(ctx);
          if (epoch !== this.epoch) throw stale();
          const source = ctx.createMediaElementSource(audio), gain = ctx.createGain();
          gain.gain.value = 0;
          source.connect(gain).connect(sink);
          output = this.output = {ctx, handle, audio, source, gain, url: null, index: -1, playing: false,
            latency: (ctx.baseLatency || 0) + (ctx.outputLatency || 0) + HOST_LATENCY_S};
          audio.addEventListener('ended', () => { if (this.output === output) this.ended(output); });
          handle.onError(error => { if (this.output === output) { this.error = error; this.stopOutput(); this.onChange(this.state()); } });
          this.error = null;
          await this.startAt(performance.now());
        } catch (error) {
          if (error.code !== 'stale') this.error = error?.name === 'NotAllowedError' ? Object.assign(Error('Sound needs a tap.'), {code: 'interaction_required'}) : error;
          if (output && this.output === output) this.stopOutput();
          else if (!output) await Promise.allSettled([handle?.close(), ctx.close()]);
          throw error;
        } finally {
          if (epoch === this.epoch) { this.opening = null; this.pending = null; }
          this.onChange(this.state());
        }
      })();
      return this.opening;
    }
    // Plays the current track from where the picture is (or from 'offset').
    async startAt(now, offset = null) {
      const output = this.output;
      if (!output) return;
      if (offset == null) { this.advance(now); offset = this.position(now); }
      const index = this.index, url = await this.sound(index);
      if (this.output !== output || this.index !== index || !url) return;
      const at = Math.min(offset + (performance.now() - now) / 1000, this.duration(index));
      const audio = output.audio;
      output.playing = false;
      if (output.url !== url) { audio.src = url; output.url = url; this.releaseSounds(); }
      audio.currentTime = at; output.index = index;
      await audio.play();
      if (this.output !== output || output.url !== url) return;
      output.playing = !this.hidden;
      this.fade(output, this.level(), START_FADE_S);
      this.onChange(this.state());
    }
    // The next track follows the end of the current one.
    ended(output) {
      output.playing = false;
      const next = (output.index + 1) % this.tracks.length;
      this.setTrack(next, 0, performance.now(), false);
      this.onChange(this.state()); this.onAdvance(next);
      void this.startAt(performance.now(), 0).catch(error => { if (this.output === output) { this.error = error; this.stopOutput(); this.onChange(this.state()); } });
    }
    // fade: leaving Music lets the sound die away; errors and closing stop it at once.
    stopOutput(fade = false) {
      const output = this.output;
      this.output = null; this.epoch++; this.opening = null; this.pending = null;
      if (!output) return;
      // The picture carries on from the same position on the silent clock.
      if (output.playing) this.anchor = {index: this.index, offset: Math.max(0, output.audio.currentTime - output.latency), at: performance.now()};
      if (fade && output.playing && output.gain.gain.value > 0.001) {
        output.playing = false; this.fade(output, 0, STOP_FADE_S);
        setTimeout(() => this.closeOutput(output), STOP_FADE_S * 1000 + 60);
        return;
      }
      this.closeOutput(output);
    }
    closeOutput(output) {
      try { output.audio.pause(); output.audio.removeAttribute('src'); output.audio.load(); output.source.disconnect(); } catch (_) {}
      this.releaseSounds();
      void Promise.allSettled([output.handle.close(), output.ctx.state === 'closed' ? null : output.ctx.close()]);
    }

    // Plays a chosen track from its start.
    choose(index) {
      if (!this.tracks[index]) return;
      this.setTrack(index, 0, performance.now(), false);
      if (this.output) void this.startAt(performance.now(), 0).catch(() => {});
      this.onChange(this.state());
    }
    next() { this.choose((this.index + 1) % this.tracks.length); }

    async setSource(source) {
      if (!['music', 'input', 'silent'].includes(source)) return;
      const same = source === this.source;
      this.source = source; this.error = null; this.relayed = null; this.held = null;
      if (source !== 'music') this.stopOutput(true);
      if (source !== 'input') this.closeInput();
      this.onChange(this.state());
      if (source === 'music') { this.retryAt = 0; this.wake(); }
      if (source === 'input' && !this.external && !(same && this.input)) await this.openInput();
    }
    async openInput() {
      this.closeInput();
      const session = this.input = {cancelled: false};
      this.onChange(this.state());
      try {
        const handle = await this.sdk.audio.openInput({channels: 1, echoCancellation: false});
        if (session.cancelled) { void handle.close().catch(() => {}); return; }
        session.handle = handle;
        handle.onError(error => { if (this.input === session) { this.error = error; this.closeInput(); this.onChange(this.state()); } });
        const ctx = session.ctx = new AudioContext({sampleRate: SR, sinkId: {type: 'none'}});
        void ctx.resume().catch(() => {});
        const node = await handle.createNode(ctx);
        if (session.cancelled) return;
        const analyser = ctx.createAnalyser(); analyser.fftSize = FFT; analyser.smoothingTimeConstant = 0;
        analyser.minDecibels = MIN_DB; analyser.maxDecibels = MAX_DB;
        const mute = ctx.createGain(); mute.gain.value = 0;
        node.connect(analyser); analyser.connect(mute).connect(ctx.destination);
        session.analyser = analyser; session.silent = handle.silent === true;
        this.error = null;
      } catch (error) {
        if (this.input === session) { this.error = error; this.closeInput(); }
      } finally { this.onChange(this.state()); }
    }
    closeInput() {
      const session = this.input; this.input = null; this.held = null;
      if (!session) return;
      session.cancelled = true;
      void session.handle?.close().catch(() => {});
      void session.ctx?.close().catch(() => {});
    }
    get listening() { return !!this.input?.analyser; }
    async inputDevices() {
      try { return await this.sdk.audio.devices(); } catch (_) { return {devices: [], selected: null}; }
    }
    async selectInput(id) {
      await this.sdk.audio.selectInput(id);
      if (this.source === 'input') await this.openInput(); else await this.setSource('input');
    }

    // An output surface: the controller's track position, or its live input features.
    follow({source, index, offset, at}) {
      if (['music', 'input', 'silent'].includes(source)) { if (source !== 'input') this.relayed = this.held = null; this.source = source; }
      if (Number.isInteger(index) && this.tracks[index] && Number.isFinite(offset) && Number.isFinite(at)) {
        const now = performance.now(), local = at - performance.timeOrigin;
        if (index !== this.index || Math.abs(this.position(now) - (offset + (now - local) / 1000)) > 0.08) this.setTrack(index, offset, local, false);
      }
    }
    relay(features) { this.relayed = features && typeof features === 'object' ? features : null; this.hold(this.relayed); }
    timing() {
      const now = performance.now();
      return {source: this.source, index: this.index, offset: this.position(now), at: performance.timeOrigin + now};
    }

    pause(hidden) {
      this.hidden = hidden;
      const output = this.output;
      if (!output) { if (!hidden) this.wake(); return; }
      if (hidden) {
        if (output.playing) this.anchor = {index: this.index, offset: this.position(performance.now()), at: performance.now()};
        output.playing = false; output.audio.pause(); void output.ctx.suspend().catch(() => {});
      } else {
        void output.ctx.resume().catch(() => {});
        void this.startAt(performance.now()).catch(() => {});
      }
    }
    dispose() {
      this.stopOutput(); this.closeInput();
      for (const entry of this.loaded.values()) if (entry.sound) this.retired.push(entry.sound);
      this.loaded.clear(); this.releaseSounds();
      this.worker?.terminate(); this.worker = null; this.workerStart = null; this.analysing.clear();
      this.starterWorker?.terminate(); this.starterWorker = null; this.starterStart = null; this.starterJobs.clear();
    }
  }
  window.VisualsMusic = VisualsMusic;
})()
