const test = require('node:test');
const assert = require('node:assert/strict');
const {decide} = require('./mobile_audio_gate.cjs');

const clean = {status:'pass', done:true, frames:576000, rate:48000, missing:0, longest:0, lastSound:576000};
const gap = (missing, longest) => ({...clean, status:'underrun', missing, longest});
const quietControl = gap(6208, 5440);
const injectedGap = gap(14144, 10112);
const repeatedLoss = gap(57600, 3000);
const ended = {...clean, status:'signal-ended', lastSound:360000};
const interrupted = {status:'interrupted', sessions:[{frames:8192}, {frames:128}]};
for (const [name, samples, verdict] of [
  ['clean window', [clean], 'pass'],
  ['continuous tone simulator jitter', [quietControl], 'warning'],
  ['incomplete window', [{status:'unverified', error:'No complete audible window []'}], 'warning'],
  ['simulator unavailable', [{status:'environment-error'}], 'warning'],
  ['one long gap', [injectedGap, clean], 'warning'],
  ['timeout on confirmation', [repeatedLoss, {status:'unverified', error:'No complete audible window []'}], 'warning'],
  ['different defects', [ended, interrupted], 'warning'],
  ['two injected gaps', [injectedGap, injectedGap], 'underrun'],
  ['sustained loss twice', [repeatedLoss, repeatedLoss], 'underrun'],
  ['signal ends twice', [ended, ended], 'signal-ended'],
  ['session restarts twice', [interrupted, interrupted], 'interrupted'],
]) test(name, () => {
  let count = 0;
  assert.equal(decide(() => samples[count++]), verdict);
  assert.equal(count, samples.length);
});

test('broken reports fail the check', () => {
  for (const row of [{}, {status:'unverified', error:'undefined function'}, {...clean, status:'unknown'}, {...clean, missing:1}, {status:'interrupted'}]) {
    assert.throws(() => decide(() => row));
  }
});
