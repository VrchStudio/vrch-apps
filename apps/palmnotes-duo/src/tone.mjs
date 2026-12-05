// Map a preset and register to the host instrument's additive voice.
export function voiceParameters(voice,balance,frequency,octave,volume) {
  const partials=[];
  const gain=voice.gain*(octave<0?balance.lowGain:octave>0?balance.highGain:balance.middleGain);
  for(const [n,a] of voice.partials)partials[n-1]=a*gain;
  if(octave<0)for(const [n,a] of balance.lowPartials)partials[n-1]=(partials[n-1]||0)+a*voice.gain;
  return {voice:voice.id,frequency,partials:Array.from(partials,a=>a||0),level:volume/100,
    attackMs:voice.attackMs,releaseMs:voice.releaseMs,decayMs:voice.decayMs,sustain:voice.sustain,falloff:voice.harmonicDecay||0};
}
