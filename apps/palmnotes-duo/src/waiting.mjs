/* PalmNotes Duo big-screen guide. Until the visitor starts, and after a start until the camera first sees a hand play,
   the output shows a silent line drawing of how to play beside the prompt the device itself shows. Drawn in code. */
const LINE = '#cfcfcf', MUTED = '#6f6f6f', TEXT = '#e8e8e8', DIM = '#a8a8a8', PINK = '#ff1493';
const MONO = 'ui-monospace, "SFMono-Regular", Menlo, Consolas, "Liberation Mono", monospace', SANS = 'Arial, Helvetica, sans-serif';
const STAGES = new Set(['ready', 'starting', 'finding', 'error']), LOOP = 15;
const ease = t => t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t);
const span = (t, a, b) => ease((t - a) / (b - a));
const lerp = (a, b, k) => a + (b - a) * k;
// Finger extension [thumb, index, middle, ring, pinky] for each note's gesture; OK closes thumb and index into a ring.
const SHAPES = {1: [0, 1, 0, 0, 0], 2: [0, 1, 1, 0, 0], 3: [0, 1, 1, 1, 0], 4: [0, 1, 1, 1, 1], 5: [1, 1, 1, 1, 1], 6: [1, 0, 0, 0, 1], 7: [.35, .35, 1, 1, 1]};

export function readCue(value) {
  if (!value || typeof value !== 'object' || !STAGES.has(value.stage)) return null;
  const text = v => typeof v === 'string' ? v.slice(0, 200) : '';
  return {stage: value.stage, title: text(value.title), detail: text(value.detail), hand: value.hand === 'right' ? 'right' : 'left'};
}

// The loop: the melody hand plays Do to Si over the row (1–5 fingers, shaka, OK), returns to Do, then the other hand
// lifts its thumb for +1 and turns it down for −1.
function motion(t) {
  const step = 1.2, notes = 7, sweep = Math.min(notes - 1, t / step);
  let index = Math.min(notes, Math.floor(t / step) + 1), from = Math.max(1, index - 1), k = ease(((t / step) % 1) / .3);
  let x = lerp(Math.floor(sweep), Math.min(notes - 1, Math.floor(sweep) + 1), ease(((t / step) % 1 - .7) / .3));
  if (t >= notes * step) { index = 1; from = 7; k = span(t, 8.4, 9); x = lerp(6, 0, span(t, 8.4, 9.2)); }
  const shape = SHAPES[from].map((v, i) => lerp(v, SHAPES[index][i], index === from ? 1 : k));
  const thumb = span(t, 9.6, 10.2) - span(t, 10.9, 11.4) - span(t, 11.8, 12.4) + span(t, 13.1, 13.6);
  const ok = index === 7 ? k : from === 7 ? 1 - k : 0;
  return {note: index, x, shape, ok, octave: thumb > .5 ? 1 : thumb < -.5 ? -1 : 0, thumb};
}

