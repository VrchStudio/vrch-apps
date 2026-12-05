const fs = require('node:fs');
const path = require('node:path');
const {spawnSync} = require('node:child_process');
const {scenarios} = require('./mobile_audio_scenarios.cjs');

function signature(row) {
  if (row.status === 'environment-error') return null;
  if (row.status === 'unverified') {
    if (/timed?\s*out|timeout|no complete audible window/i.test(row.error)) return null;
    throw Error('Mobile Safari check failed: ' + row.error);
  }
  if (row.status === 'interrupted') {
    if (row.sessions?.filter(s => s.frames > 0).length > 1) return 'interrupted';
    throw Error('Missing playback session evidence');
  }
  if (!row.done || !Number.isInteger(row.frames) || row.frames <= 0 ||
      !Number.isFinite(row.rate) || row.rate <= 0 || !Number.isInteger(row.missing) ||
      row.missing < 0 || row.missing > row.frames || !Number.isInteger(row.longest) ||
      row.longest < 0 || row.longest > row.missing) throw Error('Invalid speaker measurement');
  if (row.status === 'pass' && row.missing === 0) return null;
  if (row.status === 'signal-ended' && row.lastSound < row.frames - 3 * row.rate) return 'signal-ended';
  if (row.status === 'underrun' && row.missing > 0) {
    return row.longest / row.rate >= 0.2 || row.missing / row.frames >= 0.1 ? 'underrun' : null;
  }
  throw Error('Unexpected speaker measurement: ' + row.status);
}

function decide(measure) {
  const first = measure();
  const fault = signature(first);
  if (!fault) return first.status === 'pass' ? 'pass' : 'warning';
  const second = measure();
  return signature(second) === fault ? fault : 'warning';
}

function run(slug, calibration) {
  if (!Object.hasOwn(scenarios, slug)) throw Error('Register a playable scenario for ' + slug);
  const manifest = JSON.parse(fs.readFileSync(path.join(process.env.APP_SOURCE_ROOT, 'apps', slug, 'src/app.json')));
  if (calibration && (slug !== 'ferrofluid' || manifest.version !== '0.1.1')) throw Error('Wrong calibration package');
  const report = process.env.AUDIO_REPORT;
  function record(stage, message) {
    fs.appendFileSync(report, JSON.stringify({slug, version: manifest.version, stage, status: 'unverified', error: message}) + '\n');
  }
  function execute(command, args, seconds) {
    const result = spawnSync(command, args, {stdio: 'inherit', timeout: seconds * 1000, killSignal: 'SIGKILL'});
    if (result.error?.code === 'ETIMEDOUT') return 'timeout';
    if (result.error) throw result.error;
    if (result.signal) throw Error(command + ' stopped by ' + result.signal);
    return result.status;
  }

  const boot = execute('bash', [path.join(__dirname, 'mobile-webkit/start-ios.sh')], 300);
  let verdict = 'warning';
  if (boot === 'timeout') {
    record('boot', 'iPhone Simulator boot timed out after 300 seconds');
  } else {
    if (boot !== 0) throw Error('iPhone Simulator setup failed: ' + boot);
    // Actions normally applies GITHUB_ENV to the next step. The measurement
    // runs as a child of this step, so pass it the simulator selected by boot.
    const udid = fs.readFileSync(process.env.GITHUB_ENV, 'utf8').match(/^IOS_SIMULATOR_UDID=([a-f0-9-]+)$/im)?.[1];
    if (!udid) throw Error('Missing iPhone Simulator identifier');
    process.env.IOS_SIMULATOR_UDID = udid;
    verdict = decide(() => {
      const before = fs.existsSync(report) ? fs.statSync(report).size : 0;
      const code = execute(process.execPath, [path.join(__dirname, 'mobile_audio_release.cjs'), slug], 180);
      if (code === 'timeout') {
        record('playback', 'Mobile Safari measurement timed out after 180 seconds');
        return {status: 'unverified', error: 'Measurement timed out'};
      }
      const row = JSON.parse(fs.readFileSync(report).subarray(before).toString());
      if (row.slug !== slug || row.version !== manifest.version || code !== (row.status === 'pass' ? 0 : 1)) {
        throw Error('Candidate identity or measurement exit status mismatch');
      }
      return row;
    });
  }
  const summary = slug + ' ' + manifest.version + ' — ' + verdict;
  fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, 'Mobile WebKit audio: ' + summary + '\n');
  if (verdict === 'warning') {
    console.log('::warning::' + summary + '. Inconclusive or unconfirmed audio finding; inspect mobile-audio-results.');
  } else if (calibration ? verdict !== 'underrun' : verdict !== 'pass') {
    throw Error((calibration ? 'Known-bad calibration mismatch: ' : 'Repeated playback fault: ') + summary);
  }
}

module.exports = {decide};
if (require.main === module) run(process.argv[2], process.argv[3] === '--calibrate');
