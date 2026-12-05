const test=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm');
const {installMeter}=require('./mobile_audio_meter.cjs');

async function speaker() {
  let body;
  await installMeter({
    async route(pattern,attach) {
      await attach({fetch:async()=>({ok:()=>true,text:async()=>''}),fulfill:async response=>{body=response.body;}});
    },
    async addInitScript(){}
  },1);
  class Playback {
    constructor(){
      this.mode='playback';this.channels=1;this.queue=[];this.offset=0;this.port={postMessage(){}};
    }
    process(inputs,outputs){
      const out=outputs[0][0],block=this.queue.shift();
      if(block)out.set(block.samples);
      return true;
    }
  }
  vm.runInNewContext(body,{VrchAppsPCM:Playback,sampleRate:1024});
  const node=new Playback();
  return {node,render(samples,level=0){
    if(samples)node.queue.push({samples:new Float32Array(samples).fill(level)});
    node.process([] ,[[new Float32Array(128)]]);
  }};
}
test('counts a musical rest as delivered PCM and starts at first sound',async()=>{
  const {node,render}=await speaker();
  render(0);render(128);assert.equal(node.audioCheck.frames,0);
  render(128,0.5);
  for(let i=0;i<7;i++)render(128);
  assert.equal(node.audioCheck.done,true);assert.equal(node.audioCheck.missing,0);
  assert.equal(node.audioCheck.lastSound,128);
});
test('counts a partial quantum and joins consecutive empty quanta into one gap',async()=>{
  const {node,render}=await speaker();
  render(128,.5);render(48);render(0);render(128,.2);render(120);
  assert.equal(node.audioCheck.missing,216);assert.equal(node.audioCheck.gaps,2);
  assert.equal(node.audioCheck.longest,208);
});

test('a sustained synth note must produce samples and note-off can be silent',async()=>{
  const {node,render}=await speaker();
  node.mode='synth';node.voice={target:392,level:0.7,sustain:1,partials:[1]};
  render(128,0.1);render(0);assert.equal(node.audioCheck.missing,128);
  node.voice.target=0;render(0);assert.equal(node.audioCheck.missing,128);
});
