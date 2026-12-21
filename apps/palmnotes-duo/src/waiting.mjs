/* PalmNotes Duo big-screen guide. Until the visitor starts, and after a start until the camera first sees a hand play,
   the output shows a silent line drawing of how to play above the prompt the device itself shows. The hands are the
   tracked hands the visitor is about to see, idealised. Drawn in code; nothing loads. */
const INK = '#ece8e1', BACK = '#111111', TEXT = '#f2efea', QUIET = '#9d9993', MUTED = '#6a6762', PINK = '#ff1493';
const MONO = 'ui-monospace, "SFMono-Regular", Menlo, Consolas, "Liberation Mono", monospace', SANS = 'Arial, Helvetica, sans-serif';
const STAGES = new Set(['ready', 'starting', 'finding', 'error']);
const LOOP = 15, STILL = 10.8, TAU = 2 * Math.PI, RAD = Math.PI / 180;
const lerp = (a, b, k) => a + (b - a) * k;
const ease = t => t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t);
const span = (t, a, b) => ease((t - a) / (b - a));

export function readCue(value) {
  if (!value || typeof value !== 'object' || !STAGES.has(value.stage)) return null;
  const text = v => typeof v === 'string' ? v.slice(0, 200) : '';
  return {stage: value.stage, title: text(value.title), detail: text(value.detail), hand: value.hand === 'right' ? 'right' : 'left'};
}

// ---- Hand poses -----------------------------------------------------------------------------------------------------
// Palm coordinates: the wrist is the origin, the fingers point up and the thumb is on the right.
// A finger is its four joints from knuckle to tip, then its outline as three curves from one web to the next.
const finger = (joints, outline) => ({joints, outline});
const OPEN = [null,
  finger([31,-84, 41,-124, 46,-147, 49,-165], [28,-110, 35,-146, 41,-167, 44,-178, 59,-176, 58,-163, 55,-137, 43,-104, 41,-78]),
  finger([8,-89, 9,-132, 9,-158, 8,-179], [0,-114, -1,-156, 0,-179, 0,-191, 16,-192, 17,-179, 19,-151, 17,-111, 21,-89]),
  finger([-15,-85, -22,-124, -27,-148, -32,-167], [-33,-108, -37,-139, -40,-165, -42,-177, -27,-181, -24,-169, -17,-143, -13,-113, -4,-90]),
  finger([-36,-75, -50,-103, -59,-120, -65,-135], [-50,-94, -66,-112, -72,-132, -76,-142, -64,-147, -58,-138, -48,-123, -35,-94, -26,-82]),
];
const CURLED = [null,
  finger([30,-78, 33,-104, 27,-86, 23,-70], [21,-96, 21,-103, 23,-108, 27,-118, 42,-116, 43,-103, 44,-94, 42,-87, 41,-78]),
  finger([7,-83, 10,-110, 4,-91, 1,-68], [-4,-99, -4,-106, -2,-112, 2,-124, 20,-123, 21,-110, 22,-103, 21,-95, 21,-89]),
  finger([-15,-78, -13,-105, -18,-87, -20,-64], [-26,-92, -26,-100, -24,-107, -21,-118, -5,-118, -4,-106, -3,-101, -4,-96, -4,-90]),
  finger([-35,-69, -35,-93, -38,-79, -39,-60], [-46,-84, -46,-90, -45,-95, -43,-106, -28,-106, -26,-96, -25,-91, -26,-88, -26,-82]),
];
const SHAKA_PINKY = finger([-36,-75, -58,-100, -72,-114, -86,-126], [-54,-88, -81,-105, -92,-121, -99,-131, -88,-140, -80,-132, -60,-114, -42,-95, -26,-82]);
const OK_MIDDLE = finger([8,-89, 8,-131, 10,-156, 14,-175], [-1,-119, -3,-147, 6,-177, 9,-189, 24,-187, 23,-174, 20,-149, 16,-121, 21,-89]);
// The OK sign: the index finger and the thumb lie on one circle, and their pads touch at its right.
const RING_X = 60, RING_Y = -79, RING = 29, HOLE = 19.6;
const OK_INDEX = finger([31,-84, 47.7,-105.3, 74.5,-104.1, 88.4,-85], [25,-138, 97,-131, 98,-80, 98,-68, 79.6,-68, 79.6,-80, 79.6,-105, 41,-105, 41,-78]);
// On its way there and back the index finger reaches out before it comes down.
const REACH = finger([31,-84, 39,-114, 52,-123, 68,-123], [24,-122, 44,-138, 71,-132, 83,-129, 79,-112, 66,-115, 56,-118, 44,-106, 41,-78]);

