import {createPainter, resample} from './light.mjs';
import {detector} from './listen.mjs';

const sdk = VrchApp, output = sdk.context.role === 'output';
const canvas = document.querySelector('canvas');
const paint = createPainter(canvas);
const dials = ['Hue', 'Motion', 'Wave', 'Curl'];
const keys = ['Pulse', 'Echo', 'Width', 'Warp'];
const initial = [0, 8, 0, 0];
const clock = () => performance.timeOrigin + performance.now();
const clamp = (x, min, max) => Math.min(max, Math.max(min, x));
const starter = Array.from({length: 81}, (_, i) =>
  [Math.round((i / 80 - .5) * 8200), Math.round(-155 * Math.sin(i * .101) * Math.sin(i * Math.PI / 80))]);

// Quantized, centred coordinates keep a full replayable stroke under the SDK's 16 KiB limit.
// Both screens evaluate the same timed transitions, even when Output joins mid-gesture.
let state = {
  line: starter, aspect: 1, knobs: [...initial], phase: 0, epoch: clock(), pulse: 0,
  bend: [0, 0, 0], levels: keys.map(() => [0, 0, 0])
};
const phaseAt = now => state.phase + (now - state.epoch) * state.knobs[1] / 8000;
function level([from, to, start], now, release = 125) {
  const age = Math.max(0, now - start);
  const tau = to === 0 ? release : 32;
  return age > 7 * tau ? to : to + (from - to) * Math.exp(-age / tau);
}

let dirty = true, labels = true, lastFrame = -1, lastSend = -Infinity;
// Only the player opens the selected input. Output needs just the light
// level and the attack time, never microphone data or a repeated stroke.
let listening = null, inputLabel = '', sound = {energy: 0, beat: 0, at: 0};
let soundDirty = false, lastSound = -Infinity;
function stopListening(message = '') {
  const port = listening?.port;
  listening = null;
  if (port) void port.close().catch(() => {});
  inputLabel = message;
  sound = {energy: 0, beat: 0, at: 0};
  labels = soundDirty = true;
}
async function toggleListening() {
  if (listening) return stopListening();
  const session = {};
  listening = session;
  inputLabel = 'Opening';
  labels = true;
  try {
    const port = await sdk.audio.openInput({channels: 1, echoCancellation: false});
    if (listening !== session) return void port.close().catch(() => {});
    session.port = port;
    const hear = detector();
    port.onData(samples => {
      if (session !== listening) return;
      const {hit, energy} = hear(samples), at = clock();
      if (!hit && energy === sound.energy && (!energy || at - sound.at < 100)) return;
      sound = {energy, beat: hit ? at : sound.beat, at};
      soundDirty = true;
    });
    port.onError(() => { if (listening === session) stopListening('Retry'); });
    inputLabel = 'Listen';
    labels = true;
  } catch (error) {
    if (listening !== session) return;
    stopListening(error.code === 'interaction_required' ? 'Start audio' :
      ['permission_required', 'permission_denied', 'io_not_authorized'].includes(error.code) ? 'Blocked' : 'Retry');
  }
}
function monitor() {
  const [h, m, w, c] = state.knobs;
  const values = [h * 5 + '°', (m / 8).toFixed(2) + '×', Math.round(w * 100 / 32) + '%', (c / 10).toFixed(1)];
  const fields = {};
  dials.forEach((label, i) => fields['E' + (i + 1)] = {label, value: values[i]});
  if (inputLabel) fields.E2 = {label: inputLabel, value: values[1], pressed: !!listening?.port};
  else fields.E2.pressed = false;
  keys.forEach((label, i) => {
    const amount = state.levels[i][1];
    fields['K' + (i + 1)] = {label, pressed: amount > 0, value: amount ? Math.round(amount * 100) + '%' : i === 0 ? 'Tap' : 'Hold'};
  });
  void sdk.monitor.set(fields).catch(() => {});
}

