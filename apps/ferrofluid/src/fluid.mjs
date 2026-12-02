import {Liquid} from './liquid.mjs';
// Coordinates are in cell radii. Screen x points right and y down.
const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n));
const mix = (a, b, f) => a + (b - a) * f;
const follow = (t, dt) => 1 - Math.exp(-dt / t);
const gravity = 9.80665;
function ease(from,to,t){
  const u=clamp((t-from)/(to-from),0,1);return u*u*(3-2*u);
}
// A strike loads the pool before the reflected pressure wave lifts it again.
function compression(t){
  return .43*ease(0,.078,t)*(1-ease(.088,.260,t))
    -.24*ease(.202,.346,t)*(1-ease(.356,.55,t))
    +.074*ease(.39,.47,t)*(1-ease(.48,.66,t));
}

export function screenGravity(sample) {
  const a = sample?.accel?.xyz;
  if (sample?.state !== 'valid' || !Array.isArray(a) || a.length !== 3 || !a.every(Number.isFinite)) return null;
  // The SDK reports specific force, with +x right, +y up, +z out of the screen.
  // Reject free fall and strong linear impulses. Keep the projection small when face-up.
  const g = Math.hypot(...a);
  if (g < gravity * .72 || g > gravity * 1.28) return null;
  return [-a[0] / g, a[1] / g];
}

// Rotate the resting acceleration vector with the gyro, then slowly correct it towards
// the accelerometer. Subtracting that vector leaves the motion of the housing in m/s².
export class Motion {
  constructor() { this.clear(); }
  clear() { this.up=null; this.time=null; }
  read(sample) {
    const accel=sample?.accel?.xyz, omega=sample?.gyro?.xyz, time=Number(sample?.completed_ns)*1e-9;
    if(sample?.state!=='valid'||!Number.isFinite(time)||!Array.isArray(accel)||
       accel.length!==3||!accel.every(Number.isFinite))return null;
    if(this.time!==null && time<=this.time)return null;
    const dt=this.time===null?0:time-this.time;
    this.time=time;
    const magnitude=Math.hypot(...accel);
    if(!this.up||dt>.4){
      if(magnitude<gravity*.7||magnitude>gravity*1.3){this.up=null;return null;}
      this.up=accel.map(v=>v*gravity/magnitude);
      return null;
    }
    const [x,y,z]=this.up;
    const [wx,wy,wz]=Array.isArray(omega)&&omega.length===3&&omega.every(Number.isFinite)?omega:[0,0,0];
    const prediction=[x+(y*wz-z*wy)*dt,y+(z*wx-x*wz)*dt,z+(x*wy-y*wx)*dt];
    const length=Math.hypot(...prediction);
    const correction=Math.exp(-Math.abs(magnitude-gravity)*.75)*follow(.56,dt);
    this.up=prediction.map((v,i)=>mix(v*gravity/length,accel[i]*gravity/Math.max(.01,magnitude),correction));
    const residual=accel.map((v,i)=>v-this.up[i]);
    const deadband=v=>Math.sign(v)*Math.max(0,Math.abs(v)-.30);
    return {x:-deadband(residual[0])*dt,y:deadband(residual[1])*dt,
      z:deadband(residual[2])*dt,roll:wz*dt,tiltX:wy*dt,tiltY:wx*dt};
  }
}

