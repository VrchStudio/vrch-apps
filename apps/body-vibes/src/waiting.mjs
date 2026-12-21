/* Body Vibes big-screen guide. Until the visitor starts, and after a start until the camera first finds them, the output
   shows a silent line drawing of how to play above the prompt the device itself shows. The drawing is the tracked body
   the visitor is about to see, idealised: joints as rings, bones as fine lines, the playing arm lit in its part's
   colour and its sound leaving the hand. Drawn in code; nothing loads. */
const INK = '#ece8e1', BACK = '#111111', BODY = '#191918', TEXT = '#f2efea', QUIET = '#a8a49e', OFF = '#8b8781', RULE = '#3d3b38', MUTED = '#77736d', PINK = '#ff1493';
const MONO = 'ui-monospace, "SFMono-Regular", Menlo, Consolas, "Liberation Mono", monospace', SANS = 'Arial, Helvetica, sans-serif';
const STAGES = new Set(['ready', 'starting', 'finding', 'error']);
const LOOP = 12, STILL = 3.3, TAU = Math.PI * 2, RAD = Math.PI / 180;
const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x));
const lerp = (a, b, k) => a + (b - a) * k;
const wrapTo = (x, size) => x - Math.floor(x / size) * size;
const smooth = t => { t = clamp(t, 0, 1); return t * t * (3 - 2 * t); };
const glide = t => { t = clamp(t, 0, 1); return t * t * t * (t * (t * 6 - 15) + 10); };
// Two '#rrggbb' colours mixed, with an opacity.
function tint(from, to, k, opacity = 1) {
  const a = parseInt(from.slice(1), 16), b = parseInt(to.slice(1), 16), channel = shift => Math.round(lerp(a >> shift & 255, b >> shift & 255, k));
  return 'rgba(' + channel(16) + ',' + channel(8) + ',' + channel(0) + ',' + opacity.toFixed(3) + ')';
}

// A cue from the controlling instance: {stage, title, detail} as the device shows them; anything else is no cue.
export function readCue(value) {
  if (!value || typeof value !== 'object' || !STAGES.has(value.stage)) return null;
  const text = v => typeof v === 'string' ? v.slice(0, 200) : '';
  return {stage: value.stage, title: text(value.title), detail: text(value.detail)};
}

// ---- The loop -------------------------------------------------------------------------------------------------------
// Each arm follows one number, its lift: 0 is poised by the waist, 1 holds the hand just above the shoulder, 2 beside
// the crown, 3 overhead. Keys are [starts at (s), lasts (s), value]; a loop starts from its last value. The figure
// stands as the visitor sees themselves in the mirrored picture: the arm on the left plays BASS, the one on the right MUSIC.
//   BASS plays and grows, MUSIC joins, the two trade places, both go overhead for VOICE, then with both parts playing
//   the body leans towards the camera (bright) and away from it (dark) for TONE.
const BASS_SIDE = -1, MUSIC_SIDE = 1;
const BASS_ARM = [.15, 1.3, 2, 3.5, 1.1, 1.05, 5.4, 1, 3, 8.1, 1, 1.15];
const MUSIC_ARM = [2, 1, 1.05, 3.5, 1.1, 2, 5.4, 1, 3, 8.1, 1, 1.15, 10.95, 1, 0];
const LEAN = [8.95, .9, 1, 10.05, .95, -1, 11.15, .8, 0];
// A move glides a little past its target and settles back, the way an arm does.
const settle = u => u < .55 || u > 1.5 ? 0 : Math.sin(Math.PI * (u - .55) / .95) ** 2;
function track(keys, time, over) {
  const t = wrapTo(time, LOOP);
  let previous = keys[keys.length - 1], value = previous;
  for (let i = 0; i < keys.length; i += 3) {
    const delta = keys[i + 2] - previous, u = (t - keys[i]) / keys[i + 1]; previous = keys[i + 2];
    value += delta * glide(u) + Math.sign(delta) * over * (settle(u) + settle(u + LOOP / keys[i + 1]));
  }
  return value;
}
// Arm angles in degrees from hanging straight down (90 points out to the side, 180 straight up) at lifts 0 to 3,
// joined by a monotone curve so an arm passing through a pose neither stops nor wobbles there.
const UPPER = [27, 68, 98, 122], FORE = [128, 153, 168, 204], HAND = [122, 146, 170, 211];
function tangents(v) {
  const d = [v[1] - v[0], v[2] - v[1], v[3] - v[2]], m = [d[0], 0, 0, d[2]];
  for (let i = 1; i < 3; i++) m[i] = 2 * d[i - 1] * d[i] / (d[i - 1] + d[i]);
  return m;
}
const UPPER_TANGENT = tangents(UPPER), FORE_TANGENT = tangents(FORE), HAND_TANGENT = tangents(HAND);
function angleAt(values, slopes, lift) {
  const i = clamp(Math.floor(lift), 0, 2), s = lift - i;
  if (s < 0) return (values[0] + s * slopes[0]) * RAD;
  if (s > 1) return (values[3] + (s - 1) * slopes[3]) * RAD;
  const s2 = s * s, s3 = s2 * s;
  return ((2 * s3 - 3 * s2 + 1) * values[i] + (s3 - 2 * s2 + s) * slopes[i] + (3 * s2 - 2 * s3) * values[i + 1] + (s3 - s2) * slopes[i + 1]) * RAD;
}

