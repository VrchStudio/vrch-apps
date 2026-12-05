// music.js: the App's sound, and what the figure follows in it.
//
// Three sources. Music: the App's own pieces, one after another. Input: the host's audio input (microphone or line
// in), heard but never played back or kept. Silent: nothing, and the figure is left alone.
//
// The figure follows the music from the first frame. Each piece comes with its loudness worked out ahead of time
// (tracks.js), and a clock runs through it until sound is allowed to play, which a browser grants only after a touch
// or a key; from then the piece is heard from where the clock was. Muted, it plays on at no level, so the figure
// keeps time and the sound returns in step.
(() => {
  'use strict';
  const BLOCK_S = 0.02;          // the loudness is known for every 20 ms
  const RETRY_MS = 3000;         // sound that could not start is tried again no sooner than this
  const FADE_S = 0.6, START_FADE_S = 0.5, STOP_FADE_S = 0.4;   // sound never starts or stops abruptly
  const stale = () => Object.assign(Error('stale'), {code: 'stale'});
  const unpack = text => Uint8Array.from(atob(text), ch => ch.charCodeAt(0));

  class Player {
    // tracks: tracks.js. onLevels([low, middle, high]): 20 ms of sound, as loudness in three bands.
    // onSection(): the piece has moved on to its next section. onChange(): something to show has changed.
    constructor({sdk, tracks, onLevels, onSection = () => {}, onChange = () => {}}) {
      this.sdk = sdk; this.tracks = tracks.map(track => ({...track, levels: unpack(track.levels)}));
      this.onLevels = onLevels; this.onSection = onSection; this.onChange = onChange;
      this.source = 'silent'; this.index = 0; this.muted = false; this.hidden = false;
      this.anchor = {offset: 0, at: performance.now()};   // the silent clock: this far into the piece at this moment
      this.block = -1; this.section = -1;
      this.output = null; this.opening = null; this.epoch = 0; this.retryAt = 0;
      this.input = null; this.ears = {lo: 0, mid: 0}; this.said = '';
    }
    get audible() { return !!this.output?.playing; }
    // The music can be heard right now, also in the moment a piece starts again and "audible" is not yet true.
    get sounding() { const output = this.output; return !!output?.playing && output.level > 0.001; }
    get listening() { return !!this.input?.port; }
    get title() { return this.tracks[this.index]?.title || ''; }
    get track() { return this.tracks[this.index]; }
    duration(index) { return this.tracks[index]?.duration || 180; }

    /* ---------- the clock and what the figure follows ---------- */
    // How far into the piece, in seconds, at performance time "now".
    position(now) {
      const output = this.output;
      if (output?.playing) {
        const ahead = Math.min((now - output.ackAt) / 1000, (output.cursor - output.played) / output.handle.sampleRate);
        return output.played / output.handle.sampleRate + Math.max(0, ahead);
      }
      return Math.max(0, this.anchor.offset + (now - this.anchor.at) / 1000);
    }
    // The silent clock moves to the next piece at the end of this one.
    advance(now) {
      if (this.output?.playing) return;
      for (let guard = 0; this.position(now) >= this.duration(this.index) && guard < 8; guard++) {
        const end = this.anchor.at + (this.duration(this.index) - this.anchor.offset) * 1000;
        this.setTrack((this.index + 1) % this.tracks.length, 0, end);
      }
    }
    setTrack(index, offset = 0, at = performance.now()) {
      this.index = index; this.anchor = {offset, at}; this.block = -1; this.section = -1;
      this.onChange();
    }
    // Each frame: hand on the 20 ms pieces of the music that have gone by since the last frame.
    follow(now) {
      if (this.source !== 'music' || this.hidden) return;
      this.advance(now);
      const track = this.track, position = this.position(now), block = Math.floor(position / BLOCK_S);
      let section = -1;
      for (let i = 0; i < track.sections.length; i++) if (track.sections[i] <= position) section = i;
      if (section !== this.section) { const on = this.section >= -1 && section > this.section && this.block >= 0; this.section = section; if (on) this.onSection(); }
      if (block === this.block) return;
      // (After a jump, or a long gap, only the newest piece counts.)
      for (let i = block - this.block > 0 && block - this.block <= 12 ? this.block + 1 : block; i <= block; i++) {
        const at = 3 * i;
        if (at + 2 < track.levels.length) this.onLevels([0, 1, 2].map(band => 0.5 * (track.levels[at + band] / 255) ** 2));
      }
      this.block = block;
    }
    // Seconds until the next beat of the piece, counted from its first.
    beat() { return 60 / (this.track.bpm || 120); }

    /* ---------- sound out ---------- */
    level() { return this.muted ? 0 : 1; }
    fade(output, target, seconds) {
      output.target = target;
      output.ramp = Math.round(seconds * output.handle.sampleRate);
    }
    setMuted(muted) {
      this.muted = muted === true;
      if (this.output) this.fade(this.output, this.level(), FADE_S);
      this.onChange();
    }
    wake() {
      if (this.source !== 'music' || this.output || this.opening || this.hidden || performance.now() < this.retryAt) return;
      this.retryAt = performance.now() + RETRY_MS;
      void this.play().catch(() => {});
    }
    async play() {
      const epoch = ++this.epoch;
      this.opening = (async () => {
        let handle, output;
        try {
          handle = await this.sdk.audio.openOutput({channels: 2});
          if (epoch !== this.epoch) throw stale();
          output = this.output = {handle, serial: 0, pending: 0, playing: false, level: 0, index: -1};
          handle.onError(() => this.failed(output));
          await this.startAt(performance.now());
        } catch (error) {
          if (output) this.failed(output);
          else if (handle) await handle.close();
          throw error;
        } finally {
          if (epoch === this.epoch) this.opening = null;
          this.onChange();
        }
      })();
      return this.opening;
    }
    failed(output) {
      if (this.output === output) { this.stopOutput(); this.onChange(); }
      else this.closeOutput(output);
    }
    // Decode only the selected piece. The host's playback acknowledgements
    // supply the clock for both the PCM stream and the figure.
    async startAt(now, offset = null) {
      const output = this.output;
      if (!output || this.hidden) return;
      if (offset == null) { this.advance(now); offset = this.position(now); }
      const index = this.index, serial = ++output.serial, {handle} = output;
      output.playing = false;
      try {
        if (output.index !== index || !output.buffer) {
          output.buffer = null;
          const response = await fetch(this.tracks[index].file);
          if (!response.ok) throw Error('music ' + response.status);
          const decoder = new OfflineAudioContext(2, 1, handle.sampleRate);
          const buffer = await decoder.decodeAudioData(await response.arrayBuffer());
          if (this.output !== output || output.serial !== serial) return;
          output.buffer = buffer;
          output.index = index;
        }
        const elapsed = offset + (performance.now() - now) / 1000;
        output.played = output.cursor = Math.min(Math.floor(elapsed * handle.sampleRate), output.buffer.length - 1);
        output.ackAt = performance.now(); output.playing = true; output.level = 0;
        this.fade(output, this.level(), START_FADE_S);
        this.fill(output);
        this.onChange();
      } catch (error) {
        if (this.output === output && output.serial === serial) { this.failed(output); throw error; }
      }
    }
    fill(output) {
      const {handle, buffer, serial} = output;
      if (!output.playing || output.closed || !buffer) return;
      const left = buffer.getChannelData(0), right = buffer.getChannelData(Math.min(1, buffer.numberOfChannels - 1));
      while (output.pending < 3 && output.cursor < buffer.length) {
        const samples = new Float32Array(handle.blockFrames * 2);
        const end = Math.min(buffer.length, output.cursor + handle.blockFrames);
        for (let i = 0; output.cursor < end; output.cursor++, i += 2) {
          if (output.ramp) output.level += (output.target - output.level) / output.ramp--;
          samples[i] = left[output.cursor] * output.level;
          samples[i+1] = right[output.cursor] * output.level;
        }
        output.pending++;
        handle.write(samples).then(({dropped}) => {
          output.pending--;
          if (output.closed) return;
          if (dropped) { this.failed(output); return; }
          if (output.serial === serial && output.playing) {
            output.played = end; output.ackAt = performance.now();
            if (end === buffer.length && this.output === output) {
              output.playing = false;
              this.setTrack((output.index + 1) % this.tracks.length, 0);
              void this.startAt(performance.now(), 0).catch(() => {});
              return;
            }
          }
          this.fill(output);
        }).catch(() => this.failed(output));
      }
    }
    stopOutput(fade = false) {
      const output = this.output;
      if (output?.playing) this.anchor = {offset: this.position(performance.now()), at: performance.now()};
      this.output = null; this.epoch++; this.opening = null;
      if (!output) return;
      if (fade && output.playing && output.level > 0.001) {
        this.fade(output, 0, STOP_FADE_S);
        // Allow the three queued blocks and the fade to reach the host.
        setTimeout(() => this.closeOutput(output), STOP_FADE_S * 1000 + 80);
      } else this.closeOutput(output);
    }
    closeOutput(output) {
      if (output.closed) return;
      output.closed = true; output.playing = false; output.buffer = null;
      void output.handle.close().catch(() => {});
    }
    // A chosen piece plays from its start.
    choose(index) {
      if (!this.tracks[index]) return;
      this.setTrack(index, 0, performance.now());
      if (this.output) void this.startAt(performance.now(), 0).catch(() => {});
    }

    /* ---------- the audio input ---------- */
    // One block of what the input hears, as loudness in three bands: below 200 Hz, up to 2 kHz, and above.
    hear(samples) {
      let lo = this.ears.lo, mid = this.ears.mid, low = 0, middle = 0, high = 0;
      for (let i = 0; i < samples.length; i++) {
        const x = samples[i];
        lo += 0.0258 * (x - lo); mid += 0.2303 * (x - mid);
        low += lo * lo; middle += (mid - lo) * (mid - lo); high += (x - mid) * (x - mid);
      }
      this.ears.lo = lo; this.ears.mid = mid;
      this.onLevels([low, middle, high].map(sum => Math.sqrt(sum / Math.max(1, samples.length))));
    }
    closeInput() {
      const session = this.input; this.input = null;
      if (!session) return;
      session.cancelled = true;
      if (session.port) void Promise.resolve(session.port.close()).catch(() => {});
    }
    async openInput() {
      this.closeInput();
      const session = this.input = {cancelled: false, port: null};
      try {
        const port = await this.sdk.audio.openInput({channels: 1});
        if (session.cancelled) { void Promise.resolve(port.close()).catch(() => {}); return; }
        session.port = port; this.ears = {lo: 0, mid: 0};
        port.onData(samples => { if (this.input === session) this.hear(samples); });
        port.onError(() => { if (this.input === session) { this.closeInput(); this.source = 'silent'; this.said = 'Audio input stopped.'; this.onChange(); } });
      } catch (error) {
        if (this.input !== session) return;
        const code = error?.code || error?.name, refused = ['permission_required', 'permission_denied', 'capability_denied', 'io_not_authorized', 'NotAllowedError'].includes(code);
        // Asked once: choosing the input again asks again.
        this.closeInput(); this.source = 'silent'; this.said = refused ? 'Audio input is not allowed.' : 'No audio input.';
      } finally { this.onChange(); }
    }

    /* ---------- choosing ---------- */
    async setSource(source) {
      if (!['music', 'input', 'silent'].includes(source) || source === this.source) return;
      this.source = source; this.said = '';
      if (source !== 'music') this.stopOutput(true);
      if (source !== 'input') this.closeInput();
      this.block = -1;
      this.onChange();
      if (source === 'music') { this.retryAt = 0; this.wake(); }
      if (source === 'input') await this.openInput();
    }
    // The page is hidden or shown again: sound and clock stop and go on together.
    pause(hidden) {
      if (hidden === this.hidden) return;
      const now = performance.now();
      if (hidden) this.anchor = {offset: this.position(now), at: now}; else this.anchor.at = now;
      this.hidden = hidden;
      const output = this.output;
      if (!output) return;
      if (hidden) { output.serial++; output.playing = false; }
      else void this.startAt(now).catch(() => {});
    }
    dispose() {
      this.stopOutput(); this.closeInput();
    }
  }
  window.MusicPlayer = Player;
})();