export class Ear {
  constructor() { this.reset(); }
  reset() {
    this.color=.3;this.bassFraction=.7;this.bassNote=0;this.noteWeight=0;this.noteHz=0;
    this.pitchSamples=new Float32Array(96);this.pitchScores=new Float32Array(32);
    this.pitchCount=0;this.pitchIndex=0;this.decimate=0;this.bassBand=0;this.bassSum=0;
    this.midFilter=this.topFilter=0;
    this.levels=[0,0,0];this.history=[0,0,0];this.accents=[0,0,0];
    this.beat=0;this.rhythm=0;this.sinceBeat=2;this.period=.53;this.phrase=0;this.previousBass=0;
    this.bass = this.floor = this.previous = this.hold = this.hit = this.cooldown = 0;
  }
  readBassNote(dt,level){
    // Compare delayed versions of the low band. At 1 kHz a 64 ms window
    // resolves a bass note without guessing pitches in noisy drum attacks.
    const frame=this.pitchSamples,n=frame.length,end=this.pitchIndex,scores=this.pitchScores;
    let best=0,lag=0;
    if(this.pitchCount===n && level>.024){
      for(let delay=4;delay<30;delay++){
        let cross=0,x2=0,y2=0;
        for(let t=0;t<64;t++){
          const x=frame[(end+n-1-t)%n],y=frame[(end+2*n-1-t-delay)%n];
          cross+=x*y;x2+=x*x;y2+=y*y;
        }
        scores[delay]=cross/Math.sqrt(x2*y2+1e-12);
        if(delay>=6 && scores[delay-1]>=scores[delay] && scores[delay-1]>scores[delay-2] && scores[delay-1]>best+.045){
          best=scores[delay-1];lag=delay-1;
        }
      }
    }
    const confidence=ease(.63,.92,best);
    this.noteWeight=mix(this.noteWeight,confidence,follow(confidence>.2?.048:.14,dt));
    if(lag && confidence>.21){
      const a=scores[lag-1],b=scores[lag],c=scores[lag+1];
      const offset=clamp(.5*(a-c)/(a-2*b+c||1),-.5,.5);
      this.noteHz=1000/(lag+offset);
      this.bassNote=mix(this.bassNote,clamp(Math.log2(this.noteHz/83)/1.12,-1,1),follow(.072,dt));
    }
  }
  hear(samples, gain = 1, right = null) {
    let full=0,low=0,mid=0,top=0,pitchEnergy=0;
    for (let i=0;i<samples.length;i++) {
      const value=right?(samples[i]+right[i])*.5:samples[i];
      this.bass += .021 * (value - this.bass);
      this.bassBand+=.023*(this.bass-this.bassBand);
      pitchEnergy+=this.bassBand*this.bassBand;this.bassSum+=this.bassBand;
      if(++this.decimate===48){
        this.decimate=0;this.pitchSamples[this.pitchIndex]=this.bassSum/48;this.bassSum=0;
        this.pitchIndex=(this.pitchIndex+1)%this.pitchSamples.length;
        this.pitchCount=Math.min(this.pitchCount+1,this.pitchSamples.length);
      }
      full += value * value;
      low += this.bass * this.bass;
      this.midFilter+=.21*(value-this.midFilter);this.topFilter+=.40*(value-this.topFilter);
      mid+=(this.midFilter-this.bass)**2;top+=(value-this.topFilter)**2;
    }
    const dt = samples.length / 48000;
    if (!dt) return;
    const rms = gain * Math.sqrt(full / samples.length);
    const lowRMS = gain * Math.sqrt(low / samples.length);
    const pitchRMS=gain*Math.sqrt(pitchEnergy/samples.length);
    // A sustained high note excites the surface film while low frequencies
    // load the whole mass. Measure the ratio before the per-band gain curves.
    if(rms>.006)this.bassFraction=mix(this.bassFraction,clamp(lowRMS/rms,0,1),follow(.07,dt));
    // Bright notes that alias into the decimated band carry little energy
    // below both low-pass poles. Only a real bass component steers the pool.
    this.readBassNote(dt,pitchRMS>.43*lowRMS?pitchRMS:0);
    const bands=[lowRMS,gain*Math.sqrt(mid/samples.length),gain*Math.sqrt(top/samples.length)];
    for(let i=0;i<3;i++){
      const level=clamp(Math.log1p(Math.max(0,bands[i]-.002)*[25,30,80][i])/1.87,0,1.25);
      const attack=Math.max(0,level-this.history[i]*1.09-.062);
      this.accents[i]=Math.max(this.accents[i]*Math.exp(-dt/[.17,.14,.08][i]),Math.min(1.2,attack*2.25));
      this.history[i]=mix(this.history[i],level,follow(.19,dt));
      this.levels[i]=mix(this.levels[i],level,follow(level>this.levels[i]?.031:.12,dt));
    }
    this.rhythm*=Math.exp(-dt/.65);this.sinceBeat+=dt;
    if(this.accents[0]>.20 && this.accents[0]>this.previousBass+.032 && this.sinceBeat>.185){
      let interval=this.sinceBeat;
      if(interval>.8)interval*=.5;
      if(interval<.34)interval*=2;
      if(interval>.32 && interval<.85)this.period=mix(this.period,interval,.27);
      this.beat++;this.sinceBeat=0;this.rhythm=1;
    }
    this.previousBass=this.accents[0];
    this.phrase=mix(this.phrase,Math.min(1.15,(this.levels[0]+this.levels[1]+this.levels[2])*.53),follow(.86,dt));
    if(rms>.008)this.color=mix(this.color,clamp(1-lowRMS/rms,0,1),follow(.38,dt));
    const attack = .65 * lowRMS + .35 * rms;
    const rise = Math.max(0, attack - Math.max(this.floor * 1.35, this.previous * .86));
    this.hit *= Math.exp(-dt / .17);
    this.cooldown = Math.max(0, this.cooldown - dt);
    if (!this.cooldown && rise > .008) {
      this.hit = Math.max(this.hit, clamp(rise * 20, 0, 1));
      this.cooldown = .085;
    } else if(this.cooldown>.047){
      // The first partial PCM block can be much quieter than the crest.
      this.hit=Math.max(this.hit,clamp(rise*20,0,1));
    }
    this.floor = mix(this.floor, attack, follow(.15, dt));
    this.previous = attack;
    const power = clamp(Math.log1p(Math.max(0, rms - .005) * 28) / 1.45, 0, 1);
    this.hold = mix(this.hold, power, follow(power > this.hold ? .62 : .15, dt));
  }
}