function key(i, value, now) {
  const old = state.levels[i];
  if (old[1] === value) return;
  if (i === 0 && value && !old[1]) state.pulse = now;
  state.levels[i] = [level(old, now, i === 3 ? 210 : 125), value, now];
  labels = dirty = true;
}
let motionPress = null;
function control({control, type, value, delta}) {
  const i = Number(control[1]) - 1, now = clock();
  if (control[0] === 'K') {
    // A Hall reading can precede the digital threshold crossing.
    if (type === 'pressure') key(i, clamp(value, 0, 1), now);
    if (type === 'down' && !state.levels[i][1]) key(i, 1, now);
    if (type === 'up' || type === 'cancel') key(i, 0, now);
    return;
  }
  if (i === 1 && type !== 'rotate') {
    if (type === 'down') { motionPress = now; return; }
    const start = motionPress;
    motionPress = null;
    if (type !== 'up' || start === null) return;
    if (now - start < 600) { void toggleListening(); return; }
    type = 'down'; // Hold E2 to reset the speed without changing Listen.
  }
  if (type !== 'rotate' && type !== 'down') return;
  const next = type === 'down' ? initial[i] : state.knobs[i] + delta;
  if (i === 1) {
    state.phase = phaseAt(now);
    state.epoch = now;
  }
  state.knobs[i] = i === 0 ? (next % 72 + 72) % 72 : clamp(next, i === 2 ? 0 : -32, 32);
  if (i === 3) state.bend = [level(state.bend, now, 38), state.knobs[i], now];
  labels = dirty = true;
}

let drag;
function point(e) {
  const side = Math.min(innerWidth, innerHeight);
  return [Math.round((clamp(e.clientX, 0, innerWidth) - innerWidth / 2) * 10000 / side),
    Math.round((clamp(e.clientY, 0, innerHeight) - innerHeight / 2) * 10000 / side)];
}
function move(e) {
  if (e.pointerId !== drag?.id) return;
  const p = point(e), prev = drag.points.at(-1);
  if (Math.hypot(p[0] - prev[0], p[1] - prev[1]) < (drag.started ? 24 : 75)) return;
  if (!drag.started) {
    drag.started = true;
    state.aspect = innerWidth / innerHeight;
    state.knobs[2] = state.knobs[3] = 0;
    state.bend = [0, 0, 0];
    labels = true;
  }
  drag.points.push(p);
  if (drag.points.length > 512) drag.points = resample(drag.points, 256);
  state.line = drag.points;
  dirty = true;
}
function cancel() {
  if (drag?.started) {
    state.line = drag.line;
    state.aspect = drag.aspect;
    [state.knobs[2], state.knobs[3]] = drag.shape;
    state.bend = drag.bend;
    dirty = labels = true;
  }
  drag = null;
}
function releaseAll() {
  motionPress = null;
  cancel();
  keys.forEach((_, i) => key(i, 0, clock()));
}
function touch() {
  canvas.onpointerdown = e => {
    if (drag || e.button !== 0) return;
    if (e.isTrusted) canvas.setPointerCapture(e.pointerId);
    drag = {id: e.pointerId, points: [point(e)], line: state.line, aspect: state.aspect, shape: state.knobs.slice(2), bend: state.bend};
  };
  canvas.onpointermove = move;
  canvas.onpointerup = e => {
    if (e.pointerId !== drag?.id) return;
    move(e);
    drag = null;
  };
  canvas.onpointercancel = canvas.onlostpointercapture = e => { if (e.pointerId === drag?.id) cancel(); };
  addEventListener('blur', releaseAll);
  document.addEventListener('visibilitychange', () => { if (document.hidden) releaseAll(); });
}

function frame(stamp) {
  requestAnimationFrame(frame);
  if (stamp === lastFrame) return;
  lastFrame = stamp;
  const now = clock();
  if (!output) {
    if (labels) { monitor(); labels = false; }
    if (soundDirty && now - lastSound >= 38) {
      sdk.output.send(sound);
      lastSound = now;
      soundDirty = false;
    }
    if (dirty && now - lastSend >= 30) {
      sdk.output.publish(state);
      lastSend = now;
      dirty = false;
    }
  }
  const levels = state.levels.map((v, i) => level(v, now, i === 3 ? 210 : 125));
  const age = (now - state.pulse) / 1000;
  // Even a short K1 tap launches one complete travelling crest.
  if (age < .86) levels[0] = Math.max(levels[0], Math.min(1, (.86 - age) * 10));
  const energy = sound.energy * Math.exp(-Math.max(0, now - sound.at - 150) / 115);
  const beat = (now - sound.beat) / 430;
  paint(state.line, state.aspect, state.knobs, phaseAt(now), level(state.bend, now, 38), levels, age % .86 / .86, energy, beat);
}
if (output) {
  sdk.output.onMessage(({kind, data}) => {
    if (kind === 'state') state = data;
    else if (kind === 'event') sound = data;
  });
} else {
  touch();
  addEventListener('pagehide', () => stopListening(), {once: true});
  sdk.controls.onEvent(control);
}
await sdk.ready();
if (!output) {
  void sdk.monitor.toast(false);
  void sdk.monitor.hold({E2: 600});
}
requestAnimationFrame(frame);
