(() => {
  'use strict';

  const sdk = VrchApp;
  const $ = (id) => document.getElementById(id);
  const preview = sdk.context.mode === 'preview';
  // A browser Preview that hands this App a real microphone plays like the device; a silent one stays a preview.
  let mic = 'unknown';
  const clamp = (v, a = 0, b = 1) => Math.max(a, Math.min(b, v));
  const SAVE_KEY = 'settings';

  const RANGE = 12;                    // ±12 semitones (one octave each way)
  const PRESETS = [
    { st: 0, name: 'Original' },
    { st: 12, name: '+12' },
    { st: 7, name: '+7' },
    { st: -12, name: '−12' },
    { st: -5, name: '−5' }
  ];
  const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
  const INTERVAL = {
    0: 'Original', 1: 'minor 2nd', 2: 'major 2nd', 3: 'minor 3rd', 4: 'major 3rd', 5: '4th', 6: 'tritone',
    7: '5th', 8: 'minor 6th', 9: 'major 6th', 10: 'minor 7th', 11: 'major 7th', 12: 'octave'
  };
  const DEFAULTS = { st: 0, fine: 0, mix: 1, vol: 0.75, bypass: false };
  const state = { ...DEFAULTS };

  let phase = 'idle';
  let engine = null;
  let epoch = 0;
  let version;
  let saveTimer = 0;
  let monitorTimer = 0;
  let compare = false;                 // K4 held
  let dragging = false;
  let keyInfo = null;
  const meter = { inp: 0 };

  const signed = (v) => (v > 0 ? '+' + v : v === 0 ? '0' : '−' + Math.abs(v));
  const signedCents = (v) => (v > 0 ? '+' + v + '¢' : v === 0 ? '0¢' : '−' + Math.abs(v) + '¢');

  function intervalName(st) {
    if (st === 0) return 'Original';
    const a = Math.abs(st);
    const dir = st > 0 ? 'Up ' : 'Down ';
    const oct = Math.floor(a / 12);
    const rest = a % 12;
    if (oct === 0) return dir + INTERVAL[rest];
    const head = oct === 1 ? 'octave' : oct === 2 ? '2 octaves' : `${oct} octaves`;
    return rest === 0 ? dir + head : `${dir}${head}+${INTERVAL[rest]}`;
  }

  /* ── audio engine ──────────────────────────────────────────────────── */
  function pushParams() {
    if (!engine) return;
    engine.node.port.postMessage({
      type: 'params',
      p: {
        st: state.st + state.fine / 100,
        mix: state.mix,
        vol: state.vol,
        bypass: state.bypass,
        compare
      }
    });
  }

  async function start() {
    if (phase === 'starting' || phase === 'live') return;
    const token = ++epoch;
    const e = {};
    phase = 'starting';
    renderGate();
    render();
    try {
      e.ctx = new AudioContext({ sampleRate: 48000, latencyHint: 'interactive', sinkId: { type: 'none' } });
      if (!e.ctx.audioWorklet) throw Object.assign(new Error('no worklet'), { code: 'unsupported_environment' });
      await e.ctx.resume();
      if (e.ctx.state !== 'running') throw Object.assign(new Error('gesture'), { code: 'interaction_required' });
      await e.ctx.audioWorklet.addModule(new URL('dsp.js', location.href).href);
      e.node = new AudioWorkletNode(e.ctx, 'pitch-shift', {
        numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [2]
      });
      e.out = await sdk.audio.openOutput({ channels: 2 });
      e.outNode = await e.out.createNode(e.ctx);
      e.node.connect(e.outNode);
      {
        const attempts = [
          { channels: 1, echoCancellation: false, noiseSuppression: false, autoGainControl: false },
          { channels: 1, echoCancellation: true },
          { channels: 2 }
        ];
        for (let i = 0; i < attempts.length && !e.in; i++) {
          try {
            e.in = await sdk.audio.openInput(attempts[i]);
          } catch (error) {
            if (error.code === 'permission_required' || i === attempts.length - 1) throw error;
          }
        }
        if (e.in.silent && !preview) throw Object.assign(new Error('silent'), { code: 'audio_device_unavailable' });
        mic = e.in.silent ? 'none' : 'live';
        if (mic === 'live') {
          e.inNode = await e.in.createNode(e.ctx);
          e.inNode.connect(e.node);
        } else {
          await e.in.close();
          e.in = null;
        }
      }
      e.node.port.onmessage = ({ data }) => {
        if (engine !== e || !data) return;
        if (data.type === 'meter') meter.inp = Math.max(meter.inp, data.inp);
        else if (data.type === 'key') { keyInfo = data; renderKey(); }
      };
      if (token !== epoch) { await release(e); return; }
      engine = e;
      phase = 'live';
      pushParams();
      e.ctx.onstatechange = () => {
        if (engine === e && e.ctx.state !== 'running') fail('Audio paused. Tap Start to resume.');
      };
      renderGate();
      render();
      setStatus(defaultStatus());
    } catch (error) {
      await release(e);
      if (token !== epoch) return;
      const code = error.code || error.name;
      fail(code === 'permission_required' ? (preview ? 'Allow microphone access, then tap Retry.' : 'Allow audio input in Device Access, then tap Retry.')
        : code === 'audio_device_unavailable' ? (preview ? 'Connect a microphone, then tap Retry.' : 'Choose available IN and OUT in Menu → Audio, then tap Retry.')
          : code === 'interaction_required' ? 'Tap Start to enable audio.'
            : 'Audio unavailable. Tap Retry.');
    }
  }

  async function release(e) {
    if (!e) return;
    try { e.inNode?.disconnect(); e.node?.disconnect(); e.outNode?.disconnect(); } catch (_) { /* gone */ }
    await Promise.allSettled([e.in?.close(), e.out?.close(), e.ctx?.close()]);
  }

  async function stop() {
    epoch++;
    const e = engine;
    engine = null;
    phase = 'idle';
    await release(e);
  }

  function toggleAudio() {
    if (phase !== 'live') { void start(); return; }
    compare = false;
    keyInfo = null;
    meter.inp = 0;
    void stop();
    renderGate();
    render();
  }

  function fail(message) {
    const e = engine;
    engine = null;
    phase = 'error';
    void release(e);
    $('gate-msg').textContent = message;
    $('gate-btn').textContent = 'Retry';
    $('gate-btn').disabled = false;
    renderGate();
    render();
  }

  /* ── state changes ─────────────────────────────────────────────────── */
  function setPitch(st) {
    const next = clamp(Math.round(st), -RANGE, RANGE);
    if (next === state.st) { save(); render(); return; }
    state.st = next;
    state.fine = clamp(state.fine, fineFloor(), fineCeil());
    pushParams();
    save();
    render();
  }

  // the octave limits apply to the total shift, semitones plus cents
  function fineFloor() { return Math.max(-50, (-RANGE - state.st) * 100); }
  function fineCeil() { return Math.min(50, (RANGE - state.st) * 100); }

  function setMix(v) {
    state.mix = clamp(v);
    pushParams();
    save();
    render();
  }

  function setFine(cents) {
    const next = clamp(Math.round(cents), fineFloor(), fineCeil());
    if (next === state.fine) { save(); render(); return; }
    state.fine = next;
    pushParams();
    save();
    render();
  }

  function setVol(v) {
    state.vol = clamp(v);
    pushParams();
    save();
    render();
  }

  function toggleBypass() {
    state.bypass = !state.bypass;
    pushParams();
    save();
    setStatus(state.bypass ? 'Bypass: dry audio. Press K2 to return.' : defaultStatus());
    render();
  }

  function nextPreset() {
    let i = PRESETS.findIndex((p) => p.st === state.st);
    i = (i + 1) % PRESETS.length;
    setPitch(PRESETS[i].st);
    setStatus(`Preset: ${PRESETS[i].name}(${intervalName(PRESETS[i].st)})`);
  }

  function defaultStatus() {
    if (state.bypass) return 'Bypassed. Press K2 to return.';
    return 'E1 Pitch · E2 Mix · K3 Preset · K4 Hold dry';
  }

  /* ── persistence ───────────────────────────────────────────────────── */
  function save() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(async () => {
      try {
        const result = await sdk.data.set(SAVE_KEY, {
          st: state.st, fine: state.fine, mix: state.mix, vol: state.vol, bypass: state.bypass
        }, { expectedVersion: version });
        version = result.version;
      } catch (_) { /* best effort; audio never waits for storage */ }
    }, 700);
  }

  async function load() {
    try {
      const result = await sdk.data.get(SAVE_KEY);
      version = result.version;
      const v = result.value;
      if (!v) return;
      if (Number.isFinite(v.st)) state.st = clamp(Math.round(v.st), -RANGE, RANGE);
      if (Number.isFinite(v.fine)) state.fine = clamp(Math.round(v.fine), -50, 50);
      if (Number.isFinite(v.mix)) state.mix = clamp(v.mix);
      if (Number.isFinite(v.vol)) state.vol = clamp(v.vol);
      if (typeof v.bypass === 'boolean') state.bypass = v.bypass;
    } catch (_) { /* first run */ }
  }

  /* ── controls ──────────────────────────────────────────────────────── */
  function handleControl(e) {
    if (e.type === 'rotate') {
      if (e.control === 'E1') setPitch(state.st + e.delta);
      else if (e.control === 'E2') setMix(state.mix + e.delta * 0.02);
      else if (e.control === 'E3') setFine(state.fine + e.delta * 2);
      else if (e.control === 'E4') setVol(state.vol + e.delta * 0.02);
      return;
    }
    if (e.type === 'down') {
      if (e.control === 'K1') { toggleAudio(); return; }
      if (e.control === 'E1') { setPitch(0); setStatus('Pitch reset to original.'); }
      else if (e.control === 'E2') { setMix(1); setStatus('Mix reset to 100%.'); }
      else if (e.control === 'E3') { setFine(0); setStatus('Fine tuning reset to 0 cents.'); }
      else if (e.control === 'E4') { setVol(0.75); setStatus('Volume reset to 75%.'); }
      else if (e.control === 'K2') toggleBypass();
      else if (e.control === 'K3') nextPreset();
      else if (e.control === 'K4') { compare = true; pushParams(); setStatus('Dry comparison... Release K4 to return.'); render(); }
      return;
    }
    if (e.type === 'up' || e.type === 'cancel') {
      if (e.control === 'K4' && compare) {
        compare = false;
        pushParams();
        setStatus(defaultStatus());
        render();
      }
    }
  }

  /* ── view ──────────────────────────────────────────────────────────── */
  function setStatus(text) { $('status').textContent = text; }

  function build() {
    $('presets').innerHTML = PRESETS.map((p, i) => `<button data-preset="${i}">${p.name}</button>`).join('');
    $('chroma').innerHTML = NOTE_NAMES.map((n) => `<div class="chroma-bar"><i></i><span>${n}</span></div>`).join('');
  }

  /* Detected key of the input, and where the current shift takes it. */
  function renderKey() {
    const nameEl = $('keyname');
    const metaEl = $('keymeta');
    const bars = document.querySelectorAll('.chroma-bar');
    if (!keyInfo || keyInfo.root < 0) {
      nameEl.textContent = '—';
      nameEl.className = '';
      metaEl.textContent = keyInfo && keyInfo.weak ? 'Key unclear: single note or noise' : 'Waiting for music';
      for (const bar of bars) {
        bar.querySelector('i').style.height = '0%';
        bar.classList.remove('tonic');
      }
      return;
    }

    const minor = keyInfo.minor ? ' minor' : ' major';
    nameEl.textContent = NOTE_NAMES[keyInfo.root] + minor;
    nameEl.className = 'on';

    let meta = 'Confidence ' + Math.round(keyInfo.r * 100) + '%';
    // relative major/minor share their notes; say so instead of pretending
    if (typeof keyInfo.margin === 'number' && keyInfo.margin < 0.05 &&
        typeof keyInfo.altRoot === 'number' && keyInfo.altRoot >= 0) {
      meta += ' · Also ' + NOTE_NAMES[keyInfo.altRoot] + (keyInfo.altMinor ? ' minor' : ' major');
    }
    const shift = Math.round(state.st + state.fine / 100);
    if (shift !== 0) {
      const outRoot = (((keyInfo.root + shift) % 12) + 12) % 12;
      meta += ' · Out ' + NOTE_NAMES[outRoot] + minor;
    }
    metaEl.textContent = meta;

    let max = 0;
    for (let i = 0; i < 12; i++) max = Math.max(max, keyInfo.chroma[i] || 0);
    bars.forEach((bar, i) => {
      const v = (keyInfo.chroma[i] || 0) / (max || 1);
      bar.querySelector('i').style.height = Math.round(v * 100) + '%';
      bar.classList.toggle('tonic', i === keyInfo.root);
    });
  }

  function render() {
    const st = state.st;
    const el = $('st');
    el.textContent = signed(st);
    el.className = st === 0 ? 'zero' : st < 0 ? 'flat' : '';
    $('interval').textContent = state.fine === 0 ? intervalName(st) : intervalName(st) + ' ' + signedCents(state.fine);
    $('ratio').textContent = '×' + Math.pow(2, (st + state.fine / 100) / 12).toFixed(3);
    $('knob').style.left = (50 + (st / RANGE) * 50) + '%';

    document.querySelectorAll('#presets button').forEach((b, i) =>
      b.classList.toggle('on', PRESETS[i].st === st));

    const rows = document.querySelectorAll('.meter');
    const vals = [
      Math.round(state.mix * 100) + '%',
      (state.fine > 0 ? '+' : state.fine < 0 ? '−' : '') + Math.abs(state.fine) + '¢',
      Math.round(state.vol * 100) + '%'
    ];
    const fills = [state.mix, (state.fine + 50) / 100, state.vol];
    rows.forEach((row, i) => {
      row.querySelector('b').style.width = Math.round(clamp(fills[i]) * 100) + '%';
      row.querySelector('em').textContent = vals[i];
    });

    $('flag-bypass').hidden = !state.bypass;
    $('flag-hold').hidden = !compare;
    renderKey();
    renderMonitor();
  }

  function renderGate() {
    const show = phase !== 'live';
    $('gate').hidden = !show;
    if (phase === 'starting') {
      $('gate-msg').textContent = 'Starting audio...';
      $('gate-btn').disabled = true;
      return;
    }
    $('gate-btn').disabled = false;
    if (phase === 'idle') {
      $('gate-btn').textContent = 'Start';
      $('gate-msg').textContent = mic === 'none' ? 'Microphone unavailable in preview. Launch on the device.' : 'Tap Start to enable audio input and output.';
    }
  }

  function renderMonitor() {
    clearTimeout(monitorTimer);
    monitorTimer = setTimeout(() => {
      try {
        const pending = sdk.monitor.set({
          E1: { label: 'Pitch', value: signed(state.st) + ' st' },
          E2: { label: 'Mix', value: Math.round(state.mix * 100) + '%' },
          E3: { label: 'Fine', value: signedCents(state.fine) },
          E4: { label: 'Volume', value: Math.round(state.vol * 100) + '%' },
          K1: { label: phase === 'live' ? 'Stop' : phase === 'error' ? 'Retry' : 'Start' },
          K2: { label: 'Bypass', pressed: state.bypass },
          K3: { label: 'Preset' },
          K4: { label: 'Compare', pressed: compare }
        });
        if (pending && typeof pending.catch === 'function') pending.catch(() => {});
      } catch (_) { /* monitor is optional */ }
    }, 40);
  }

  function drawMeter() {
    meter.inp *= 0.9;
    $('lvl-in').style.width = Math.round(clamp(Math.sqrt(meter.inp) * 1.5) * 100) + '%';
    requestAnimationFrame(drawMeter);
  }

  /* ── touch ─────────────────────────────────────────────────────────── */
  function wireTouch() {
    $('presets').addEventListener('click', (ev) => {
      const b = ev.target.closest('[data-preset]');
      if (!b) return;
      if (!engine) { void start(); }
      const p = PRESETS[Number(b.dataset.preset)];
      setPitch(p.st);
      setStatus(`Preset: ${p.name}(${intervalName(p.st)})`);
    });

    const bar = $('pitchbar');
    const pitchAt = (ev) => {
      const r = bar.getBoundingClientRect();
      const t = clamp((ev.clientX - r.left) / Math.max(1, r.width));
      return Math.round(t * RANGE * 2 - RANGE);
    };
    bar.addEventListener('pointerdown', (ev) => {
      if (!engine) { void start(); return; }
      dragging = true;
      try { bar.setPointerCapture(ev.pointerId); } catch (_) { /* older engine */ }
      setPitch(pitchAt(ev));
      setStatus(`Pitch ${signed(state.st)}(${intervalName(state.st)})`);
      ev.preventDefault();
    });
    bar.addEventListener('pointermove', (ev) => {
      if (!dragging) return;
      setPitch(pitchAt(ev));
      setStatus(`Pitch ${signed(state.st)}(${intervalName(state.st)})`);
    });
    const end = () => { dragging = false; };
    bar.addEventListener('pointerup', end);
    bar.addEventListener('pointercancel', end);

    $('gate-btn').addEventListener('click', () => { void start(); });
  }

  async function init() {
    build();
    wireTouch();
    sdk.controls.onEvent(handleControl);
    await load();
    setStatus(defaultStatus());
    render();
    renderGate();
    requestAnimationFrame(drawMeter);
    sdk.audio.onAvailable(() => {
      if (phase === 'live' || phase === 'error') void stop().then(() => start());
    });
    await sdk.ready();
    void start();
  }

  addEventListener('pagehide', () => { void stop(); });
  void init();
})();