// The thumb swings, so it is kept as angles: its root x, y, then each bone's angle (degrees, up from the right) and length;
// then the direction its inside leaves the web beside the index finger, and the direction its outside leaves the wrist.
const THUMB_OPEN = [27,-25, 35,33, 47.7,29.7, 49.6,26.2, 0,30, 16,-32];
const THUMB_SHAKA = [27,-23, 32,32, 22,29, 20.5,25.6, 0,34, 18,-28];
const THUMB_OK = [26,-26, 33.3,43.7, 26.8,21.3, 62.8,15, 0,21, 22,-30];
const THUMB_OUT = [26,-24, 37,30, 28,25, 19,25, 0,30, 14,-30];
const THUMB_FOLDED = [27,-22, 61,27, 140,25, 180,26, 0,30, 9,-34];
const WRIST_X = 33, WRIST_Y = -12, THUMB_RADII = [10.4, 9.8, 9.2], THUMB_FOLDED_RADII = [11, 10.8, 10.2], WEB = [41, -78], CREASE = [21.5,-43.5, 11.5,-49.8], CREASE_END = [29, -34];

const NOTE_POSES = [
  [THUMB_FOLDED, OPEN[1], CURLED[2], CURLED[3], CURLED[4]],
  [THUMB_FOLDED, OPEN[1], OPEN[2], CURLED[3], CURLED[4]],
  [THUMB_FOLDED, OPEN[1], OPEN[2], OPEN[3], CURLED[4]],
  [THUMB_FOLDED, OPEN[1], OPEN[2], OPEN[3], OPEN[4]],
  [THUMB_OPEN, OPEN[1], OPEN[2], OPEN[3], OPEN[4]],
  [THUMB_SHAKA, CURLED[1], CURLED[2], CURLED[3], SHAKA_PINKY],
  [THUMB_OK, OK_INDEX, OK_MIDDLE, OPEN[3], OPEN[4]],
];
const OK_POSE = NOTE_POSES[6];

// The loop: Do to Si, back to Do, then Sol is held while the other hand lifts its thumb and turns it down.
const BEATS = [0, 1.2, 2.45, 3.7, 4.95, 6.18, 7.44, 9, 10.02, LOOP], KEYS = [0, 1, 2, 3, 4, 5, 6, 0, 4, 0];

// ---- The posed hand, reused for both hands --------------------------------------------------------------------------
const joints = new Float32Array(42), fold = new Float32Array(5), outline = new Float32Array(90);
const thumb = new Float32Array(12), leaving = new Float32Array(2), inner = new Float32Array(8), outer = new Float32Array(8);
let contact = 0, crease = 0;