// ---- The body, in head heights --------------------------------------------------------------------------------------
// The crown is at y 0, the chin at 1, the shoulders near 1.5 and the hips at 3.7. Both arms are worked out as the arm on
// the right of the picture; the other is the same drawing flipped.
const UPPER_ARM = 1.4, FOREARM = 1.18, HIPS = 3.7, NECK = 1.08;
const newArm = () => ({lift: 0, on: 0, level: 0, spread: 1, sx: 0, sy: 0, ex: 0, ey: 0, wx: 0, wy: 0, ux: 0, uy: 1, fx: 0, fy: 1, hx: 0, hy: 1, bx: 0, by: 0, raised: 0, overhead: 0});
const body = {bass: newArm(), music: newArm(), lean: 0, voice: 0, breath: 0};
function placeArm(arm, keys, t, sway) {
  // The forearm and the hand follow the upper arm a moment later and swing a little further.
  const lift = arm.lift = track(keys, t, .035) + sway;
  const upper = angleAt(UPPER, UPPER_TANGENT, lift), fore = angleAt(FORE, FORE_TANGENT, track(keys, t - .07, .06) + sway * 1.5), hand = angleAt(HAND, HAND_TANGENT, track(keys, t - .14, .09) + sway * 2);
  const raised = arm.raised = smooth((upper / RAD - 30) / 92);
  arm.overhead = smooth((upper / RAD - 88) / 32);
  arm.spread = lerp(.55, 1, smooth(lift));
  arm.ux = Math.sin(upper); arm.uy = Math.cos(upper); arm.fx = Math.sin(fore); arm.fy = Math.cos(fore); arm.hx = Math.sin(hand); arm.hy = Math.cos(hand);
  arm.sx = .86 - .06 * raised; arm.sy = 1.5 - .12 * raised - body.breath * .012;
  arm.ex = arm.sx + arm.ux * UPPER_ARM; arm.ey = arm.sy + arm.uy * UPPER_ARM;
  arm.wx = arm.ex + arm.fx * FOREARM; arm.wy = arm.ey + arm.fy * FOREARM;
  // The point of the elbow lies on the line halving the bend.
  const length = Math.hypot(arm.uy + arm.fy, arm.ux + arm.fx) || 1;
  arm.bx = -(arm.uy + arm.fy) / length; arm.by = (arm.ux + arm.fx) / length;
  // As the App hears it: a part comes in once its hand is above the shoulder and is full just below the crown.
  const height = arm.sy - arm.wy;
  arm.on = smooth((height - .08) / .3); arm.level = clamp(.15 + .85 * (height - .16) / 1.14, .12, 1);
}
function perform(t, moving) {
  body.breath = moving ? Math.sin(t * TAU / 4) : 0;
  placeArm(body.bass, BASS_ARM, t, moving ? .03 * Math.sin(t * TAU / 2) : 0);
  placeArm(body.music, MUSIC_ARM, t, moving ? .03 * Math.sin(t * TAU / 2 + 2) : 0);
  body.lean = track(LEAN, t, .04);
  body.voice = smooth((Math.min(body.bass.lift, body.music.lift) - 2.5) / .35);
}

