/* Visuals saved in this App's own workspace (the shader-editor-store-v1 snapshot, read and checked against its pointer by
   the workspace store) are added to My Visuals as personal works. The App's data is only read and gets no marks: the
   library keeps the record of each saved visual (source 'shader-editor', key 'shader-editor:<preset_id>') with the
   digest of everything it was made from, so a later launch adds only new or changed visuals. A version conflict or a
   library that cannot be written ends the round; the next launch tries again. */
(() => {
  'use strict';
  const SOURCE = 'shader-editor';
  // These end the round: nothing more can be written now.
  const STOP = new Set(['version_conflict', 'library_unavailable', 'unauthorized', 'capability_required', 'unsupported_capability',
    'unsupported_operation', 'read_only', 'preview_read_only', 'library_full', 'instance_closed']);
  const BUSY_RETRIES = 3;
  const LOOK = ['params', 'bindings', 'modulation_master', 'quality_mode'];
  const IMAGE = /^data:image\/(png|jpeg|webp);base64,/;
  const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
  const failure = code => Object.assign(Error(code), {code});
  const hex = async blob => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', await blob.arrayBuffer())),
    byte => byte.toString(16).padStart(2, '0')).join('');
  function imageBlob(url) {
    const match = IMAGE.exec(url);
    if (!match) throw failure('thumbnail_unavailable');
    const bytes = atob(url.slice(url.indexOf(',') + 1)), data = new Uint8Array(bytes.length);
    for (let i = 0; i < bytes.length; i++) data[i] = bytes.charCodeAt(i);
    return {blob: new Blob([data], {type: 'image/' + match[1]}), name: 'cover.' + (match[1] === 'jpeg' ? 'jpg' : match[1])};
  }

  // library: VisualsLibrary (serial SDK calls); backend: the opened workspace store; catalog: packaged visuals.
  async function migrate({library, backend, catalog, contract}) {
    const report = {added: [], updated: [], copied: [], already_present: [], skipped_deleted: [], skipped: [], stopped: null};
    const presets = new Map((await backend.getAll('user_presets'))
      .filter(record => record && typeof record.preset_id === 'string' && record.preset_id).map(record => [record.preset_id, record]));
    const receipts = new Map(), started = new Set();
    const upload = async blob => ({blob_ref: (await library.call('upload', blob, {purpose: 'migrateItem'})).blob_ref});

    async function one(id) {
      if (started.has(id) || report.stopped) return;
      started.add(id);
      const record = presets.get(id), base = record.base_preset_id;
      // A visual saved from another saved visual follows it, so it can name the work it came from.
      if (base && presets.has(base)) await one(base);
      if (report.stopped) return;
      try {
        const hash = record.scene_ref?.content_hash;
        const definition = hash && (await backend.get('definitions', hash))?.definition;
        if (!definition) throw failure('definition_missing');
        if (await contract.sha256Ref(definition) !== hash) throw failure('content_hash_mismatch');
        const {instance_snapshot: instance, thumbnail_data_url: thumbnail, ...legacy} = record;
        if (!instance || typeof instance !== 'object') throw failure('instance_missing');
        const cover = thumbnail ? imageBlob(thumbnail) : null;
        const sourceDigest = await contract.sha256Ref({definition, record: legacy, instance, thumbnail_sha256: cover ? await hex(cover.blob) : null});
        const look = {schema_version: 1};
        for (const field of LOOK) if (instance[field] != null) look[field] = instance[field];
        const manifest = {title: record.name || definition.title, thumbnails: []};
        const entries = {
          'definition.json': {json: definition},
          'look.json': {json: look},
          'apps/console/legacy-preset.json': await upload(new Blob([contract.canonicalize(legacy)], {type: 'application/json'})),
        };
        if (cover) { manifest.thumbnails.push(cover.name); entries['thumbnails/' + cover.name] = await upload(cover.blob); }
        const derived = [];
        if (receipts.get(base)?.visual_id) derived.push({key: 'visual:' + receipts.get(base).visual_id, content_hash: presets.get(base).scene_ref.content_hash});
        else {
          // Saved from a packaged visual: its visual ID is its scene ID.
          const packaged = base && catalog.getBySceneId(base);
          if (packaged && packaged.entry.user_saved !== true && packaged.entry.ephemeral !== true)
            derived.push({key: 'visual:' + base, content_hash: packaged.entry.scene_ref.content_hash});
        }
        const origin = definition.provenance?.base_scene_ref;
        if (origin?.scene_id && origin.content_hash && !derived.some(item => item.key === 'visual:' + origin.scene_id))
          derived.push({key: 'visual:' + origin.scene_id, content_hash: origin.content_hash});
        const args = {source: SOURCE, source_key: SOURCE + ':' + id, source_digest: sourceDigest, request_id: crypto.randomUUID(), manifest, entries};
        if (derived.length) args.derived_from = derived;
        let result;
        // A busy library is asked again with the same request, which it answers once.
        for (let attempt = 0; ; attempt++) {
          try { result = await library.call('migrateItem', args); break; }
          catch (error) { if (error?.code !== 'busy' || attempt >= BUSY_RETRIES) throw error; await wait(250 * (attempt + 1)); }
        }
        receipts.set(id, result);
        (report[result?.result] || report.skipped).push({preset_id: id, visual_id: result?.visual_id || null, revision_id: result?.revision_id || null});
      } catch (error) {
        if (STOP.has(error?.code)) report.stopped = error.code;
        else report.skipped.push({preset_id: id, reason: error?.code || error?.message || 'failed'});
      }
    }

    for (const id of presets.keys()) {
      await one(id);
      if (report.stopped) break;
    }
    return report;
  }

  window.ShaderMigration = Object.freeze({migrate, SOURCE});
})();