function poseFinger(i, from, to, t) {
  let k = ease(t);
  if (from !== to && (from === OK_INDEX || to === OK_INDEX)) {
    if (t < .5) { to = REACH; k = ease(t * 2); } else { from = REACH; k = ease(t * 2 - 1); }
  }
  fold[i] = lerp(+(from === CURLED[i]), +(to === CURLED[i]), k);
  const j = i * 8 + 2, o = i * 18;
  for (let n = 0; n < 8; n++) joints[j + n] = lerp(from.joints[n], to.joints[n], k);
  for (let n = 0; n < 18; n++) outline[o + n] = lerp(from.outline[n], to.outline[n], k);
  if (from === to || !fold[i]) return;
  // Half way between curled and straight the finger points at the viewer and looks shorter.
  const bend = Math.sin(Math.PI * k);
  joints[j + 3] -= 8 * bend;
  if (from === REACH || to === REACH) { joints[j + 6] += 6 * bend; joints[j + 7] -= 16 * bend; return; }
  joints[j + 7] += 3 * bend;
  for (let n = 3; n <= 13; n += 2) outline[o + n] += (i === 4 ? 9 : 13) * bend;
}
function poseThumb(from, to, k) {
  for (let n = 0; n < 12; n++) thumb[n] = lerp(from[n], to[n], k);
  fold[0] = lerp(+(from === THUMB_FOLDED), +(to === THUMB_FOLDED), k);
  // In the OK sign the last pad turns up to meet the index finger.
  const pad = lerp(thumb[6], 84, contact);
  let x = joints[2] = thumb[0], y = joints[3] = thumb[1];
  for (let bone = 0; bone < 3; bone++) {
    const angle = thumb[2 + bone * 2], length = thumb[3 + bone * 2], next = bone < 2 ? thumb[4 + bone * 2] : 2 * pad - angle;
    x += Math.cos(angle * RAD) * length; y -= Math.sin(angle * RAD) * length;
    joints[4 + bone * 2] = x; joints[5 + bone * 2] = y;
    // Each joint gives both outlines a point, square to the bend.
    const across = (angle + next) / 2 * RAD, radius = lerp(THUMB_RADII[bone], THUMB_FOLDED_RADII[bone], fold[0]), n = 2 + bone * 2;
    inner[n] = x - Math.sin(across) * radius; inner[n + 1] = y - Math.cos(across) * radius;
    outer[n] = x + Math.sin(across) * radius; outer[n + 1] = y + Math.cos(across) * radius;
  }
  thumb[6] = pad;
  outer[0] = WRIST_X; outer[1] = WRIST_Y;
  // Coming in, the thumb closes the web beside the index finger; over the palm its inside is one short crease.
  crease = span(fold[0], .22, .5);
  const settled = span(fold[0], .5, 1);
  for (let n = 0; n < 4; n++) inner[2 + n] = lerp(inner[2 + n], CREASE[n], settled);
  for (let n = 0; n < 2; n++) {
    inner[n] = lerp(WEB[n], CREASE_END[n], crease);
    leaving[n] = lerp(thumb[8 + n], inner[2 + n] - inner[n], crease);
  }
}
function poseHand(from, to, phase) {
  contact = from === OK_POSE ? 1 - span(phase, 0, .45) : to === OK_POSE ? span(phase, .5, .95) : 0;
  poseThumb(from[0], to[0], ease(phase / .9));
  // As the pads meet, the inside of the thumb rounds into the lower half of the ring.
  if (contact) for (let n = 2; n < 6; n += 2) {
    const angle = (177 - 28.5 * n) * RAD;
    inner[n] = lerp(inner[n], RING_X + HOLE * Math.cos(angle), contact); inner[n + 1] = lerp(inner[n + 1], RING_Y + HOLE * Math.sin(angle), contact);
  }
  for (let i = 1; i < 5; i++) poseFinger(i, from[i], to[i], (phase - i * .025) / .9);
}

// ---- Drawing a hand -------------------------------------------------------------------------------------------------
// The forearm fades out below the wrist. Paints are made once and kept; they follow the hand's own coordinates.
const FOREARM = 30, paints = new Map();
let paintsFor = null;
function paint(g, key, make) {
  if (paintsFor !== g) { paints.clear(); paintsFor = g; }
  let value = paints.get(key);
  if (!value) paints.set(key, value = make());
  return value;
}
const fade = (g, color) => paint(g, color, () => {
  const gradient = g.createLinearGradient(0, -10, 0, 25);
  gradient.addColorStop(0, color); gradient.addColorStop(1, color + '00');
  return gradient;
});
const ballShade = g => paint(g, 'ball', () => {
  const gradient = g.createLinearGradient(0, -39, 0, -10);
  gradient.addColorStop(0, INK + '00'); gradient.addColorStop(.4, INK); gradient.addColorStop(1, INK + '00');
  return gradient;
});
const GLOW_Y = -84, GLOW = 100;
const glow = (g, color) => paint(g, 'glow' + color, () => {
  const gradient = g.createRadialGradient(0, GLOW_Y, 0, 0, GLOW_Y, GLOW);
  gradient.addColorStop(0, color + '34'); gradient.addColorStop(.5, color + '18'); gradient.addColorStop(1, color + '00');
  return gradient;
});

