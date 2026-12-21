/* Body Vibes big-screen guide. Until the visitor starts, and after a start until the camera first finds them, the output
   shows a silent line drawing of how to play beside the prompt the device itself shows. Drawn in code; nothing loads. */
const LINE = '#cfcfcf', MUTED = '#6f6f6f', TEXT = '#e8e8e8', DIM = '#a8a8a8', PINK = '#ff1493';
const MONO = 'ui-monospace, "SFMono-Regular", Menlo, Consolas, "Liberation Mono", monospace', SANS = 'Arial, Helvetica, sans-serif';
const STAGES = new Set(['ready', 'starting', 'finding', 'error']), LOOP = 12;
const ease = t => t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t);
const span = (t, a, b) => ease((t - a) / (b - a));
const lerp = (a, b, k) => a + (b - a) * k;
const mix = (from, to, k) => { const a = parseInt(from.slice(1), 16), b = parseInt(to.slice(1), 16); return '#' + [16, 8, 0].map(s => Math.round(lerp(a >> s & 255, b >> s & 255, k)).toString(16).padStart(2, '0')).join(''); };

// A cue from the controlling instance: {stage, title, detail} as the device shows them; anything else is no cue.
export function readCue(value) {
  if (!value || typeof value !== 'object' || !STAGES.has(value.stage)) return null;
  const text = v => typeof v === 'string' ? v.slice(0, 200) : '';
  return {stage: value.stage, title: text(value.title), detail: text(value.detail)};
}

// The loop: left arm up (BASS), right arm up (MUSIC), both overhead (VOICE), then lean toward and away (TONE).
function motion(t) {
  const overhead = 2 * (span(t, 6.6, 7.4) - span(t, 9, 9.6));
  const left = span(t, .6, 1.2) - span(t, 3, 3.6) + overhead, right = span(t, 3.6, 4.2) - span(t, 6, 6.6) + overhead;
  const lean = span(t, 9.8, 10.4) - 2 * span(t, 10.6, 11.2) + span(t, 11.4, 11.9);
  const voice = ease((Math.min(left, right) - 1.4) / .4);
  return {left, right, lean, voice, bass: ease((left - .5) / .4) * (1 - voice), music: ease((right - .5) / .4) * (1 - voice)};
}
// Arm angles (degrees, screen space, y down) for lift 0 (down), 1 (hand beside the head) and 2 (overhead).
const UPPER = [100, 200, 245], FORE = [95, 250, 300];
const angleAt = (table, lift) => { const l = Math.max(0, Math.min(2, lift)), i = Math.min(1, Math.floor(l)); return lerp(table[i], table[i + 1], l - i) * Math.PI / 180; };
function limb(side, lift) {
  // Angles are drawn for the screen-left arm; the screen-right arm mirrors them.
  const a = angleAt(UPPER, lift), b = angleAt(FORE, lift), s = side < 0 ? 1 : -1;
  const shoulder = [28 * side, 0], elbow = [shoulder[0] + Math.cos(a) * 36 * s, Math.sin(a) * 36];
  return {shoulder, elbow, hand: [elbow[0] + Math.cos(b) * 34 * s, elbow[1] + Math.sin(b) * 34]};
}

function line(g, points, color, width) {
  g.strokeStyle = color; g.lineWidth = width; g.beginPath();
  points.forEach(([x, y], i) => i ? g.lineTo(x, y) : g.moveTo(x, y)); g.stroke();
}
function dot(g, [x, y], r, k) {
  g.fillStyle = 'rgba(255,20,147,.55)'; g.strokeStyle = PINK; g.lineWidth = 1.2 * k;
  g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.fill(); g.stroke();
}
// Viewfinder corners: the part of the visitor the camera must see.
function corners(g, x0, y0, x1, y1, color, k) {
  const c = 14 * k; g.strokeStyle = color; g.lineWidth = 1.5 * k;
  for (const [x, y, dx, dy] of [[x0, y0, 1, 1], [x1, y0, -1, 1], [x0, y1, 1, -1], [x1, y1, -1, -1]]) {
    g.beginPath(); g.moveTo(x, y + dy * c); g.lineTo(x, y); g.lineTo(x + dx * c, y); g.stroke();
  }
}
function wrap(g, text, max) {
  const lines = []; let current = '';
  for (const word of text.split(/\s+/).filter(Boolean)) {
    const next = current ? current + ' ' + word : word;
    if (current && g.measureText(next).width > max) { lines.push(current); current = word; } else current = next;
  }
  if (current) lines.push(current);
  return lines.slice(0, 3);
}
function spaced(g, size) { if ('letterSpacing' in g) g.letterSpacing = (size * .12).toFixed(1) + 'px'; }

