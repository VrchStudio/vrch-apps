import assert from 'node:assert/strict';
import {Ear} from '../apps/ferrofluid/src/fluid.mjs';

function play(ear, frequency, stereo=false) {
  let cursor=0;
  // The SDK may split a note at any sample, including within a decimation block.
  while(cursor<28800) {
    const count=Math.min(715,28800-cursor);
    const pcm=Float32Array.from({length:count},(_,i)=>
      .42*Math.sin((cursor+i)*2*Math.PI*frequency/48000));
    ear.hear(pcm,1,stereo?pcm:null);
    cursor+=count;
  }
}

const ear=new Ear();
let previous=-Infinity;
for(const hz of [55,65.41,82.41,98,123.47,146.83]) {
  play(ear,hz,true);
  assert.ok(ear.noteWeight>.85);
  assert.ok(Math.abs(Math.log2(ear.noteHz/hz))<.04);
  assert.ok(ear.bassNote>previous);
  previous=ear.bassNote;
}
for(const high of [1070,1200,1840,1950]) {
  play(ear,high);
  assert.ok(ear.noteWeight<.03,`Treble at ${high} Hz steered the bass response`);
}
ear.reset();
assert.equal(ear.bassNote,0);
assert.equal(ear.noteWeight,0);