// A curve between two points that leaves and arrives along the given directions.
function sweep(g, x0, y0, dx0, dy0, x1, y1, dx1, dy1) { g.bezierCurveTo(x0 + dx0 / 3, y0 + dy0 / 3, x1 - dx1 / 3, y1 - dy1 / 3, x1, y1); }
// The thumb from its web or crease round the tip to the wrist; the first stretch can be drawn on its own.
function traceThumb(g, part = 'all') {
  const a = inner, b = outer, tip = thumb[6] * RAD, cx = Math.cos(tip), cy = -Math.sin(tip);
  const ax1 = (a[4] - a[0]) / 2, ay1 = (a[5] - a[1]) / 2, ax2 = (a[6] - a[2]) / 2, ay2 = (a[7] - a[3]) / 2, al = Math.hypot(a[6] - a[4], a[7] - a[5]);
  const bx1 = (b[4] - b[0]) / 2, by1 = (b[5] - b[1]) / 2, bx2 = (b[6] - b[2]) / 2, by2 = (b[7] - b[3]) / 2, bl = Math.hypot(b[6] - b[4], b[7] - b[5]);
  g.moveTo(a[0], a[1]);
  if (part === 'rest') g.moveTo(a[2], a[3]); else sweep(g, a[0], a[1], leaving[0], leaving[1], a[2], a[3], ax1, ay1);
  if (part === 'crease') return;
  sweep(g, a[2], a[3], ax1, ay1, a[4], a[5], ax2, ay2);
  sweep(g, a[4], a[5], ax2, ay2, a[6], a[7], cx * al, cy * al);
  g.arc(joints[8], joints[9], lerp(THUMB_RADII[2], THUMB_FOLDED_RADII[2], fold[0]), -tip - Math.PI / 2, -tip + Math.PI / 2);
  sweep(g, b[6], b[7], -cx * bl, -cy * bl, b[4], b[5], -bx2, -by2);
  sweep(g, b[4], b[5], -bx2, -by2, b[2], b[3], -bx1, -by1);
  sweep(g, b[2], b[3], -bx1, -by1, b[0], b[1], -thumb[10], -thumb[11]);
}
function traceForearm(g) { g.bezierCurveTo(WRIST_X - thumb[10] * .4, WRIST_Y - thumb[11] * .4, 23, 13, 26, FOREARM); }
// Up the little-finger side and over the four fingers.
function tracePalm(g) {
  g.moveTo(-26, FOREARM); g.bezierCurveTo(-23, 14, -23, 4, -29, -14); g.bezierCurveTo(-36, -34, -42.5, -50, -46, -74);
  for (let i = 4; i > 0; i--) for (let n = i * 18; n < i * 18 + 18; n += 6) {
    g.bezierCurveTo(outline[n], outline[n + 1], outline[n + 2], outline[n + 3], outline[n + 4], outline[n + 5]);
  }
}
const SEAMS = [41, 21, -4, -26, -45], WEBS = [-78, -89, -90, -82, -74], TUCKED = [0, -57, -53, -55, -62], TIPS = [37, 20, -4, -25, -43];
function drawOutline(g, w, alpha) {
  // The hand hides the sound behind it.
  g.beginPath(); tracePalm(g); g.lineTo(WRIST_X, WRIST_Y); traceForearm(g); g.closePath(); traceThumb(g); g.closePath();
  g.globalAlpha = alpha; g.fillStyle = fade(g, BACK); g.fill();
  g.globalAlpha = alpha * .05; g.fillStyle = fade(g, INK); g.fill();

  g.strokeStyle = fade(g, INK); g.lineWidth = w; g.globalAlpha = alpha * .92;
  g.beginPath(); traceThumb(g, crease ? 'rest' : 'all'); traceForearm(g); g.stroke();
  if (crease) {
    // The crease runs out into the palm.
    const runOut = g.createLinearGradient(inner[0], inner[1], inner[2], inner[3]);
    runOut.addColorStop(0, INK + Math.round(255 * (1 - crease)).toString(16).padStart(2, '0')); runOut.addColorStop(1, INK);
    g.strokeStyle = runOut; g.beginPath(); traceThumb(g, 'crease'); g.stroke(); g.strokeStyle = fade(g, INK);
  }
  // The thumb lies in front, so the rest of the outline stops at its edge.
  g.save(); g.beginPath(); traceThumb(g); g.closePath(); g.rect(-130, -210, 270, 270); g.clip('evenodd');
  g.beginPath(); tracePalm(g);
  if (crease > .5) g.bezierCurveTo(41, -68, 45, -60, 48, -46);
  g.stroke();
  g.lineWidth = w * .85;
  for (let i = 1; i < 5; i++) {
    // A curled finger comes back over the palm, further when no thumb holds it.
    const curl = span(fold[i], .5, 1);
    if (!curl) continue;
    const left = SEAMS[i], right = SEAMS[i - 1], end = lerp(TUCKED[i], -71, fold[0]);
    const tipLeft = lerp(TIPS[i], left, fold[0]), tipRight = lerp(TIPS[i - 1], right, fold[0]);
    g.globalAlpha = alpha * curl * .8;
    g.beginPath();
    // The outer edge of the little finger is the edge of the palm.
    if (i === 4) g.moveTo(tipLeft, end); else { g.moveTo(left, WEBS[i]); g.quadraticCurveTo(tipLeft, end - 10, tipLeft, end); }
    // The folded thumb covers the end of the index finger.
    if (i > 1 || crease < .5) g.bezierCurveTo(tipLeft, end + 16, tipRight, end + 16, tipRight, end);
    g.stroke();
    const seam = 1 - (i === 1 ? fold[0] : span(fold[i - 1], .5, 1));
    if (seam) { g.globalAlpha *= seam; g.beginPath(); g.moveTo(tipRight, end); g.quadraticCurveTo(tipRight, end - 10, right, WEBS[i - 1]); g.stroke(); }
  }
  // The ball of the thumb, seen when the fingertips rest against it.
  const ball = (1 - fold[0]) * span(fold[1], .5, 1);
  if (ball) { g.globalAlpha = alpha * ball * .5; g.strokeStyle = ballShade(g); g.beginPath(); g.moveTo(17, -39); g.quadraticCurveTo(5, -27, 7, -10); g.stroke(); }
  g.restore();
}
function dot(g, x, y, r) { g.moveTo(x + r, y); g.arc(x, y, r, 0, TAU); }
// A bone runs straight, except round the OK ring, where it follows the circle.
function bone(g, a, b, curved) {
  const ax = joints[a], ay = joints[a + 1], bx = joints[b], by = joints[b + 1];
  if (!curved) { g.lineTo(bx, by); return; }
  const mx = (ax + bx) / 2 - RING_X, my = (ay + by) / 2 - RING_Y, k = 1 + contact * (RING * RING / (mx * mx + my * my) - 1);
  g.quadraticCurveTo(RING_X + mx * k, RING_Y + my * k, bx, by);
}
function traceFinger(g, i) {
  const j = i * 8 + 2;
  g.moveTo(joints[j], joints[j + 1]);
  for (let n = 0; n < 3; n++) bone(g, j + n * 2, j + n * 2 + 2, contact > 0 && (i === 1 || (i === 0 && n > 0)));
}
function drawBones(g, connections, color, w, alpha, strength) {
  // The palm's own bones show while the thumb is clear of it.
  const palm = 1 - span(fold[0], .02, .3);
  g.strokeStyle = INK; g.lineWidth = w * .7;
  for (const [a, b] of connections) {
    const root = a === 0;
    if (!root && b - a !== 4) continue;
    const shown = (1 - span(Math.max(root ? 0 : fold[(a - 1) / 4], fold[(b - 1) / 4]), .04, .22)) * (root ? palm : 1);
    if (!shown) continue;
    g.globalAlpha = alpha * .5 * shown;
    g.beginPath(); g.moveTo(joints[2 * a], joints[2 * a + 1]); g.lineTo(joints[2 * b], joints[2 * b + 1]); g.stroke();
  }
  if (contact > .5) {
    // Thumb and index finger close one ring of light.
    const closed = alpha * strength * span(contact, .5, 1);
    g.strokeStyle = color; g.lineWidth = w * 5; g.globalAlpha = closed * .16;
    g.beginPath(); g.arc(RING_X, RING_Y, RING, 0, TAU); g.stroke();
    g.lineWidth = w * 1.2; g.globalAlpha = closed;
    g.beginPath(); g.arc(RING_X, RING_Y, RING, 85 * RAD, 190 * RAD); g.stroke();
  }
  for (let i = 0; i < 5; i++) {
    const shown = alpha * (1 - span(fold[i], .04, .22));
    if (!shown) continue;
    const j = i * 8 + 2, tipX = joints[j + 6], tipY = joints[j + 7];
    g.beginPath(); traceFinger(g, i);
    g.strokeStyle = INK; g.lineWidth = w * .7; g.globalAlpha = shown * .5; g.stroke();
    g.strokeStyle = color; g.lineWidth = w * 1.2; g.globalAlpha = shown * strength; g.stroke();
    g.beginPath(); for (let n = j; n < j + 6; n += 2) dot(g, joints[n], joints[n + 1], 2.1);
    g.fillStyle = BACK; g.strokeStyle = INK; g.lineWidth = w * .8; g.globalAlpha = shown; g.fill(); g.stroke();
    g.beginPath(); dot(g, tipX, tipY, 2.4); g.fillStyle = INK; g.fill();
    g.fillStyle = color; g.globalAlpha = shown * strength;
    g.beginPath(); dot(g, tipX, tipY, 3.8); g.fill();
    g.globalAlpha = shown * strength * .18; g.beginPath(); dot(g, tipX, tipY, 8); g.fill();
  }
  if (palm) {
    g.beginPath(); dot(g, 0, 0, 3.2);
    g.fillStyle = BACK; g.strokeStyle = INK; g.lineWidth = w * .8; g.globalAlpha = alpha * palm; g.fill(); g.stroke();
  }
}
function drawHand(g, connections, color, w, alpha, strength, light) {
  drawOutline(g, w, alpha);
  if (strength > .01) { g.globalAlpha = alpha * strength * light; g.fillStyle = glow(g, color); g.fillRect(-GLOW, GLOW_Y - GLOW, 2 * GLOW, 2 * GLOW); }
  drawBones(g, connections, color, w, alpha, strength);
}
// Sound leaves the palm as rings that widen and fade, and stay clear of the readouts.
function ripples(g, x, y, color, radius, phase, w, alpha) {
  if (alpha <= .01) return;
  g.strokeStyle = color; g.lineWidth = w * .8;
  for (let i = 0; i < 3; i++) {
    const k = (phase + i) / 3;
    g.globalAlpha = alpha * .5 * Math.sin(Math.PI * k) ** 2;
    g.beginPath(); g.arc(x, y, radius * (.4 + .6 * k), 0, TAU); g.stroke();
  }
}

