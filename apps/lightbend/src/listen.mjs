// 20 ms mono blocks from the SDK. Compare fast attacks against the recent
// level, with a separate bass envelope so a kick cuts through a held note.
export function detector() {
  let low = 0, bed = 0, bassBed = 0, glow = 0, cooldown = 0;
  return samples => {
    let energy = 0, bass = 0;
    for (let i = 0; i < samples.length; i++) {
      const v = samples[i];
      low += .024 * (v - low);
      energy += v * v;
      bass += low * low;
    }
    const rms = Math.sqrt(energy / samples.length);
    const kick = Math.sqrt(bass / samples.length);
    const hit = --cooldown <= 0 && (kick > .008 + 1.85 * bassBed || rms > .014 + 2 * bed);
    if (hit) cooldown = 10;
    bed += (rms - bed) * .13;
    bassBed += (kick - bassBed) * .13;
    const gain = Math.min(1, Math.log1p(52 * Math.max(0, rms - .004)) / 2.4);
    glow += (gain - glow) * (gain > glow ? .65 : .13);
    return {hit, energy: Math.round(glow * 64) / 64};
  };
}
