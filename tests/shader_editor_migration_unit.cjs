// Shader Editor migration (design §10.4) without a host: run with "node tests/shader_editor_migration_unit.cjs".
// The App's real workspace store (SceneStore over the CAS pointer backend) holds the saves; a recording stand-in for
// My Visuals answers. Covers what a real library rarely produces on demand: a version conflict ends the round and the
// next round retries, a busy library is asked again with the same request, a save whose definition is missing or
// changed is reported and skipped, a save made from another save follows it and names its work, and the App's
// pointer and snapshot file never change. Where the host offers migrationStatus, unchanged saves cost no upload.
'use strict';
const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm'), assert = require('node:assert/strict');
const SRC = path.join(__dirname, '..', 'apps', 'shader-editor', 'src');
globalThis.window = globalThis;
for (const name of ['vrch_pages_scene_spec.js', 'vrch_pages_scene_contract.js', 'vrch_pages_scene_store.js', 'vrch_pages_scene_apps_store.js'])
  vm.runInThisContext(fs.readFileSync(path.join(SRC, 'scripts', name), 'utf8'), {filename: name});
vm.runInThisContext(fs.readFileSync(path.join(SRC, 'migration.js'), 'utf8'), {filename: 'migration.js'});
const contract = VrchSceneContract;

// The App's data and file APIs, in memory, with versions as the host keeps them.
function memorySdk() {
  const data = new Map(), files = new Map();
  let next = 1;
  return {
    data: {
      async get(key) { const row = data.get(key); return row ? {exists: true, value: structuredClone(row.value), version: row.version} : {exists: false, value: null, version: 0}; },
      async set(key, value, {expectedVersion} = {}) {
        const version = data.get(key)?.version || 0;
        if (expectedVersion !== undefined && expectedVersion !== version) throw Object.assign(Error('conflict'), {code: 'version_conflict'});
        data.set(key, {value: structuredClone(value), version: version + 1});
        return {version: version + 1};
      },
    },
    files: {
      async put(name, blob) { const id = 'f' + next++; files.set(id, {bytes: Buffer.from(await blob.arrayBuffer()), version: 1}); return {id, version: 1}; },
      async get(id) { const row = files.get(id); if (!row) throw Object.assign(Error('missing'), {code: 'not_found'}); return {data: new Blob([row.bytes]), version: row.version}; },
      async remove(id) { files.delete(id); },
    },
    dump: () => JSON.stringify({data: [...data], files: [...files].map(([id, row]) => [id, row.bytes.toString('base64')])}),
  };
}

// My Visuals stand-in: records calls; answers like the library ledger (same source digest -> already_present). With
// status, it also offers the host's migrationStatus (at most 100 keys; unknown keys null, deleted works skipped_deleted).
function stubLibrary(script = {}, {status = false, ledger = new Map(), deleted = new Set()} = {}) {
  const calls = [];
  return {
    calls, ledger, deleted,
    api: status ? {migrationStatus() {}} : {},
    async call(method, ...args) {
      calls.push([method, ...args]);
      if (method === 'migrationStatus') {
        assert.ok(status && args[0].length <= 100);
        return Object.fromEntries(args[0].map(key => [key, ledger.has(key) ? {...ledger.get(key), result: deleted.has(key) ? 'skipped_deleted' : 'added'} : null]));
      }
      if (method === 'upload') { assert.deepEqual(args[1], {purpose: 'migrateItem'}); return {blob_ref: 'blob-' + calls.length}; }
      assert.equal(method, 'migrateItem');
      const [request] = args, failure = script.fail?.(request, calls);
      if (failure) throw Object.assign(Error(failure), {code: failure});
      const prior = ledger.get(request.source_key);
      if (prior?.source_digest === request.source_digest) return {result: 'already_present', visual_id: prior.visual_id, revision_id: prior.revision_id};
      const row = {source_digest: request.source_digest, visual_id: 'local.e' + request.source_key.length.toString(16).padStart(31, '0').slice(-31) + request.source_key.slice(-4), revision_id: 'r' + calls.length};
      ledger.set(request.source_key, row);
      return {result: prior ? 'updated' : 'added', visual_id: row.visual_id, revision_id: row.revision_id};
    },
  };
}