// ---- From the body to the screen ------------------------------------------------------------------------------------
// The body sways about the hips and leans about them towards or away from the camera, which sees it in perspective: a
// lean brings the head nearer, larger and lower. Every point is placed here, so line weights stay the same throughout.
const DEPTH = 6.6, EYE_LEVEL = 2.1, LEAN_ANGLE = 27 * RAD;
const view = {cx: 0, crown: 0, head: 1, side: 1, swaySin: 0, swayCos: 1, leanSin: 0, leanCos: 1};
let px = 0, py = 0, nearness = 1;
function place(x, y) {
  const up = HIPS - y, out = x * view.side, height = up * view.swayCos - out * view.swaySin;
  nearness = DEPTH / (DEPTH - height * view.leanSin);
  px = view.cx + (out * view.swayCos + up * view.swaySin) * nearness * view.head;
  py = view.crown + (HIPS - EYE_LEVEL - (height * view.leanCos - EYE_LEVEL) * nearness) * view.head;
}
function moveTo(g, x, y) { place(x, y); g.moveTo(px, py); }
function lineTo(g, x, y) { place(x, y); g.lineTo(px, py); }
function curveTo(g, x1, y1, x2, y2, x, y) {
  place(x1, y1); const ax = px, ay = py; place(x2, y2); const bx = px, by = py; place(x, y); g.bezierCurveTo(ax, ay, bx, by, px, py);
}
// A smooth line through knots: at each one it runs parallel to the line between its neighbours.
const knots = new Float32Array(80);
let knotCount = 0;
function knot(x, y) { place(x, y); knots[knotCount * 2] = px; knots[knotCount * 2 + 1] = py; knotCount++; }
function slopeAt(i, closed, axis) {
  const last = knotCount - 1, before = i > 0 ? i - 1 : closed ? last : 0, after = i < last ? i + 1 : closed ? 0 : last;
  const dx = knots[after * 2] - knots[before * 2], dy = knots[after * 2 + 1] - knots[before * 2 + 1];
  return (axis ? dy : dx) / (Math.hypot(dx, dy) || 1);
}
function drawKnots(g, connect, closed) {
  if (connect) g.lineTo(knots[0], knots[1]); else g.moveTo(knots[0], knots[1]);
  for (let i = 0, end = closed ? knotCount : knotCount - 1; i < end; i++) {
    const j = (i + 1) % knotCount, x0 = knots[i * 2], y0 = knots[i * 2 + 1], x1 = knots[j * 2], y1 = knots[j * 2 + 1], reach = Math.hypot(x1 - x0, y1 - y0) * .36;
    g.bezierCurveTo(x0 + slopeAt(i, closed, 0) * reach, y0 + slopeAt(i, closed, 1) * reach, x1 - slopeAt(j, closed, 0) * reach, y1 - slopeAt(j, closed, 1) * reach, x1, y1);
  }
  knotCount = 0;
}

