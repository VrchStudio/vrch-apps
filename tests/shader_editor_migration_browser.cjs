// Shader Editor adds the visuals saved in its own workspace to My Visuals (design §10.4), in the real device Apps host.
// Usage: node tests/shader_editor_migration_browser.cjs <shader-editor.vrchapp>
// VRCH_PAGES_ROOT names a Pages checkout whose host offers migrateItem; with VRCH_EXPECT_NO_MIGRATION=1 (an older host)
// the App keeps its saves and adds nothing. Only the MIDI port is simulated. The visuals are saved through the App
// itself (Save Visual on packaged visuals), so the App's workspace holds exactly what earlier versions stored.
// Checked: each saved visual becomes one personal work (title, definition, a look holding only what differs from the
// definition's default instance, cover, the saved record, origin); the App's workspace pointer and snapshot are not
// changed by it; My Visuals in the App lists each work once, while the App's own saves stay reachable and named
// '(App save)': the reopened edit (marked as the open edit) and favorites; saving such an edit changes only the App
// save. A later launch uploads only changed saves (the host's migrationStatus), updates a work whose save changed and
// copies a save whose work was also edited in My Visuals.
const assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path'), crypto = require('node:crypto');
const {spawn, execFileSync} = require('node:child_process');
const readline = require('node:readline');
const {chromium} = require('playwright');

const PAGES = process.env.VRCH_PAGES_ROOT || path.resolve(__dirname, '../../vrch-web-viewer-pages');
const EVIDENCE = process.env.VRCH_UI_EVIDENCE_DIR || '/tmp/vrch-shader-editor-migration';
const OLD_HOST = process.env.VRCH_EXPECT_NO_MIGRATION === '1';
const SAVES = [['builtin:user.vp-tidal-light', 'curated', 'Tidal Light'], ['builtin:vrch.mosaic', 'foundations', 'Mosaic']];
const sha = data => crypto.createHash('sha256').update(data).digest('hex');

// Works, ledger rows and files of the device library, read by the library itself.
function library(root, keys) {
  return JSON.parse(execFileSync('python3', ['-c', [
    'import sys, json, base64', 'sys.path.insert(0, "tools")', 'from vrch_visual_library import VisualLibrary',
    'lib = VisualLibrary(sys.argv[1]); keys = json.loads(sys.argv[2])',
    'rows = []', 'cursor = 0',
    'while cursor is not None:',
    '  page = lib.list(cursor=cursor, limit=100); rows += page["items"]; cursor = page["next_cursor"]',
    'status = lib.migration_status("shader-editor", keys)',
    'works = {}',
    'for row in rows:',
    '  if not row["visual_id"].startswith("local."): continue',
    '  work = lib.resolve(row["visual_id"])',
    '  works[row["visual_id"]] = {"digest": work["package_digest"], "manifest": work["manifest"], "files": {name: base64.b64encode(data).decode() for name, data in work["entries"].items()}}',
    'with lib.store.transaction() as db: uploads = db.execute("SELECT count(*) FROM uploads WHERE purpose=\'migrate_item\'").fetchone()[0]',
    'print(json.dumps({"status": status, "works": works, "uploads": uploads}))'].join('\n'), root, JSON.stringify(keys)], {cwd: PAGES, encoding: 'utf8', maxBuffer: 64 << 20}));
}
const file = (work, name) => work.files[name] && Buffer.from(work.files[name], 'base64');
const json = (work, name) => JSON.parse(file(work, name).toString());

