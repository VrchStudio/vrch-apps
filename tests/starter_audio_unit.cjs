// Vibing Art starter audio in Visuals Player and Shader Editor: run with "node tests/starter_audio_unit.cjs".
// 1. Visuals Player's track cache (starter-worker.js + StarterTrack) equals VrchStarterAudio.Analyzer read live.
// 2. AppStarterAudio relays each drawn beat once, keeps a beat a newer relay overtakes, and an output reads its own
//    track until relays arrive.
'use strict';
const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm'), assert = require('node:assert/strict');
const ROOT = path.join(__dirname, '..', 'apps'), PLAYER = path.join(ROOT, 'visuals-player', 'src');
const starter = require(path.join(PLAYER, 'scripts/vrch_pages_starter_audio.js'));

// Synthetic track: a decaying low thump every half second over quiet noise, 12 s at 44.1 kHz.
const SR = 44100, mono = new Float32Array(SR * 12);
let seed = 7; const noise = () => ((seed = (seed * 1103515245 + 12345) >>> 0) / 2 ** 32 - 0.5) * 0.02;
for (let i = 0; i < mono.length; i++) { const t = (i % (SR / 2)) / SR; mono[i] = noise() + Math.exp(-t * 30) * Math.sin(2 * Math.PI * 60 * t) * 0.8; }

// The worker in a sandbox, fed the same chunk sizes Player sends.
const posted = [], self = {VrchStarterAudio: starter, postMessage: message => posted.push(message)};
vm.runInNewContext(fs.readFileSync(path.join(PLAYER, 'starter-worker.js'), 'utf8'), {self, Uint8Array, Float32Array, Math, Map});
for (let start = 0, size = SR; start < mono.length; start += size, size = SR * 4) {
  const count = Math.min(size, mono.length - start);
  self.onmessage({data: {type: 'starter', job: 1, rate: SR, start, last: start + count >= mono.length, mono: mono.slice(start, start + count).buffer}});
}
const hops = Math.floor(mono.length / 512), bytes = new Uint8Array(hops * 10);
for (const message of posted.filter(message => message.type === 'starter')) bytes.set(new Uint8Array(message.frames), message.first * 10);
const live = new starter.Analyzer(SR);
let maxDiff = 0, beats = 0, cacheBeats = 0;
for (let hop = 0; hop < hops; hop++) {
  live.push(mono, hop * 512, (hop + 1) * 512);
  const ref = live.snapshot(), got = bytes.subarray(hop * 10, hop * 10 + 10);
  for (let i = 0; i < 9; i++) maxDiff = Math.max(maxDiff, Math.abs(ref[i] - got[i] / 255));
  assert.equal(!!got[9], !!ref[9], 'beat at hop ' + hop);
  if (ref[9]) beats++; if (got[9]) cacheBeats++;
}
assert.ok(beats >= 20, 'the thumps are beats: ' + beats);
assert.equal(cacheBeats, beats);
assert.ok(maxDiff <= 0.5 / 255 + 1e-9, 'levels within rounding: ' + maxDiff);

// A track position reads the latest completed hop; an unanalysed part reads nothing.
const source = fs.readFileSync(path.join(PLAYER, 'music.js'), 'utf8');
const StarterTrack = vm.runInNewContext('const SR=' + SR + ',HOP=512,STARTER_SIZE=10;'
  + source.slice(source.indexOf('class StarterTrack'), source.indexOf('class VisualsMusic')) + ';StarterTrack');
const track = new StarterTrack(mono.length); track.add(0, bytes);
assert.deepEqual(Array.from(track.at(0.005)), new Array(10).fill(0));
assert.deepEqual(Array.from(track.at(1024 / SR + 1e-6)), Array.from(bytes.subarray(10, 20), v => v / 255));
const partial = new StarterTrack(mono.length); partial.add(0, bytes.subarray(0, 1000));
assert.equal(partial.at(200 * 512 / SR), null);