// ---- The arm --------------------------------------------------------------------------------------------------------
// A knot beside the upper arm or the forearm: so far along the bone, so far out on its upper side.
const besideUpper = (a, along, out) => knot(a.sx + a.ux * along + a.uy * out, a.sy + a.uy * along - a.ux * out);
const besideFore = (a, along, out) => knot(a.ex + a.fx * along + a.fy * out, a.ey + a.fy * along - a.fx * out);
const armpitX = a => a.sx - lerp(.06, .1, a.raised), armpitY = a => a.sy + lerp(.46, .33, a.raised);
function traceArm(g, a) {
  // From the armpit along the upper arm, round the point of the elbow and under the forearm to the wrist.
  knot(armpitX(a), armpitY(a)); besideUpper(a, .5, -.19); besideUpper(a, .88, -.175); besideUpper(a, UPPER_ARM - .24, -.152);
  knot(a.ex + a.bx * .15, a.ey + a.by * .15);
  besideFore(a, .28, -.162); besideFore(a, .52, -.153); besideFore(a, .84, -.112); besideFore(a, FOREARM, -.09);
  drawKnots(g, false, false);
  traceHand(g, a);
  // Back over the forearm, the crease of the elbow, the upper arm and the shoulder's muscle to the neck.
  besideFore(a, FOREARM, .09); besideFore(a, .84, .114); besideFore(a, .5, .162); besideFore(a, .22, .16);
  besideUpper(a, UPPER_ARM - .24, .165); besideUpper(a, .85, .188); besideUpper(a, .46, .225); besideUpper(a, .16, lerp(.275, .235, a.raised)); besideUpper(a, -.1, lerp(lerp(.245, .2, a.raised), .35, a.overhead));
  // A raised arm lifts the slope between the shoulder and the neck with it.
  knot(lerp(.47, .4, a.overhead), lerp(1.235, 1.125, a.raised) - .02 * a.overhead); knot(.275, lerp(1.13, 1.05, a.raised)); knot(.205, lerp(.98, .93, a.raised)); knot(.2, .8);
  drawKnots(g, true, false);
}
// The hand is drawn along its own direction: so far from the wrist, so far across, the thumb on the negative side.
// Fingers are [base along, base across, angle at the base, angle at the tip, length], little finger first.
const FINGERS = [[.375, .152, 21, 8, .29], [.44, .055, 8, 2, .375], [.455, -.047, -3, -4, .41], [.425, -.147, -13, -9, .365]];
const THUMB = [.17, -.125, -58, -32, .4];
const handX = (a, along, across) => a.wx + a.hx * along - a.hy * across;
const handY = (a, along, across) => a.wy + a.hy * along + a.hx * across;
const handLine = (g, a, l, c) => lineTo(g, handX(a, l, c), handY(a, l, c));
const handCurve = (g, a, l1, c1, l2, c2, l, c) => curveTo(g, handX(a, l1, c1), handY(a, l1, c1), handX(a, l2, c2), handY(a, l2, c2), handX(a, l, c), handY(a, l, c));
// Up one side of a finger, over its tip and down the other side.
function traceFinger(g, a, [along, across, base, tip, length], halfBase, halfTip, thumb) {
  const first = base * a.spread * RAD, second = tip * a.spread * RAD, half = length / 2;
  const c1 = Math.cos(first), s1 = Math.sin(first), c2 = Math.cos(second), s2 = Math.sin(second);
  const jointL = along + c1 * half, jointC = across + s1 * half, tipL = jointL + c2 * half, tipC = jointC + s2 * half, cap = halfTip * 4 / 3, bend = (halfBase + halfTip) / 2;
  if (thumb) handCurve(g, a, .31, -.2, jointL - c1 * .07 - s1 * bend, jointC - s1 * .07 + c1 * bend, jointL - s1 * bend, jointC + c1 * bend);
  else handLine(g, a, along - s1 * halfBase, across + c1 * halfBase);
  handCurve(g, a, jointL - s1 * bend, jointC + c1 * bend, jointL - s2 * bend, jointC + c2 * bend, tipL - s2 * halfTip, tipC + c2 * halfTip);
  handCurve(g, a, tipL - s2 * halfTip + c2 * cap, tipC + c2 * halfTip + s2 * cap, tipL + s2 * halfTip + c2 * cap, tipC - c2 * halfTip + s2 * cap, tipL + s2 * halfTip, tipC - c2 * halfTip);
  if (thumb) handCurve(g, a, jointL + s1 * bend * 1.3, jointC - c1 * bend * 1.3, along - .02, across - .03, 0, -.09);
  else handCurve(g, a, jointL + s2 * bend, jointC - c2 * bend, jointL + s1 * bend, jointC - c1 * bend, along + s1 * halfBase, across - c1 * halfBase);
}
function traceHand(g, a) {
  handCurve(g, a, .07, .115, .17, .168, .355, .198);
  for (const finger of FINGERS) traceFinger(g, a, finger, .05, .043, false);
  traceFinger(g, a, THUMB, .06, .05, true);
}
function drawBones(g, a) { g.beginPath(); moveTo(g, a.sx, a.sy); lineTo(g, a.ex, a.ey); lineTo(g, a.wx, a.wy); }
function joint(g, x, y, r) { place(x, y); g.beginPath(); g.arc(px, py, r, 0, TAU); g.fill(); g.stroke(); }
// A gradient along the upper arm, so that a playing arm's colour grows out of the shoulder.
function alongArm(g, a, from, to) {
  place(a.sx - a.ux * .12, a.sy - a.uy * .12); const x = px, y = py; place(a.sx + a.ux * .95, a.sy + a.uy * .95);
  const gradient = g.createLinearGradient(x, y, px, py); gradient.addColorStop(0, from); gradient.addColorStop(1, to); return gradient;
}
function drawArm(g, side, a, color, lit, look, alpha) {
  view.side = side;
  // The outline is open at the shoulder; its filled shape closes inside the trunk.
  const outline = new Path2D(); traceArm(outline, a);
  const shape = new Path2D(outline); lineTo(shape, .1, .8); lineTo(shape, .1, 1.35);
  g.globalAlpha = alpha; g.fillStyle = BODY; g.fill(shape);
  if (lit > .01) { g.fillStyle = alongArm(g, a, tint(color, color, 0, 0), tint(color, color, 0, .17 * lit)); g.fill(shape); }
  g.globalAlpha = alpha * look.outline; g.lineWidth = look.line;
  g.strokeStyle = lit > .01 ? alongArm(g, a, look.trunk, tint(look.ink, color, lit)) : look.ink; g.stroke(outline);
  // The tracked arm: bones and joints, glowing while it plays.
  drawBones(g, a); g.strokeStyle = look.ink; g.lineWidth = look.fine; g.globalAlpha = alpha * look.outline * .45 * (1 - lit); g.stroke();
  if (lit > .01) {
    g.strokeStyle = color;
    const strength = alpha * lit * look.sound;
    g.globalAlpha = strength * .1; g.lineWidth = look.line * 7; g.stroke();
    g.globalAlpha = strength * .2; g.lineWidth = look.line * 3.4; g.stroke();
    g.globalAlpha = strength; g.lineWidth = look.line * 1.3; g.stroke();
  }
  g.globalAlpha = alpha * look.outline; g.fillStyle = BODY; g.lineWidth = look.fine; g.strokeStyle = tint(look.ink, color, lit);
  joint(g, a.sx, a.sy, look.joint); joint(g, a.ex, a.ey, look.joint);
  if (lit > .01) { place(a.wx, a.wy); g.globalAlpha = alpha * lit * .22; g.fillStyle = color; g.beginPath(); g.arc(px, py, look.joint * 3, 0, TAU); g.fill(); g.globalAlpha = alpha * look.outline; }
  g.fillStyle = tint(BODY, color, lit); joint(g, a.wx, a.wy, look.joint * 1.35);
}

