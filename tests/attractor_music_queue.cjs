// Exercise track replacement while the host still owns blocks from the old
// track. The host acknowledges in playback order, as the SDK does.
const test = require('node:test');
const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const vm = require('node:vm');
const js = readFileSync(require.resolve('../apps/attractor/src/music.js'), 'utf8');
const settle = () => new Promise(resolve => setImmediate(resolve));

test('seek, pause, automatic next track and stop with outstanding writes', async () => {
  const window = {}, pending = [], rate = 48000, size = 960;
  let closes = 0;
  const port = {sampleRate: rate, blockFrames: size, onError() {},
    write(block) {
      assert.ok(pending.length < 3);
      return new Promise(resolve => pending.push({block, resolve}));
    },
    async close() { closes++; }
  };
  class Decoder {
    async decodeAudioData(value) {
      const channel = new Float32Array(size * 6).fill(value);
      return {length:channel.length, numberOfChannels:1, getChannelData:() => channel};
    }
  }
  vm.runInNewContext(js, {window, performance, atob, Float32Array, OfflineAudioContext:Decoder,
    fetch: async file => ({ok:true, arrayBuffer:async () => file}), setTimeout});
  const player = new window.MusicPlayer({sdk:{audio:{openOutput:async () => port}},
    tracks:[1,-1].map(file => ({file,levels:'',duration:.12,sections:[]})), onLevels() {}});
  async function ack() {
    assert.ok(pending.length);
    pending.shift().resolve({dropped:false});
    await settle();
  }
  await player.setSource('music'); await settle();
  assert.equal(pending.length,3);
  assert.ok(pending[0].block.some(v => v>0));
  player.choose(1); await settle();
  for(let n=0;n<3;n++) await ack();
  assert.ok(pending.every(x => x.block.some(v => v<0)));
  assert.equal(player.index,1);
  player.pause(true);
  while(pending.length) await ack();
  assert.equal(player.audible,false);
  player.pause(false); await settle();
  assert.equal(pending.length,3);
  for(let n=0;player.index===1 && n<8;n++) await ack();
  assert.equal(player.index,0);
  player.dispose();
  while(pending.length) await ack();
  assert.equal(closes,1);
});
