# VRCH Apps

Official VRCH apps — source code and releases.

Download an App's `.vrchapp` attachment from [Releases](https://github.com/VrchStudio/vrch-apps/releases). Import it using My Apps. Each App has its own version and retains the same App ID between updates. Installation packages contain code and bundled resources, not your device's saved data.

Update notifications require a My Apps platform release with official update support. Existing devices receive that capability through their normal Components and Runtime updates; publishing an App does not upgrade the platform.

## Apps

- [Note Deck](apps/note-deck) (Instruments): play a scale or drum kit with Local sound, MIDI output, or both.
- [MIDI Monitor](apps/midi-monitor) (Tools): choose a MIDI input and output, inspect notes and controls, and send test messages.
- [Hardware Check](apps/hardware-check): check controls, audio, touch, camera and motion.
- [Metronome](apps/metronome): keep time with adjustable tempo, meter and subdivisions.
- [Drum 808](apps/drum-808): program twelve synthesized drum voices on a 16-step sequencer.
- [Magic Circle](apps/magic-circle): perform with audio-reactive geometry and synthesized sound.
- [XY Scope](apps/xy-scope): play an oscilloscope synthesizer whose two channels draw the figure you hear, or watch any incoming sound as a wave, XY figure or spectrum.
- [Ferrofluid](apps/ferrofluid) (Visuals): listen to music and tilt a glass cell to raise spikes, draw out droplets and let them flow back together, or shake a floating drop in Zero G.
- [Attractor](apps/attractor): turn the four letters of a two-line formula and watch millions of points draw it as silk.
- [Chladni](apps/chladni): a humming plate with sand on it; every note shakes the sand into a figure of its own.
- [Chladni 3D](apps/chladni-3d): a box of ringing air with sand in it; every note gathers the sand onto glowing surfaces of its own.

- [Wavescape](apps/wavescape): play a two-layer wavetable synthesizer with a sequencer and arpeggiator.

- [Flux FX](apps/flux-fx): perform live filter, roll, echo and chop effects over audio input.

- [Shaker Shaker](apps/shaker-shaker): shake or tap a granular percussion instrument.

- [Vape Grain](apps/vape-grain): shape granular instruments with breath and touch.

- [PalmNotes Duo](apps/palmnotes-duo): play notes and octaves with two-hand gestures.

- [PalmNotes Beat](apps/palmnotes-beat): play familiar melodies with finger gestures and follow the score at your own pace.

- [BODY VIBES](apps/body-vibes): mix music with arms, body position and head movement.

- [PitchPlay](apps/pitchplay): transform live voice with Giant, Goblin and Robot presets.

- [VibeLive Synth](apps/vibelive-synth): play and blend AI music loops rendered by a connected Mac.

- [Visuals Player](apps/visuals-player): play music-driven visuals, shape them with the knobs and steer them with your hands.

- [Shader Editor](apps/shader-editor): edit and save visual presets with audio and image inputs.

- [Beatbox Coach](apps/beatbox-coach): 把你的嘴巴声音实时变成鼓声，并用示范、对比和打分带你学会 Beatbox。.
- [Disco Ball](apps/disco-ball): A spinning soccer-pattern mirror ball of 32 facets: every facet that lights up plays its own note, in time.
- [Petal FM](apps/petal-fm): A six-operator FM synthesizer with classic-style voices and one-key chords.
- [Pitch Shift](apps/pitch-shift): 把输入的音频实时上下变调一个八度，并能和原声混合出和声。.
- [Vocal Chain](apps/vocal-chain): 给 SM58 这类动圈麦的人声通道：前级增益、降噪、自动修音、失真、OTT，参数分页可调。.
- [Wake Gate](apps/wake-gate): An alarm you can only silence once you are genuinely awake.

- [GM Studio](apps/gm-studio): arrange music with the bundled General MIDI SoundFont.

## Develop

Python 3.10+ is sufficient for building; no private repository or package download is required.

The vrch.io Playground reads `catalog/playground.json`. Edit `catalog/presentation.json` to set an App's group, featured order, extra tags or screenshots, then run `python3 tools/apps.py index`. Each listed App's latest release is described by a file list taken from its exact release commit; the browser downloads those files from GitHub and checks them against the published package before running. Publishing refreshes it automatically.

```sh
python3 tools/apps.py check hardware-check
python3 tools/apps.py build hardware-check
python3 -m unittest discover -s tests -v
```

Edit the App in `apps/<app>/src/`. Its `app.json` is the source of truth for its ID and version. Do not change an existing App's ID. Every official App must include an `icon` path in `app.json` pointing to a bundled image. Use a transparent SVG by default, with a neutral gray/white subject and Deep Pink (`#ff1493`) accent; keep it legible in Launcher, My Apps and Guide. The build rejects missing icons. Put release notes under `## x.y.z` in that App's `CHANGELOG.md`. Build output goes into ignored `dist/<app>/`.