// ---- The trunk and the head -----------------------------------------------------------------------------------------
// One side from the armpit down over ribs and waist to the hip, or back up.
const FLANK = [[.8, 2.1], [.765, 2.5], [.725, 2.86], [.73, 3.16], [.775, 3.5]];
function traceFlank(g, a, connect, upwards) {
  const breath = 1 + body.breath * .008;
  if (!upwards) knot(armpitX(a), armpitY(a));
  for (let i = 0; i < FLANK.length; i++) { const [x, y] = FLANK[upwards ? FLANK.length - 1 - i : i]; knot(x * breath, y); }
  if (upwards) knot(armpitX(a), armpitY(a));
  drawKnots(g, connect, false);
}
// The trunk fades out at the hips: the camera plays the upper body.
function fadeAtHips(g, from, to) {
  const gradient = g.createLinearGradient(0, view.crown + 2.55 * view.head, 0, view.crown + 3.42 * view.head);
  gradient.addColorStop(0, from); gradient.addColorStop(1, to); return gradient;
}
function drawTrunk(g, bass, music, look, alpha) {
  g.globalAlpha = alpha; g.fillStyle = fadeAtHips(g, BODY, BODY + '00'); g.beginPath();
  view.side = BASS_SIDE; moveTo(g, .19, .8); lineTo(g, .19, 1.18); lineTo(g, bass.sx, bass.sy); traceFlank(g, bass, true, false);
  view.side = MUSIC_SIDE; traceFlank(g, music, true, true); lineTo(g, music.sx, music.sy); lineTo(g, .19, 1.18); lineTo(g, .19, .8); g.fill();
  g.strokeStyle = fadeAtHips(g, look.trunk, look.trunk.replace(/[\d.]+\)$/, '0)'));
  for (const [side, a] of [[MUSIC_SIDE, music], [BASS_SIDE, bass]]) {
    view.side = side; g.beginPath(); traceFlank(g, a, false, false); g.globalAlpha = alpha * look.outline; g.lineWidth = look.line; g.stroke();
  }
}
// The tracked trunk: shoulder to shoulder and down to the hips, ending just short of the shoulders' joints.
function drawTrunkBones(g, bass, music, look, alpha) {
  g.beginPath(); view.side = MUSIC_SIDE; moveTo(g, music.sx - .07, music.sy); view.side = BASS_SIDE; lineTo(g, bass.sx - .07, bass.sy);
  moveTo(g, bass.sx - .012, bass.sy + .07); lineTo(g, .5, HIPS); view.side = MUSIC_SIDE; moveTo(g, music.sx - .012, music.sy + .07); lineTo(g, .5, HIPS);
  g.strokeStyle = fadeAtHips(g, look.trunk, look.trunk.replace(/[\d.]+\)$/, '0)')); g.globalAlpha = alpha * look.outline * .45; g.lineWidth = look.fine; g.stroke();
}
// The head tilts about the neck; its features drop as the face comes towards the camera and rise as it backs away.
const face = {sin: 0, cos: 1, nod: 0};
const headX = (x, y) => x * face.cos + (NECK - y) * face.sin, headY = (x, y) => NECK - (NECK - y) * face.cos + x * face.sin;
const headKnot = (x, y) => knot(headX(x, y), headY(x, y));
const SKULL = [[.185, .052], [.305, .185], [.353, .37], [.345, .55], [.313, .71], [.225, .88], [.105, .98]];
const HAIRLINE = [[-.35, .48], [-.316, .35], [-.23, .27], [-.1, .19], [.06, .25], [.215, .285], [.31, .36], [.35, .48]];
const EAR = [[.356, .47], [.405, .445], [.418, .53], [.388, .635], [.345, .64]];
function drawHead(g, look, alpha) {
  view.side = 1; g.fillStyle = BODY; g.strokeStyle = look.trunk; g.lineWidth = look.line;
  for (const side of [-1, 1]) {
    g.beginPath(); for (const [x, y] of EAR) headKnot(x * side, y + face.nod * .5); drawKnots(g, false, false);
    g.globalAlpha = alpha; g.fill(); g.globalAlpha = alpha * look.outline; g.stroke();
  }
  headKnot(0, 0); for (const [x, y] of SKULL) headKnot(x, y);
  headKnot(0, 1.005); for (let i = SKULL.length - 1; i >= 0; i--) headKnot(-SKULL[i][0], SKULL[i][1]);
  g.beginPath(); drawKnots(g, false, true); g.globalAlpha = alpha; g.fill(); g.globalAlpha = alpha * look.outline; g.stroke();
  g.beginPath(); for (const [x, y] of HAIRLINE) headKnot(x, y + face.nod * (.4 - Math.abs(x))); drawKnots(g, false, false);
  g.lineWidth = look.fine; g.globalAlpha = alpha * look.outline * .6; g.stroke();
  // The face's middle and eye line, curving with the lean, and the nose the camera follows.
  const eyes = .52 + face.nod, nose = .68 + face.nod * 1.4;
  headKnot(-.348, .52); headKnot(-.2, eyes + .035 + face.nod * .5); headKnot(0, eyes + .05 + face.nod); headKnot(.2, eyes + .035 + face.nod * .5); headKnot(.348, .52);
  g.beginPath(); drawKnots(g, false, false); moveTo(g, headX(0, .22), headY(0, .22)); lineTo(g, headX(0, 1), headY(0, 1));
  g.globalAlpha = alpha * look.outline * .3; g.stroke();
  g.globalAlpha = alpha * look.outline; g.fillStyle = look.trunk; joint(g, headX(0, nose), headY(0, nose), look.joint * .85);
}

