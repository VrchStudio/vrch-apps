// Shader Editor and Visuals Player show a work's own default images (media/index.json, role source-image).
// Usage: node tests/visual_default_images_browser.cjs <shader-editor.vrchapp> <visuals-player.vrchapp>
// Runs the built packages in the real device Apps host of a Pages checkout (VRCH_PAGES_ROOT, default ../vrch-web-viewer-pages):
// real Agent, player, SDK, grants, My Visuals library and image relay. Only the camera (Chrome's fake device), the MIDI
// port and the second screen's connector are simulated. A personal work with two default images is imported into the
// device library; both Apps show its images, a camera or channel replaces one, None or Camera off brings it back, and an
// unreadable image keeps the slot's existing picture. The work is then exported, imported into a new library, edited
// there and reopened with outside network refused.
const assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const {spawn, execFileSync} = require('node:child_process');
const readline = require('node:readline');
const {chromium} = require('playwright');

const PAGES = process.env.VRCH_PAGES_ROOT || path.resolve(__dirname, '../../vrch-web-viewer-pages');
const EVIDENCE = process.env.VRCH_UI_EVIDENCE_DIR || '/tmp/vrch-visual-default-images';
const RED = [210, 40, 40], BLUE = [40, 70, 220], ORANGE = [200, 120, 30], TEAL = [30, 160, 170], PLUM = [110, 40, 120];

function python(code, ...args) {
  return execFileSync('python3', ['-c', ['import sys, json', 'sys.path.insert(0, "tools")', ...code].join('\n'), ...args], {cwd: PAGES, encoding: 'utf8'});
}
// A personal Gallery Shutter work whose two image slots carry their own picture.
function buildWork(file, id, title, left, right) {
  python(['import io', 'import vrch_visual_format as fmt', 'from pathlib import Path', 'from PIL import Image',
    'd = Path("static/visuals/v1/gallery-shutter")',
    'files = {p.relative_to(d).as_posix(): p.read_bytes() for p in d.rglob("*") if p.is_file()}',
    'work = fmt.read_visual(fmt.write_zip(files))',
    'def img(color, size):',
    '    out = io.BytesIO(); Image.new("RGB", size, tuple(color)).save(out, "WEBP", lossless=True); return out.getvalue()',
    'left, right = json.loads(sys.argv[3]), json.loads(sys.argv[4])',
    'items = [{"id": "left", "role": "source-image", "path": "media/left.webp", "slots": [0]}, {"id": "right", "role": "source-image", "path": "media/right.webp", "slots": [1]}]',
    'new = fmt.edit_visual(work, visual_id=sys.argv[2], changes=[',
    '    {"file": "media/index.json", "op": "set", "path": ["items"], "value": items},',
    '    {"file": "visual.json", "op": "set", "path": ["title"], "value": sys.argv[5]}],',
    '    files={"media/left.webp": img(left, (96, 64)), "media/right.webp": img(right, (64, 96))})',
    'open(sys.argv[1], "wb").write(fmt.write_zip(new["entries"]))'], file, id, JSON.stringify(left), JSON.stringify(right), title);
}
// Imports a .visual into a device library as My Visuals does (the library serializes writers with its own lock).
function importInto(root, file) {
  return JSON.parse(python(['import uuid', 'from vrch_visual_library import VisualLibrary', 'lib = VisualLibrary(sys.argv[1])',
    'ref = lib.upload(open(sys.argv[2], "rb").read(), actor="my-visuals", purpose="import")',
    'print(json.dumps(lib.mutate("import", {"blob_ref": ref["blob_ref"]}, actor="my-visuals", request_id=str(uuid.uuid4()))))'], root, file));
}
function exportFrom(root, id, digest, file) {
  python(['from vrch_visual_library import VisualLibrary', 'open(sys.argv[4], "wb").write(VisualLibrary(sys.argv[1]).export(sys.argv[2], sys.argv[3]))'], root, id, digest, file);
}
// Makes one stored entry of a revision unreadable on disk (its stored object loses its last byte). The library then
// refuses the whole revision, so this happens after the App has listed and opened the work: its picture read fails.
function damageEntry(root, id, entry) {
  python(['from vrch_visual_library import VisualLibrary', 'lib = VisualLibrary(sys.argv[1]); row = lib.get(sys.argv[2])',
    'import hashlib', 'data = lib.read_entry(sys.argv[2], row["package_digest"], sys.argv[3]); sha = hashlib.sha256(data).hexdigest()',
    'hits = [p for p in lib.store.objects.glob("*/*") if sha in p.name]', 'assert len(hits) == 1, hits',
    'p = hits[0]; p.chmod(0o644); p.write_bytes(data[:-1])'], root, id, entry);
}

