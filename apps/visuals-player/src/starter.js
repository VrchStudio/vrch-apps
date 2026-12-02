/* Vibing Art starter audio (VrchStarterAudio from VRCH Pages) for works that declare its feature texture. Other works
   never start it. With a live input the controlling instance relays to its output the frame its picture read and that
   picture's beat clock (tick, energy), so the output follows the source timing instead of counting beats again. */
(() => {
  'use strict';
  const SIZE = 10;
  const api = () => globalThis.VrchStarterAudio || null;
  const needs = definition => !!api() && Array.isArray(definition?.signals)
    && definition.signals.some(signal => signal && signal.type === 'texture' && signal.id === api().signal);
  const finite = (value, size) => !!value && value.length === size && Array.prototype.every.call(value, Number.isFinite);
  const round = value => Math.round(value * 1e4) / 1e4;

  class Sender {
    constructor() { this.reset(); }
    reset() { this.frame = null; this.tick = 0; this.energy = 0; this.beatEnergy = 0; }
    // The picture reports each drawn beat clock on the sample it read; a beat drawn since the last relay is kept.
    watch(sample) {
      if (!sample || typeof sample !== 'object') return sample;
      Object.defineProperty(sample, 'onStarterDraw', {configurable: true, value: (tick, energy) => {
        if (!finite(sample.starter_v1, SIZE)) return;
        if (tick) { this.tick = 1; this.beatEnergy = energy; }
        this.energy = energy; this.frame = sample.starter_v1;
      }});
      return sample;
    }
    take() {
      if (!finite(this.frame, SIZE)) return null;
      // A relay carrying a beat carries the energy of that beat's draw, so the output reaches the same peak.
      const out = {starter_v1: Array.from(this.frame, round), starter_v1_draw: [this.tick, round(this.tick ? this.beatEnergy : this.energy)]};
      this.tick = 0;
      return out;
    }
  }

  // An output keeps the latest relayed frame and beat clock for the sample its picture reads. A relayed beat that a
  // newer relay overtakes before the picture drew it stays with that newer frame, so no beat is lost between draws.
  class Receiver {
    constructor() { this.latest = null; this.unread = false; }
    take(sample) {
      if (!finite(sample?.starter_v1, SIZE) || !finite(sample?.starter_v1_draw, 2)) { this.latest = null; this.unread = false; return; }
      const [tick, energy] = sample.starter_v1_draw, held = this.unread && this.latest?.starter_v1_draw[0] ? 1 : 0;
      this.latest = {starter_v1: sample.starter_v1, starter_v1_draw: [tick || held ? 1 : 0, energy]}; this.unread = true;
    }
    apply(sample) {
      if (!sample || typeof sample !== 'object' || !this.latest) return sample;
      this.unread = false;
      return {...sample, ...this.latest};
    }
  }

  window.AppStarterAudio = Object.freeze({needs, Sender, Receiver});
})();