// ---- Sound ----------------------------------------------------------------------------------------------------------
// Rings leave a playing hand, further the higher it is held, and end inside the picture.
function drawSound(g, side, a, color, strength, t, p, look, alpha, count, rate) {
  if (strength <= .01) return;
  view.side = side; place(handX(a, .36, 0), handY(a, .36, 0));
  const x = px, y = py, scale = view.head * nearness, start = .54 * scale, room = Math.min(y - p.margin, p.figureBottom - y, x - p.margin, p.width - p.margin - x), reach = Math.max(start, Math.min(room, (.78 + .4 * a.level) * scale));
  const glow = g.createRadialGradient(x, y, 0, x, y, reach); glow.addColorStop(0, tint(color, color, 0, .2)); glow.addColorStop(1, tint(color, color, 0, 0));
  g.globalAlpha = alpha * strength * look.sound; g.fillStyle = glow; g.beginPath(); g.arc(x, y, reach, 0, TAU); g.fill();
  g.strokeStyle = color; g.lineWidth = look.line;
  for (let i = 0; i < count; i++) {
    const f = wrapTo(t * rate + i / count, 1);
    g.globalAlpha = alpha * strength * look.sound * smooth(f / .15) * (1 - smooth((f - .25) / .75));
    g.beginPath(); g.arc(x, y, lerp(start, reach, f), 0, TAU); g.stroke();
  }
}
// VOICE fills the room: rings open from the chest.
function drawVoice(g, color, strength, t, p, look, alpha) {
  if (strength <= .01) return;
  view.side = 1; place(0, 1.15);
  const x = px, y = py, reach = Math.min(y - p.margin, p.figureBottom - y + .15 * view.head), wide = Math.min(1.55, (p.width / 2 - p.margin) / reach);
  g.strokeStyle = color; g.lineWidth = look.line;
  for (let i = 0; i < 5; i++) {
    const f = wrapTo(t * .25 + i / 5, 1), r = lerp(.35, 1, f) * reach;
    g.globalAlpha = alpha * strength * .75 * smooth(f / .15) * (1 - smooth((f - .35) / .65));
    g.beginPath(); g.ellipse(x, y, r * wide, r, 0, 0, TAU); g.stroke();
  }
}

