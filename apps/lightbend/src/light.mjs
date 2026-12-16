const TAU = 2 * Math.PI;
const {sin, cos, exp, hypot} = Math;
const mix = (a, b, t) => a + (b - a) * t;

// Arc length keeps the same spacing through slow corners and fast swipes.
export function resample(points, count) {
  const lengths = [0];
  for (let i = 1; i < points.length; i++) {
    const [x, y] = points[i], [a, b] = points[i - 1];
    lengths.push(lengths[i - 1] + hypot(x - a, y - b));
  }
  let j = 1;
  return Array.from({length: count}, (_, i) => {
    const at = lengths.at(-1) * i / (count - 1);
    while (j < lengths.length - 1 && lengths[j] < at) j++;
    const t = (at - lengths[j - 1]) / (lengths[j] - lengths[j - 1] || 1);
    return points[j - 1].map((v, k) => Math.round(mix(v, points[j][k], t)));
  });
}

const colours = [[255,44,158], [255,92,210], [178,100,255], [87,140,255],
  [38,218,255], [119,213,255], [255,187,152], [255,70,149]];
const palette = Array.from({length: 512}, (_, i) => {
  const n = i / 64, j = Math.floor(n);
  return 'rgb(' + colours[j].map((v, k) => Math.round(mix(v, colours[(j + 1) % 8][k], n - j))).join(',') + ')';
});
const N = 256;
function smooth(line) {
  let pts = resample(line, N + 1);
  for (let pass = 0; pass < 4; pass++) {
    pts = pts.map((p, i) => !i || i === N ? p :
      p.map((v, k) => (pts[i - 1][k] + 2 * v + pts[i + 1][k]) * .25));
  }
  return pts.map(([x, y]) => [x / 10000, y / 10000]);
}

