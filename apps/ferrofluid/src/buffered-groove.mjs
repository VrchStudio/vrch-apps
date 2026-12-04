// Keep three 20 ms blocks ahead of the host. It acknowledges each block after
// playing it, so the music and its visual score can share the speaker's clock.
export function bufferedGroove(port, buffer, fadeIn, onError) {
  const left=buffer.getChannelData(0),right=buffer.getChannelData(Math.min(1,buffer.numberOfChannels-1));
  const rate=port.sampleRate,block=port.blockFrames;
  let sent=0,played=0,stopped=false,level=0,target=1,remaining=Math.round(rate*fadeIn),ackAt=0;
  function enqueue(){
    if(stopped)return;
    const pcm=new Float32Array(block*2);
    for(let i=0;i<block;i++){
      if(remaining){level+=(target-level)/remaining;remaining--;}
      const source=(sent+i)%left.length;
      pcm[i*2]=left[source]*level;pcm[i*2+1]=right[source]*level;
    }
    sent+=block;
    port.write(pcm).then(({dropped})=>{
      if(stopped)return;
      if(dropped){stopped=true;onError(Error('Audio block dropped'));return;}
      played+=block;ackAt=performance.now();enqueue();
    }).catch(error=>{if(!stopped){stopped=true;onError(error);}});
  }
  for(let i=0;i<3;i++)enqueue();
  return {
    get seconds(){return (played+(ackAt?Math.min(block,(performance.now()-ackAt)*rate/1000):0))/rate;},
    get gain(){return level;},
    fade(to,seconds){target=to;remaining=Math.max(1,Math.round(rate*seconds));},
    stop(){stopped=true;}
  };
}