async function startDriver() {
  const driver = spawn('python3', [path.join(PAGES, 'tests/vrch_apps_player_browser_driver.py'), '--output', '--shader-media',
    ...process.argv.slice(2).map(file => '--installed-visual-app=' + path.resolve(file))]);
  driver.stderr.pipe(process.stderr);
  const exit = new Promise(resolve => driver.once('exit', resolve));
  const lines = readline.createInterface({input: driver.stdout});
  const config = await Promise.race([new Promise(resolve => lines.once('line', line => resolve(JSON.parse(line)))),
    exit.then(code => { throw Error('Player fixture stopped: ' + code); })]);
  return {config, stop: async () => { driver.stdin.end(); await exit; lines.close(); }};
}

// Each frame records the scene runtime that drew last, so a check reads the sources the visual actually samples.
function frameHooks() {
  if (window === top) {
    const input = new EventTarget();
    Object.assign(input, {name: 'Vrch VibeCtrl K4E4 v0.2.1a1', id: 'k4e4', type: 'input', state: 'connected', manufacturer: 'VRCH', connection: 'open'});
    Object.defineProperty(navigator, 'requestMIDIAccess', {value: async () => ({inputs: new Map([[input.id, input]]), outputs: new Map(), addEventListener() {}, removeEventListener() {}})});
    const query = navigator.permissions.query.bind(navigator.permissions);
    navigator.permissions.query = descriptor => descriptor.name === 'midi' ? Promise.resolve({state: 'granted'}) : query(descriptor);
    window.testDeviceKey = cc => { for (const value of [127, 0]) { const event = Object.assign(new Event('midimessage'), {data: new Uint8Array([0xb0, cc, value])}); input.dispatchEvent(event); input.onmidimessage?.(event); } };
    return;
  }
  const hook = setInterval(() => {
    const proto = window.VrchSceneRuntime?.SceneEffect?.prototype;
    if (!proto) return;
    clearInterval(hook);
    const original = proto.prepareFrame;
    proto.prepareFrame = function(...args) { window.drawnEffect = this; return original.apply(this, args); };
    window.drawnSlots = () => (window.drawnEffect?.sourceInputs || []).slice(0, 2).map(source => {
      if (!source) return null;
      const width = source.videoWidth || source.width, height = source.videoHeight || source.height;
      if (!width || !height) return {width, height, rgb: null};
      const context = new OffscreenCanvas(width, height).getContext('2d');
      context.drawImage(source, 0, 0);
      return {width, height, rgb: Array.from(context.getImageData(width >> 1, height >> 1, 1, 1).data.slice(0, 3))};
    });
  }, 5);
}

// Waits until each slot has the given width (a negative width: any real picture but that one).
const slotsAre = (frame, widths) => frame.waitForFunction(w => { const s = window.drawnSlots?.(); return !!s && w.every((width, i) => width < 0 ? !!s[i] && s[i].width !== -width && s[i].width > 2 : s[i]?.width === width); }, widths);
const near = (rgb, want) => !!rgb && rgb.every((value, i) => Math.abs(value - want[i]) <= 6);
const own = (slot, size, color) => !!slot && slot.width === size[0] && slot.height === size[1] && near(slot.rgb, color);
const WORK_A = [96, 64], WORK_B = [64, 96];

