// Use the App's public controls. Recurring taps keep percussive instruments
// playing through the same twelve-second window as looping music.
const {midiKeyboard,macLoop,deliverLoop,testCamera,gesture}=require('./mobile_audio_inputs.cjs');
const key = name => async ({hardware}) => hardware(name).tap();
const tap = selector => async ({app}) => app.locator(selector).first().tap();
const held = selector => async ({page, app}) => {
  const control=app.locator(selector).first();
  if(control.hold){await control.hold();return;}
  await control.scrollIntoViewIfNeeded();
  const box=await control.boundingBox();
  if (!box) throw Error('Cannot hold '+selector);
  await page.mouse.move(box.x+box.width/2,box.y+box.height/2); await page.mouse.down();
};
const strike = selector => async ({app}) => app.locator(selector).first().click({delay:240});
const music = selector => async ({app}) => {
  const speaker=app.locator(selector);
  await speaker.waitFor({state:'visible'});
  await speaker.tap();
  if(await speaker.getAttribute('aria-pressed')==='true')await speaker.tap();
};
const scenarios={
  'attractor':{seconds:24,start:async({app,page,hardware})=>{
    const speaker=app.locator('#speaker');
    await speaker.tapWithGesture();
    if(await app.evaluate(()=>window.__attractor.state().muted))await speaker.tapWithGesture();
    await hardware('K4').tap();
    await app.locator('#playerBody [data-row="track"] [data-value="0"]').tapWithGesture();
    await hardware('K4').tap();
    await page.evaluate(()=>window.armAudioRecording());
  }}, 'visuals-player':{start:music('#mute')},
  'ferrofluid':{start:async t=>{await t.app.locator('#pressRow:not([hidden])').waitFor({state:'visible'});await key('K1')(t);}}, 'chladni':{start:key('K1')}, 'chladni-3d':{start:key('K1')},
  'botanica-core':{start:key('K1')}, 'drum-808':{start:key('K1')}, 'hit-shapes':{start:key('K1')},
  'disco-ball':{start:key('K1')}, 'xy-scope':{start:key('K1')}, 'metronome':{start:key('K1')},
  'wavescape':{start:key('K1')}, 'gm-studio':{start:tap('body:has(#gate[hidden]) #play')},
  'hardware-check':{seconds:10,start:async t=>{await tap('#audioTab')(t);await tap('#outputButton')(t);}},
  'magic-circle':{repeat:strike('#circle')}, 'wake-gate':{start:key('K3')},
  'vape-grain':{mic:true,start:held('#k3')}, 'flux-fx':{start:key('K1')}, 'pitch-shift':{mic:true},
  'pitchplay':{start:key('K1')}, 'vocal-chain':{mic:true}, 'beatbox-coach':{mic:true,repeat:strike('#pads .pad')},
  'petal-fm':{start:tap('#lcd'),repeat:strike('#keys .k.w')}, 'shaker-shaker':{repeat:strike('#view')},
  'note-deck':{start:async t=>{await tap('#sound')(t);},repeat:strike('#pads button')},
  'palmnotes-beat':{start:tap('#practice'),repeat:strike('#pads button')},
  'palmnotes-duo':{fixture:testCamera,start:async t=>{await t.page.evaluate(()=>window.armAudioRecording());await gesture(t,'hand');}},
  'midi-monitor':{fixture:midiKeyboard,start:async t=>{
    await tap('#input')(t);
    await t.page.getByRole('button',{name:/Audio test keyboard/i}).tap();
  },repeat:({page})=>page.evaluate(()=>playTestNote())},
  'body-vibes':{fixture:testCamera,start:t=>gesture(t,'pose')},
  'vibelive-synth':{mic:true,fixture:macLoop,start:deliverLoop}
};
module.exports={scenarios};