// Draws the guide over whatever is on the canvas; alpha fades it in and out, reduced holds one still frame.
export function drawGuide(g, {width, height}, now, cue, alpha, reduced = false, colors = {}) {
  if (!cue || alpha <= .005) return;
  const unit = Math.min(width, height), titleSize = Math.max(12, Math.min(44, unit * .045)), detailSize = Math.max(11, Math.min(30, unit * .032));
  g.save(); g.globalAlpha = alpha; g.textAlign = 'center'; g.textBaseline = 'alphabetic';
  g.font = '500 ' + titleSize + 'px ' + MONO; spaced(g, titleSize);
  const titleLines = wrap(g, cue.title.toUpperCase(), width * .86);
  g.font = detailSize + 'px ' + SANS; if ('letterSpacing' in g) g.letterSpacing = '0px';
  const detailLines = wrap(g, cue.detail, width * .82);
  const textHeight = titleLines.length * titleSize * 1.35 + (detailLines.length ? detailSize * .7 + detailLines.length * detailSize * 1.45 : 0);
  const s = Math.max(.3, Math.min(width * (height > width ? .8 : .62) / 240, (height * .92 - textHeight - titleSize * 1.4) / 255)), block = 255 * s + titleSize * 1.4 + textHeight;
  const top = Math.max(height * .04, (height - block) / 2), cx = width / 2, cy = top + 95 * s;
  const still = reduced || cue.stage === 'error' || cue.stage === 'starting';
  const t = still ? (cue.stage === 'ready' || cue.stage === 'finding' ? 2 : 0) : (now / 1000) % LOOP, m = motion(t);
  const ink = cue.stage === 'error' ? MUTED : LINE, k = s, c = {bass: colors.bass || '#91d9cd', music: colors.synth || PINK, voice: colors.vocal || '#f1c66d'};
  // The figure, mirrored like the camera picture: its screen-left arm plays BASS, as on the device.
  g.save(); g.translate(cx, cy + 30 * s); const lean = 1 + m.lean * .2; g.scale(s * lean, s * lean); g.translate(0, -30);
  g.lineCap = 'round'; g.lineJoin = 'round';
  const w = 1.8 / lean, left = limb(-1, m.left), right = limb(1, m.right);
  if (m.voice > .01) {
    g.globalAlpha = alpha * m.voice * .7;
    for (let ring = 0; ring < 3; ring++) { g.strokeStyle = c.voice; g.lineWidth = 1.4 / lean; g.beginPath(); g.ellipse(0, 20, 70 + ring * 14 + Math.sin(now / 300 + ring) * (still ? 0 : 3), 46 + ring * 9, 0, 0, Math.PI * 2); g.stroke(); }
    g.globalAlpha = alpha;
  }
  g.strokeStyle = ink; g.lineWidth = w;
  g.beginPath(); g.arc(0, -38, 15, 0, Math.PI * 2); g.stroke();
  line(g, [[0, -23], [0, -4]], ink, w); line(g, [[-28, 0], [28, 0]], ink, w);
  line(g, [[-28, 0], [-20, 80], [20, 80], [28, 0]], ink, w);
  line(g, [[-14, 80], [-18, 125]], ink, w); line(g, [[14, 80], [18, 125]], ink, w);
  for (const [limbPoints, level, color] of [[left, m.bass, c.bass], [right, m.music, c.music]]) {
    const lit = Math.max(level, m.voice);
    line(g, [limbPoints.shoulder, limbPoints.elbow, limbPoints.hand], lit > .02 ? mix(ink, m.voice > level ? c.voice : color, lit) : ink, w * (1 + lit * .4));
    if (level > .02) { g.globalAlpha = alpha * level; g.strokeStyle = color; g.lineWidth = 1.4 / lean; for (const r of [9, 15]) { g.beginPath(); g.arc(...limbPoints.hand, r + (still ? 0 : Math.sin(now / 220 + r) * 1.5), 0, Math.PI * 2); g.stroke(); } g.globalAlpha = alpha; }
  }
  if (cue.stage !== 'error' && cue.stage !== 'starting') {
    if (m.left > .2 || m.voice > .2) dot(g, left.hand, 4.5, 1 / lean);
    if (m.right > .2 || m.voice > .2) dot(g, right.hand, 4.5, 1 / lean);
  }
  g.restore();
  // The four readouts along the device screen's bottom: BASS, MUSIC, VOICE and TONE.
  const labelY = cy + 150 * s, labelSize = Math.max(9, 9.5 * s);
  g.font = '600 ' + labelSize + 'px ' + MONO; spaced(g, labelSize);
  [['BASS', m.bass, c.bass], ['MUSIC', m.music, c.music], ['VOICE', m.voice, c.voice], ['TONE', Math.abs(m.lean), c.voice]].forEach(([name, level, color], i) => {
    const x = cx + (i - 1.5) * 58 * s, lit = cue.stage === 'error' ? 0 : level;
    g.fillStyle = lit > .02 ? mix(DIM, color, lit) : MUTED; g.fillText(name, x, labelY);
    g.fillStyle = '#2c2c2c'; g.fillRect(x - 21 * s, labelY + 6 * s, 42 * s, 2 * s);
    if (name === 'TONE') { g.fillStyle = lit > .02 ? color : MUTED; g.fillRect(x + m.lean * 18 * s - 2 * s, labelY + 3.5 * s, 4 * s, 7 * s); }
    else if (lit > .02) { g.fillStyle = color; g.fillRect(x - 21 * s, labelY + 6 * s, 42 * s * lit, 2 * s); }
  });
  if (cue.stage === 'starting' || cue.stage === 'finding') {
    const pulse = cue.stage === 'starting' && !reduced ? .55 + .45 * Math.sin(now / 420) : 1;
    g.globalAlpha = alpha * pulse; corners(g, cx - 92 * s, cy - 92 * s, cx + 92 * s, cy + 60 * s, PINK, s); g.globalAlpha = alpha;
  }
  // The device's own prompt: the title says what to do, the detail which key starts it.
  let y = cy + 160 * s + titleSize * 1.4;
  g.font = '500 ' + titleSize + 'px ' + MONO; spaced(g, titleSize); g.fillStyle = cue.stage === 'error' ? PINK : TEXT;
  for (const text of titleLines) { g.fillText(text, cx, y); y += titleSize * 1.35; }
  g.font = detailSize + 'px ' + SANS; if ('letterSpacing' in g) g.letterSpacing = '0px'; g.fillStyle = DIM; y += detailSize * .5;
  for (const text of detailLines) { g.fillText(text, cx, y); y += detailSize * 1.45; }
  g.restore();
}