// ---- Layout and text ------------------------------------------------------------------------------------------------
function wrap(g, text, max) {
  const lines = []; let current = '';
  for (const word of text.split(/\s+/).filter(Boolean)) {
    const next = current ? current + ' ' + word : word;
    if (current && g.measureText(next).width > max) { lines.push(current); current = word; } else current = next;
  }
  if (current) lines.push(current);
  return lines.slice(0, 3);
}
const TRACKING = .12;
function mono(g, size) { g.font = '500 ' + size.toFixed(1) + 'px ' + MONO; if ('letterSpacing' in g) g.letterSpacing = (size * TRACKING).toFixed(1) + 'px'; }
function sans(g, size) { g.font = size.toFixed(1) + 'px ' + SANS; if ('letterSpacing' in g) g.letterSpacing = '0px'; }
// The figure reaches from the raised fingertips to where the trunk fades, and to both hands as it leans closest.
const FIGURE_TOP = -1.24, FIGURE_BOTTOM = 3.42, FIGURE_WIDTH = 9.2;
let plan = null;
function layout(g, width, height, cue) {
  if (plan && plan.width === width && plan.height === height && plan.title === cue.title && plan.detail === cue.detail) return plan;
  const unit = Math.min(width / 16 * 9, height), wide = width >= height * 1.2;
  const titleSize = Math.max(13, unit * .046), detailSize = Math.max(11, unit * .033), labelSize = Math.max(9, unit * .028);
  mono(g, titleSize); const titleLines = wrap(g, cue.title.toUpperCase(), width * .9);
  sans(g, detailSize); const detailLines = wrap(g, cue.detail, width * .88);
  const p = {width, height, title: cue.title, detail: cue.detail, titleSize, detailSize, labelSize, titleLines, detailLines, wide,
    line: Math.max(1.25, unit / 600), margin: Math.max(5, Math.min(width, height) * .02), cellGap: labelSize * 2};
  const cells = wide ? 4 : 2;
  p.cell = Math.min(labelSize * 9.4, (width * .9 - p.cellGap * (cells - 1)) / cells);
  let top;
  if (wide) {
    top = height * .05; p.figureBottom = height * .672; p.ruleY = height * .695; p.titleY = height * .845; p.detailY = height * .92;
    p.head = Math.min((p.figureBottom - top) / (FIGURE_BOTTOM - FIGURE_TOP), width * .96 / FIGURE_WIDTH);
  } else {
    // Upright: figure, two rows of readouts and the prompt, as one block in the middle.
    const text = titleSize * (2.6 + 1.3 * 2) + detailSize * 1.45 * 2, readouts = labelSize * 6.4;
    p.head = Math.min((height * .92 - text - readouts) / (FIGURE_BOTTOM - FIGURE_TOP), width * .98 / FIGURE_WIDTH);
    const figure = p.head * (FIGURE_BOTTOM - FIGURE_TOP); top = Math.max(height * .04, (height - figure - readouts - text) / 2);
    p.figureBottom = top + figure; p.ruleY = p.figureBottom + labelSize; p.titleY = p.figureBottom + readouts + titleSize * 2; p.detailY = p.titleY + titleSize * 1.3 * (titleLines.length - 1) + detailSize * 2;
  }
  p.top = top; p.crown = top - FIGURE_TOP * p.head;
  return plan = p;
}
// Viewfinder corners: the part of the visitor the camera must see.
function corners(g, x0, y0, x1, y1, length) {
  g.beginPath();
  for (const [x, y, dx, dy] of [[x0, y0, 1, 1], [x1, y0, -1, 1], [x0, y1, 1, -1], [x1, y1, -1, -1]]) { g.moveTo(x, y + dy * length); g.lineTo(x, y); g.lineTo(x + dx * length, y); }
  g.stroke();
}
// One of the device's readouts: a rule with a marker at the level, and below it the part's name and value.
function readout(g, index, p, name, value, level, lit, color, alpha) {
  const columns = p.wide ? 4 : 2, size = p.labelSize, column = index % columns, width = p.cell;
  const x = p.width / 2 - (columns * width + (columns - 1) * p.cellGap) / 2 + column * (width + p.cellGap), y = p.ruleY + Math.floor(index / columns) * size * 3.1;
  const at = x + width * level, dot = size * .17, centred = name === 'TONE';
  g.globalAlpha = alpha; g.lineWidth = p.line * .75; g.strokeStyle = RULE; g.beginPath(); g.moveTo(x, y); g.lineTo(x + width, y);
  if (centred) { g.moveTo(x + width / 2, y - dot * 1.4); g.lineTo(x + width / 2, y + dot * 1.4); }
  g.stroke();
  if (lit > .01) {
    g.globalAlpha = alpha * lit; g.strokeStyle = g.fillStyle = color; g.lineWidth = p.line;
    g.beginPath(); g.moveTo(centred ? x + width / 2 : x, y); g.lineTo(at, y); g.stroke();
    g.fillStyle = BACK; g.beginPath(); g.arc(at, y, dot * 2.1, 0, TAU); g.fill(); g.stroke();
  }
  g.globalAlpha = alpha; g.fillStyle = tint(OFF, color, lit);
  g.beginPath(); g.arc(centred || lit > .01 ? at : x, y, dot, 0, TAU); g.fill();
  g.textAlign = 'left'; g.fillText(name, x, y + size * 1.75);
  g.textAlign = 'right'; g.fillStyle = tint(OFF, TEXT, lit); g.fillText(value, x + width + size * TRACKING, y + size * 1.75);
}

