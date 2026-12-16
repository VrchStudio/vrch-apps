// Run after python3 tools/apps.py build lightbend. Only the local package and Pages are served.
const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path');
const {chromium} = require('playwright');
const pages = process.env.VRCH_PAGES_ROOT || path.resolve(__dirname, '../../vrch-web-viewer-pages');
const dir = process.env.LIGHTBEND_OUT || '/tmp/lightbend-review';
const version = require('../apps/lightbend/src/app.json').version;
const pack = fs.readFileSync(path.resolve(__dirname, '../dist/lightbend/lightbend-' + version + '.vrchapp'));
const origin = 'http://localhost:8123';
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));

async function run() {
  fs.mkdirSync(dir, {recursive: true});
  const browser = await require(path.join(pages, 'tests/vrch_playground_test_github.cjs')).launch(chromium, {
    executablePath: process.env.CHROME || '/usr/bin/google-chrome', args: ['--enable-unsafe-swiftshader']
  });
  const context = await browser.newContext({viewport: {width: 1500, height: 950}});
  await context.route('**/*', route => {
    const url = new URL(route.request().url());
    if (url.origin !== origin) return route.abort();
    if (url.pathname === '/') return route.fulfill({contentType:'text/html', body:'<!doctype html>'});
    if (url.pathname === '/playground/events') return route.fulfill({status:204});
    if (url.pathname === '/playground/github-head') return route.fallback();
    const file = path.join(pages, 'static', url.pathname === '/playground' ? 'vrch_playground.html' : url.pathname);
    return fs.existsSync(file) && fs.statSync(file).isFile() ? route.fulfill({path:file}) : route.fulfill({status:404});
  });
  await context.addInitScript(() => {
    if (window === top) localStorage.setItem('vrch-playground-output-format', JSON.stringify({ratio:'16:9',size:720}));
    if (window === top) {
      // Substitute only the microphone. Analysis runs on the host worklet's SDK blocks.
      window.captures = 0;
      navigator.mediaDevices.getUserMedia = async () => {
        if (++window.captures === 1) throw new DOMException('Declined','NotAllowedError');
        const ctx = new AudioContext({sampleRate:48000});
        const dest = ctx.createMediaStreamDestination();
        const osc = ctx.createOscillator(), gain = ctx.createGain();
        gain.gain.value = 0;
        osc.frequency.value = 90;
        osc.connect(gain).connect(dest);osc.start();
        await ctx.resume();
        window.tone = (amplitude, hits=0) => {
          const start = ctx.currentTime + .02;
          gain.gain.cancelScheduledValues(0);
          gain.gain.setValueAtTime(amplitude, start);
          for (let i=0;i<hits;i++) {
            gain.gain.setValueAtTime(amplitude, start + i*.4);
            gain.gain.setValueAtTime(0, start + i*.4 + .09);
          }
        };
        window.track = dest.stream.getAudioTracks()[0];
        return dest.stream;
      };
    }
    window.flashes = [];
    const send = MessagePort.prototype.postMessage;
    MessagePort.prototype.postMessage = function (msg, ...args) {
      if (msg?.type === 'sdk_output' && msg.kind === 'event') {
        if (msg.data.beat && msg.data.beat !== flashes.at(-1)) flashes.push(msg.data.beat);
        window.light = msg.data;
      }
      if (msg?.type === 'sdk_output' && msg.kind === 'state') {
        window.sent = structuredClone(msg.data);
        window.biggest = Math.max(window.biggest || 0, JSON.stringify(msg.data).length);
      }
      if (msg?.type === 'sdk_event' && msg.event === 'output') {
        if (msg.data.kind === 'state') window.received = msg.data.data;
        else window.remoteLight = msg.data.data;
      }
      // Playground switches have no pressure channel. Feed calibrated device values
      // into the same MessagePort used by the preceding virtual encoder event.
      if (msg?.type === 'sdk_event' && msg.event === 'controls') {
        window.device = data => send.call(this, {...msg, data:{...data,source:'device',generation:msg.generation}});
      }
      return send.call(this, msg, ...args);
    };
    const fill = CanvasRenderingContext2D.prototype.fillRect;
    window.paints = [];
    window.response = [];
    let inputAt = null;
    addEventListener('load', () => window.VrchApp?.controls.onEvent(() => {
      inputAt ??= performance.now();
    }));
    CanvasRenderingContext2D.prototype.fillRect = function (...args) {
      if (this.canvas.matches('canvas[aria-label=LightBend]') && args[2] === this.canvas.width) {
        paints.push(performance.now());
        if (inputAt !== null) { response.push(performance.now() - inputAt); inputAt = null; }
      }
      return fill.apply(this, args);
    };
  });
  const p = await context.newPage(), errors = [];
  p.on('pageerror', e => errors.push(e.message));
  p.setDefaultTimeout(8000);
  const shot = name => p.screenshot({path:path.join(dir, name+'.png')});
  try {
    await p.goto(origin);
    const id = await p.evaluate(async bytes => {
      const {openLocalProjects} = await import('/scripts/vrch_apps_local_projects.mjs');
      const db = await openLocalProjects();
      const project = await db.importPackage(Uint8Array.from(atob(bytes), c => c.charCodeAt(0)));
      db.close();
      return project.projectId;
    }, pack.toString('base64'));
    const url = origin+'/playground?view=2d&workspace='+id;
    async function open() {
      await p.goto(url);
      await p.waitForFunction(() => window.vrchSimulator?.state().project?.name === 'LightBend');
      await p.locator('#makeClose').click();
      const start = p.locator('#previewMenu').getByRole('button',{name:'Start',exact:true});
      if (await start.isVisible()) await start.click();
    }
    async function find(output) {
      for (let i=0;i<80;i++) {
        for (const f of p.frames()) if (await f.evaluate(o => !!document.querySelector('canvas[aria-label=LightBend]') &&
          (window.VrchApp?.context.role === 'output') === o && window.paints.length > 1, output).catch(()=>false)) return f;
        await pause(100);
      }
      throw Error('Missing '+(output?'output':'control'));
    }
    await open();
    const app = await find(false);
    await pause(1100);
    if (await p.locator('#outputPanel').isHidden()) await p.locator('#outputButton').click();
    let screen = await find(true);
    await pause(850);
    const state = () => app.evaluate(() => window.sent);
    const save = async (name, f=screen) => fs.writeFileSync(path.join(dir,name+'.png'),
      Buffer.from(await f.locator('canvas').evaluate(c=>c.toDataURL().split(',')[1]),'base64'));
    await shot('playground');
    console.log('Cold open', await app.evaluate(()=>[innerWidth,innerHeight]), await screen.evaluate(()=>[innerWidth,innerHeight]));
    assert.equal(await screen.locator('body').innerText(), '');
    assert.match(await p.locator('#previewFrame').innerText(), /Curl/i);
    const cdp = await context.newCDPSession(p);
    await cdp.send('Emulation.setTouchEmulationEnabled',{enabled:true,maxTouchPoints:2});
    async function draw(cancel=false) {
      const box = await p.locator('#previewMount').boundingBox();
      const touch = (type, t) => cdp.send('Input.dispatchTouchEvent',{type,touchPoints:t == null ? [] :
        [{x:box.x+box.width*(.09+.82*t),y:box.y+box.height*(cancel ? .36 + t*.25 : .5 - .018*Math.sin(t*7)),radiusX:2,radiusY:2}]});
      await touch('touchStart',0);
      for(let i=1;i<=32;i++) await touch('touchMove',i/32);
      await touch(cancel?'touchCancel':'touchEnd');
      await pause(300);
    }
    await draw();
    const line = (await state()).line;
    console.log('Touch', line.length,line[0],line.at(-1));
    assert(line.length<=34 && line.length>=15 && line[0][0]<-3500 && line.at(-1)[0]>3500);
    await save('line');
    const turn = async (i, n) => {
      const knob = p.locator('[data-hardware=encoders] button').nth(i);
      await knob.hover();
      for(let j=0;j<Math.abs(n);j++) {await p.mouse.wheel(0,-100*Math.sign(n));await pause(25);}
      await pause(350);
    };
    await turn(3,17);
    console.log('Turn', (await state()).knobs);
    await save('spiral');await save('square',app);
    assert.equal((await state()).knobs[3],17);
    await draw(true);
    assert.deepEqual((await state()).line,line);
    assert.equal((await state()).knobs[3],17);
    await turn(3,-17);
    assert.equal((await state()).knobs[3],0);
    assert.deepEqual((await state()).line,line);
    await turn(3,13);
    // Simulate a MIDI input and the controls lease. Use the Pages rev3 profile
    // and device mapper, then pass its events through the App SDK port.
    await p.evaluate(async () => {
      const {createDeviceControls} = await import('/scripts/vrch_pages_apps_device_controls.js');
      const port = Object.assign(new EventTarget(), {name:'Vrch VibeCtrl K4E4S1M rev3',state:'connected'});
      const access = Object.assign(new EventTarget(), {inputs:new Map([['midi',port]])});
      const binding = {instanceId:'test',context:{capabilities:{controls:true}}};
      const client = {instances:new Map([['test',{binding}]]),request:async()=>{}};
      const controls = createDeviceControls(client, {
        navigatorRef:{requestMIDIAccess:async()=>access}, onInput:(_,e)=>window.device(e)
      });
      await controls.prepare(binding);
      controls.activate(binding,{generation:1});
      window.midi = (cc,n) => port.dispatchEvent(new MessageEvent('midimessage',{data:new Uint8Array([176,cc,n])}));
      window.cancelKeys = () => controls.cancel();
    });
    const pressure = n => p.evaluate(n=>midi(74,n),n);
    const pixels = f => f.evaluate(()=>{
      const c=document.querySelector('canvas'), d=c.getContext('2d').getImageData(0,0,c.width,c.height).data;
      let bright=0,sum=0;
      for(let i=0;i<d.length;i+=4){const v=d[i]+d[i+1]+d[i+2];if(v>420)bright++;sum+=v;}
      return [bright,sum];
    });
    const widths = [];
    for(const n of [10,64,127]){
      const value = n/127;
      await pressure(n);
      if(n===10) await p.evaluate(()=>midi(66,127));
      await pause(350);
      assert.equal((await state()).levels[2][1],value);
      widths.push(await pixels(screen));
    }
    console.log('Pressure',widths);
    assert(widths.slice(1).every((v,i)=>v[0]>widths[i][0]*1.3 && v[1]>widths[i][1]));
    await save('width');
    await p.evaluate(()=>{cancelKeys();midi(66,0);midi(74,0);});await pause(850);
    assert.equal((await state()).levels[2][1],0);
    assert((await pixels(screen))[0]<widths[1][0]);
    await p.keyboard.down('3');await pause(220);
    assert.equal((await state()).levels[2][1],1);
    await p.keyboard.down('2');await p.keyboard.down('4');await pause(900);
    assert.deepEqual((await state()).levels.map(v=>v[1]),[0,1,1,1]);
    await save('warp');await shot('performance');
    await pause(1200);
    for(const f of [app,screen])console.log('Frame rate',await f.evaluate(()=>{
      const times=paints.filter(t=>t>performance.now()-2000);
      return (times.length-1)*1000/(times.at(-1)-times[0]);
    }));
    await p.keyboard.up('2');await p.keyboard.up('3');await p.keyboard.up('4');await pause(1550);
    assert.deepEqual((await state()).levels.map(v=>v[1]),[0,0,0,0]);
    assert.deepEqual(await p.evaluate(()=>window.received),await state());
    await shot('dual');
    const timings = await app.evaluate(()=>response.slice().sort((a,b)=>a-b));
    assert(timings.length>10);
    console.log('SDK input to next paint start (ms)',{samples:timings.length,median:timings[Math.floor(timings.length/2)],p95:timings[Math.floor(timings.length*.95)]});
    if (process.env.LIGHTBEND_VIDEO) {
      await screen.evaluate(() => {
      const stream = document.querySelector('canvas').captureStream(30);
      window.blobs = [];
      window.rec = new MediaRecorder(stream,{mimeType:'video/webm;codecs=vp8',videoBitsPerSecond:5500000});
      rec.ondataavailable = e => blobs.push(e.data);
      rec.start();
    });
      await draw();
      await pause(650);
      await turn(3,18);
      await pause(400);
      await turn(3,-6);
      await p.keyboard.press('1');
      await pause(820);
      for(let i=1;i<=32;i++){await pressure(Math.round(127*i/32));await pause(42);}
      await pause(520);
      await p.keyboard.down('2');
      await pause(470);
      await p.keyboard.down('4');
      await pause(2700);
      await p.keyboard.up('4');
      await p.keyboard.up('2');
      await pressure(0);
      await pause(1600);
      await turn(3,1);

      const bytes = await screen.evaluate(async () => {
        await new Promise(resolve=>{rec.onstop=resolve;rec.stop();});
        return new Promise(resolve=>{
          const reader = new FileReader();
          reader.onload = () => resolve(reader.result.split(',')[1]);
          reader.readAsDataURL(new Blob(blobs));
        });
      });
      fs.writeFileSync(path.join(dir,'play.webm'), Buffer.from(bytes,'base64'));
    }
    await p.keyboard.press('1');
    await pause(200);
    assert((await state()).pulse > 0);
    await turn(0,3);await turn(1,-10);await turn(2,5);
    assert.deepEqual((await state()).knobs,[3,-2,5,13]);
    await draw();
    assert.deepEqual((await state()).knobs,[3,-2,0,0]);
    await turn(3,15);
    assert.equal(await p.evaluate(()=>captures),0,'Visual only at launch');
    const e2 = p.locator('[data-hardware=encoders] button').nth(1);
    const startAudio = p.locator('#modal').getByRole('button',{name:'Start',exact:true});
    const press = async () => {
      await e2.click({delay:70});await pause(350);
      if (await startAudio.isVisible()) await startAudio.click();
    };
    await press();
    const label = text => p.waitForFunction(text=>document.querySelector('#previewFrame').innerText.toLowerCase().includes(text),text);
    await label('blocked');
    // A host audio-start refusal can precede the microphone request.
    if (!await p.evaluate(()=>captures)) { await press();await label('blocked'); }
    assert.equal(await p.evaluate(()=>captures),1);
    await press();await label('listen');
    await pause(350);
    const silent = await pixels(screen);
    assert.equal(await app.evaluate(()=>flashes.length),0);
    await p.evaluate(()=>tone(.28,5));
    await pause(2160);
    const beats = await app.evaluate(()=>flashes.slice());
    console.log('150 BPM attacks', beats.map(t=>Math.round(t-beats[0])));
    assert.equal(beats.length,5);
    await p.evaluate(()=>tone(.24));await pause(950);
    const sustained = await pixels(screen);
    console.log('Sustained glow',silent,sustained);
    assert(sustained[1] > silent[1]*1.08);
    assert.equal(await app.evaluate(()=>flashes.length),6);
    assert((await p.evaluate(()=>remoteLight.energy))>.8);
    assert.deepEqual((await state()).levels.map(v=>v[1]),[0,0,0,0]);
    assert.equal((await state()).knobs[3],15);
    await save('listen');await shot('listen-dual');
    await p.evaluate(()=>tone(0));await pause(1080);
    assert.equal(await app.evaluate(()=>light.energy),0);
    await press();await label('motion');
    await p.waitForFunction(()=>track.readyState==='ended');
    assert.equal(await p.evaluate(()=>remoteLight.energy),0);
    await press();await label('listen');
    await p.evaluate(()=>tone(.24));await pause(340);
    await press();await label('motion');
    await p.waitForFunction(()=>track.readyState==='ended' && remoteLight.energy===0);
    assert.equal(await p.evaluate(()=>captures),3);
    await e2.hover();await p.mouse.down();await pause(1150);await p.mouse.up();await pause(300);
    assert.equal((await state()).knobs[1],8);
    assert.equal(await p.evaluate(()=>captures),3);
    await p.locator('#outputFormat').click();
    await p.getByText('9:16',{exact:true}).first().click();
    await screen.waitForFunction(()=>innerHeight>innerWidth);
    await pause(500);
    await save('portrait');
    await p.locator('#outputClose').click();
    await p.locator('#outputPanel').waitFor({state:'hidden'});
    await pause(600);
    await turn(3,-3);
    await p.locator('#outputButton').click();
    screen = await find(true);
    await pause(700);
    assert.deepEqual(await p.evaluate(()=>window.received),await state());
    assert.equal((await state()).knobs[3],12);
    console.log('Largest state in bytes',await app.evaluate(()=>biggest));
    await p.locator('#outputClose').click();await pause(650);
    await p.locator('#guideButton').click();await pause(700);await shot('guide');
    assert.match(await p.locator('#guideBody').innerText(),/Press deeper/);
    await p.locator('#guideClose').click();await pause(650);
    await p.locator('#exitButton').click();
    await p.waitForFunction(()=>!vrchSimulator.state().project);
    assert(app.isDetached());
    await open();
    const reopened=await find(false);
    assert.deepEqual(await reopened.evaluate(()=>sent.knobs),[0,8,0,0]);
    assert.deepEqual(errors,[]);
    console.log('PASS');
  } catch(e) {
    console.log(errors,await p.evaluate(()=>[document.body.innerText.slice(0,500),window.vrchSimulator?.state().shell?.phase]));
    await shot('failure');throw e;
  } finally {await browser.close();}
}
run().catch(e=>{console.error(e);process.exitCode=1;});