export function createPainter(canvas) {
  const ctx = canvas.getContext('2d', {alpha: false});
  const glow = document.createElement('canvas').getContext('2d');
  const blur = document.createElement('canvas').getContext('2d');
  let sky, side, w, h, last, count, points;
  const x = new Float32Array(N + 1), y = new Float32Array(N + 1);
  const light = new Float32Array(N + 1), ink = [];
  function resize() {
    const scale = Math.min(devicePixelRatio, 1080 / Math.min(innerWidth, innerHeight), 1920 / Math.max(innerWidth, innerHeight));
    w = canvas.width = Math.max(1, Math.round(innerWidth * scale));
    h = canvas.height = Math.max(1, Math.round(innerHeight * scale));
    side = Math.min(w, h);
    glow.canvas.width = Math.ceil(w / side * 192);
    glow.canvas.height = Math.ceil(h / side * 192);
    blur.canvas.width = glow.canvas.width;
    blur.canvas.height = glow.canvas.height;
    sky = ctx.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, hypot(w, h) / 2);
    sky.addColorStop(0, '#1b1d39');
    sky.addColorStop(.65, '#11132a');
    sky.addColorStop(1, '#090b1c');
    ctx.lineJoin = ctx.lineCap = glow.lineJoin = glow.lineCap = 'round';
  }
  resize();
  addEventListener('resize', resize);

  function trace(g, step) {
    g.beginPath();
    g.moveTo(x[0], y[0]);
    for (let i = step; i <= N; i += step) g.lineTo(x[i], y[i]);
    g.stroke();
  }
  function coloured(g, width, step, alpha) {
    g.globalAlpha = alpha;
    for (let i = step; i <= N; i += step) {
      g.strokeStyle = ink[i];
      g.lineWidth = width * light[i];
      g.beginPath();
      g.moveTo(x[i - step], y[i - step]);
      g.lineTo(x[i], y[i]);
      g.stroke();
    }
  }

  function spark(position, r, alpha) {
    const i = Math.round(position * N);
    if (i < 0 || i > N) return;
    const spot = ctx.createRadialGradient(x[i], y[i], 0, x[i], y[i], r);
    spot.addColorStop(0, '#ffffff');
    spot.addColorStop(.23, ink[i]);
    spot.addColorStop(1, 'transparent');
    ctx.globalAlpha = alpha;
    ctx.fillStyle = spot;
    ctx.fillRect(x[i] - r, y[i] - r, 2 * r, 2 * r);
  }

  return function paint(line, aspect, [hue, , wave], time, curl, [pulse, echo, width, warp], crest, energy, beat) {
    if (last !== line || count !== line.length) {
      last = line;
      points = smooth(line);
      count = line.length;
    }
    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = 1;
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, w, h);
    glow.clearRect(0, 0, glow.canvas.width, glow.canvas.height);
    glow.save();
    glow.scale(glow.canvas.width / w, glow.canvas.height / h);

    // Fit the entire playing surface on a differently oriented display.
    const fit = Math.min(w / Math.max(1, aspect), h * Math.min(1, aspect));
    const coil = 1 - exp(-Math.abs(curl) * .46);
    const [endX, endY] = points[N];
    const radius = hypot(points[0][0] - endX, points[0][1] - endY);
    const scale = mix(1, Math.min(1.1, .425 / Math.max(.1, radius)), coil);
    const thickness = Math.max(1.6, fit * (.009 + .054 * width ** 1.65)) * (1 + .68 * warp);
    const travel = time * 1.45;
    // The starting end stays outside. Translate the tip to the centre as the
    // turn count rises, retaining the deviations of the original stroke.
    function path(lag, step) {
      const phase = travel - lag * 1.8;
      for (let i = 0; i <= N; i += step) {
        const t = i / N, [px, py] = points[i];
        const a = (px - endX * coil) * scale;
        const b = (py - endY * coil) * scale + (1 - coil * t) *
          ((.004 + .115 * wave / 32) * sin(10 * t - phase * 1.7) + lag * .065 * cos(7 * t + phase));
        const theta = -curl * TAU * .1 * t + lag * (.62 + .22 * sin(phase + 5 * t))
          + warp * (1.8 * sin(.61 * phase) + 1.1 * sin(5 * t + phase) - t * 2.8);
        const u = a * cos(theta) - b * sin(theta), v = a * sin(theta) + b * cos(theta);
        const swell = (1 + lag * .43) * (1 + warp * (1.55 + .36 * cos(8 * t - phase)));
        x[i] = w / 2 + fit * swell * (u + warp * .061 * sin(13 * v + phase) * (1 - t));
        y[i] = h / 2 + fit * swell * (v + warp * .073 * sin(12 * u - phase) * (1 - t));
      }
    }

    ctx.globalCompositeOperation = glow.globalCompositeOperation = 'lighter';
    if (echo > .003) {
      for (let j = 18; j > 0; j--) {
        const lag = j / 18;
        path(lag * (.82 + warp * .58), 2);
        const colour = j % 9 < 4 ? '#266aff' : '#ff267f';
        ctx.strokeStyle = glow.strokeStyle = colour;
        ctx.globalAlpha = echo * (.25 - lag * .18) * (.72 + .28 * cos(j * 2.2));
        ctx.lineWidth = side * (.002 + width * .003);
        trace(ctx, 2);
        glow.globalAlpha = echo * .19;
        glow.lineWidth = side * .027;
        trace(glow, 2);
      }
    }
    path(0, 1);
    const attack = beat >= 0 && beat < 1 ? Math.min(1, (1 - beat) * 5) : 0;
    for (let i = 0; i <= N; i++) {
      const t = i / N;
      const hot = exp(-(((t - (crest * 1.28 - .14)) / .085) ** 2)) * pulse;
      const flash = attack ? attack * exp(-(((t - beat) / .102) ** 2)) : 0;
      light[i] = 1 + hot * 1.9 + flash * 1.5;
      const tint = t * (1.42 + .73 * coil) + .084 * sin(12 * t + travel) - time * .17 + hue / 72;
      ink[i] = palette[Math.floor(tint * 512) & 511];
    }
    glow.globalCompositeOperation = 'source-over';
    coloured(glow, thickness + side * (.025 + .065 * energy), 4, 1);
    glow.restore();
    // Spread the light at a fixed low resolution. Keep the glassy core at
    // presentation resolution, independent of the projector's aspect ratio.
    blur.clearRect(0, 0, blur.canvas.width, blur.canvas.height);
    blur.filter = 'blur(6px)';
    blur.drawImage(glow.canvas, 0, 0);
    ctx.globalAlpha = .66 + .34 * energy;
    ctx.drawImage(blur.canvas, 0, 0, w, h);
    ctx.globalCompositeOperation = 'source-over';
    coloured(ctx, thickness, 1, 1);
    ctx.globalCompositeOperation = 'lighter';
    ctx.strokeStyle = '#fff6ff';
    if (width > .04) {
      for (let pass = 1; pass <= 8; pass++) {
        ctx.lineWidth = thickness * (1 - pass * .096);
        ctx.globalAlpha = width * .073;
        trace(ctx, 1);
      }
    }
    ctx.lineWidth = Math.max(1, thickness * (.63 - .23 * width));
    ctx.globalAlpha = .85 - .52 * width;
    trace(ctx, 1);
    if (attack) spark(beat, side * .115 + thickness, attack * .88);
    if (pulse > .01) spark(crest * 1.28 - .14, thickness * 1.3 + side * .07, pulse);
    // Small moving knots with a soft diffraction streak.
    for (let j = 0; j < 3; j++) {
      const f = ((.21 * time + j / 3) % 1 + 1) % 1, i = Math.round(f * N);
      const r = side * .072 + thickness * .7;
      ctx.save();
      ctx.translate(x[i], y[i]);
      ctx.scale(.42, 1);
      const flare = ctx.createRadialGradient(0, 0, 0, 0, 0, r);
      flare.addColorStop(0, '#fff8f4');
      flare.addColorStop(.18, ink[i]);
      flare.addColorStop(1, 'transparent');
      ctx.fillStyle = flare;
      ctx.globalAlpha = .42 * sin(f * Math.PI);
      ctx.fillRect(-r, -r, 2 * r, 2 * r);
      ctx.restore();
    }
  };
}