// ---- Layout, readouts and text --------------------------------------------------------------------------------------
function mono(g, size) { g.font = '500 ' + size.toFixed(1) + 'px ' + MONO; if ('letterSpacing' in g) g.letterSpacing = (size * .12).toFixed(1) + 'px'; }
function sans(g, size) { g.font = size.toFixed(1) + 'px ' + SANS; if ('letterSpacing' in g) g.letterSpacing = '0px'; }
function wrap(g, text, max) {
  const lines = []; let current = '';
  for (const word of text.split(/\s+/).filter(Boolean)) {
    const next = current ? current + ' ' + word : word;
    if (current && g.measureText(next).width > max) { lines.push(current); current = word; } else current = next;
  }
  if (current) lines.push(current);
  return lines.slice(0, 3);
}
// In hand units: a raised hand's height above its readouts, where its wrist rests, and half the width of each group.
const REACH_UP = 236, WRIST = 40, OCTAVE_SIZE = 1.12, OCTAVE_REACH = 204, NOTES_HALF = 112, OCTAVES_HALF = 73, BETWEEN = 58;
let plan = null;
function layout(g, width, height, cue) {
  if (plan && plan.width === width && plan.height === height && plan.title === cue.title && plan.detail === cue.detail) return plan;
  const portrait = height > width * 1.18, unit = portrait ? Math.min(width * 1.1, height * .7) : Math.min(width * 9 / 16, height);
  const titleSize = Math.max(12, unit * .046), detailSize = Math.max(11, unit * .033), labelSize = Math.max(9, unit * .028);
  mono(g, titleSize); const titleLines = wrap(g, cue.title.toUpperCase(), width * .92);
  sans(g, detailSize); const detailLines = wrap(g, cue.detail, width * .9);
  // The title rests at 84.5% of the height and the detail at 92%; longer prompts grow upwards.
  const lift = Math.max(0, height * .92 + (detailLines.length - 1) * detailSize * 1.35 - height * .965);
  const detailY = height * .92 - lift, lastTitle = portrait ? detailY - detailSize - titleSize * .9 : height * .845 - lift;
  const titleY = lastTitle - (titleLines.length - 1) * titleSize * 1.25, textTop = titleY - titleSize * .8;
  const top = height * .05, labelDrop = Math.max(unit * .052, labelSize + 8);
  let s, noteRow, octaveRow, noteX, octaveX, noteGap, octaveGap;
  if (portrait) {
    const space = height * .03, room = textTop - space - labelDrop - top - labelDrop - space;
    s = Math.min(room / (REACH_UP + OCTAVE_REACH), width * .9 / 306);
    noteRow = top + (room - s * (REACH_UP + OCTAVE_REACH)) / 2 + s * REACH_UP; octaveRow = noteRow + labelDrop + space + s * OCTAVE_REACH;
    noteX = octaveX = 0; noteGap = 46; octaveGap = 80;
  } else {
    noteRow = Math.min(height * .695, textTop - labelDrop - height * .055);
    s = Math.min((noteRow - top) / REACH_UP, width * .95 / 460);
    noteRow = octaveRow = noteRow - Math.max(0, noteRow - top - s * REACH_UP) * .35;
    const half = NOTES_HALF + OCTAVES_HALF + BETWEEN / 2;
    noteX = half - NOTES_HALF; octaveX = half - OCTAVES_HALF; noteGap = 34; octaveGap = 63;
  }
  plan = {width, height, title: cue.title, detail: cue.detail, titleSize, detailSize, labelSize, titleLines, detailLines, titleY, detailY, labelDrop,
    s, noteRow, octaveRow, noteX, octaveX, noteGap, octaveGap, portrait, line: Math.max(1.25, unit / 600)};
  return plan;
}
// One row of readouts: a thin rule, a point for each value, and the current one lit.
function rail(g, items, x, y, gap, from, to, mix, p, alpha, muted, octaves) {
  const start = x - gap * (items.length - 1) / 2, r = Math.max(2, 2.7 * p.s);
  g.fillStyle = INK; g.globalAlpha = alpha * .22;
  for (let i = 1; i < items.length; i++) g.fillRect(start + (i - 1) * gap + r * 2.4, y - p.line * .35, gap - r * 4.8, p.line * .7);
  for (let i = 0; i < items.length; i++) {
    const item = items[i], index = octaves ? item.octave + 1 : i, at = start + index * gap, color = octaves ? PINK : item.color;
    const lit = muted ? 0 : lerp(+(index === from), +(index === to), mix), label = octaves ? item.display : item.name.toUpperCase();
    // Tracking adds space after the last letter; half of it re-centres the label on its point.
    const labelX = at + p.labelSize * .06, labelY = y + p.labelDrop;
    g.globalAlpha = alpha * (1 - lit) * .8; g.fillStyle = muted ? MUTED : octaves ? QUIET : color;
    g.beginPath(); g.arc(at, y, r, 0, TAU); g.fill();
    g.globalAlpha = alpha * (1 - lit); g.fillStyle = muted ? MUTED : QUIET; g.fillText(label, labelX, labelY);
    if (lit < .01) continue;
    g.globalAlpha = alpha * lit; g.fillStyle = g.strokeStyle = color; g.fillText(label, labelX, labelY);
    g.beginPath(); g.arc(at, y, r * 1.4, 0, TAU); g.fill();
    g.lineWidth = p.line; g.beginPath(); g.arc(at, y, r * 2.9, 0, TAU); g.stroke();
  }
}
// Viewfinder corners: the part of the visitor the camera must see.
function corners(g, x0, y0, x1, y1, length) {
  g.beginPath();
  for (let i = 0; i < 4; i++) {
    const right = i & 1, low = i & 2, x = right ? x1 : x0, y = low ? y1 : y0;
    g.moveTo(x, y + (low ? -length : length)); g.lineTo(x, y); g.lineTo(x + (right ? -length : length), y);
  }
  g.stroke();
}