function capsule(g, x, y, w, length, angle) {
  g.save(); g.translate(x, y); g.rotate(angle); const r = w / 2;
  g.beginPath(); g.moveTo(-r, 0); g.lineTo(-r, -length + r); g.arc(0, -length + r, r, Math.PI, 0); g.lineTo(r, 0); g.stroke(); g.restore();
}
// An open hand, palm toward the viewer, thumb on the side facing the middle of the screen (inner: +1 right, -1 left).
function hand(g, x, y, shape, ok, inner, ink) {
  g.strokeStyle = ink; g.lineWidth = 1.6; g.lineJoin = 'round'; g.lineCap = 'round';
  g.beginPath(); g.roundRect ? g.roundRect(x - 17, y - 15, 34, 32, 8) : g.rect(x - 17, y - 15, 34, 32); g.stroke();
  const lengths = [24, 27, 25, 20], tips = [];
  [1, 2, 3, 4].forEach((finger, i) => {
    const fx = x + (inner > 0 ? -12.5 + i * 8.3 : 12.5 - i * 8.3), length = 5 + shape[finger] * lengths[i];
    capsule(g, fx, y - 15, 7, length, 0); tips[finger] = [fx, y - 15 - length + 3.5];
  });
  const thumbLength = 9 + shape[0] * 14, angle = inner * lerp(1.45, .62, shape[0]);
  capsule(g, x + inner * 15, y + 6, 8, thumbLength, angle);
  tips[0] = [x + inner * 15 + Math.sin(angle) * (thumbLength - 4), y + 6 - Math.cos(angle) * (thumbLength - 4)];
  if (ok > .02) { g.globalAlpha *= ok; g.beginPath(); g.arc(x + inner * 7, y - 22, 6.5, 0, Math.PI * 2); g.stroke(); g.globalAlpha /= ok; tips[1] = [x + inner * 7, y - 28]; }
  return tips;
}
// A fist with the thumb up (d 1), across (0) or down (-1).
function fist(g, x, y, d, inner, ink) {
  g.strokeStyle = ink; g.lineWidth = 1.6; g.lineJoin = 'round'; g.lineCap = 'round';
  g.beginPath(); g.roundRect ? g.roundRect(x - 15, y - 13, 30, 28, 8) : g.rect(x - 15, y - 13, 30, 28); g.stroke();
  for (let i = 0; i < 4; i++) capsule(g, x - 10.5 + i * 7, y - 13, 6.5, 6, 0);
  const length = 9 + Math.abs(d) * 13, angle = d >= 0 ? inner * lerp(1.57, 0, d) : inner * lerp(1.57, Math.PI, -d);
  capsule(g, x + inner * 13, y + 2, 8, length, angle);
  return [x + inner * 13 + Math.sin(angle) * (length - 4), y + 2 - Math.cos(angle) * (length - 4)];
}
function dot(g, [x, y]) {
  g.fillStyle = 'rgba(255,20,147,.55)'; g.strokeStyle = PINK; g.lineWidth = 1.2;
  g.beginPath(); g.arc(x, y, 4.5, 0, Math.PI * 2); g.fill(); g.stroke();
}
function corners(g, x0, y0, x1, y1, k) {
  const c = 14 * k; g.strokeStyle = PINK; g.lineWidth = 1.5 * k;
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

// notes and registers come from instrument.json, so the drawing names and colours the notes as the device does.
export function drawGuide(g, {width, height}, now, cue, alpha, reduced, {notes, registers}) {
  if (!cue || alpha <= .005 || !notes?.length) return;
  const unit = Math.min(width, height), titleSize = Math.max(12, Math.min(44, unit * .045)), detailSize = Math.max(11, Math.min(30, unit * .032));
  g.save(); g.globalAlpha = alpha; g.textAlign = 'center'; g.textBaseline = 'alphabetic';
  g.font = '500 ' + titleSize + 'px ' + MONO; spaced(g, titleSize);
  const titleLines = wrap(g, cue.title.toUpperCase(), width * .86);
  g.font = detailSize + 'px ' + SANS; if ('letterSpacing' in g) g.letterSpacing = '0px';
  const detailLines = wrap(g, cue.detail, width * .82);
  const textHeight = titleLines.length * titleSize * 1.35 + (detailLines.length ? detailSize * .7 + detailLines.length * detailSize * 1.45 : 0);
  // The scene is 360 x 205 units: the note row and melody hand on the melody side, the octave column on the other,
  // far enough apart that the melody hand never reaches the fist and the fist never drops into the row.
  const portrait = height > width, s = Math.max(.3, Math.min(width * (portrait ? .9 : .7) / 360, (height * .92 - textHeight - titleSize * 1.6) / 205));
  const block = 205 * s + titleSize * 1.6 + textHeight, top = Math.max(height * .04, (height - block) / 2), cx = width / 2;
  const still = reduced || cue.stage === 'error' || cue.stage === 'starting';
  const m = motion(still ? 3.2 : (now / 1000) % LOOP), side = cue.hand === 'right' ? 1 : -1, ink = cue.stage === 'error' ? MUTED : LINE;
  g.save(); g.translate(cx, top); g.scale(s, s);
  // Notes: Do to Si along the row, the sounding one filled in its colour.
  const rowY = 172, sounding = cue.stage === 'error' ? 0 : m.note;
  const row = i => side * 60 + (i - 3) * 30;
  notes.forEach((note, i) => {
    const x = row(i), lit = note.id === sounding;
    g.lineWidth = 1.5; g.strokeStyle = lit ? note.color : MUTED; g.fillStyle = lit ? note.color + '55' : 'transparent';
    g.beginPath(); g.arc(x, rowY, 11, 0, Math.PI * 2); g.fill(); g.stroke();
    g.font = '600 9px ' + MONO; spaced(g, 9); g.fillStyle = lit ? note.color : DIM; g.fillText(note.name.toUpperCase(), x, rowY + 27);
  });
  // The melody hand above the row, over the note it plays, with that note's gesture name.
  const handX = row(m.x), handY = 104, inner = -side;
  const tips = hand(g, handX, handY, m.shape, m.ok, inner, ink);
  const playing = notes.find(n => n.id === sounding);
  g.font = '600 9px ' + MONO; spaced(g, 9); g.fillStyle = playing ? playing.color : DIM; g.fillText((playing?.label || '').toUpperCase(), handX, 30);
  if (!still || cue.stage === 'ready' || cue.stage === 'finding') {
    const top = [1, 2, 3, 4, 0].filter(i => m.shape[i] > .5 && tips[i]).map(i => tips[i]).sort((a, b) => a[1] - b[1])[0];
    if (top && cue.stage !== 'error') dot(g, top);
  }
  // The octave ladder and the other hand beside it.
  const ladderX = -side * 158, fistX = -side * 108, levels = [...(registers || [])].sort((a, b) => b.octave - a.octave);
  const levelY = octave => 88 - octave * 38, fistY = levelY(0) - m.thumb * 38;
  levels.forEach(register => {
    const lit = cue.stage !== 'error' && register.octave === m.octave;
    g.font = '600 10px ' + MONO; spaced(g, 10); g.fillStyle = lit ? PINK : DIM; g.fillText(register.display, ladderX, levelY(register.octave) + 4);
    if (lit) { g.strokeStyle = PINK; g.lineWidth = 1.2; g.beginPath(); g.moveTo(ladderX - 22, levelY(register.octave) + 9); g.lineTo(ladderX + 22, levelY(register.octave) + 9); g.stroke(); }
  });
  const thumbTip = fist(g, fistX, fistY, m.thumb, side, ink);
  if (cue.stage !== 'error' && Math.abs(m.thumb) > .5) dot(g, thumbTip);
  if (cue.stage === 'starting' || cue.stage === 'finding') {
    const pulse = cue.stage === 'starting' && !reduced ? .55 + .45 * Math.sin(now / 420) : 1;
    g.globalAlpha = alpha * pulse; corners(g, -178, 8, 178, 205, 1); g.globalAlpha = alpha;
  }
  g.restore();
  let y = top + 205 * s + titleSize * 1.6;
  g.font = '500 ' + titleSize + 'px ' + MONO; spaced(g, titleSize); g.fillStyle = cue.stage === 'error' ? PINK : TEXT;
  for (const text of titleLines) { g.fillText(text, cx, y); y += titleSize * 1.35; }
  g.font = detailSize + 'px ' + SANS; if ('letterSpacing' in g) g.letterSpacing = '0px'; g.fillStyle = DIM; y += detailSize * .5;
  for (const text of detailLines) { g.fillText(text, cx, y); y += detailSize * 1.45; }
  g.restore();
}