async function main() {
  assert.equal(process.argv.length, 3, 'Pass the Shader Editor .vrchapp file');
  fs.mkdirSync(EVIDENCE, {recursive: true});
  const driver = spawn('python3', [path.join(PAGES, 'tests/vrch_apps_player_browser_driver.py'), '--output', '--installed-visual-app=' + path.resolve(process.argv[2])]);
  driver.stderr.pipe(process.stderr);
  const exit = new Promise(resolve => driver.once('exit', resolve));
  const lines = readline.createInterface({input: driver.stdout});
  const browser = await chromium.launch({executablePath: '/usr/bin/google-chrome', ignoreDefaultArgs: ['--window-size'], args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader',
    '--autoplay-policy=no-user-gesture-required', '--force-device-scale-factor=1.5', '--screen-info={720x720 devicePixelRatio=1.5}', '--window-size=480,567']});
  const errors = [], result = {host: PAGES, old_host: OLD_HOST, launches: []};
  let page;
  try {
    const config = await Promise.race([new Promise(resolve => lines.once('line', line => resolve(JSON.parse(line)))), exit.then(code => { throw Error('Apps fixture stopped: ' + code); })]);
    const context = await browser.newContext({ignoreHTTPSErrors: true, viewport: null});
    await context.addInitScript(() => {
      if (window !== top) return;
      const input = new EventTarget();
      Object.assign(input, {name: 'Vrch VibeCtrl K4E4 v0.2.1a1', id: 'k4e4', type: 'input', state: 'connected', manufacturer: 'VRCH', connection: 'open'});
      Object.defineProperty(navigator, 'requestMIDIAccess', {value: async () => ({inputs: new Map([[input.id, input]]), outputs: new Map(), addEventListener() {}, removeEventListener() {}})});
      const query = navigator.permissions.query.bind(navigator.permissions);
      navigator.permissions.query = descriptor => descriptor.name === 'midi' ? Promise.resolve({state: 'granted'}) : query(descriptor);
    });
    page = await context.newPage();
    page.setDefaultTimeout(20000);
    await (await context.newCDPSession(page)).send('Emulation.setDeviceMetricsOverride', {width: 480, height: 480, deviceScaleFactor: 0, mobile: false});
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(config.url);
    const app = async () => (await page.locator('#mount iframe').elementHandle()).contentFrame();
    async function launch() {
      const card = page.locator('.ui-card-row').filter({has: page.getByText('Shader Editor', {exact: true})});
      await card.getByRole('button', {name: 'Launch', exact: true}).click();
      const approve = page.locator('#modal:visible').getByRole('button', {name: 'Launch', exact: true});
      const mounted = page.locator('#screen:not([hidden]) #mount iframe');
      await Promise.race([approve.waitFor().catch(() => {}), mounted.waitFor({state: 'attached'}).catch(() => {})]);
      if (await approve.isVisible()) await approve.click();
      await mounted.waitFor({state: 'attached'});
      const guide = page.locator('#modal.is-visible .ui-guide');
      if (await guide.waitFor({timeout: 3000}).then(() => true, () => false)) { await page.locator('#modal.is-visible [data-close]').click(); await guide.waitFor({state: 'hidden'}); }
      const frame = page.frameLocator('#mount iframe');
      await frame.locator('#chooseVisual:enabled').waitFor();
      return frame;
    }
    // The workspace as the App leaves it (the App itself saves its draft and picker state there while open).
    let lastWorkspace = null;
    async function leave() {
      await (await app()).locator('#saveState').filter({hasText: 'Draft saved'}).waitFor();
      lastWorkspace = await workspace();
      await page.keyboard.press('Escape');
      await page.getByRole('button', {name: 'Exit App', exact: true}).click();
      await page.locator('#screen:not([hidden]) #mount iframe').waitFor({state: 'detached'});
    }
    async function choose(frame, key, collection) {
      await frame.locator('#chooseVisual:enabled').click();
      const modal = frame.locator('.scene-picker-modal:visible');
      await modal.locator('[data-collection="' + collection + '"]').click();
      const card = modal.locator('[data-scene-picker-select="' + key + '"]').first();
      await card.waitFor(); await card.click();
      const confirm = modal.locator('[data-role="confirm"]');
      if (await confirm.isVisible() && await confirm.isEnabled()) await confirm.click().catch(() => {});
      await modal.waitFor({state: 'hidden'});
    }
    // Moves the first parameter and saves: in the App for its own visuals, in My Visuals for a work from there.
    async function changeAndSave(frame) {
      await frame.locator('#saveState').filter({hasText: 'Draft saved'}).waitFor();
      const slider = frame.locator('input[type="range"][data-param-key]').first();
      await slider.focus();
      for (let i = 0; i < 3; i++) await slider.press('ArrowRight');
      await frame.locator('#saveVisual:enabled').click();
      await (await app()).waitForFunction(() => { const state = window.__shaderEditor.state(); return !state.saving && !state.changed; }, null, {timeout: 30000});
      await frame.locator('#saveVisual:disabled', {hasText: 'Update Visual'}).waitFor();
    }
    // The App's own workspace: its pointer and the snapshot file it names, as the App reads them.
    const workspace = async () => (await app()).evaluate(async () => {
      for (let tries = 0; ; tries++) {
        try {
          const pointer = await VrchApp.data.get('shader-editor-store-v1');
          if (!pointer.exists) return {exists: false};
          const text = await (await VrchApp.files.get(pointer.value.fileId)).data.text();
          return {exists: true, version: pointer.version, pointer: pointer.value, text};
        } catch (error) { if (error.code !== 'transfer_conflict' || tries >= 40) throw error; await new Promise(resolve => setTimeout(resolve, 250)); }
      }
    });
    const migrated = async () => (await app()).waitForFunction(() => {
      const state = window.__shaderEditor.migration();
      return state && state.state !== 'running' ? state : false;
    }, null, {timeout: 60000}).then(handle => handle.jsonValue());
    const presetsOf = snapshot => Object.fromEntries(JSON.parse(snapshot.text).stores.user_presets);
    const keysOf = snapshot => Object.keys(presetsOf(snapshot)).map(id => 'shader-editor:' + id);
    // Launch, let the round finish, and check the App's workspace is exactly as before the launch.
    async function launchRound(label) {
      const before = lastWorkspace, uploads = library(config.libraryRoot, []).uploads;
      const frame = await launch();
      let round = null;
      if (OLD_HOST) {
        await page.waitForTimeout(4000);
        round = await (await app()).evaluate(() => window.__shaderEditor.migration());
        assert.equal(round, null, label + ': no migration without the host method');
      } else round = await migrated();
      const after = await workspace();
      if (before) assert.deepEqual(after, before, label + ': the App workspace is unchanged by migration');
      const sent = library(config.libraryRoot, []).uploads - uploads;
      result.launches.push({label, migration: round, migration_uploads: sent});
      return {frame, round, snapshot: after, sent};
    }

    // In the picker's My Library: the cards of a group, and a card's title and whether it is marked as the open edit.
    async function libraryView(frame, keys = []) {
      await frame.locator('#chooseVisual:enabled').click();
      const modal = frame.locator('.scene-picker-modal:visible');
      await modal.locator('[data-collection="library"]').click();
      await modal.locator('[data-group="my-visuals"]').waitFor();
      // The works arrive from the library after the picker opens.
      for (const key of keys) await modal.locator('[data-group="my-visuals"] [data-scene-picker-select="' + key + '"]').first().waitFor();
      return {modal, groups: await modal.locator('[data-group]').evaluateAll(sections => Object.fromEntries(sections.map(section => [section.dataset.group,
        [...section.querySelectorAll('[data-scene-picker-select]')].map(card => ({key: card.dataset.scenePickerSelect,
          title: card.querySelector('.scene-picker-card__name').textContent,
          current: card.closest('.scene-picker-card').classList.contains('is-current') && !card.querySelector('.scene-picker-card__current').hidden}))])))};
    }
    async function closePicker(modal) { await modal.locator('[data-role="cancel"]').click(); await modal.waitFor({state: 'hidden'}); }

    // Launch 1: an empty workspace; save two packaged visuals with changed parameters in the App, favorite the first.
    let {frame, round} = await launchRound('first'), sent;
    if (!OLD_HOST) assert.deepEqual([round.added, round.already_present, round.skipped, round.stopped], [[], [], [], null]);
    for (const [key, collection] of SAVES) { await choose(frame, key, collection); await changeAndSave(frame); }
    let saved = await workspace();
    const presets = presetsOf(saved);
    assert.equal(Object.keys(presets).length, 2);
    // A is the save the App reopens (saved last), B the favorite.
    const [idA, idB] = Object.keys(presets).sort((a, b) => presets[a].name.localeCompare(presets[b].name));
    assert.deepEqual([presets[idA].name, presets[idB].name], ['Mosaic', 'Tidal Light']);
    let view = await libraryView(frame);
    await view.modal.locator('[data-scene-picker-favorite="preset:' + idB + '"]').first().click();
    await view.modal.locator('[data-group="favorites"] [data-scene-picker-select="preset:' + idB + '"]').waitFor();
    await closePicker(view.modal);
    // The fixture library's own personal works stay as they are.
    const fixtureWorks = Object.keys(library(config.libraryRoot, []).works);
    await leave();

    // Launch 2: both saves become works.
    ({frame, round, sent} = await launchRound('second'));
    const keys = keysOf(saved);
    let lib = library(config.libraryRoot, keys);
    if (OLD_HOST) {
      assert.deepEqual(Object.keys(lib.works), fixtureWorks, 'an older host gets no works');
      assert.ok(Object.values(lib.status).every(row => row === null));
      await frame.locator('#candidateTitle').filter({hasText: /^Mosaic$/}).waitFor();
      await leave();
      result.errors = errors;
      fs.writeFileSync(path.join(EVIDENCE, 'result.json'), JSON.stringify(result, null, 2));
      assert.deepEqual(errors, []);
      console.log('PASS older host: Shader Editor keeps its saved visuals and adds nothing to My Visuals. Evidence: ' + EVIDENCE);
      return;
    }
    assert.equal(round.added.length, 2, JSON.stringify(round));
    assert.deepEqual([round.skipped, round.stopped], [[], null]);
    const checkWork = (id, label) => {
      const record = presets[id], row = lib.status['shader-editor:' + id], work = lib.works[row.visual_id];
      assert.ok(work, label + ': work exists');
      assert.match(row.visual_id, /^local\.e[0-9a-f]{31}$/);
      assert.equal(work.manifest.title, record.name);
      assert.equal(work.manifest.content_hash, record.scene_ref.content_hash);
      const definition = JSON.parse(saved.text).stores.definitions.find(([hash]) => hash === record.scene_ref.content_hash)[1].definition;
      assert.deepEqual(json(work, 'definition.json'), definition, label + ': definition');
      // look.json keeps what differs from default-instance-v1: the changed parameter only; the default bindings, audio and
      // quality are left out.
      const look = json(work, 'look.json'), defaults = Object.fromEntries(definition.parameters.map(item => [item.key, item.default]));
      const changed = Object.fromEntries(Object.entries(record.instance_snapshot.params).filter(([param, value]) => JSON.stringify(value) !== JSON.stringify(defaults[param])));
      assert.deepEqual(look, {schema_version: 1, params: changed}, label + ': look holds only the difference');
      assert.ok(Object.keys(changed).length > 0, label + ': the changed parameter is in the look');
      const {instance_snapshot, thumbnail_data_url, ...legacy} = record;
      assert.deepEqual(json(work, 'apps/console/legacy-preset.json'), legacy, label + ': the saved record travels with the work');
      const cover = work.manifest.thumbnails[0];
      assert.match(cover, /^cover\.(webp|png|jpg)$/);
      assert.equal(sha(file(work, 'thumbnails/' + cover)), sha(Buffer.from(thumbnail_data_url.split(',')[1], 'base64')), label + ': cover bytes');
      assert.deepEqual(work.manifest.provenance.derived_from.map(item => item.key), ['visual:' + record.base_preset_id]);
      return {preset_id: id, visual_id: row.visual_id, digest: work.digest, result: row.result, title: work.manifest.title, look};
    };
    result.works = {A: checkWork(idA, 'A'), B: checkWork(idB, 'B')};
    const coverCount = Object.values(presets).filter(record => record.thumbnail_data_url).length;
    assert.equal(sent, 2 + coverCount, 'each save sends its record and cover once');
    // The reopened edit is the App's save, named as such. In My Library each work is listed once under My Visuals; the
    // open App save is listed beside it, named and marked as the open edit; the favorite still opens B's App save.
    await frame.locator('#candidateTitle').filter({hasText: /^Mosaic \(App save\)$/}).waitFor();
    view = await libraryView(frame, Object.values(result.works).map(work => 'visual:' + work.visual_id));
    const mine = view.groups['my-visuals'], keysIn = group => group.map(card => card.key);
    for (const work of Object.values(result.works)) assert.equal(keysIn(mine).filter(key => key === 'visual:' + work.visual_id).length, 1, 'each work once');
    assert.deepEqual(mine.filter(card => card.key.startsWith('preset:')).map(card => [card.key, card.current]), [['preset:' + idA, true]], 'only the open App save, marked');
    assert.match(mine.find(card => card.key === 'preset:' + idA).title, /Mosaic \(App save\)/);
    assert.ok(!mine.find(card => card.key === 'visual:' + result.works.A.visual_id).current, 'the work is not the open edit');
    assert.deepEqual(keysIn(view.groups.favorites), ['preset:' + idB], 'the favorite keeps its key');
    assert.match(view.groups.favorites[0].title, /Tidal Light \(App save\)/);
    result.picker = view.groups;
    await page.screenshot({path: path.join(EVIDENCE, 'library-after-migration.png')});
    // Open B's App save from the favorite, change it and save: the App save changes, B's work does not.
    await view.modal.locator('[data-group="favorites"] [data-scene-picker-select="preset:' + idB + '"]').click();
    const confirm = view.modal.locator('[data-role="confirm"]');
    if (await confirm.isVisible() && await confirm.isEnabled()) await confirm.click().catch(() => {});
    await view.modal.waitFor({state: 'hidden'});
    await frame.locator('#candidateTitle').filter({hasText: /^Tidal Light \(App save\)$/}).waitFor();
    await frame.locator('#saveVisual', {hasText: 'Update Visual'}).waitFor();
    await changeAndSave(frame);
    await page.screenshot({path: path.join(EVIDENCE, 'app-save-from-favorite.png')});
    saved = await workspace();
    assert.notDeepEqual(presetsOf(saved)[idB].instance_snapshot.params, presets[idB].instance_snapshot.params, 'the App save took the change');
    assert.equal(presetsOf(saved)[idB].name, presets[idB].name, 'the App save keeps its own name');
    assert.equal(library(config.libraryRoot, keys).works[result.works.B.visual_id].digest, result.works.B.digest, "B's work is not saved to");
    await leave();

    // Launch 3: B's App save changed: its work gets a new revision, sending B's files only; A is not sent.
    ({frame, round, sent} = await launchRound('third'));
    assert.deepEqual([round.updated.map(item => item.preset_id), round.already_present.map(item => item.preset_id), round.added, round.copied], [[idB], [idA], [], []]);
    assert.equal(sent, 1 + (presetsOf(saved)[idB].thumbnail_data_url ? 1 : 0), "only B's record and cover are sent");
    assert.equal(Object.keys(library(config.libraryRoot, keys).works).length, fixtureWorks.length + 2, 'no work added');
    lib = library(config.libraryRoot, keys);
    const updatedB = lib.works[result.works.B.visual_id];
    assert.notEqual(updatedB.digest, result.works.B.digest);
    result.updated = {visual_id: result.works.B.visual_id, digest: updatedB.digest, look: json(updatedB, 'look.json')};
    // The App reopened B's App save (the last edit), marked as such.
    await frame.locator('#candidateTitle').filter({hasText: /^Tidal Light \(App save\)$/}).waitFor();
    // Now change both sides: B's work in My Visuals, then B's App save.
    await choose(frame, 'visual:' + result.works.B.visual_id, 'library');
    await frame.locator('#candidateTitle').filter({hasText: /^Tidal Light$/}).waitFor();
    await changeAndSave(frame);
    const editedB = library(config.libraryRoot, keys).works[result.works.B.visual_id].digest;
    assert.notEqual(editedB, updatedB.digest, "B's work saved in My Visuals");
    await choose(frame, 'preset:' + idB, 'library');
    await frame.locator('#candidateTitle').filter({hasText: /^Tidal Light \(App save\)$/}).waitFor();
    await changeAndSave(frame);
    saved = await workspace();
    await leave();

    // Launch 4: B's App save arrives as a copy; the work edited in My Visuals keeps the edit; A is not sent.
    ({frame, round, sent} = await launchRound('fourth'));
    assert.deepEqual([round.copied.map(item => item.preset_id), round.already_present.map(item => item.preset_id), round.added, round.updated], [[idB], [idA], [], []]);
    assert.equal(sent, 1 + (presetsOf(saved)[idB].thumbnail_data_url ? 1 : 0));
    lib = library(config.libraryRoot, keys);
    assert.equal(Object.keys(lib.works).length, fixtureWorks.length + 3);
    assert.equal(lib.works[result.works.B.visual_id].digest, editedB, 'the work edited in My Visuals keeps the edit');
    result.copy = lib.status['shader-editor:' + idB];
    assert.notEqual(result.copy.visual_id, result.works.B.visual_id);
    view = await libraryView(frame, ['visual:' + result.copy.visual_id, 'visual:' + result.works.A.visual_id]);
    assert.equal(keysIn(view.groups['my-visuals']).filter(key => key === 'visual:' + result.copy.visual_id).length, 1, 'the copy is listed once');
    assert.deepEqual(view.groups['my-visuals'].filter(card => card.key.startsWith('preset:')).map(card => [card.key, card.current]), [['preset:' + idB, true]]);
    await page.screenshot({path: path.join(EVIDENCE, 'library-after-copy.png')});
    await closePicker(view.modal);
    const finalSaves = presetsOf(await workspace());
    assert.deepEqual(Object.values(finalSaves).map(record => record.name).sort(), ['Mosaic', 'Tidal Light'], 'the saves stay in the App under their names');
    await leave();

    result.errors = errors;
    fs.writeFileSync(path.join(EVIDENCE, 'result.json'), JSON.stringify(result, null, 2));
    assert.deepEqual(errors, []);
    console.log(JSON.stringify({works: result.works, updated: result.updated, copy: result.copy, uploads: result.launches.map(item => [item.label, item.migration_uploads])}, null, 1));
    console.log('PASS Shader Editor migration: saved visuals become personal works with their definition, difference-only look, cover, record and origin; the App workspace is unchanged by it; My Visuals lists each work once, the reopened App save is named and marked as the open edit, a favorite still opens its App save and saving changes only that save; a later launch uploads only changed saves, updates a work, and copies a save whose work was edited in My Visuals. Evidence: ' + EVIDENCE);
  } catch (error) {
    if (page) await page.screenshot({path: path.join(EVIDENCE, 'failure.png')}).catch(() => {});
    if (errors.length) console.error('Page errors:', errors);
    fs.writeFileSync(path.join(EVIDENCE, 'result.json'), JSON.stringify({...result, errors}, null, 2));
    throw error;
  } finally {
    await browser.close(); driver.stdin.end(); await exit; lines.close();
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });

