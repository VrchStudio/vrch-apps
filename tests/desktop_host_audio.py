"""Play the exact candidate or official catalog package on the live desktop Playground."""
import argparse
import base64
import hashlib
import json
import os
from pathlib import Path
import shutil
import sys
import subprocess
import time
from urllib.request import Request, urlopen
from urllib.error import HTTPError

ORIGIN = 'https://vrch.ai'
ELEMENT = 'element-6066-11e4-a52e-4f735466cecf'
PROBE = Path(__file__).with_name('desktop_host_audio_probe.js').read_text()


def request(url, method='GET', data=None):
    body = json.dumps(data).encode() if data is not None else None
    req = Request(url, data=body, headers={'Content-Type': 'application/json'}, method=method)
    try:
        with urlopen(req, timeout=150) as response:
            return json.load(response)['value']
    except HTTPError as error:
        raise RuntimeError(error.read().decode()[:1600]) from error


def until(action, description, seconds=65):
    deadline = time.monotonic() + seconds
    while time.monotonic() < deadline:
        value = action()
        if value:
            return value
        time.sleep(.25)
    raise RuntimeError('Timed out waiting for ' + description)


def verify(browser, slug, official, root):
    version = json.loads((root/'apps'/slug/'src/app.json').read_text())['version']
    package = (root/'dist'/slug/f'{slug}-{version}.vrchapp').read_bytes()
    digest = hashlib.sha256(package).hexdigest()
    mode = 'synth' if slug == 'palmnotes-duo' else 'media'
    safari = browser == 'Safari'
    base = 'http://127.0.0.1:4444'
    driver = os.getenv('CHROMEDRIVER') or shutil.which('chromedriver')
    process = subprocess.Popen(['/usr/bin/safaridriver','-p','4444'] if safari else [driver,'--port=4444'],
                               stdout=subprocess.DEVNULL)
    endpoint = None
    try:
        def ready():
            try: return request(base+'/status').get('ready')
            except OSError: return False
        until(ready,'desktop driver',15)
        caps = {'browserName': 'Safari' if safari else 'chrome', 'pageLoadStrategy': 'eager'}
        if safari: caps['platformName']='macOS'
        else: caps['goog:chromeOptions']={'args':([] if sys.platform=='darwin' else ['--headless=new'])+['--window-size=1440,900','--use-fake-ui-for-media-stream','--use-fake-device-for-media-stream']}
        session = request(base+'/session','POST',{'capabilities':{'alwaysMatch':caps}})
        endpoint=base+'/session/'+session['sessionId']
        actual=session['capabilities']
        if safari and ('mac' not in actual['platformName'].lower() or actual.get('safari:useSimulator')):
            raise RuntimeError('Expected desktop Safari')
        def post(path,data): return request(endpoint+path,'POST',data)
        def js(code,*args): return post('/execute/sync',{'script':code,'args':args})
        def frame(element=None): post('/frame',{'id':element})
        def click(element):
            post('/element/'+element[ELEMENT]+'/click',{})
        def visible(selector):
            return js('return [...document.querySelectorAll(arguments[0])].find(e=>e.getClientRects().length && !e.closest("[inert]"))||null',selector)
        def allow():
            button=visible('#modal:not([hidden]) button.is-confirm')
            if button:
                click(button)
                return
            intro=visible('#firstRun:not([hidden]) [data-first-run="close"]')
            if intro: click(intro)
        def click_key():
            def press():
                allow()
                key=visible('[data-input="K1"]')
                if not key:return False
                try:click(key)
                except RuntimeError as error:
                    if 'element click intercepted' in str(error) or 'element not interactable' in str(error):return False
                    raise
                return True
            until(press,'unobstructed K1',15)
        def goto(url): post('/url',{'url':url})
        post('/timeouts',{'script':120000})
        # Seed origin storage before starting a graphics-heavy Playground App.
        goto(ORIGIN+'/robots.txt')
        js("localStorage.setItem('vrch-playground-first-run','seen')")
        if official:
            url=ORIGIN+'/playground?view=2d&app='+slug
        else:
            for offset in range(0,len(package),192*1024):
                chunk=base64.b64encode(package[offset:offset+192*1024]).decode()
                js('(window.candidateBytes??=[]).push(Uint8Array.from(atob(arguments[0]),c=>c.charCodeAt(0)))',chunk)
            project=post('/execute/async',{'script':"""const done=arguments[0];(async()=>{
              const {openLocalProjects}=await import('/scripts/vrch_apps_local_projects.mjs'),store=await openLocalProjects();
              try{return (await store.importPackage(new Uint8Array(await new Blob(window.candidateBytes).arrayBuffer()))).projectId;}
              finally{store.close();delete window.candidateBytes;}})().then(done,e=>done({error:String(e)}));""",'args':[]})
            if not isinstance(project,str): raise RuntimeError(project)
            url=ORIGIN+'/playground?view=2d&workspace='+project
        goto(url)
        js(PROBE+'\nmonitorOutput(arguments[0]);',mode)
        def loaded():
            allow()
            state=js('const s=window.vrchSimulator?.state();return s&&{active:!!s.shell?.active,official:s.official};')
            if not state or not state['active']:return False
            if official and (state['official'] or {}).get('packageDigest')!=digest:return False
            return visible('#previewMount iframe:not([inert])')
        app=until(loaded,'active package '+version+' '+digest)
        if official:
            meta=js('return vrchSimulator.state().official')
            assert meta['version']==version and meta['slug']==slug and meta['packageDigest']==digest,meta
        frame(app)
        until(lambda:js('return !!(window.__attractor||window.PalmNotesDuo)'),'App initialization')
        if mode=='synth':
            until(lambda:js('return document.getElementById("status")?.textContent==="READY" && document.querySelector("#message span")?.textContent.includes("Left hand plays")'),'ready gesture controls')
            js("const s=document.createElement('script');s.textContent=arguments[0];document.head.append(s);s.remove();",PROBE+'\ncameraFixture();holdGesture();')
        frame()
        allow()
        close=visible('#makeClose')
        if close and not visible('#modal:not([hidden])'):click(close)
        allow()
        if mode=='synth':
            js('document.getElementById("stage").focus({preventScroll:true})')
            post('/actions',{'actions':[{'type':'key','id':'activation','actions':[
                {'type':'keyDown','value':'\ue008'},{'type':'keyUp','value':'\ue008'}]}]})
            click_key()
            # The host can consume a press while its opening transition finishes.
            # Repeat only while the App still reports idle, before any sound starts.
            time.sleep(1)
            frame(app)
            idle=js("return window.PalmNotesDuo.state.phase==='idle'")
            frame()
            if idle:click_key()
        else:
            # K1 can also wake an already selected track after the host unlocks audio.
            click_key()
            frame(app)
            muted=js('return window.__attractor.state().muted')
            frame()
            if muted: click_key()
        def reading():
            report=js('return window.desktopAudio')
            if report and report.get('mode'):
                if report.get('error'): raise RuntimeError(report)
                return report if report.get('seconds') else None
            allow()
            frame(app)
            unlock=visible('[aria-label="Tap to start sound"],#gate-btn,#audio-gate')
            if unlock: click(unlock)
            frame()
            report=js('return window.desktopAudio')
            if report and report.get('error'):raise RuntimeError(report)
            return report if report and report.get('seconds') else None
        try:
            result=until(reading,'12 seconds of rendered audio',50)
        except Exception:
            print(js('return {url:location.href,modal:document.querySelector("#modal:not([hidden])")?.innerText,report:window.desktopAudio}'),flush=True)
            frame(app);print(js('return {player:window.__attractor?.state()||window.PalmNotesDuo?.state,message:document.querySelector("#message")?.innerText}'),flush=True)
            raise
        frame(app)
        state=js('return window.__attractor?.state()||window.PalmNotesDuo?.state')
        assert (state.get('soundingKey')==12 if mode=='synth' else state.get('track')=='Strange Loop' and state.get('audible')),state
        if mode=='synth':
            result['notes']=js('return window.testNoteHistory')
        assert result['mode']==mode and result['peak']>.001 and result['longestSilenceMs']<=3,result
        print(json.dumps({'browser':actual['browserName'],'browserVersion':actual['browserVersion'],'slug':slug,
                          'version':version,'sha256':digest,'official':official,**result}),flush=True)
    finally:
        try:
            if endpoint:request(endpoint,'DELETE')
        finally:
            process.terminate();process.wait(timeout=10)


if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('browser',choices=('Chrome','Safari'))
    parser.add_argument('slug',choices=('attractor','palmnotes-duo'))
    parser.add_argument('--official',action='store_true')
    parser.add_argument('--source',type=Path,default=Path.cwd())
    args=parser.parse_args()
    verify(args.browser,args.slug,args.official,args.source)
