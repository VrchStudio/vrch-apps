// A work's own look (treatment.json) in Shader Editor and Visuals Player, on the device screen and the second screen.
// Usage: node tests/visual_treatment_browser.cjs <shader-editor.vrchapp> <visuals-player.vrchapp>
// Runs the built packages in the real device Apps host of a Pages checkout (VRCH_PAGES_ROOT, default ../vrch-web-viewer-pages):
// real Agent, player, SDK, grants and My Visuals library; only the MIDI port and the second screen's connector are
// simulated. Three personal works on one shader: one with its own look, one whose look names neutral values, one without
// a look. The picture (never the App's controls) shows the work's look over the neutral look (#222222, normal blending,
// no filters); changing work restores it. Saving an edit keeps a stored look byte for byte and adds none to a work without.
const assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const {spawn, execFileSync} = require('node:child_process');
const readline = require('node:readline');
const {chromium} = require('playwright');

const PAGES = process.env.VRCH_PAGES_ROOT || path.resolve(__dirname, '../../vrch-web-viewer-pages');
const EVIDENCE = process.env.VRCH_UI_EVIDENCE_DIR || '/tmp/vrch-visual-treatment';
const TINTED = {schema_version: 1, filters: {brightness: 1.3, saturate: 0.5, hueRotate: 90}, background: '#3366aa', blend: 'screen'};
const NEUTRAL = {schema_version: 1, filters: {brightness: 1, contrast: 1}, blend: 'normal'};
const WORKS = [['local.look-tinted', 'Tinted look', TINTED], ['local.look-neutral', 'Neutral look', NEUTRAL], ['local.look-plain', 'Plain look', null]];
const SHOWN = {tinted: {filter: 'brightness(130%) hue-rotate(90deg) saturate(50%)', blend: 'screen', background: 'rgb(51, 102, 170)'},
  neutral: {filter: '', blend: 'normal', background: 'rgb(34, 34, 34)'}};

function python(code, ...args) {
  return execFileSync('python3', ['-c', ['import sys, json', 'sys.path.insert(0, "tools")', ...code].join('\n'), ...args], {cwd: PAGES, encoding: 'utf8'});
}
// A personal Tidal Light work with an optional treatment.json.
function buildWork(file, id, title, treatment) {
  python(['import vrch_visual_format as fmt', 'from pathlib import Path',
    'd = Path("static/visuals/v1/tidal-light")',
    'files = {p.relative_to(d).as_posix(): p.read_bytes() for p in d.rglob("*") if p.is_file()}',
    'work = fmt.read_visual(fmt.write_zip(files))',
    'look = json.loads(sys.argv[4])',
    'changes = [{"file": "visual.json", "op": "set", "path": ["title"], "value": sys.argv[3]}]',
    'changes += [{"file": "treatment.json", "op": "set", "path": [key], "value": value} for key, value in (look or {}).items() if key != "schema_version"]',
    'new = fmt.edit_visual(work, visual_id=sys.argv[2], changes=changes)',
    'open(sys.argv[1], "wb").write(fmt.write_zip(new["entries"]))'], file, id, title, JSON.stringify(treatment));
}
function importInto(root, file) {
  return JSON.parse(python(['import uuid', 'from vrch_visual_library import VisualLibrary', 'lib = VisualLibrary(sys.argv[1])',
    'ref = lib.upload(open(sys.argv[2], "rb").read(), actor="my-visuals", purpose="import")',
    'print(json.dumps(lib.mutate("import", {"blob_ref": ref["blob_ref"]}, actor="my-visuals", request_id=str(uuid.uuid4()))))'], root, file));
}

// The look of the picture in container, and every other element that carries a filter or blend of its own. With want,
// false until the picture shows that look.
function lookOf([selector, want]) {
  const container = document.querySelector(selector), canvas = container?.querySelector('canvas.scene-mirror__canvas');
  if (!canvas) return want ? false : null;
  if (want && (canvas.style.filter !== want.filter || getComputedStyle(canvas).mixBlendMode !== want.blend || getComputedStyle(container).backgroundColor !== want.background)) return false;
  const others = [...document.querySelectorAll('body *')].filter(element => element !== canvas
    && (getComputedStyle(element).filter !== 'none' || getComputedStyle(element).mixBlendMode !== 'normal'))
    .map(element => element.tagName + (element.id ? '#' + element.id : ''));
  return {filter: canvas.style.filter, blend: getComputedStyle(canvas).mixBlendMode, background: getComputedStyle(container).backgroundColor, others};
}

