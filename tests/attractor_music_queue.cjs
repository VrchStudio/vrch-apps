// The host owns the media clock. Replacing a track must discard a delayed
// fetch, and resuming the same track should reuse its decoded data.
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),vm=require('node:vm');
test('host transport follows the active track across replacement, pause, resume and end',async()=>{
  const window={},loaded=[],played=[],settle=()=>new Promise(r=>setImmediate(r));
  let ended,closed=0,pause=0,finishFirst;
  const handle={position:3,onError(){},onEnded(fn){ended=fn;},async load(file){loaded.push(file);},
    async play(options){played.push(options);},async pause(){pause++;},async volume(){},async close(){closed++;}};
  const js=fs.readFileSync(require.resolve('../apps/attractor/src/music.js'),'utf8');
  vm.runInNewContext(js,{window,atob,performance,setTimeout,fetch:async file=>({ok:true,arrayBuffer:async()=>{
    if(!finishFirst&&file==='a')await new Promise(r=>{finishFirst=r;});return file;
  }})});
  const player=new window.MusicPlayer({sdk:{audio:{openPlayer:async()=>handle}},
    tracks:['a','b'].map(file=>({file,levels:'',duration:20,sections:[]})),onLevels(){}});
  await player.setSource('music');await settle();player.choose(1);await settle();
  finishFirst();await settle();assert.deepEqual(loaded,['b']);assert.equal(player.position(performance.now()),3);
  player.pause(true);assert.equal(player.audible,false);assert(pause>0);
  player.pause(false);await settle();assert.deepEqual(loaded,['b']);assert(played[1].offset>=3);
  ended();await settle();assert.equal(player.index,0);assert.deepEqual(loaded,['b','a']);
  player.dispose();assert.equal(closed,1);
});
