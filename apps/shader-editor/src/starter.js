/* Vibing Art starter audio (VrchStarterAudio from VRCH Pages) for works that declare its feature texture. Other works
   never start it. The controlling instance relays to its output the frame its picture read and that picture's beat clock
   (tick, energy), so the output follows the same beats instead of counting them again. Counters are read-only
   diagnostics: drawn beats, relayed beats, received beats and beats the output picture took. */
(() => {
  'use strict';
  const SIZE = 10, FRESH_MS = 250;
  const api = () => globalThis.VrchStarterAudio || null;
  const needs = definition => !!api() && Array.isArray(definition?.signals)
    && definition.signals.some(signal => signal && signal.type === 'texture' && signal.id === api().signal);
  const finite = (value, size) => !!value && value.length === size && Array.prototype.every.call(value, Number.isFinite);
  const round = value => Math.round(value * 1e4) / 1e4;

  class Sender {
    constructor() { this.reset(); this.drawnBeats = 0; this.sentBeats = 0; }
    reset() { this.frame = null; this.tick = 0; this.drawTick = 0; this.edge = false; this.energy = 0; this.beatEnergy = 0; this.drawn = false; }
    // Nothing relays this time: a beat drawn now must not reach an output that opens later.
    skip() { this.tick = 0; this.edge = false; this.drawn = false; }
    // The picture reports each drawn beat clock on the sample it read; a beat drawn since the last relay is kept.
    watch(sample) {
      if (!sample || typeof sample !== 'object') return sample;
      Object.defineProperty(sample, 'onStarterDraw', {configurable: true, value: (tick, energy) => {
        if (!finite(sample.starter_v1, SIZE)) return;
        // Capped draws repeat the same tick and energy. A relay carries a tick when any draw since the last one did;
        // a beat counts once, where the drawn tick rises.
        if (tick !== this.drawTick || energy !== this.energy) {
          if (tick) { if (!this.drawTick) { this.drawnBeats++; this.edge = true; } this.tick = 1; this.beatEnergy = energy; }
          this.drawTick = tick;
        }
        this.energy = energy; this.frame = sample.starter_v1; this.drawn = true;
      }});
      return sample;
    }
    // onlyNew: nothing when the picture has not drawn since the last relay.
    take(onlyNew = false) {
      if (!finite(this.frame, SIZE) || onlyNew && !this.drawn) return null;
      // A relay carrying a beat carries the energy of that beat's draw, so the output reaches the same peak.
      const out = {starter_v1: Array.from(this.frame, round), starter_v1_draw: [this.tick, round(this.tick ? this.beatEnergy : this.energy)]};
      if (this.edge) this.sentBeats++;
      this.tick = 0; this.edge = false; this.drawn = false;
      return out;
    }
  }

  // An output keeps the latest relayed frame and beat clock for the sample its picture reads. A relayed beat that a
  // newer relay overtakes before the picture drew it stays with that newer frame, so no beat is lost between draws.
  class Receiver {
    constructor() { this.latest = null; this.unread = false; this.at = -Infinity; this.lastTick = 0; this.shownTick = 0; this.receivedBeats = 0; this.takenBeats = 0; }
    take(sample) {
      if (!finite(sample?.starter_v1, SIZE) || !finite(sample?.starter_v1_draw, 2)) { this.latest = null; this.unread = false; this.lastTick = 0; return; }
      const [tick, energy] = sample.starter_v1_draw, held = this.unread && this.latest?.starter_v1_draw[0] ? 1 : 0;
      if (tick && !this.lastTick) this.receivedBeats++;
      this.lastTick = tick ? 1 : 0;
      this.latest = {starter_v1: sample.starter_v1, starter_v1_draw: [tick || held ? 1 : 0, energy]}; this.unread = true;
      this.at = performance.now();
    }
    // A relay within the last quarter second; until then (or once it stops) the output reads its own track position.
    fresh(now) { return !!this.latest && now - this.at <= FRESH_MS; }
    apply(sample) {
      if (!sample || typeof sample !== 'object' || !this.latest) return sample;
      if (this.unread) {
        const tick = this.latest.starter_v1_draw[0];
        if (tick && !this.shownTick) this.takenBeats++;
        this.shownTick = tick; this.unread = false;
      }
      return {...sample, ...this.latest};
    }
  }

  const counts = (sender, receiver) => ({drawn: sender.drawnBeats, sent: sender.sentBeats, received: receiver.receivedBeats, taken: receiver.takenBeats});
  window.AppStarterAudio = Object.freeze({needs, Sender, Receiver, counts});
})();