// Each parcel owns a fixed share of material. Gravity packs them into a shallow puddle.
// The magnet moves those same parcels into three poles. Damped inertia and a soft union
// carry the necks through stretching and pinch-off without spawning or deleting droplets.
const parcels = [
  [-.56,.31,-.49,.76], [-.39,.39,-.31,.76], [-.17,.42,-.16,.57],
  [.04,.36,-.04,.35], [.23,.29,.06,.15], [.38,.31,.34,-.17],
  [.51,.23,.39,-.25], [.61,.145,.51,-.60]
];

// The leading parcel makes a quick reach, pauses to feel along the glass,
// then recoils slowly. Different parcels lead the next gesture.
export function reachAt(life){
  const cycle=life/4.8+.21*Math.sin(life*.52)+.15*Math.sin(life*.29),index=Math.floor(cycle),t=cycle-index;
  const ramp=x=>{const v=clamp(x,0,1);return v*v*(3-2*v);};
  // Each reach has its own pressure history: a quick probe, a long draw
  // against the wall, or a second shorter pull as the first one relaxes.
  const character=.5+.5*Math.sin(index*3.8121+1.4),weight=.5+.5*Math.cos(index*1.908+.71);
  const attack=.16+.17*weight,hold=attack+.04+.25*character;
  const after=ramp((t-.60)/.12)*(1-ramp((t-.72)/.28));
  const grip=(.48+.52*character)*ramp(t/attack)*(1-ramp((t-hold)/(1-hold)))+.29*after*(1-weight);
  const seed=index*2.39996+.72,last=seed-2.39996,emerge=ramp(t/.33);
  const focus=3.38+2.28*mix(Math.sin(last*1.73),Math.sin(seed*1.73),emerge);
  const direction=mix(Math.sin(last*2.31),Math.sin(seed*2.31),emerge);
  const side=Math.sin(seed*1.32)<0?-1:1,wallY=.16+.26*weight;
  const probe=ramp((t-.055)/.22)*(1-ramp((t-.58)/.29));
  const traction=ramp((t-.27)/.25)*(1-ramp((t-.63)/.23));
  return {t,grip,seed,focus,direction,side,wallY,probe,traction};
}