(async () => {
  const definition = JSON.parse(fs.readFileSync(path.join(SRC, 'scenes/v1/definitions/user.vp-tidal-light.json'), 'utf8'));
  const hash = await contract.sha256Ref(definition);
  const sdk = memorySdk();
  const backend = new VrchSceneAppsStore.AppsBackend({data: sdk.data, files: sdk.files});
  const store = new VrchSceneStore.SceneStore({backendFactory: () => backend.open()});
  await store.open();
  const mass = definition.parameters.find(item => item.key === 'mass'), HIGH = mass.min + (mass.max - mass.min) * 0.75, LOW = mass.min + (mass.max - mass.min) * 0.25;
  const instance = contract.normalizeInstance(definition, {schema_version: 1, instance_id: 'unit', scene_ref: {scene_id: definition.scene_id, content_hash: hash},
    params: {mass: HIGH}, bindings: definition.default_bindings || [], modulation_master: {audio: {enabled: true, gain: 1}}, quality_mode: 'auto'});
  const thumbnail = 'data:image/png;base64,' + Buffer.from('not really a png').toString('base64');
  // The App saves packaged visuals with their scene ID as base; a save based on another save names that save.
  await store.saveUserPreset(definition, instance, {presetId: 'app-first', name: 'First', thumbnailDataUrl: thumbnail, basePresetId: definition.scene_id});
  await store.saveUserPreset(definition, {...instance, params: {...instance.params, mass: LOW}}, {presetId: 'app-child', name: 'Child', basePresetId: 'app-first'});
  await store.saveUserPreset(definition, instance, {presetId: 'app-lost', name: 'Lost', basePresetId: definition.scene_id});
  await store.saveUserPreset(definition, instance, {presetId: 'app-changed', name: 'Changed', basePresetId: definition.scene_id});
  // Break two saves in place: one loses its definition, one names a hash its stored definition no longer has.
  const snapshot = JSON.parse(JSON.stringify(backend.snapshot));
  const presets = new Map(snapshot.stores.user_presets);
  presets.get('app-lost').scene_ref.content_hash = 'sha256:' + '0'.repeat(64);
  const changed = {...definition, title: 'Edited elsewhere'};
  const changedHash = 'sha256:' + '1'.repeat(64);
  presets.get('app-changed').scene_ref.content_hash = changedHash;
  snapshot.stores.user_presets = [...presets];
  snapshot.stores.definitions.push([changedHash, {content_hash: changedHash, scene_id: definition.scene_id, definition: changed}]);
  await backend.applyBatch(snapshot.stores.user_presets.map(([key, value]) => ({store: 'user_presets', key, value}))
    .concat([{store: 'definitions', key: changedHash, value: snapshot.stores.definitions.at(-1)[1]}]));
  const catalog = {getBySceneId: id => id === definition.scene_id ? {entry: {scene_ref: {scene_id: id, content_hash: hash}}, definition} : null};
  const source = sdk.dump();

  // Round 1: the first request finds the library busy, then a version conflict ends the round.
  let busy = 0;
  const library = stubLibrary({fail: (request) => {
    if (request.source_key === 'shader-editor:app-first' && busy++ === 0) return 'busy';
    if (request.source_key === 'shader-editor:app-child') return library.calls.some(([, r]) => r?.source_key === 'shader-editor:app-child' && r.conflicted) ? null : (request.conflicted = true, 'version_conflict');
    return null;
  }});
  let report = await ShaderMigration.migrate({library, backend, catalog, contract});
  const first = library.calls.filter(([method, request]) => method === 'migrateItem' && request.source_key === 'shader-editor:app-first');
  assert.equal(first.length, 2, 'busy: asked again');
  assert.equal(first[0][1].request_id, first[1][1].request_id, 'busy: the same request');
  assert.equal(report.stopped, 'version_conflict');
  assert.deepEqual(report.added.map(item => item.preset_id), ['app-first']);
  assert.ok(!library.calls.some(([, request]) => ['shader-editor:app-lost', 'shader-editor:app-changed'].includes(request?.source_key)), 'nothing after the conflict');
  const request = first[1][1];
  assert.equal(request.source, 'shader-editor');
  assert.match(request.source_digest, /^sha256:[0-9a-f]{64}$/);
  assert.deepEqual(request.manifest, {title: 'First', thumbnails: ['cover.png']});
  assert.deepEqual(Object.keys(request.entries).sort(), ['apps/console/legacy-preset.json', 'definition.json', 'look.json', 'thumbnails/cover.png']);
  assert.deepEqual(request.entries['definition.json'].json, definition);
  assert.equal(request.entries['look.json'].json.params.mass, HIGH);
  assert.deepEqual(request.derived_from, [{key: 'visual:' + definition.scene_id, content_hash: hash}]);
  const legacyUpload = library.calls.find(([method, blob]) => method === 'upload' && blob.type === 'application/json');
  const legacy = JSON.parse(await legacyUpload[1].text());
  assert.equal(legacy.preset_id, 'app-first');
  assert.ok(!('instance_snapshot' in legacy) && !('thumbnail_data_url' in legacy));
  assert.equal(sdk.dump(), source, 'round 1 leaves the App data as it was');

  // Round 2: the child follows its base (already present) and names its work; broken saves are reported and skipped.
  report = await ShaderMigration.migrate({library, backend, catalog, contract});
  assert.equal(report.stopped, null);
  assert.deepEqual(report.already_present.map(item => item.preset_id), ['app-first']);
  assert.deepEqual(report.added.map(item => item.preset_id), ['app-child']);
  assert.deepEqual(report.skipped, [{preset_id: 'app-lost', reason: 'definition_missing'}, {preset_id: 'app-changed', reason: 'content_hash_mismatch'}]);
  const child = library.calls.filter(([method, r]) => method === 'migrateItem' && r.source_key === 'shader-editor:app-child').at(-1)[1];
  // The work it came from, then the definition's own origin (§10.1).
  assert.deepEqual(child.derived_from, [{key: 'visual:' + library.ledger.get('shader-editor:app-first').visual_id, content_hash: hash},
    {key: 'visual:' + definition.provenance.base_scene_ref.scene_id, content_hash: definition.provenance.base_scene_ref.content_hash}]);
  assert.deepEqual(child.manifest, {title: 'Child', thumbnails: []});

  // Round 3: nothing changed, nothing new.
  report = await ShaderMigration.migrate({library, backend, catalog, contract});
  assert.deepEqual([report.added, report.updated, report.already_present.length, report.stopped], [[], [], 2, null]);
  assert.equal(sdk.dump(), source, 'the App data never changes');

  // With the host's record: visuals it has at the same digest are not sent again (no upload, no request); a deleted
  // work stays deleted; a changed save is still sent.
  const withStatus = stubLibrary({}, {status: true, ledger: library.ledger, deleted: new Set(['shader-editor:app-child'])});
  report = await ShaderMigration.migrate({library: withStatus, backend, catalog, contract});
  assert.deepEqual(withStatus.calls.map(([method]) => method), ['migrationStatus']);
  assert.deepEqual([report.already_present.map(item => item.preset_id), report.skipped_deleted.map(item => item.preset_id), report.stopped], [['app-first'], ['app-child'], null]);
  await store.saveUserPreset(definition, {...instance, params: {...instance.params, mass: LOW}}, {presetId: 'app-first', name: 'First', thumbnailDataUrl: thumbnail});
  const changedFirst = stubLibrary({}, {status: true, ledger: library.ledger});
  report = await ShaderMigration.migrate({library: changedFirst, backend, catalog, contract});
  assert.deepEqual(report.updated.map(item => item.preset_id), ['app-first']);
  assert.deepEqual(changedFirst.calls.map(([method]) => method), ['migrationStatus', 'upload', 'upload', 'migrateItem']);
  console.log('PASS Shader Editor migration unit: busy retries the same request, a version conflict ends the round and the next retries, broken saves are skipped and reported, a save follows the save it came from, the App data stays as it was, and with migrationStatus unchanged saves send nothing.');
})().catch(error => { console.error(error); process.exitCode = 1; });

