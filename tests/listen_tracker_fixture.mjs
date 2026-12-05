// Fixed detector output. The packaged gesture recognizer and synth run normally.
export function createTracker(onResult) {
  const fingers=[[0,0,0],[-.2,.2,0],[-.4,.4,0],[-.6,.6,0],[-.8,.8,0]];
  for(const x of [-.37,-.12,.12,.37])for(const y of [.45,.7,.95,1.2])fingers.push([x,y,0]);
  const fist=fingers.map((point,i)=>[0,5,17].includes(i)?point:[0,.4,0]);
  const hands=['Left','Right'].map((handedness,i)=>({handedness,confidence:1,
    world_landmarks:i?fingers:fist,landmarks:fingers.map(([x,y,z])=>[(i?.7:.3)+x*.2,.45+y*.2,z])}));
  let frameId=0,sourceRevision=0,start=null;
  const timer=setInterval(()=>{
    if(globalThis.PalmNotesDuo?.state.phase!=='live')return;
    const now=performance.now();start??=now;
    // A sustained G, lift both hands, then play G again.
    const seconds=(now-start)/1000;
    onResult({type:'result',sourceRevision,frameId:++frameId,capturedAtMs:now,sourceWidth:320,sourceHeight:240,
      tracks:seconds>=7&&seconds<8?[]:hands,durationMs:0});
  },50);
  return {ready:Promise.resolve(),frame(_,now,revision){sourceRevision=revision;},close(){clearInterval(timer);}};
}