// Draws the guide over whatever is on the canvas; alpha fades it in and out, reduced holds one still frame.
const look = {line: 1, fine: 1, joint: 1, ink: INK, trunk: INK, outline: 1, sound: 1};
export function drawGuide(g, {width, height}, now, cue, alpha, reduced = false, colors = {}) {
  if (!cue || alpha <= .005) return;
  g.save(); g.lineCap = 'round'; g.lineJoin = 'round'; g.textBaseline = 'alphabetic';
  const p = layout(g, width, height, cue);
  // A screen that is not laid out yet is a pixel wide and leaves no room for the figure.
  if (p.head <= 0 || Math.min(width, height) < 20) { g.restore(); return; }
  const error = cue.stage === 'error', waiting = cue.stage === 'starting', moving = !(reduced || error || waiting);
  const t = moving ? wrapTo(now / 1000, LOOP) : STILL, playing = error || waiting ? 0 : 1;
  perform(t, moving);
  const {bass, music, lean} = body, voice = body.voice * playing, bassOn = bass.on * (1 - voice) * playing, musicOn = music.on * (1 - voice) * playing;
  const bassColor = colors.bass || '#91d9cd', musicColor = colors.synth || PINK, voiceColor = colors.vocal || '#f1c66d';

  // The body turns slightly to the arm held higher, and the head with it.
  const turn = BASS_SIDE * (smooth(bass.lift / 3) - smooth(music.lift / 3)), sway = 2.2 * RAD * turn, tilt = -4 * RAD * turn;
  Object.assign(view, {cx: width / 2, crown: p.crown, head: p.head, swaySin: Math.sin(sway), swayCos: Math.cos(sway), leanSin: Math.sin(lean * LEAN_ANGLE), leanCos: Math.cos(lean * LEAN_ANGLE)});
  Object.assign(face, {sin: Math.sin(tilt), cos: Math.cos(tilt), nod: lean * .06});
  // Leaning in brightens the tone and the drawing with it; leaning away darkens both.
  const ink = error ? MUTED : INK;
  Object.assign(look, {line: p.line, fine: p.line * .75, joint: Math.max(1.9, p.head * .036), ink, trunk: tint(ink, voiceColor, voice), outline: clamp(.86 + (lean > 0 ? .14 : .4) * lean, .4, 1), sound: clamp(.9 + (lean > 0 ? .1 : .45) * lean, .4, 1)});
  drawVoice(g, voiceColor, voice, t, p, look, alpha);
  drawSound(g, MUSIC_SIDE, music, musicColor, musicOn, t, p, look, alpha, 4, .75);
  drawSound(g, BASS_SIDE, bass, bassColor, bassOn, t, p, look, alpha, 3, .5);
  drawTrunk(g, bass, music, look, alpha);
  drawArm(g, MUSIC_SIDE, music, voice > musicOn ? voiceColor : musicColor, Math.max(voice, musicOn), look, alpha);
  drawArm(g, BASS_SIDE, bass, voice > bassOn ? voiceColor : bassColor, Math.max(voice, bassOn), look, alpha);
  drawTrunkBones(g, bass, music, look, alpha);
  drawHead(g, look, alpha);
  const toneLit = smooth((Math.abs(lean) - .12) / .4) * playing;
  if (toneLit > .01) {
    // TONE follows the size of the face, so a frame holds it while it comes nearer and backs away.
    view.side = 1; place(-.6, -.2); const x0 = px, y0 = py; place(.6, 1.14);
    g.globalAlpha = alpha * toneLit; g.strokeStyle = voiceColor; g.lineWidth = p.line; corners(g, x0, y0, px, py, (px - x0) * .16);
  }
  if (waiting || cue.stage === 'finding') {
    const half = Math.min(4.15 * p.head, width / 2 - p.margin);
    g.globalAlpha = alpha; g.strokeStyle = PINK; g.lineWidth = p.line * 1.1; corners(g, width / 2 - half, p.top - p.head * .1, width / 2 + half, p.figureBottom, Math.max(9, .3 * p.head));
  }

  mono(g, p.labelSize);
  const percent = arm => Math.round(arm.level * 100) + '%';
  readout(g, 0, p, 'BASS', bassOn > .5 ? percent(bass) : 'OFF', bass.level, bassOn, bassColor, alpha);
  readout(g, 1, p, 'MUSIC', musicOn > .5 ? percent(music) : 'OFF', music.level, musicOn, musicColor, alpha);
  readout(g, 2, p, 'VOICE', voice > .5 ? 'ON' : 'READY', 1, voice, voiceColor, alpha);
  readout(g, 3, p, 'TONE', lean > .3 ? 'BRIGHT' : lean < -.3 ? 'DARK' : 'WARM', .5 + .5 * clamp(lean, -1, 1) * playing, toneLit, voiceColor, alpha);

  // The device's own prompt: the title says what to do, the detail which key starts it.
  g.globalAlpha = alpha; g.textAlign = 'center'; mono(g, p.titleSize); g.fillStyle = error ? PINK : TEXT;
  p.titleLines.forEach((text, i) => g.fillText(text, width / 2 + p.titleSize * TRACKING / 2, p.titleY + i * p.titleSize * 1.3));
  sans(g, p.detailSize); g.fillStyle = QUIET;
  p.detailLines.forEach((text, i) => g.fillText(text, width / 2, p.detailY + i * p.detailSize * 1.4));
  g.restore();
}