async function main() {
  assert.equal(process.argv.length, 4, 'Pass the Shader Editor and Visuals Player .vrchapp files');
  fs.mkdirSync(EVIDENCE, {recursive: true});
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'visual-default-images-'));
  const twoFile = path.join(temp, 'two.visual'), brokenFile = path.join(temp, 'broken.visual'), brokenPlayerFile = path.join(temp, 'broken-player.visual');
  buildWork(twoFile, 'local.two-pictures', 'Two pictures', RED, BLUE);
  buildWork(brokenFile, 'local.broken-picture', 'Broken picture', ORANGE, TEAL);
  buildWork(brokenPlayerFile, 'local.broken-player-picture', 'Broken player picture', ORANGE, PLUM);
  // Chrome draws at its own device scale 1.5 in a 480x480 page (720x720 pixels); an emulated pixel ratio would misroute
  // clicks into the App's out-of-process frame.
  const browser = await chromium.launch({executablePath: '/usr/bin/google-chrome', ignoreDefaultArgs: ['--window-size'], args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader',
    '--autoplay-policy=no-user-gesture-required', '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream',
    '--force-device-scale-factor=1.5', '--screen-info={720x720 devicePixelRatio=1.5}', '--window-size=480,567']});
  const errors = [], result = {};
  const drivers = [];
  try {
    // ---- Library A: the work as it was made ------------------------------------------------------------------------
    const first = await startDriver(); drivers.push(first);
    const libA = first.config.libraryRoot;
    const two = importInto(libA, twoFile), broken = importInto(libA, brokenFile), brokenPlayer = importInto(libA, brokenPlayerFile);
    assert.deepEqual([two.result, broken.result, brokenPlayer.result], ['added', 'added', 'added']);
    const session = await openDevice(browser, first.config, errors);
    const {page} = session;

    // Shader Editor: both slots show the work's pictures while their source is None.
    let editor = await session.launch('Shader Editor');
    await session.choose(editor, two.visual_id, 'Two pictures');
    const app = () => session.app();
    await slotsAre(await app(), [96, 64]);
    let slots = await (await app()).evaluate(() => window.drawnSlots());
    assert(own(slots[0], WORK_A, RED) && own(slots[1], WORK_B, BLUE), 'Editor shows both work images: ' + JSON.stringify(slots));
    assert.deepEqual(await editor.getByRole('button', {name: 'Image A source', exact: true}).textContent(), 'Work image');
    assert.deepEqual(await editor.getByRole('button', {name: 'Image B source', exact: true}).textContent(), 'Work image');
    await page.screenshot({path: path.join(EVIDENCE, 'editor-work-images-480.png')});
    const sourceChoice = async (label, name) => {
      // The host's key labels cover the bottom of the screen; bring the row to the middle as a person would scroll.
      const button = editor.getByRole('button', {name: label + ' source', exact: true});
      await button.evaluate(element => element.scrollIntoView({block: 'center'}));
      await button.click();
      await editor.getByRole('menuitem', {name, exact: true}).click();
    };
    const waitSlots = widths => app().then(frame => slotsAre(frame, widths));
    // A channel replaces Source A (it waits on the sample until a frame arrives); None brings the work image back.
    await sourceChoice('Image A', 'Channel 3');
    await page.evaluate(async base => {
      window.imageSender = new WebSocket(base + '/image?channel=3');
      await new Promise((resolve, reject) => { imageSender.onopen = resolve; imageSender.onerror = reject; });
      const canvas = document.createElement('canvas'); canvas.width = canvas.height = 32;
      const c = canvas.getContext('2d'); c.fillStyle = '#00ff00'; c.fillRect(0, 0, 32, 32);
      const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
      const bytes = new Uint8Array(8 + blob.size); bytes.set(new Uint8Array(await blob.arrayBuffer()), 8); imageSender.send(bytes);
    }, first.config.ioUrl);
    await waitSlots([32, 64]);
    assert((await (await app()).evaluate(() => window.drawnSlots()))[0].rgb[1] > 200, 'the channel frame shows');
    await sourceChoice('Image A', 'Work image');
    await waitSlots([96, 64]);
    // A camera replaces Source B; None brings its own picture back.
    await editor.getByRole('button', {name: 'Image B source', exact: true}).evaluate(element => element.scrollIntoView({block: 'center'}));
    await editor.getByRole('button', {name: 'Image B source', exact: true}).click();
    const cameraName = await editor.getByRole('menuitem').filter({hasText: 'fake_device'}).first().innerText();
    await editor.getByRole('menuitem', {name: cameraName, exact: true}).click();
    await waitSlots([96, 640]);
    await sourceChoice('Image B', 'Work image');
    await waitSlots([96, 64]);
    slots = await (await app()).evaluate(() => window.drawnSlots());
    assert(own(slots[0], WORK_A, RED) && own(slots[1], WORK_B, BLUE), 'None restores each work image: ' + JSON.stringify(slots));

    // The second screen shows what the editor shows.
    const output = await session.output();
    await output.frame.waitForFunction(() => JSON.stringify(window.__shaderOutput?.work?.().shown) === '[true,true]', null, {timeout: 30000});
    await slotsAre(output.frame, [96, 64]);
    slots = await output.frame.evaluate(() => window.drawnSlots());
    assert(own(slots[0], WORK_A, RED) && own(slots[1], WORK_B, BLUE), 'Editor output shows the work images: ' + JSON.stringify(slots));
    await output.page.screenshot({path: path.join(EVIDENCE, 'editor-output.png')});
    await output.page.close();

    // Save a look change: the new revision keeps its pictures.
    const slider = editor.locator('input[type="range"][data-param-key]').first();
    await slider.focus();
    for (let i = 0; i < 3; i++) await slider.press('ArrowRight');
    await editor.locator('#saveVisual:enabled').click();
    await (await app()).waitForFunction(() => { const state = window.__shaderEditor.state(); return !state.saving && !state.changed; }, null, {timeout: 30000});
    const savedA = await (await app()).evaluate(id => VrchApp.visuals.resolve(id), two.visual_id);
    assert.notEqual(savedA.package_digest, two.package_digest, 'a new revision');
    assert.deepEqual(savedA.media.map(item => [item.path, item.slots]), [['media/left.webp', [0]], ['media/right.webp', [1]]]);
    slots = await (await app()).evaluate(() => window.drawnSlots());
    assert(own(slots[0], WORK_A, RED) && own(slots[1], WORK_B, BLUE), 'saving keeps the work images');
    // Two works chosen one after the other: each opens with its own pictures (or none) and drafts keep saving.
    const night = first.config.visualWorks[0];
    await session.choose(editor, night.visual_id, 'Night tide');
    await (await app()).waitForFunction(id => window.__shaderEditor.state().visual?.visual_id === id, night.visual_id);
    assert.deepEqual((await (await app()).evaluate(() => window.__shaderEditor.workImages())).loaded, [false, false]);
    await session.choose(editor, two.visual_id, 'Two pictures');
    await waitSlots([96, 64]);
    await editor.locator('#saveState').filter({hasText: 'Draft saved'}).waitFor();
    const switched = await (await app()).evaluate(() => window.__shaderEditor.state());
    assert.equal(switched.error, null, 'no save error after choosing two works in a row');
    assert.equal(switched.visual.package_digest, savedA.package_digest, 'the saved revision reopens');

    // An image that cannot be read: that slot keeps its existing picture and says so; the other still shows its own.
    await session.choose(editor, broken.visual_id, 'Broken picture', () => damageEntry(libA, broken.visual_id, 'media/right.webp'));
    await (await app()).waitForFunction(() => window.__shaderEditor.workImages()?.failed.includes('B'));
    await waitSlots([96, 512]);
    slots = await (await app()).evaluate(() => window.drawnSlots());
    assert(own(slots[0], WORK_A, ORANGE), 'the readable image still shows');
    const brokenEditor = await (await app()).evaluate(() => window.__shaderEditor.workImages());
    assert.deepEqual(brokenEditor.labels, ['Work image', 'Sample']);
    await editor.locator('.shader-media-row').nth(2).getByRole('status').filter({hasText: 'Work image unavailable'}).waitFor();
    await page.screenshot({path: path.join(EVIDENCE, 'editor-unreadable-480.png')});
    assert.equal((await (await app()).evaluate(() => window.__shaderEditor.state())).error, null);
    result.editor = {revision: savedA.package_digest, unreadable: brokenEditor};
    await session.leave();

    // Visuals Player: the work's pictures with the camera off; the camera replaces both; off restores each.
    const player = await session.launch('Visuals Player');
    await (await app()).waitForFunction(() => window.__visualsPlayer?.state().key);
    const playerState = async () => (await app()).evaluate(() => window.__visualsPlayer.state());
    await session.key(66);
    await session.choose(player, two.visual_id, 'Two pictures');
    await (await app()).waitForFunction(() => JSON.stringify(window.__visualsPlayer.state().work_images.shown) === '[true,true]');
    await waitSlots([96, 64]);
    slots = await (await app()).evaluate(() => window.drawnSlots());
    assert(own(slots[0], WORK_A, RED) && own(slots[1], WORK_B, BLUE), 'Player shows both work images: ' + JSON.stringify(slots));
    assert.equal((await playerState()).visual.package_digest, savedA.package_digest);
    await page.screenshot({path: path.join(EVIDENCE, 'player-work-images-480.png')});
    const playerOutput = await session.output();
    await playerOutput.frame.waitForFunction(() => JSON.stringify(window.__visualsPlayer?.state().work_images.shown) === '[true,true]', null, {timeout: 30000});
    await slotsAre(playerOutput.frame, [96, 64]);
    slots = await playerOutput.frame.evaluate(() => window.drawnSlots());
    assert(own(slots[0], WORK_A, RED) && own(slots[1], WORK_B, BLUE), 'Player output shows the work images');
    await player.locator('#camera-toggle').click();
    await (await app()).waitForFunction(() => window.__visualsPlayer.state().camera === 'on');
    await waitSlots([640, 640]);
    assert.deepEqual((await playerState()).work_images.shown, [false, false]);
    await player.locator('#camera-toggle').click();
    await (await app()).waitForFunction(() => window.__visualsPlayer.state().camera === 'off');
    await waitSlots([96, 64]);
    await playerOutput.frame.waitForFunction(() => JSON.stringify(window.__visualsPlayer?.state().work_images.shown) === '[true,true]');
    await slotsAre(playerOutput.frame, [96, 64]);
    // A work without its own pictures plays the built-in ones.
    await session.key(66);
    await session.choose(player, first.config.visualWorks[0].visual_id, 'Night tide');
    await (await app()).waitForFunction(id => window.__visualsPlayer.state().visual?.visual_id === id, first.config.visualWorks[0].visual_id);
    const plain = await playerState();
    assert.deepEqual(plain.work_images.shown, [false, false]);
    // The unreadable image: that slot takes a built-in picture, the other shows the work's own.
    await session.key(66);
    await session.choose(player, brokenPlayer.visual_id, 'Broken player picture', () => damageEntry(libA, brokenPlayer.visual_id, 'media/right.webp'));
    await (await app()).waitForFunction(() => window.__visualsPlayer.state().work_images.failed.includes(1));
    await waitSlots([96, -64]);
    slots = await (await app()).evaluate(() => window.drawnSlots());
    assert(own(slots[0], WORK_A, ORANGE), 'readable slot keeps the work image');
    result.player = {plain: plain.picture, unreadable: {state: (await playerState()).work_images, slotB: slots[1]}};
    await page.screenshot({path: path.join(EVIDENCE, 'player-unreadable-480.png')});
    await playerOutput.page.close();
    await session.leave();
    await session.context.close();

    // ---- Export, import into a new library, edit there, reopen offline --------------------------------------------
    const exported = path.join(temp, 'Two pictures.visual');
    exportFrom(libA, two.visual_id, savedA.package_digest, exported);
    const second = await startDriver(); drivers.push(second);
    const libB = second.config.libraryRoot;
    const moved = importInto(libB, exported);
    assert.equal(moved.visual_id, two.visual_id, 'the work keeps its ID');
    assert.equal(moved.package_digest, savedA.package_digest, 'the same revision');
    const fresh = await openDevice(browser, second.config, errors);
    editor = await fresh.launch('Shader Editor');
    await fresh.choose(editor, two.visual_id, 'Two pictures');
    const appB = () => fresh.app();
    await slotsAre(await appB(), [96, 64]);
    const sliderB = editor.locator('input[type="range"][data-param-key]').first();
    await sliderB.focus();
    for (let i = 0; i < 3; i++) await sliderB.press('ArrowLeft');
    await editor.locator('#saveVisual:enabled').click();
    await (await appB()).waitForFunction(() => { const state = window.__shaderEditor.state(); return !state.saving && !state.changed; }, null, {timeout: 30000});
    const savedB = await (await appB()).evaluate(id => VrchApp.visuals.resolve(id), two.visual_id);
    assert.notEqual(savedB.package_digest, savedA.package_digest);
    assert.equal(savedB.media.length, 2);
    await fresh.leave();
    // Offline: anything beyond this device is refused.
    const refused = [];
    await fresh.context.route(url => !['localhost', '127.0.0.1'].includes(url.hostname), route => { refused.push(route.request().url()); return route.abort('internetdisconnected'); });
    editor = await fresh.launch('Shader Editor');
    await editor.locator('#candidateTitle').filter({hasText: 'Two pictures'}).waitFor();
    await slotsAre(await appB(), [96, 64]);
    slots = await (await appB()).evaluate(() => window.drawnSlots());
    assert(own(slots[0], WORK_A, RED) && own(slots[1], WORK_B, BLUE), 'reopened offline with both work images');
    const reopened = await (await appB()).evaluate(() => window.__shaderEditor.state().visual);
    assert.equal(reopened.package_digest, savedB.package_digest);
    await fresh.page.screenshot({path: path.join(EVIDENCE, 'editor-reopened-offline-480.png')});
    await fresh.leave();
    const playerB = await fresh.launch('Visuals Player');
    await (await appB()).waitForFunction(() => window.__visualsPlayer?.state().key);
    await fresh.key(66);
    await fresh.choose(playerB, two.visual_id, 'Two pictures');
    await (await appB()).waitForFunction(() => JSON.stringify(window.__visualsPlayer.state().work_images.shown) === '[true,true]');
    await slotsAre(await appB(), [96, 64]);
    assert.equal((await (await appB()).evaluate(() => window.__visualsPlayer.state())).visual.package_digest, savedB.package_digest);
    await fresh.leave();
    result.moved = {import: moved.result, origin: 'new library', edited: savedB.package_digest, refused: refused.length};
    assert.deepEqual(errors, []);
    fs.writeFileSync(path.join(EVIDENCE, 'result.json'), JSON.stringify(result, null, 2));
    console.log(JSON.stringify(result));
    console.log('PASS work default images: Shader Editor and Visuals Player (and both second screens) show each slot\'s own image; a channel, camera or Camera on replaces it and None / Camera off restores it; an unreadable image keeps that slot\'s existing picture; a look edit keeps the images; exported, imported into a new library, edited and reopened with outside network refused. Evidence: ' + EVIDENCE);
  } catch (error) {
    if (lastPage) await dump(lastPage);
    throw error;
  } finally {
    await browser.close();
    for (const driver of drivers) await driver.stop();
    fs.rmSync(temp, {recursive: true, force: true});
  }
}

