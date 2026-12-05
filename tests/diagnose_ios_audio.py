"""Branch-only experiment. Build each diagnostic package in a fresh temporary source root."""
import json, os, shutil, subprocess, tempfile
from pathlib import Path
root = Path(__file__).resolve().parents[1]
results = []
for i,case in enumerate(('still','animation','starve','animation','still')):
    with tempfile.TemporaryDirectory() as workspace:
        folder = Path(workspace) / 'apps/ferrofluid'
        shutil.copytree(root / 'apps/ferrofluid',folder)
        entry = folder/'src/app.mjs'
        app = entry.read_text()
        marker='const buffer = await ctx.decodeAudioData(await response.arrayBuffer());'
        assert marker in app
        app=app.replace(marker,marker+'''
      for(let c=0;c<buffer.numberOfChannels;c++){
        const channel=buffer.getChannelData(c);
        for(let j=0;j<channel.length;j++) channel[j] = j%192<96?.125:-.125;
      }''')
        if case!='animation':
            app=app.replace('function frame(now) {','function frame(now) { return;')
        entry.write_text(app)
        if case=='starve':
            transport=folder/'src/buffered-groove.mjs'
            transport.write_text(transport.read_text().replace('if(stopped)return;\n    const pcm','if(stopped)return;\n    if(sent>=96000 && sent<98880 && played<=96000){setTimeout(enqueue,240);return;}\n    const pcm').replace('if(sent>=96000 && sent<98880 && played<=96000){setTimeout(enqueue,240);return;}','if(sent>=96000 && performance.now()<(portPauseUntil ||= performance.now()+240)){setTimeout(enqueue,245);return;}').replace('function enqueue(){','let portPauseUntil=0;\n  function enqueue(){'))
        # Build with the normal deterministic packager. Only source roots here are edited.
        import sys
        sys.path.insert(0,str(root/'tools'))
        from apps import build
        build('ferrofluid',root=Path(workspace),source_commit=subprocess.check_output(['git','rev-parse','HEAD'],cwd=root,text=True).strip())
        output=Path(workspace)/'result.jsonl'
        env={**os.environ,'APP_SOURCE_ROOT':workspace,'AUDIO_REPORT':str(output)}
        subprocess.run(['node',str(root/'tests/mobile_audio_release.cjs'),'ferrofluid'],env=env)
        if not output.is_file():raise RuntimeError('No evidence')
        row={'trial':i+1,'case':case,**json.loads(output.read_text())}
        results.append(row)
        with open('calibration.jsonl','a') as log:print(json.dumps(row),file=log)
        print('CALIBRATION',json.dumps(row),flush=True)
if not any(r['case']=='starve' and r.get('done') and r.get('longest',0)>=4800 for r in results):raise SystemExit('Fault injection was not measured')
