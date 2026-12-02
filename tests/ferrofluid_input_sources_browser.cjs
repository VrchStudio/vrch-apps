// The Player and SDK route real Chromium audio streams. PipeWire endpoints and
// the hardware labels of Chromium's fake devices stand in for the physical board.
const assert = require('node:assert/strict');
const path = require('node:path');
const {spawn} = require('node:child_process');
const readline = require('node:readline');
const {chromium} = require('playwright');

(async () => {
  const repo=path.resolve(__dirname,'..');
  const pages=process.env.VRCH_PAGES_ROOT||path.resolve(repo,'../vrch-web-viewer-pages');
  const driver=spawn('python3',[path.join(pages,'tests/vrch_apps_player_browser_driver.py'),
    '--io','--device-settings','--device-audio-targets','--imu','--app-source='+path.join(repo,'apps/ferrofluid/src')]);
  driver.stderr.pipe(process.stderr);
  const lines = readline.createInterface({input: driver.stdout});
  const config = await new Promise((resolve, reject) => {
    lines.once('line', line => resolve(JSON.parse(line)));
    driver.once('exit', code => reject(Error('Player driver exited with ' + code)));
  });
  const browser = await chromium.launch({executablePath:'/usr/bin/google-chrome', args:[
    '--autoplay-policy=no-user-gesture-required','--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream'
  ]});
  try {
    const context = await browser.newContext({ignoreHTTPSErrors:true, viewport:{width:480,height:480}});
    context.setDefaultTimeout(12000);
    await context.grantPermissions(['microphone'], {origin:new URL(config.url).origin});
    await context.addInitScript(() => {
      if (window !== top) return;
      window.streams = [];
      window.usbRemoved = false;
      const labels = {'Fake Audio Input 1':'VRCH Mic / Line-in', 'Fake Audio Input 2':'VRCH USB Audio In',
        'Fake Audio Output 1':'VRCH Speaker / Line-out', 'Fake Audio Output 2':'VRCH USB Audio Out'};
      const enumerate = navigator.mediaDevices.enumerateDevices.bind(navigator.mediaDevices);
      navigator.mediaDevices.enumerateDevices = async () => (await enumerate())
        .filter(d => !usbRemoved || !d.label.endsWith(' 2'))
        .map(d => ({deviceId:d.deviceId, kind:d.kind, groupId:d.groupId, label:labels[d.label] || d.label})).reverse();
      const capture = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
      navigator.mediaDevices.getUserMedia = async options => {
        const stream = await capture(options);
        window.lastInputRoute = options.audio.deviceId?.exact;
        streams.push(stream);
        return stream;
      };
    });

    const page=await context.newPage(),errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    await page.goto(config.url);
    await page.getByRole('button',{name:'Launch',exact:true}).first().click();
    const confirm=page.getByRole('dialog').getByRole('button',{name:'Launch',exact:true});
    await confirm.click();
    await page.locator('#screen:not([hidden]) iframe').waitFor({state:'visible'});
    const app=page.frames().find(f=>f.url().includes('/r/'));await app.locator('#listen').waitFor();
    const start=page.getByRole('dialog').getByRole('button',{name:'Start',exact:true});if(await start.isVisible())await start.click();
    const dialog=app.locator('#sourceDialog'),list=app.locator('#sourceList');
    const open=async()=>{await app.locator('#sourceButton').click();await list.locator('button').first().waitFor();};
    const select=async name=>{await open();await list.getByRole('button',{name,exact:true}).click();await dialog.waitFor({state:'hidden'});};
    const selected=()=>app.evaluate(async()=>(await VrchApp.audio.devices()).selected);
    const track=()=>page.evaluate(()=>streams.at(-1)?.getAudioTracks()[0]?.label);
    const fixture=async url=>(await page.request.get(new URL(url,config.url).href)).json();
    const touch=await app.locator('#listen').boundingBox();
    await page.mouse.move(touch.x+touch.width/2,touch.y+touch.height/2);await page.mouse.down();
    await page.waitForFunction(()=>{
      const cell=document.querySelector('[data-monitor-control="E1"]');
      const width=cell.querySelector('.apps-monitor-hold').getBoundingClientRect().width;
      return cell.classList.contains('has-hold-progress')&&width>1&&width<cell.clientWidth;
    });
    await dialog.waitFor({state:'visible'});await page.mouse.up();
    assert.equal(await app.locator('#listen').getAttribute('aria-pressed'),'false');
    await list.locator('button').first().waitFor();
    console.log('PASS screen E1 reused host hold progress; release left input off');
    console.log('Choices',await list.locator('button').allTextContents());
    if(process.env.FERRO_PICKER_SCREENSHOT)await page.screenshot({path:process.env.FERRO_PICKER_SCREENSHOT});
    await list.getByRole('button',{name:'Line-in',exact:true}).click();await dialog.waitFor({state:'hidden'});
    assert.equal(await selected(),'line-in');assert.equal(await app.locator('#listen').getAttribute('aria-pressed'),'false');
    assert.equal(await app.locator('#sourceButton span').textContent(),'Line-in');
    assert.match(await app.locator('#notice').textContent(),/selected.*E1 to listen/);
    await app.locator('#listen').click();await app.waitForFunction(()=>document.querySelector('#listen').dataset.live==='true');
    assert.equal(await dialog.isVisible(),false);
    await select('USB Audio In');assert.equal(await selected(),'usb-audio-in');assert.equal(await track(),'Fake Audio Input 2');
    await fixture('/fixture/device-refuse?value=1');await open();await list.getByRole('button',{name:'Line-in',exact:true}).click();
    await app.waitForFunction(()=>document.querySelector('#sourceStatus').textContent.includes('unavailable'));
    assert.equal(await selected(),'usb-audio-in');assert.equal(await app.locator('#listen').getAttribute('data-live'),'true');
    await fixture('/fixture/device-refuse?value=0');await app.locator('#sourceBack').click();
    await select('Mic');assert.equal(await selected(),'mic');assert.equal(await track(),'Fake Audio Input 1');
    await select('Line-in');assert.equal(await selected(),'line-in');assert.equal(await app.locator('#listen').getAttribute('data-live'),'true');
    await select('USB Audio In');await page.evaluate(()=>{usbRemoved=true;navigator.mediaDevices.dispatchEvent(new Event('devicechange'));});
    await app.waitForFunction(()=>document.querySelector('#listen').dataset.live==='false');await open();
    assert(await list.getByRole('button',{name:'USB Audio In',exact:true}).isDisabled());
    await list.getByRole('button',{name:'Mic',exact:true}).click();
    await dialog.waitFor({state:'hidden'});
    await app.locator('#listen').click();await app.waitForFunction(()=>document.querySelector('#listen').dataset.live==='true');
    assert.equal(await selected(),'mic');assert.equal(await track(),'Fake Audio Input 1');
    assert.deepEqual(errors,[]);
    console.log('PASS device-mode picker, inactive selection, live Mic/Line-in/USB routing, refusal preserves input, disconnect and recovery');
  } finally {await browser.close();driver.stdin.end();await new Promise(done=>driver.once('exit',done));lines.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