// Both Apps carry the same relay helper.
const helper = fs.readFileSync(path.join(PLAYER, 'starter.js'), 'utf8');
assert.equal(fs.readFileSync(path.join(ROOT, 'shader-editor', 'src', 'starter.js'), 'utf8'), helper);
let clock = 0;
const context = {window: {}, globalThis: {VrchStarterAudio: {signal: starter.signal}}, performance: {now: () => clock}};
vm.runInNewContext(helper, context);
const {needs, Sender, Receiver, counts} = context.window.AppStarterAudio;
assert.equal(needs({signals: [{type: 'texture', id: starter.signal}]}), true);
assert.equal(needs({signals: [{type: 'texture', id: 'audio.other'}]}), false);
assert.equal(needs({}), false);

const frame = level => [level, 0, 0, 0, 0, 0, 0, 0, 0, 0];
const sender = new Sender(), receiver = new Receiver();
const draw = (tick, energy) => { const sample = sender.watch({starter_v1: frame(energy)}); sample.onStarterDraw(tick, energy); };
assert.equal(sender.take(), null, 'nothing before a draw');
draw(0, 0.1);
assert.deepEqual(Array.from(sender.take(true).starter_v1_draw), [0, 0.1]);
assert.equal(sender.take(true), null, 'no relay until the picture draws again');
// A beat held over two draws and capped repeats count once; its relay carries the beat's latest energy.
draw(1, 0.4); draw(1, 0.4); draw(1, 0.69); draw(0, 0.67);
assert.deepEqual(Array.from(sender.take(true).starter_v1_draw), [1, 0.69]);
draw(0, 0.65);
assert.deepEqual(Array.from(sender.take(true).starter_v1_draw), [0, 0.65]);
draw(1, 0.9);
const beat = sender.take(true);
assert.deepEqual([sender.drawnBeats, sender.sentBeats], [2, 2]);
// A beat still lit on the next draw after a relay goes out lit again, as one beat.
draw(0, 0.8); sender.take(true); draw(1, 0.3);
assert.deepEqual(Array.from(sender.take(true).starter_v1_draw), [1, 0.3]);
draw(1, 0.5);
assert.deepEqual(Array.from(sender.take(true).starter_v1_draw), [1, 0.5]);
assert.deepEqual([sender.drawnBeats, sender.sentBeats], [3, 3]);
// A beat drawn while nothing relays is not sent to an output that opens later.
draw(0, 0.4); draw(1, 0.7); sender.skip(); draw(0, 0.68);
assert.deepEqual(Array.from(sender.take(true).starter_v1_draw), [0, 0.68]);
assert.deepEqual([sender.drawnBeats, sender.sentBeats], [4, 3]);

// Output side: no relay yet means the output's own sample; a relay holds for a quarter second.
const own = {starter_v1: frame(0.2)};
assert.equal(receiver.fresh(clock), false);
assert.equal(receiver.apply(own), own);
clock = 1000; receiver.take(beat);
assert.equal(receiver.fresh(1200), true);
assert.equal(receiver.fresh(1300), false);
assert.deepEqual(Array.from(receiver.apply(own).starter_v1_draw), [1, 0.9]);
receiver.take({starter_v1: frame(0.3), starter_v1_draw: [0, 0.6]}); receiver.apply(own);
// A beat overtaken by a newer relay before the picture drew it stays with that newer frame.
receiver.take({starter_v1: frame(0.3), starter_v1_draw: [1, 0.5]});
receiver.take({starter_v1: frame(0.3), starter_v1_draw: [0, 0.48]});
assert.deepEqual(Array.from(receiver.apply(own).starter_v1_draw), [1, 0.48]);
receiver.take({starter_v1: frame(0.3), starter_v1_draw: [0, 0.46]});
assert.deepEqual(Array.from(receiver.apply(own).starter_v1_draw), [0, 0.46]);
// A beat relayed lit twice counts once on the output too.
receiver.take({starter_v1: frame(0.3), starter_v1_draw: [1, 0.3]}); receiver.apply(own);
receiver.take({starter_v1: frame(0.3), starter_v1_draw: [1, 0.5]}); receiver.apply(own);
assert.deepEqual({...counts(sender, receiver)}, {drawn: 4, sent: 3, received: 3, taken: 3});
// An ordinary sample clears the relay.
receiver.take({rms: 0.1});
assert.equal(receiver.fresh(clock), false);
console.log(JSON.stringify({ok: true, hops, beats, maxDiff: +(maxDiff * 255).toFixed(3) + '/255'}));