Hardware Check 1.6.1 builds to SHA256 `e5cf9d6b4ca9a2908afb65774e743badaa4276d6c1c9e839d4ff990658a7802f` and content revision `8ab39b62a645194f314ba560eebee0bef0bd590b9b4fdea109e1e20e31913fa5`.

The **Check Apps** workflow runs the unit suite on pull requests. Changes
confined to Apps or the top-level README, changelog and contributor notes
build only the affected Apps. Shared changes, manual runs and pushes to
`dev`, `main` or `release/**` build every App. Each build validates the
source before packaging.

### Check shared Pages files

With a local Pages Git checkout, run `python3 -m unittest discover -s tests -p 'test_pages_apps.py' -k PagesSync -v`.
Set `VRCH_PAGES_ROOT` if Pages is outside `../vrch-web-viewer-pages`. The check reads the commits recorded in
`tools/pages_sync.py` from local history. It leaves the checkout and App sources intact. Without a Pages checkout,
the standalone suite skips these two integration tests.

Use `python3 tools/pages_sync.py <app>` to review differences against the **current** Pages checkout.
When taking a new version, use `--write` on a clean, committed Pages source, update the affected App's
`revision` in the sync tool, and rerun the tests. Keep the existing App ID and release changed content under a new version.

## Development Playground

On dev-3090 the user timer checks the latest **Check Apps** push run on `dev` every two minutes. A successful run builds the exact branch head in a temporary clone with the installed candidate builder. The service checks package digests and both catalogs before switching `current.json`. Pending checks and failed builds leave the previous snapshot available. Unchanged packages share disk space. This only affects the development Playground and clients using the candidate channel.

Install or refresh the service on dev-3090 from the reviewed Apps checkout after changes to the builder or these units. Normal App pushes need no manual deployment.

```sh
install -Dm644 -t ~/.local/lib/vrch-apps-dev-catalog tools/apps.py tools/sync_dev_catalog.py
install -Dm644 -t ~/.config/systemd/user services/vrch-apps-dev-catalog.{service,timer}
systemctl --user daemon-reload
systemctl --user enable --now vrch-apps-dev-catalog.timer
systemctl --user start vrch-apps-dev-catalog.service
```

The user account needs `gh` read access to the public workflow runs. The service uses `~/data/vrch-apps` as a Git object cache and publishes under `~/data/vrch-web-viewer-pages/static/apps-catalog/candidates`. Check the last run with `journalctl --user -u vrch-apps-dev-catalog.service -n 20`. To pause refreshes, run `systemctl --user disable --now vrch-apps-dev-catalog.timer`.

## Publish

After testing and pushing the intended source commit to `main`, choose **Actions → Release App → Run workflow**, supply the App directory, its version and the full source commit SHA. Or use authenticated GitHub CLI through this single command:

```sh
python3 tools/apps.py release hardware-check --version 1.6.1
```

Both paths run the same workflow. Dispatch Apps one at a time and wait for each run to finish: GitHub concurrency retains only one pending run, so dispatching another replaces it. It builds the requested source commit, publishes the versioned package and `release.json`, verifies the public download, then updates `catalog/stable.json`. The workflow also embeds catalogue icons from source matching the latest published revision, so browsing does not download App packages. Source pushes alone do not publish an App. The workflow uses GitHub's built-in token; devices need no GitHub credentials.

Published assets are immutable. Fixes need a new version. Re-running the same source/version reuses matching assets and completes an interrupted catalog update. Different content under an existing version is rejected. If the Release succeeds but the catalog fails, re-run that same workflow; do not create another version just to repair the index.

For a new App, add `apps/<slug>/src/app.json`, its code/resources and `CHANGELOG.md`. For a newly created App, use a fresh UUID, stable `x.y.z` version, HTML entry and supported schema/SDK/data schema 1. When enrolling an existing App, keep its UUID and first publish an exact baseline so installed copies can be recognized. Historical baselines imported before the icon requirement may lack an icon; all current releases must include one. Run the same commands with its slug.

## Source and resources

This repository contains the Apps and their build tools. The My Apps host and fixed `/apps/sdk/` resources are provided by VRCH devices. App publication is separate from platform/Runtime updates.

Bundled third-party resources retain their own license notices. Public source availability does not replace those notices or grant an additional blanket license to all repository contents. No new blanket license has been selected for VRCH-owned code.

An existing installed App without an icon may declare its original identity in `apps/<slug>/legacy-baseline.json` (`appId`, `version`, `revision`, `packageDigest`). Only that exact source and byte-identical package may be published as the original baseline. Any later version must provide an icon; the exception does not permit editing or replacing the original.

### Audio compatibility checks