async function main() {
  assert.equal(process.argv.length, 4, 'Pass the Shader Editor and Visuals Player .vrchapp files');
  fs.mkdirSync(EVIDENCE, {recursive: true});
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'visual-treatment-'));
  const driver = spawn('python3', [path.join(PAGES, 'tests/vrch_apps_player_browser_driver.py'), '--output', ...process.argv.slice(2).map(file => '--installed-visual-app=' + path.resolve(file))]);
  driver.stderr.pipe(process.stderr);
  const exit = new Promise(resolve => driver.once('exit', resolve));
  const lines = readline.createInterface({input: driver.stdout});
  const browser = await chromium.launch({executablePath: '/usr/bin/google-chrome', ignoreDefaultArgs: ['--window-size'], args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader',
    '--autoplay-policy=no-user-gesture-required', '--force-device-scale-factor=1.5', '--screen-info={720x720 devicePixelRatio=1.5}', '--window-size=480,567']});
  const errors = [], result = {};
  let page;
  try {
    const config = await Promise.race([new Promise(resolve => lines.once('line', line => resolve(JSON.parse(line)))), exit.then(code => { throw Error('Player fixture stopped: ' + code); })]);
    const works = {};
    for (const [id, title, treatment] of WORKS) {
      const file = path.join(temp, id + '.visual');
      buildWork(file, id, title, treatment);
      works[id] = {...importInto(config.libraryRoot, file), title};
      assert.equal(works[id].result, 'added');
    }
    const [tinted, neutral, plain] = WORKS.map(([id]) => works[id]);

    const context = await browser.newContext({ignoreHTTPSErrors: true, viewport: null});
    await context.addInitScript(() => {
      if (window !== top) return;
      const input = new EventTarget();
      Object.assign(input, {name: 'Vrch VibeCtrl K4E4 v0.2.1a1', id: 'k4e4', type: 'input', state: 'connected', manufacturer: 'VRCH', connection: 'open'});
      Object.defineProperty(navigator, 'requestMIDIAccess', {value: async () => ({inputs: new Map([[input.id, input]]), outputs: new Map(), addEventListener() {}, removeEventListener() {}})});
      const query = navigator.permissions.query.bind(navigator.permissions);
      navigator.permissions.query = descriptor => descriptor.name === 'midi' ? Promise.resolve({state: 'granted'}) : query(descriptor);
      window.testDeviceKey = cc => { for (const value of [127, 0]) { const event = Object.assign(new Event('midimessage'), {data: new Uint8Array([0xb0, cc, value])}); input.dispatchEvent(event); input.onmidimessage?.(event); } };
    });
    page = await context.newPage();
    page.setDefaultTimeout(20000);
    await (await context.newCDPSession(page)).send('Emulation.setDeviceMetricsOverride', {width: 480, height: 480, deviceScaleFactor: 0, mobile: false});
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(config.url);
    const app = async () => (await page.locator('#mount iframe').elementHandle()).contentFrame();
    async function launch(name) {
      const card = page.locator('.ui-card-row').filter({has: page.getByText(name, {exact: true})});
      await card.getByRole('button', {name: 'Launch', exact: true}).click();
      const approve = page.locator('#modal:visible').getByRole('button', {name: 'Launch', exact: true});
      const mounted = page.locator('#screen:not([hidden]) #mount iframe');
      await Promise.race([approve.waitFor().catch(() => {}), mounted.waitFor({state: 'attached'}).catch(() => {})]);
      if (await approve.isVisible()) await approve.click();
      await mounted.waitFor({state: 'attached'});
      const guide = page.locator('#modal.is-visible .ui-guide');
      if (await guide.waitFor({timeout: 3000}).then(() => true, () => false)) { await page.locator('#modal.is-visible [data-close]').click(); await guide.waitFor({state: 'hidden'}); }
      const frame = page.frameLocator('#mount iframe');
      if (name === 'Shader Editor') await frame.locator('#chooseVisual:enabled').waitFor();
      return frame;
    }
    async function choose(frame, work) {
      if (await frame.locator('#chooseVisual').count()) await frame.locator('#chooseVisual:enabled').click();
      else await page.evaluate(() => window.testDeviceKey(66));
      const modal = frame.locator('.scene-picker-modal:visible');
      await modal.locator('[data-collection="library"]').click();
      const card = modal.locator('[data-scene-picker-select="visual:' + work.visual_id + '"]').first();
      await card.waitFor(); await card.click();
      const confirm = modal.locator('[data-role="confirm"]');
      if (await confirm.isVisible() && await confirm.isEnabled()) await confirm.click().catch(() => {});
      if (!await modal.waitFor({state: 'hidden', timeout: 4000}).then(() => true, () => false)) { await modal.locator('[data-role="cancel"]').click(); await modal.waitFor({state: 'hidden'}); }
      if (await frame.locator('#candidateTitle').count()) await frame.locator('#candidateTitle').filter({hasText: work.title}).waitFor();
    }
    async function leave() {
      await page.keyboard.press('Escape');
      await page.getByRole('button', {name: 'Exit App', exact: true}).click();
      await page.locator('#screen:not([hidden]) #mount iframe').waitFor({state: 'detached'});
    }
    async function output() {
      const outputPage = await context.newPage();
      outputPage.on('pageerror', error => errors.push('output: ' + error.message));
      await outputPage.goto(new URL('/vrch_apps_output.html', config.url).href);
      await outputPage.locator('#output iframe').waitFor({state: 'attached'});
      return {page: outputPage, frame: await (await outputPage.locator('#output iframe').elementHandle()).contentFrame()};
    }
    // Waits until the picture in frame/selector shows the expected look; the App's other elements stay as in baseline.
    let baseline = {};
    const looks = async (frame, selector, want, label) => {
      await frame.waitForFunction(lookOf, [selector, want], {timeout: 20000}).catch(async error => { console.error(label, await frame.evaluate(lookOf, [selector, null])); throw error; });
      const look = await frame.evaluate(lookOf, [selector, null]);
      const key = selector + (frame.url().includes('output') ? ':output' : '');
      baseline[key] ??= look.others;
      assert.deepEqual(look.others, baseline[key], label + ': no other element takes a filter or blend');
      return look;
    };
    // The host serves one transfer per App at a time; a read that meets the App's own is tried again, as the App does.
    const treatmentBytes = (work, digest) => app().then(frame => frame.evaluate(async ([id, digest]) => {
      for (let tries = 0; ; tries++) {
        try { return await (await VrchApp.visuals.readEntry(id, digest, 'treatment.json')).text(); }
        catch (error) { if (error.code !== 'transfer_conflict' || tries >= 20) return 'missing:' + (error.code || error.message); await new Promise(resolve => setTimeout(resolve, 250)); }
      }
    }, [work.visual_id, digest]));
    const saveEdit = async (frame, work) => {
      await frame.locator('#saveState').filter({hasText: 'Draft saved'}).waitFor();
      const slider = frame.locator('input[type="range"][data-param-key]').first();
      await slider.focus();
      for (let i = 0; i < 3; i++) await slider.press('ArrowRight');
      await frame.locator('#saveVisual:enabled').click();
      await (await app()).waitForFunction(() => { const state = window.__shaderEditor.state(); return !state.saving && !state.changed; }, null, {timeout: 30000});
      await frame.locator('#saveVisual:disabled', {hasText: 'Update Visual'}).waitFor();
      const saved = await (await app()).evaluate(async id => {
        for (let tries = 0; ; tries++) {
          try { return await VrchApp.visuals.resolve(id); }
          catch (error) {
            if (error.code !== 'transfer_conflict' || tries >= 20) throw error;
            await new Promise(resolve => setTimeout(resolve, 250));
          }
        }
      }, work.visual_id);
      assert.notEqual(saved.package_digest, work.package_digest, work.title + ' saved a new revision');
      return saved;
    };

    // ---- Shader Editor and its second screen ------------------------------------------------------------------------
    let editor = await launch('Shader Editor');
    const editorOut = await output();
    const outLook = (want, label) => looks(editorOut.frame, '.shader-output', want, 'Editor output ' + label);
    await choose(editor, plain);
    result.editor = {plain: await looks(await app(), '#preview', SHOWN.neutral, 'Editor plain')};
    await outLook(SHOWN.neutral, 'plain');
    await choose(editor, tinted);
    result.editor.tinted = await looks(await app(), '#preview', SHOWN.tinted, 'Editor tinted');
    result.editor.tinted_output = await outLook(SHOWN.tinted, 'tinted');
    await page.screenshot({path: path.join(EVIDENCE, 'editor-tinted-480.png')});
    await editorOut.page.screenshot({path: path.join(EVIDENCE, 'editor-output-tinted.png')});
    await choose(editor, neutral);
    result.editor.neutral = await looks(await app(), '#preview', SHOWN.neutral, 'Editor neutral');
    await outLook(SHOWN.neutral, 'neutral');
    await choose(editor, plain);
    await looks(await app(), '#preview', SHOWN.neutral, 'Editor back to plain');
    await outLook(SHOWN.neutral, 'back to plain');

    // Saving an edit: a stored look is kept byte for byte (an explicit neutral one too); none is added to a plain work.
    const before = {tinted: await treatmentBytes(tinted, tinted.package_digest), neutral: await treatmentBytes(neutral, neutral.package_digest), plain: await treatmentBytes(plain, plain.package_digest)};
    assert.match(before.plain, /^missing:/);
    const saved = {plain: await saveEdit(editor, plain)};
    assert.equal(saved.plain.sections.treatment, 'absent', 'no look added to a work without one');
    assert.match(await treatmentBytes(plain, saved.plain.package_digest), /^missing:/);
    await choose(editor, neutral);
    saved.neutral = await saveEdit(editor, neutral);
    assert.equal(await treatmentBytes(neutral, saved.neutral.package_digest), before.neutral, 'the explicit neutral look is kept');
    assert.deepEqual(saved.neutral.treatment_override, NEUTRAL);
    await choose(editor, tinted);
    saved.tinted = await saveEdit(editor, tinted);
    assert.equal(await treatmentBytes(tinted, saved.tinted.package_digest), before.tinted, 'the stored look is kept');
    assert.deepEqual(saved.tinted.treatment_override, TINTED);
    await looks(await app(), '#preview', SHOWN.tinted, 'Editor tinted after saving');
    await outLook(SHOWN.tinted, 'tinted after saving');
    result.saved = Object.fromEntries(Object.entries(saved).map(([key, value]) => [key, {digest: value.package_digest, treatment: value.sections.treatment}]));
    result.treatment_bytes = before;
    // Reopen: the restored work shows its saved look again.
    await leave();
    editor = await launch('Shader Editor');
    await editor.locator('#candidateTitle').filter({hasText: 'Tinted look'}).waitFor();
    assert.equal((await (await app()).evaluate(() => window.__shaderEditor.state().visual)).package_digest, saved.tinted.package_digest);
    result.editor.reopened = await looks(await app(), '#preview', SHOWN.tinted, 'Editor reopened');
    // The App's second screen is a new instance for the new session.
    await editorOut.page.waitForFunction(() => document.querySelector('#output iframe')?.contentDocument === null || true);
    for (let tries = 0; ; tries++) {
      const frame = await (await editorOut.page.locator('#output iframe').elementHandle()).contentFrame();
      if (frame && !frame.isDetached() && await frame.evaluate(() => !!document.querySelector('.shader-output canvas')).catch(() => false)) { editorOut.frame = frame; break; }
      assert.ok(tries < 60, 'the second screen shows the reopened Editor');
      await page.waitForTimeout(500);
    }
    await outLook(SHOWN.tinted, 'after reopening');
    await editorOut.page.close();
    await leave();

    // ---- Visuals Player and its second screen -----------------------------------------------------------------------
    const player = await launch('Visuals Player');
    await (await app()).waitForFunction(() => window.__visualsPlayer?.state().key);
    const playerOut = await output();
    const playerLook = async (work, digest, want, label) => {
      await choose(player, work);
      await (await app()).waitForFunction(([id, digest]) => window.__visualsPlayer.state().visual?.package_digest === digest && window.__visualsPlayer.state().visual.visual_id === id, [work.visual_id, digest]);
      await playerOut.frame.waitForFunction(digest => window.__visualsPlayer?.state().visual?.package_digest === digest, digest, {timeout: 30000});
      return {control: await looks(await app(), '#visual', want, 'Player ' + label), output: await looks(playerOut.frame, '#visual', want, 'Player output ' + label)};
    };
    result.player = {plain: await playerLook(plain, saved.plain.package_digest, SHOWN.neutral, 'plain')};
    result.player.tinted = await playerLook(tinted, saved.tinted.package_digest, SHOWN.tinted, 'tinted');
    await page.screenshot({path: path.join(EVIDENCE, 'player-tinted-480.png')});
    await playerOut.page.screenshot({path: path.join(EVIDENCE, 'player-output-tinted.png')});
    result.player.neutral = await playerLook(neutral, saved.neutral.package_digest, SHOWN.neutral, 'neutral');
    result.player.back = await playerLook(plain, saved.plain.package_digest, SHOWN.neutral, 'back to plain');
    await page.screenshot({path: path.join(EVIDENCE, 'player-plain-480.png')});
    await playerOut.page.close();
    await leave();
    assert.deepEqual(errors, []);
    fs.writeFileSync(path.join(EVIDENCE, 'result.json'), JSON.stringify(result, null, 2));
    console.log(JSON.stringify({saved: result.saved, editor: result.editor.tinted, player: result.player.tinted}));
    console.log('PASS work look: Shader Editor and Visuals Player, on the device screen and the second screen, show a work\'s treatment.json on its picture over the neutral look (#222222, normal, no filters), an explicit neutral look and a work without one show the neutral look, the App\'s controls take no filter, changing work restores the look, and saving an edit keeps a stored look byte for byte and adds none. Evidence: ' + EVIDENCE);
  } catch (error) {
    if (page) await page.screenshot({path: path.join(EVIDENCE, 'failure.png')}).catch(() => {});
    if (errors.length) console.error('Page errors:', errors);
    throw error;
  } finally {
    await browser.close(); driver.stdin.end(); await exit; lines.close();
    fs.rmSync(temp, {recursive: true, force: true});
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
