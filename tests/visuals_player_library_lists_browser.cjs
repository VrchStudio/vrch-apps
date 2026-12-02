// Run with the read-only Visuals Player .vrchapp as the sole argument.
// Runs in the real device Apps host of a Pages checkout (VRCH_PAGES_ROOT): real Agent, player, SDK, grants, My Visuals
// library and output relay. The host's fixture adds two personal works (Night tide, Day tide) on the packaged
// user.vp-tidal-light shader. Old Player data is written through the App's own data API, as an older version wrote it.
const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path');
const {spawn, execFileSync} = require('node:child_process');
const readline = require('node:readline');
const {chromium} = require('playwright');

const PAGES = process.env.VRCH_PAGES_ROOT || path.resolve(__dirname, '../../vrch-web-viewer-pages');
const EVIDENCE = process.env.VRCH_UI_EVIDENCE_DIR || '/tmp/vrch-visuals-player-lists';
const ORIGINAL = 'user.vp-tidal-light', FAVORITES = 'vrch-scene:v1:favorites', RECENTS = 'vrch-scene:v1:recents';

function library(root) {
  return JSON.parse(execFileSync('python3', ['-c', ['import sys, json', 'sys.path.insert(0, "tools")',
    'from vrch_visual_library import VisualLibrary', 'lib = VisualLibrary(sys.argv[1])',
    'lists = {row["playlist_id"]: [item["visual_id"] for item in row["items"]] for row in lib.playlists() if row["playlist_id"] in ("favorites", "recents")}',
    'rows = sorted((r["visual_id"], r["package_digest"], r.get("row_version")) for r in lib.list(scope="members")["items"])',
    'print(json.dumps({"lists": lists, "members": rows}))'].join('\n'), root], {cwd: PAGES, encoding: 'utf8'}));
}
async function startDriver(file) {
  const driver = spawn('python3', [path.join(PAGES, 'tests/vrch_apps_player_browser_driver.py'), '--output', '--installed-visual-app=' + path.resolve(file)]);
  driver.stderr.pipe(process.stderr);
  const exit = new Promise(resolve => driver.once('exit', resolve));
  const lines = readline.createInterface({input: driver.stdout});
  const config = await Promise.race([new Promise(resolve => lines.once('line', line => resolve(JSON.parse(line)))),
    exit.then(code => { throw Error('Player fixture stopped: ' + code); })]);
  return {config, stop: async () => { driver.stdin.end(); await exit; lines.close(); }};
}
function deviceKeys() {
  if (window !== top) return;
  const input = new EventTarget();
  Object.assign(input, {name: 'Vrch VibeCtrl K4E4 v0.2.1a1', id: 'k4e4', type: 'input', state: 'connected', manufacturer: 'VRCH', connection: 'open'});
  Object.defineProperty(navigator, 'requestMIDIAccess', {value: async () => ({inputs: new Map([[input.id, input]]), outputs: new Map(), addEventListener() {}, removeEventListener() {}})});
  const query = navigator.permissions.query.bind(navigator.permissions);
  navigator.permissions.query = descriptor => descriptor.name === 'midi' ? Promise.resolve({state: 'granted'}) : query(descriptor);
  window.testDeviceKey = cc => { for (const value of [127, 0]) { const event = Object.assign(new Event('midimessage'), {data: new Uint8Array([0xb0, cc, value])}); input.dispatchEvent(event); input.onmidimessage?.(event); } };
}
async function openDevice(browser, config, errors) {
  const context = await browser.newContext({ignoreHTTPSErrors: true, viewport: null});
  await context.addInitScript(deviceKeys);
  const page = await context.newPage();
  page.setDefaultTimeout(20000);
  await (await context.newCDPSession(page)).send('Emulation.setDeviceMetricsOverride', {width: 480, height: 480, deviceScaleFactor: 0, mobile: false});
  assert.deepEqual(await page.evaluate(() => [devicePixelRatio, innerWidth, innerHeight]), [1.5, 480, 480]);
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(config.url);
  const app = async () => (await page.locator('#mount iframe').elementHandle()).contentFrame();
  const session = {context, page, app,
    async launch() {
      const card = page.locator('.ui-card-row').filter({has: page.getByText('Visuals Player', {exact: true})});
      await card.getByRole('button', {name: 'Launch', exact: true}).click();
      const approve = page.locator('#modal:visible').getByRole('button', {name: 'Launch', exact: true});
      const mounted = page.locator('#screen:not([hidden]) #mount iframe');
      await Promise.race([approve.waitFor().catch(() => {}), mounted.waitFor({state: 'attached'}).catch(() => {})]);
      if (await approve.isVisible()) { session.grant = (await page.locator('#modal:visible').innerText()).replace(/\s+/g, ' '); await approve.click(); }
      await mounted.waitFor({state: 'attached'});
      const guide = page.locator('#modal.is-visible .ui-guide');
      if (await guide.waitFor({timeout: 3000}).then(() => true, () => false)) {
        await page.locator('#modal.is-visible [data-close]').click();
        await guide.waitFor({state: 'hidden'});
      }
      await (await app()).waitForFunction(() => window.__visualsPlayer?.state().key);
      return page.frameLocator('#mount iframe');
    },
    state: async () => (await app()).evaluate(() => window.__visualsPlayer.state()),
    async picker(player, collection) {
      await page.evaluate(() => window.testDeviceKey(66));
      const modal = player.locator('.scene-picker-modal:visible');
      await modal.waitFor();
      if (collection) await modal.locator('[data-collection="' + collection + '"]').click();
      return modal;
    },
    async choose(player, key) {
      const modal = await session.picker(player, key.startsWith('visual:') ? 'library' : 'curated');
      const card = modal.locator('[data-scene-picker-select="' + key + '"]').first();
      await card.click();
      const confirm = modal.locator('[data-role="confirm"]');
      if (await confirm.isVisible() && await confirm.isEnabled()) await confirm.click().catch(() => {});
      if (!await modal.waitFor({state: 'hidden', timeout: 4000}).then(() => true, () => false)) await modal.locator('[data-role="cancel"]').click();
      await (await app()).waitForFunction(k => window.__visualsPlayer.state().key === k, key);
    },
    async close(modal) { await modal.locator('[data-role="cancel"]').click().catch(() => {}); await modal.waitFor({state: 'hidden'}).catch(() => {}); },
    // As an older Player wrote it: favourites and recents as picker keys, knob changes by scene ID.
    async writeOld(value) {
      await page.waitForTimeout(1500);
      return (await app()).evaluate(async old => {
        const got = await VrchApp.data.get('player');
        await VrchApp.data.set('player', {...(got.value || {}), ...old}, {expectedVersion: got.version});
        return (await VrchApp.data.get('player')).value;
      }, value);
    },
    data: async () => (await app()).evaluate(async () => (await VrchApp.data.get('player')).value),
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
  return session;
}
const favoriteKeys = modal => modal.locator('[data-scene-picker-favorite][aria-pressed="true"]').evaluateAll(items => [...new Set(items.map(item => item.dataset.scenePickerFavorite))]);
const listKeys = modal => modal.locator('[data-scene-picker-select]').evaluateAll(items => [...new Set(items.map(item => item.dataset.scenePickerSelect))]);

async function main() {
  const [player] = process.argv.slice(2);
  assert(player, 'Pass the read-only Visuals Player .vrchapp');
  fs.mkdirSync(EVIDENCE, {recursive: true});
  const browser = await chromium.launch({executablePath: '/usr/bin/google-chrome', ignoreDefaultArgs: ['--window-size'], args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader',
    '--autoplay-policy=no-user-gesture-required', '--force-device-scale-factor=1.5', '--screen-info={720x720 devicePixelRatio=1.5}', '--window-size=480,567']});
  const errors = [], result = {};
  const drivers = [];
  try {
    // ---- Read access (the released manifest): the App's own lists, nothing written to My Visuals ------------------
    const host = await startDriver(player); drivers.push(host);
    const [night, day] = host.config.visualWorks;
    const NIGHT = 'visual:' + night.visual_id, DAY = 'visual:' + day.visual_id, PACKAGED = 'builtin:' + ORIGINAL;
    const before = library(host.config.libraryRoot);
    let session = await openDevice(browser, host.config, errors);
    let app = await session.launch();
    result.grant = session.grant;
    const old = await session.writeOld({scene: ORIGINAL, visual: null, instances: {[ORIGINAL]: {params: {spread: 1.4}}},
      picker: {[FAVORITES]: JSON.stringify([PACKAGED]), [RECENTS]: JSON.stringify([PACKAGED])}});
    await session.leave();
    app = await session.launch();
    let state = await session.state();
    // The old knob change belongs to the packaged visual only.
    assert.equal(state.key, PACKAGED);
    assert.equal(state.params.spread, 1.4);
    await session.choose(app, NIGHT);
    state = await session.state();
    assert.deepEqual([state.visual, state.params.spread], [{visual_id: night.visual_id, package_digest: night.package_digest}, 0.7]);
    await session.choose(app, DAY);
    assert.equal((await session.state()).params.spread, 2);
    // The old favourite stays on the packaged visual; the two works on its shader are not favourites.
    let modal = await session.picker(app, 'library');
    assert.deepEqual(await favoriteKeys(modal), [PACKAGED]);
    await modal.locator('[data-scene-picker-favorite="' + NIGHT + '"]').first().click();
    assert.deepEqual((await favoriteKeys(modal)).sort(), [PACKAGED, NIGHT].sort());
    await session.page.screenshot({path: path.join(EVIDENCE, 'library-night-favorite-480.png')});
    assert.deepEqual(await listKeys(modal.locator('[data-group="favorites"]')), [NIGHT, PACKAGED]);
    await session.page.screenshot({path: path.join(EVIDENCE, 'favorites-480.png')});
    await session.close(modal);
    // The second screen plays the exact work and revision.
    const output = await session.output();
    await output.frame.waitForFunction(digest => window.__visualsPlayer?.state().visual?.package_digest === digest, day.package_digest, {timeout: 30000});
    await session.choose(app, NIGHT);
    await output.frame.waitForFunction(id => window.__visualsPlayer.state().visual?.visual_id === id, night.visual_id);
    const shown = await output.frame.evaluate(() => window.__visualsPlayer.state());
    assert.deepEqual([shown.visual, shown.params.spread], [{visual_id: night.visual_id, package_digest: night.package_digest}, 0.7]);
    await output.page.screenshot({path: path.join(EVIDENCE, 'output-night.png')});
    result.output = shown.visual;
    await output.page.close();
    await session.page.waitForTimeout(1500);
    await session.leave();
    // Reopen: the same favourites, the last work at its revision, and My Visuals exactly as before.
    app = await session.launch();
    state = await session.state();
    assert.deepEqual(state.visual, {visual_id: night.visual_id, package_digest: night.package_digest});
    modal = await session.picker(app, 'library');
    assert.deepEqual((await favoriteKeys(modal)).sort(), [PACKAGED, NIGHT].sort());
    await session.close(modal);
    const kept = await session.data();
    assert.deepEqual(JSON.parse(kept.picker[FAVORITES]), [NIGHT, PACKAGED]);
    assert.equal(kept.instances[ORIGINAL].params.spread, 1.4);
    const after = library(host.config.libraryRoot);
    assert.deepEqual(after, before, 'Read access leaves My Visuals unchanged');
    result.readOnly = {library: after.lists, favorites: JSON.parse(kept.picker[FAVORITES]), recents: JSON.parse(kept.picker[RECENTS])};
    await session.leave();
    await session.context.close();
    await host.stop(); drivers.pop();

    assert.deepEqual(errors, []);
    fs.writeFileSync(path.join(EVIDENCE, 'result.json'), JSON.stringify(result, null, 2));
    console.log(JSON.stringify({outcome: 'PASS', evidence: EVIDENCE, ...result}, null, 2));
  } catch (error) {
    result.errors = errors;
    fs.writeFileSync(path.join(EVIDENCE, 'result.json'), JSON.stringify({...result, failure: String(error.stack || error)}, null, 2));
    throw error;
  } finally {
    await browser.close();
    for (const driver of drivers) await driver.stop().catch(() => {});
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