async function openDevice(browser, config, errors) {
  const context = await browser.newContext({ignoreHTTPSErrors: true, viewport: null});
  await context.addInitScript(frameHooks);
  await context.grantPermissions(['camera', 'microphone'], {origin: new URL(config.url).origin});
  const page = lastPage = await context.newPage();
  page.setDefaultTimeout(20000);
  await (await context.newCDPSession(page)).send('Emulation.setDeviceMetricsOverride', {width: 480, height: 480, deviceScaleFactor: 0, mobile: false});
  assert.deepEqual(await page.evaluate(() => [devicePixelRatio, innerWidth, innerHeight]), [1.5, 480, 480]);
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(config.url);
  const app = async () => (await page.locator('#mount iframe').elementHandle()).contentFrame();
  return {context, page, app,
    key: cc => page.evaluate(value => window.testDeviceKey(value), cc),
    async launch(name) {
      const card = page.locator('.ui-card-row').filter({has: page.getByText(name, {exact: true})});
      await card.getByRole('button', {name: 'Launch', exact: true}).click();
      const approve = page.locator('#modal:visible').getByRole('button', {name: 'Launch', exact: true});
      const mounted = page.locator('#screen:not([hidden]) #mount iframe');
      await Promise.race([approve.waitFor().catch(() => {}), mounted.waitFor({state: 'attached'}).catch(() => {})]);
      if (await approve.isVisible()) await approve.click();
      await mounted.waitFor({state: 'attached'});
      const guide = page.locator('#modal.is-visible .ui-guide');
      if (await guide.waitFor({timeout: 3000}).then(() => true, () => false)) {
        await page.locator('#modal.is-visible [data-close]').click();
        await guide.waitFor({state: 'hidden'});
      }
      const frame = page.frameLocator('#mount iframe');
      if (name === 'Shader Editor') await frame.locator('#chooseVisual:enabled').waitFor();
      return frame;
    },
    async choose(frame, id, title, listed) {
      if (await frame.locator('#chooseVisual').count()) await frame.locator('#chooseVisual:enabled').click();
      const modal = frame.locator('.scene-picker-modal:visible');
      await modal.locator('[data-collection="library"]').click();
      const card = modal.locator('[data-scene-picker-select="visual:' + id + '"]').first();
      await card.waitFor();
      if (listed) { await page.waitForTimeout(500); listed(); }
      await card.click();
      const confirm = modal.locator('[data-role="confirm"]');
      if (await confirm.isVisible() && await confirm.isEnabled()) await confirm.click().catch(() => {});
      if (!await modal.waitFor({state: 'hidden', timeout: 4000}).then(() => true, () => false)) {
        await modal.locator('[data-role="cancel"]').click();
        await modal.waitFor({state: 'hidden'});
      }
      if (await frame.locator('#candidateTitle').count()) await frame.locator('#candidateTitle').filter({hasText: title}).waitFor();
    },
    async leave() {
      await page.keyboard.press('Escape');
      await page.getByRole('button', {name: 'Exit App', exact: true}).click();
      await page.locator('#screen:not([hidden]) #mount iframe').waitFor({state: 'detached'});
    },
    async output() {
      const outputPage = await context.newPage();
      outputPage.on('pageerror', error => errors.push('output: ' + error.message));
      await outputPage.goto(new URL('/vrch_apps_output.html', config.url).href);
      await outputPage.locator('#output iframe').waitFor({state: 'attached'});
      return {page: outputPage, frame: await (await outputPage.locator('#output iframe').elementHandle()).contentFrame()};
    }};
}

let lastPage = null;
async function dump(page) {
  {
    await page.screenshot({path: path.join(EVIDENCE, 'failure.png')}).catch(() => {});
    const frame = await page.locator('#mount iframe').elementHandle({timeout: 1000}).then(handle => handle.contentFrame(), () => null);
    if (frame) console.error('App:', JSON.stringify(await frame.evaluate(() => ({editor: window.__shaderEditor?.state?.(), work: window.__shaderEditor?.workImages?.(),
      player: window.__visualsPlayer?.state?.().work_images, slots: window.drawnSlots?.(), text: document.body.innerText.slice(0, 600)})).catch(e => e.message)));
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