Automatic playback checks for releases and pull requests are temporarily paused due to macOS runner delays. To check a candidate manually, open **Actions → Mobile WebKit audio**, enter the App slug and full source commit SHA, and leave the catalog audit off. Releases still run the unit tests and verify the public package download before updating the catalog.

Every App declaring `audio_output` needs a playable scenario in `tests/mobile_audio_scenarios.cjs`. Attractor and PalmNotes Duo use desktop Chrome and native Safari on macOS. The check plays the built package through the public Playground host and measures twelve seconds of rendered output. A catalog run for either slug checks its published digest and version first. For other audio Apps, the audio job boots an iPhone Simulator and uses SafariDriver to play the built package in Mobile Safari. A runner-local mirror serves the public Playground with a passive counter attached to the real host playback worklet. The App package remains byte-identical. Local development can run the same scenarios and counter in Playwright WebKit with the iPhone 13 profile.

A passing scenario plays for 12 seconds (10 seconds within Hardware Check’s finite music clip), produces audible output near the end, and has zero missing frames. Delivered silent samples count as valid audio. The audio check records simulator boot or measurement timeouts, incomplete windows and small losses as warnings. It retries substantial underruns (one gap of at least 200 ms or at least 10% of the window missing), early signal endings and interrupted sessions in a fresh Mobile Safari session. Only a fault repeated in both sessions fails the playback check. Raw measurements remain available in the Actions artifact. Invalid packages, missing scenarios and broken check tooling still fail the workflow. External inputs such as MIDI notes, a microphone signal, Mac loops and camera landmarks are test fixtures. The App generates the audio being measured.

To run a candidate or audit the published catalog:

```sh
npm ci --prefix tests/mobile-webkit
tests/mobile-webkit/node_modules/.bin/playwright install --with-deps webkit
export NODE_PATH="$PWD/tests/mobile-webkit/node_modules"
python3 tools/apps.py build ferrofluid
node tests/mobile_audio_release.cjs ferrofluid
AUDIO_REPORT=official-audio.jsonl node tests/mobile_audio_release.cjs --official
```

For the same sweep in iOS Safari, run **Actions → Mobile WebKit audio** with **Audit all published audio Apps** selected. Optionally enter comma-separated official slugs to retest a subset. The workflow retains the per-App results, including failed cases. A hardware speaker or Bluetooth listening test requires a physical phone.

The official audit checks the loaded version and package digest against the public catalog, runs one App at a time, and appends one JSON record per App. Supply slugs after `--official` for a targeted rerun. Both commands exit unsuccessfully if any selected audio App fails. Linux runners need a running audio server with an output sink.

For packaged music, `VrchApp.audio.openPlayer()` opens an authorized host output. Transfer a compressed track with `load(arrayBuffer)`, then call `play({offset, level, fade})`. The offset and fade are in seconds. Read `position` to synchronize visuals, use `volume(level, fade)` for a ramp, subscribe with `onEnded` and `onError`, and close the player when finished. A loaded track can be paused and restarted at a new offset without another transfer or decode.

For a gesture-driven additive instrument, `VrchApp.audio.openInstrument()` opens a monophonic host voice. Send `note(state)` when pitch, register, volume or timbre changes, and send frequency zero on release. PalmNotes Duo's `tone.mjs` shows the harmonic coefficients and envelope parameters. The host renders a held note continuously between events. Close the handle when the instrument stops. Both APIs use the host's selected output and volume and require a host SDK that implements them.

Apps that synthesize through `output.createNode(context)` must create the context with `sampleRate: 48000` and `sinkId: {type: "none"}`. The VRCH host selects and plays the physical output. Switching an existing context with `setSinkId` can be blocked by the App sandbox in newer Chromium. Only explicit SDK authorization errors should direct users to allow audio in Menu.

Run the Drum 808 regression with the Pages checkout alongside this repository (or set `VRCH_PAGES_ROOT`):

```sh
node tests/drum808_audio_browser.cjs
```

It exercises the actual Player, SDK and PCM output bridge; browser audio devices are fixtures and newer `setSinkId` policy refusal is emulated on older Chrome. Physical sound still needs device acceptance.

XY Scope has the same check, and two in the real Playground: the synthesizer (silent first picture, the picture against the samples at the host output, the output panel and the share link) and input mode (a tone file as the microphone):

```sh
node tests/xy_scope_audio_browser.cjs
node tests/xy_scope_browser.cjs
node tests/xy_scope_input_browser.cjs
```

### Catalog loading

Releases also generate `catalog/index.json`, a text-only discovery index. Icons and guides live in hash-addressed `catalog/assets/` files and load on demand. `catalog/stable.json` remains compatible with earlier clients. To regenerate discovery files from the published catalog, run `python3 tools/apps.py index`; this does not change any App package or version.
