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
PROBE = Path(__file__).with_name('desktop_graph_meter.js').read_text()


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


def verify(browser,slug):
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
        for attempt in range(3):
            try:
                session = request(base+'/session','POST',{'capabilities':{'alwaysMatch':caps}})
                break
            except RuntimeError as exc:
                if 'session not created' not in str(exc) or attempt==2:raise
                time.sleep(2)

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
        goto(ORIGIN+'/playground?view=2d&app=ferrofluid')
        js(PROBE)
        def loaded():
            allow()
            state=js('return window.vrchSimulator?.state()?.official')
            if state and state.get('slug')==slug and js('const s=vrchSimulator.state().shell;return !!s?.active && !s.candidate'):
                return visible('#previewMount iframe:not([inert])')
        # Some instruments open their graph during initialization. Attach the
        # passive meter before the catalog launcher delivers the SDK to the frame.
        js("""const probe=arguments[0],post=MessagePort.prototype.postMessage;
        MessagePort.prototype.postMessage=function(message,...args){
          if(message?.sdk?.audioWorkletBlob && typeof message.sdk.mainText==='string'){
            message={...message,sdk:{...message.sdk,mainText:probe+'\n'+message.sdk.mainText}};
          }
          return post.call(this,message,...args);
        };""".replace("'\n'","'\\n'"),Path(__file__).with_name('desktop_graph_frame_meter.js').read_text())
        until(lambda:js('return window.vrchSimulator?.state()?.official?.slug==="ferrofluid"'),'initial catalog')
        card=until(lambda:visible('.playground-card[data-slug="'+slug+'"]'),'catalog card')
        js('arguments[0].click()',card)
        app=until(loaded,'active catalog App')
        meta=js('return vrchSimulator.state().official')
        def observe_app():
            frame()
            current=loaded()
            if not current:return False
            try:
                frame(current)
                if not js('return !!window.VrchApp && document.readyState!=="loading"'):return False
                js("const script=document.createElement('script');script.textContent=arguments[0];document.head.append(script);script.remove();",Path(__file__).with_name('desktop_graph_frame_meter.js').read_text())
                return current
            except RuntimeError as exc:
                if any(reason in str(exc) for reason in ('no such window','stale element','no such frame')):return False
                raise
            finally:frame()
        app=until(observe_app,'initialized App frame')
        allow()
        close=visible('#makeClose')
        if close:click(close)
        click(visible('h1.app-title'))
        if slug=='visuals-player':
            frame(app)
            mute=until(lambda:visible('#mute'),'music control')
            def play_music():
                state=js('return window.__visualsPlayer?.state()?.music')
                if state and state.get('audible') and not state.get('muted'):return True
                if js("return document.querySelector('#mute')?.getAttribute('aria-label')!=='Mute'"):
                    js("document.querySelector('#mute').click()")
                time.sleep(.6)
                return False
            until(play_music,'unmuted catalog music',15)
            frame()
        else: click_key()
        def reading():
            allow()
            frame(app)
            try:
                button=visible('[aria-label="Tap to start sound"],#gate-btn,#audio-gate')
                if button:click(button)
                graph=js('return window.graphReadings||[]')
                if js("return window.graphContext?.state==='suspended'"):
                    # Unlock the App's prewarmed context with a real frame gesture.
                    click(visible('body'))
            finally:frame()
            sessions=js('return window.audioCheckSessions')+graph
            active=[r for r in sessions if r.get('frames')]
            if len(active)>1:raise RuntimeError('Interrupted '+str(active))
            return active[0] if active and active[0].get('done') else None
        try:
            result=until(reading,'12 seconds of audible output',50)
        except Exception:
            print(js('return [window.audioCheckSessions,document.querySelector("#modal:not([hidden])")?.innerText]'),flush=True)
            frame(app)
            print(js('return [document.body.innerText.slice(0,700),window.graphReadings,window.graphContext?.state,window.graphContext?.currentTime,document.querySelector("#chipPlay")?.textContent]'),flush=True)
            raise
        print(json.dumps({'browser':actual['browserName'],'browserVersion':actual['browserVersion'],'slug':slug,
                          'origin':ORIGIN,'version':meta['version'],'digest':meta['packageDigest'],**result}),flush=True)
        assert result['peak']>.001 and result['lastSound']>=result['frames']-3*result['rate'] and result['missing']==0,result
    finally:
        try:
            if endpoint:request(endpoint,'DELETE')
        finally:
            process.terminate();process.wait(timeout=10)


if __name__=='__main__':
    if sys.argv[1] not in ('https://vrch.ai','https://dev-3090.vrch.ai'):raise ValueError('Unknown Playground')
    ORIGIN=sys.argv[1]
    verify('Safari',sys.argv[2])