export class Fluid {
  constructor(personality=0) {
    this.viscosity=.5;this.personality=personality;this.intentTime=1.15+personality*41;
    this.gx = this.tx = 0; this.gy = this.ty = 1;
    this.slosh=[0,0,0,0];this.space=false;this.releaseMix=0;this.liquid=new Liquid();this.spin=0;
    this.dance={sway:0,lift:0,twist:0,vx:0,vy:0,vt:0,sheen:0,mid:0,bass:0,phrase:0,hit:0};
    this.jet=[0,0,0,0,0,0];this.inFlight=false;this.refill=0;this.landing=0;this.landAge=2;
    this.low=this.air=this.manual=this.poles=0; this.life = 1.15; this.angle = 0; this.field = this.spikes = this.phase = 0;
    this.lobes = parcels.map(([side, size, poleX, poleY], i) => ({
      side, size, poleX, poleY, i, x: side, y: Math.sqrt(1 - side * side) - size * .50,
      vx: 0, vy: 0, rx: size, ry: size * .65
    }));
  }
  gravity(x, y) { this.tx = x; this.ty = y; }
  setSpace(on) {
    if(on && !this.space)this.liquid.release(this.lobes);
    this.awaitingContact=this.space&&!on;this.slosh.fill(0);this.space=on;this.spin=0;
  }
  reset() {
    this.awaitingContact=false;this.slosh.fill(0);this.intentTime=this.personality*41;this.releaseMix=this.space?1:0;for(const k in this.dance)this.dance[k]=0;
    this.jet.fill(0);this.inFlight=false;this.refill=0;this.landing=0;this.landAge=2;
    this.manual=this.low=this.air=this.life=this.spin=this.field=this.spikes=this.phase=0;
    this.gx=this.tx;this.gy=this.ty;
    const slope=Math.min(1,Math.hypot(this.gx,this.gy));
    this.angle=this.space||slope<.045?0:Math.atan2(-this.gx,this.gy);
    if(this.space){this.liquid.reset();this.followLiquid();return;}
    const c=Math.cos(this.angle),s=Math.sin(this.angle);
    for(const p of this.lobes){
      const u=p.side*(.70+.30*slope),v=(Math.sqrt(1-p.side*p.side)-p.size*.50)*slope;
      p.x=c*u-s*v;p.y=s*u+c*v;p.vx=p.vy=0;p.rx=p.size;p.ry=p.size*(.65+.23*(1-slope));
    }
  }
  nudge(x,y,z=0,turn=0) {
    if(this.space){this.liquid.nudge(x,y,z,turn);return;}
    const q=this.slosh;
    q[2]=clamp(q[2]+1.51*x+.16*turn,-3.5,3.5);
    q[3]=clamp(q[3]+1.51*y-.41*z,-3.5,3.5);
  }
  followLiquid(){
    // Carry the live material distribution and momentum back into the gravity model.
    for(const p of this.lobes){p.x=p.y=p.vx=p.vy=p.count=0;}
    for(const a of this.liquid.points){
      const p=this.lobes[a.band];p.x+=a.x;p.y+=a.y;p.vx+=a.vx;p.vy+=a.vy;p.count++;
    }
    for(const p of this.lobes){p.x/=p.count;p.y/=p.count;p.vx/=p.count;p.vy/=p.count;p.rx=p.ry=p.size;}
  }
  step(dt, hit, sustain, viscosity = .5, poles = 0, color = .3, magnet = false, audio = null, live = 0, score = null) {
    if(!this.space){
      const q=this.slosh,drag=Math.exp(-dt*(3.7+4.9*viscosity));
      for(let axis=0;axis<2;axis++){
        q[axis+2]=(q[axis+2]-dt*44*q[axis])*drag;
        q[axis]=clamp(q[axis]+dt*q[axis+2],-.36,.36);
      }
    }
    this.viscosity=viscosity;this.releaseMix=mix(this.releaseMix,Number(this.space),follow(.46,dt));
    this.gx = mix(this.gx, this.tx, follow(.12, dt));
    this.gy = mix(this.gy, this.ty, follow(.12, dt));
    const slope = Math.min(1, Math.hypot(this.gx, this.gy));
    if(this.space){this.spin*=Math.exp(-dt*.85);this.angle+=this.spin*dt;}
    else if (slope > .045) {
      const a = Math.atan2(-this.gx, this.gy) - this.angle;
      this.angle += Math.atan2(Math.sin(a), Math.cos(a)) * follow(.13, dt);
    }
    const c = Math.cos(this.angle), s = Math.sin(this.angle);
    // Isolated kicks barely excite the poles. Sustained sound builds enough field to separate them.
    this.manual=mix(this.manual,Number(magnet),follow(magnet?.10:.23,dt));this.poles=poles;
    const bassWeight=ease(.13,.65,audio?.bassFraction??1);
    const bodyDrive=magnet?1:mix(1,.16+.84*bassWeight,live);
    const drive=clamp((sustain-.17)/.73,0,1)*bodyDrive*(1-(magnet?0:.70)*(audio?.rhythm||0)*live);
    this.field = mix(this.field, drive, follow(drive > this.field ? .24 : .31, dt));
    const surfaceDrive=Math.max(hit,live*sustain*(1-bassWeight)*.93);
    this.spikes = mix(this.spikes, surfaceDrive, follow(surfaceDrive > this.spikes ? .019 : .14, dt));
    // A finite volume drains through the thinning neck. Its excursion has
    // inertia, so when the field dies the satellite travels back into the pool.
    const jet=this.jet;
    this.refill=Math.max(0,this.refill-dt);
    // Once the neck breaks, the separated parcel carries its own upward
    // momentum. Gravity brings it home even while the external tone is held.
    if(!this.inFlight&&jet[5]>.34+.41*viscosity&&jet[0]>.69){
      this.inFlight=true;jet[1]=Math.max(jet[1],1.05);
    }
    if(this.inFlight&&jet[0]<.10&&jet[1]<0){
      this.inFlight=false;this.refill=.95;jet[5]=0;
    }
    const pull=this.space||this.inFlight||this.refill>0?0:ease(.54,.90,this.field);
    const priorExcursion=jet[0],relax=.63+.76*viscosity;
    const spring=12/(relax*relax),damping=(pull>jet[0]?5.9:5.5)/relax;
    jet[1]+=(this.inFlight?-2.4-1.3*jet[0]-1.0*jet[1]:spring*(pull-jet[0])-damping*jet[1])*dt;
    jet[0]=clamp(jet[0]+jet[1]*dt,0,1.25);
    this.landAge=Math.min(2,this.landAge+dt);
    if(priorExcursion>.30&&jet[0]<=.30&&jet[1]<-.15){
      this.landing=clamp(-jet[1]*1.4,0,1.2);this.landAge=0;
    }
    if(jet[0]===0)jet[1]=0;
    if(jet[5]>0||this.field>.76&&jet[0]>.65)jet[5]+=dt;
    if(jet[0]<.20)jet[5]=0;
    const wobble=pull*(.51*Math.sin(this.phase*1.6)+.29*Math.sin(this.phase*.93+.3));
    jet[3]+=((wobble-jet[2])*11-4.1*jet[3])*dt;jet[2]+=jet[3]*dt;
    jet[4]=mix(jet[4],ease(.015,.54,jet[0]),follow(jet[1]>0?.21:.39,dt));
    // Sub energy loads the whole mass. Brighter attacks travel through the thin
    // surface first, before the slower sustained field can pull pieces apart.
    const high=clamp((color-.13)/.78,0,1);
    this.low=mix(this.low,(1-high)*Math.max(hit,.67*sustain),follow(.095,dt));
    this.air=mix(this.air,high*Math.max(hit,sustain*.75),follow(.05,dt));
    this.phase += dt * this.field * 1.45;
    this.life += dt * (1.15-.46*viscosity+.85*this.field+.44*this.spikes);
    // Every cell opens with its own timing. Preserve that character on
    // Reset while returning the parcels and control states to their origin.
    this.intentTime+=dt*(.86-.24*viscosity+.37*this.field+.21*this.spikes)*(1-.43*live*(1-this.manual))
      *(.94+.18*Math.sin(this.life*.19+this.personality*17)+.12*Math.cos(this.life*.31+this.personality*7));
    const d=this.dance;
    d.bristle=live*sustain*(1-bassWeight)*(1-this.manual);
    const level=audio?.levels||[0,0,0],accent=audio?.accents||[0,0,0];
    const pulse=Math.min(2.5,(audio?.sinceBeat??2)/(audio?.period||.53));
    const beat=audio?.beat||0,side=beat%2?1:-1;
    const musical=live*(1-this.manual);
    if(d.previousBeat!==beat){
      if(beat&&musical>.1){d.priorAge=d.hitAge??2;d.priorForce=d.force||0;
        d.hitAge=0;d.force=musical*(.57+.43*accent[0]);}
      d.previousBeat=beat;
    }
    d.hitAge=Math.min(2,(d.hitAge??2)+dt);
    // The whole reservoir has inertia. Smaller onsets can kick a local fold
    // immediately without restarting the weight transfer for the entire mass.
    d.detailAge=score?.age??d.hitAge;
    d.detailForce=score?musical*score.force:(d.force||0);
    d.scoredKick=score?1:0;
    const beatInBar=Math.max(0,score?.kickBeat??(beat+pulse))%4;
    const downbeat=Math.exp(-8*Math.min(beatInBar,4-beatInBar)**2);
    d.lowPressure=musical*(score?.kick??Math.max(0,accent[0]-.16)*1.16)*(.77+.62*downbeat);
    d.kickEdge=musical*(score?.edge??Math.max(0,accent[0]-.12));
    d.snarePressure=musical*(score?.snare??Math.max(0,accent[1]-.17)*1.12);
    d.refractory=Math.max(0,(d.refractory||0)-dt);
    if(musical>.1 && !d.refractory && accent[1]>.24 && accent[1]>(d.lastMid||0)+.05){
      d.snap=(beat%2?1:-1)*accent[1]*musical;d.refractory=.115;
    }
    d.lastMid=accent[1];d.snap=(d.snap||0)*Math.exp(-dt*9.7);
    d.priorAge=Math.min(2,(d.priorAge??2)+dt);
    const kick=score ? .28*score.kick : (d.force||0)*compression(d.hitAge)+(d.priorForce||0)*compression(d.priorAge);
    const thick=viscosity*viscosity;
    const lag=kick>(d.load||0)?.018+.14*thick:.035+.34*thick;
    d.load=mix(d.load||0,kick,follow(lag,dt));
    d.kick=mix(kick,d.load,viscosity*.92);
    // Compression reaches the far shoulder through the fluid after the
    // initial contact. Its retained velocity carries it beyond equilibrium.
    d.shoulderVelocity=((d.shoulderVelocity||0)+dt*550*(d.kick-(d.shoulder||0)))*Math.exp(-dt*20);
    d.shoulder=(d.shoulder||0)+dt*d.shoulderVelocity;
    const phraseBeat=Number.isFinite(score?.beat)?Math.max(0,score.beat):(beat+Math.min(1,pulse));
    const bar=phraseBeat/4,section=Math.floor(bar/4)%6,within=bar%4;
    // The score moves the excitation point through a phrase. Envelope, force,
    // articulation and impact still come from the PCM on every audio source.
    const staging=[[-.41,.24],[.40,.39],[-.30,.71],[.12,.08],[.48,.67],[-.44,.48]];
    const last=staging[(section+5)%6],next=staging[section],transition=Math.min(1,within/.72);
    const amount=score?musical:musical*(audio?.rhythm||0)*.69;
    const weight=transition*transition*(3-2*transition);
    const dynamics=[.86,1.12,.27,.16,1.33,1.09];
    const power=.51*level[0]+.36*level[1]+.13*level[2];
    d.roomLevel=mix(d.roomLevel??power,power,follow(3.6,dt));
    d.lineLevel=mix(d.lineLevel??power,power,follow(.26,dt));
    const liveEnergy=clamp(.54+.55*d.lineLevel+1.8*(d.lineLevel-d.roomLevel),.26,1.43);
    const energy=score?mix(dynamics[(section+5)%6],dynamics[section],Math.min(1,transition*2)):mix(1,liveEnergy,musical);
    d.energy=energy;
    const phraseMotion=(live>0?Math.min(1,(level[0]+level[1])*1.45):0)*musical;
    const blendMark=marks=>mix(marks[(section+5)%6],marks[section],weight)*phraseMotion;
    d.swell=mix(d.swell||0,blendMark([.18,.96,-.42,-.72,.88,-.23]),follow(.085,dt));
    d.gather=mix(d.gather||0,blendMark([-.15,.16,.70,.83,-.72,-.28]),follow(.105,dt));
    d.travel=(phraseBeat/2)%1;
    const markX=mix(last[0],next[0],weight)*amount;
    const markY=mix(last[1],next[1],weight)*amount;
    const breath=(audio?.phrase||0)*musical;
    const roll=side*(.63*Math.exp(-3.8*pulse)-.40*Math.sin(Math.PI*Math.min(1,pulse)));
    // A kick pushes the basin sideways. The heavy centre and the leading
    // shoulder have different response times, so syncopation travels along the mass.
    const pendulum=score?Math.sin(Math.PI*phraseBeat-.48):roll;
    const sway=musical*energy*level[0]*(.68*pendulum+.36*roll)+markX;
    const lift=energy*musical*(.65*accent[0]+.36*accent[1]+.14*level[1])+markY*.24;
    const twist=energy*musical*(side*accent[1]*.76+.49*level[1]*Math.sin(this.phase*1.37)+.28*roll*level[0]);
    // Viscosity changes both attack and settling. The same bass note snaps a
    // thin film sideways but keeps pulling a viscous fold after the onset.
    const mobility=1.55-1.1*viscosity;
    d.vx+=((sway-d.sway)*125*mobility*mobility-14.8*mobility*d.vx)*dt;d.sway+=d.vx*dt;
    d.vy+=((lift-d.lift)*174*mobility*mobility-15.5*mobility*d.vy)*dt;d.lift+=d.vy*dt;
    d.vt+=((twist-d.twist)*72*mobility*mobility-9*mobility*d.vt)*dt;d.twist+=d.vt*dt;
    const stride=musical*Math.min(1.2,.35+energy*.6)*(score?1:(audio?.rhythm||0));
    const voiced=musical*(score?.voiced??audio?.noteWeight??0)*ease(.12,.52,level[0]);
    const note=score?.note??clamp((audio?.bassNote||0)*1.62,-1,1);
    d.bassLead=mix(d.bassLead||0,voiced*note,follow(.060+.065*viscosity,dt));
    const transfer=.37*Math.sin(phraseBeat*Math.PI/4+.27*markX)+.25*markX;
    // A pitched bass line moves the actual field across the cell. Unpitched
    // attacks keep the alternating dance, without masking held bass notes.
    const path=mix(.49*d.sway+stride*transfer,.97*note,voiced);
    d.footTravel=mix(d.footTravel||0,path,follow(.105+.19*viscosity,dt));
    d.mid=mix(d.mid||0,level[1]*musical,follow(.075,dt));d.bass=level[0]*musical*energy;
    d.sheen=musical*(.72*accent[2]+.28*level[2]);d.hit=accent[0]*musical;d.phrase=breath;
    const heading = poles + (color - .3) * 2.3 + .42 * Math.sin(this.phase * .73)+d.twist*1.22+d.sway*.53+.72*d.bassLead;
    if(this.space){
      this.liquid.step(dt,this.field,this.spikes,viscosity,heading+this.angle,this.life,this.manual,poles,d);
      this.followLiquid();return;
    }
    const cosPole = Math.cos(heading), sinPole = Math.sin(heading);
    const speed = 1.60 - viscosity * 1.20;
    const intent=reachAt(this.intentTime);
    const quietGrip=(1-clamp(2.8*(this.low+this.field+this.manual+(d.mid||0)),0,1))*intent.traction;
    for (const p of this.lobes) {
      const f = this.field, restY = (Math.sqrt(1 - p.side * p.side) - p.size * .50) * slope;
      // The base stays wetted. Farther from it, a travelling magnetic pole draws a neck,
      // pinches off a portion, then loses its hold as the musical spectrum or position changes.
      const free = Math.min(1, p.i / 3.5);
      const lift = f * (.28 + .72 * free);
      const wander = .5 + .5 * Math.sin(this.phase * 1.42 - p.i * .20);
      const reach = 1 - free * .32 * (1 - wander);
      const poleU=mix(cosPole*p.poleX-sinPole*p.poleY+.095*Math.sin(this.phase+p.i*.64),.66*note+.46*p.side,voiced);
      const poleV = sinPole * p.poleX + cosPole * p.poleY + .085 * Math.cos(this.phase * 1.12 + p.i * .51);
      const restU=p.side*(.70+.30*slope);
      // A contraction moves through the pool. Neighbouring parcels feed a raised fold
      // while the weight stays supported by the wetted part of the glass.
      const awake=Math.min(1,this.life/.85)*(1-f)*(.19+.81*slope);
      const near=(p.i-intent.focus)/2.0,shoulder=Math.exp(-near*near)*intent.grip;
      const fold=awake*shoulder;
      const restRipple=.5+.5*Math.sin(this.intentTime*1.12-p.i*.86);
      const u=mix(restU,poleU,lift)+awake*(intent.grip*(intent.direction*.27-.36*(p.side-(intent.focus-3)*.15))+.036*Math.cos(this.intentTime-p.i*.77));
      const contact=(Math.sqrt(Math.max(.01,1-u*u))-Math.sqrt(1-p.side*p.side))*slope;
      const gathering=.12*(1-intent.grip)*Math.exp(-((p.i-3-2.6*Math.sin(this.intentTime*1.24))**2)/1.6);
      const v=mix(restY+contact,poleV,lift*reach)-this.low*(.14+.11*free)-this.spikes*.055-awake*(.47*shoulder+.10*restRipple+gathering);
      const targetX=.76*Math.sin(poles),targetY=-.76*Math.cos(poles);
      const coupling=(audio?.rhythm||0)*musical;
      const sweep=d.sway*(.37+.17*free)+d.twist*(free-.28)*.42;
      const nearest=Math.exp(-((p.side-.47*intent.side)**2)/.17);
      const grip=quietGrip*awake*(.24+.76*nearest);
      const gatheringX=mix(u,p.side*(.72+.08*d.lift)+markX*.53,coupling*.82)+.26*intent.side*grip;
      const heave=d.lift*(.10+free*.17)+d.mid*.09*Math.sin(this.phase*2.5-p.i*.72);
      const support=mix(v,restY+contact-.11,coupling*.50)-.16*quietGrip*awake*(nearest-.34);
      const x=mix(c*(gatheringX+sweep)-s*(support-heave-markY*.16),targetX+(p.side*.47),this.manual*.92);
      const y=mix(s*(gatheringX+sweep)+c*(support-heave-markY*.16),targetY+(.10*Math.sin(p.i*.58)),this.manual*.92);
      p.vx += ((x - p.x) * (28 * speed * speed) - p.vx * (7.3 * speed)) * dt;
      p.vy += ((y - p.y) * (28 * speed * speed) - p.vy * (7.3 * speed)) * dt;
      p.x += p.vx * dt; p.y += p.vy * dt;
      // Squeeze and stretch exchange width for depth as the field lifts the fluid.
      const stretch=1+.47*fold+.18*this.low+f*(.14+p.i*.035)+.13*d.lift+Math.min(.23,Math.hypot(p.vx,p.vy)*.07);
      // Overlap decreases as the parcels emerge from the pool. Material drawn into the necks
      // comes out of each visible lobe; detached droplets recover their round cross section.
      const draw = 1 - .16 * f;
      p.rx = p.size*draw*(1+.15*coupling+.16*d.lift)/stretch;
      p.ry = p.size * draw * (.65+.23*(1-slope)) * stretch;
    }
    if(this.awaitingContact){
      // The first returning parcel transfers its downward momentum to the
      // contact line. The shoulder spreads and rebounds after the toe lands.
      for(const q of this.lobes){
        const radial=Math.hypot(q.x,q.y);
        const speed=(q.x*q.vx+q.y*q.vy)/(radial||1);
        if(radial+.43*q.size>.90 && speed>.10){
          this.landing=clamp(.32+.65*speed,.34,1.5);this.landAge=0;this.awaitingContact=false;break;
        }
      }
    }
  }
  pose() {
    return {slosh:this.slosh.slice(0,2),viscosity:this.viscosity,intentTime:this.intentTime,landing:[this.landing,this.landAge],jet:[...this.jet],release:this.releaseMix,slope:Math.min(1,Math.hypot(this.gx,this.gy)),dance:[this.dance.sway,this.dance.lift,this.dance.twist,this.dance.sheen,this.dance.mid,this.dance.phrase,this.dance.energy??1,this.dance.kick||0,this.dance.snap||0,this.dance.swell||0,this.dance.gather||0,this.dance.travel||0,this.dance.hitAge??2,this.dance.force||0,this.dance.shoulder||0,this.dance.footTravel||0,this.dance.bassLead||0,this.dance.detailAge??2,this.dance.detailForce||0,this.dance.lowPressure||0,this.dance.snarePressure||0,this.dance.bristle||0,this.dance.scoredKick||0,this.dance.kickEdge||0],space:this.space,life:this.life,low:this.low,air:this.air,manual:this.manual,poles:this.poles,...(this.space?{bud:[...this.liquid.bud],flight:[...this.liquid.flight],strain:this.liquid.strain.slice(0,3),contact:[...this.liquid.contact],points:this.liquid.points.map(p=>[p.x,p.y]),impact:this.liquid.impact}:{}),angle:this.angle, spikes:this.spikes, field:this.field,
      lobes:this.lobes.map(({x,y,rx,ry,i,vx,vy})=>{
        const kick=this.space?0:this.spikes*(.12+.16*(.5+.5*Math.sin(i*.84+this.phase)))*(1-this.manual);
        return [x+Math.sin(this.angle)*kick,y-Math.cos(this.angle)*kick,rx*(1+kick*.24),ry*(1+kick*.48),this.space?0:.42*this.dance.twist+.22*Math.tanh(vx-.33*vy)];
      })};
  }
}