// Draws the guide over whatever is on the canvas; alpha fades it in and out, reduced holds one still frame.
// notes, registers and connections come from instrument.json, so names and colours are the device's own.
export function drawGuide(g, {width, height}, now, cue, alpha, reduced, {notes, registers, connections}) {
  if (!cue || alpha <= .005 || !notes?.length) return;
  g.save(); g.textAlign = 'center'; g.textBaseline = 'alphabetic'; g.lineCap = g.lineJoin = 'round';
  const p = layout(g, width, height, cue), {s} = p, cx = width / 2, w = p.line / s;
  const error = cue.stage === 'error', still = reduced || error || cue.stage === 'starting';
  const t = still ? STILL : (now / 1000) % LOOP, breath = TAU * t / LOOP, ink = alpha * (error ? .42 : 1);
  // The live picture is a mirror: the left hand is on the left of the screen, thumbs towards the middle. Rows keep reading order.
  const side = cue.hand === 'right' ? 1 : -1;

  let beat = 0;
  while (t >= BEATS[beat + 1]) beat++;
  const a = KEYS[beat], b = KEYS[beat + 1], phase = 1 + (t - BEATS[beat + 1]) / (b === 0 ? .72 : .52), k = ease(phase);
  // Si lights as the pads meet and goes out as they part.
  const sound = b === 6 ? span(phase, .28, .94) : a === 6 ? span(phase, .04, .7) : k;
  const color = notes[sound < .5 ? a : b].color, strength = error ? 0 : ease(Math.abs(2 * sound - 1));

  // The hand that plays, drifting along the row with its note.
  g.save(); g.translate(cx + side * p.noteX * s, p.noteRow); g.scale(s, s);
  const x = (lerp(a, b, k) - 3) * 9 + Math.sin(3 * breath) * 2, y = -WRIST + 3 * Math.sin(4 * breath) - 4 * Math.sin(Math.PI * k);
  poseHand(NOTE_POSES[a], NOTE_POSES[b], phase);
  ripples(g, x, y - 87, color, 98, (t % 1.5) / 1.5, w, alpha * strength);
  g.translate(x, y); g.scale(-side, 1); g.rotate(-.06 + .03 * Math.sin(3 * breath) + .05 * Math.sin(TAU * k));
  drawHand(g, connections, color, w, ink, strength, 1);
  g.restore();

  // The hand that shifts the octave: a fist, thumb up, a fist, thumb down. The thumb leads and the wrist follows.
  const up = span(t, 9.95, 10.65) - span(t, 11.05, 11.7), down = span(t, 11.95, 12.7) - span(t, 13.2, 13.95);
  const out = span(t, 9.88, 10.48) - span(t, 11.12, 11.72) + span(t, 11.88, 12.5) - span(t, 13.32, 13.95), shifted = Math.max(up, down);
  g.save(); g.translate(cx - side * p.octaveX * s, p.octaveRow); g.scale(s, s);
  g.translate(0, -WRIST - 61 * OCTAVE_SIZE + 12 * up - 33 * down - 16 * Math.sin(Math.PI * shifted) + 2.5 * Math.sin(3 * breath + 1));
  g.scale(side * OCTAVE_SIZE, OCTAVE_SIZE); g.rotate(.05 + .03 * Math.cos(4 * breath) - 1.27 * up + 1.8 * down); g.translate(0, 61);
  contact = 0; poseThumb(THUMB_FOLDED, THUMB_OUT, out);
  for (let i = 1; i < 5; i++) poseFinger(i, CURLED[i], CURLED[i], 1);
  // At rest it steps back a little behind the hand that is playing.
  drawHand(g, connections, PINK, w / OCTAVE_SIZE, ink * lerp(.72, 1, out), error ? 0 : out, .4);
  g.restore();

  mono(g, p.labelSize);
  rail(g, notes, cx + side * p.noteX * s, p.noteRow, p.noteGap * s, a, b, sound, p, alpha, error, false);
  rail(g, registers, cx - side * p.octaveX * s, p.octaveRow, p.octaveGap * s, 1, down > 0 ? 0 : 2, shifted, p, alpha, error, true);
  if (cue.stage === 'starting' || cue.stage === 'finding') {
    const half = Math.min((p.portrait ? 165 : 240) * s, width * .485);
    g.globalAlpha = alpha; g.strokeStyle = PINK; g.lineWidth = p.line; g.lineCap = 'butt'; g.lineJoin = 'miter';
    corners(g, cx - half, height * .03, cx + half, p.octaveRow - 18 * s, Math.max(9, 15 * s));
  }

  // The device's own prompt.
  g.globalAlpha = alpha; mono(g, p.titleSize); g.fillStyle = error ? PINK : TEXT;
  for (let i = 0; i < p.titleLines.length; i++) g.fillText(p.titleLines[i], cx + p.titleSize * .06, p.titleY + i * p.titleSize * 1.25);
  sans(g, p.detailSize); g.fillStyle = QUIET;
  for (let i = 0; i < p.detailLines.length; i++) g.fillText(p.detailLines[i], cx, p.detailY + i * p.detailSize * 1.35);
  g.restore();
}

