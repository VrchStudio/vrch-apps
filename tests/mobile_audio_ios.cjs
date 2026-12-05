// SafariDriver controls Mobile Safari in Apple's iPhone Simulator. Use the
// same Playground resources, speaker meter and App scenarios as the local run.
const http=require('node:http');
const fs=require('node:fs');
const {Readable}=require('node:stream');
const {pipeline}=require('node:stream/promises');
const execFile=require('node:util').promisify(require('node:child_process').execFile);
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const driver='http://127.0.0.1:4444/session';
const elementId='element-6066-11e4-a52e-4f735466cecf';
let previousSession;

async function request(url,method,body){
  const res=await fetch(url,{method,headers:{'content-type':'application/json'},
    body:body===undefined?undefined:JSON.stringify(body),signal:AbortSignal.timeout(60000)});
  const payload=await res.text();
  const value=payload?JSON.parse(payload).value:null;
  if(!res.ok||value?.error)throw Object.assign(Error(value?.message||'SafariDriver HTTP '+res.status+' '+payload.slice(0,250)),{code:value?.error});
  return value;
}

// Only an individual App's synthetic inputs and two instrumented scripts vary.
// Loopback keeps the App package and test instruments on the runner.
async function playgroundMirror(upstream,packagePath){
  const scripts=[],routes=[];
  const context={
    addInitScript(fn,arg){scripts.push('('+fn.toString()+')('+ (arg===undefined?'':JSON.stringify(arg)) +');');},
    route(pattern,handle){routes.push({pattern,handle});},
    async unrouteAll(){},
    async grantPermissions(permissions){
      context.addInitScript(types=>{
        if(window!==top)return;
        const md=navigator.mediaDevices;
        const original=md.getUserMedia.bind(md),list=md.enumerateDevices.bind(md);
        const makeAudio=()=>{
          const ac=new AudioContext({sampleRate:48000}),out=ac.createMediaStreamDestination();
          const tone=ac.createOscillator(),gain=ac.createGain();tone.frequency.value=220;gain.gain.value=.23;
          tone.connect(gain).connect(out);tone.start();void ac.resume();
          return out.stream;
        };
        let audio;
        if(types.includes('microphone'))addEventListener('touchend',()=>{audio=makeAudio();},{once:true,capture:true});
        Object.defineProperty(md,'getUserMedia',{configurable:true,value:async constraints=>{
          if(constraints.audio&&types.includes('microphone'))return (audio||=makeAudio()).clone();
          if(constraints.video&&types.includes('camera')){
            const canvas=document.createElement('canvas');canvas.width=320;canvas.height=240;
            const ctx=canvas.getContext('2d');let phase=0;
            const timer=setInterval(()=>{ctx.fillStyle=++phase%2?'#888':'#777';ctx.fillRect(0,0,320,240);},66);
            const stream=canvas.captureStream(15);
            addEventListener('pagehide',()=>clearInterval(timer),{once:true});return stream;
          }
          return original(constraints);
        }});
        if(types.includes('camera'))Object.defineProperty(md,'enumerateDevices',{configurable:true,value:async()=>[
          ...await list(),{deviceId:'audio-check-camera',kind:'videoinput',label:'Audio test camera',groupId:'audio-check'}]});
      },permissions);
    }
  };
  const server=http.createServer(async(req,res)=>{
    try{
      if(req.method!=='GET'&&req.method!=='HEAD'){res.writeHead(405).end();return;}
      const path=new URL(req.url,'http://localhost');
      if(path.pathname==='/__audio/setup.js'){res.setHeader('content-type','text/javascript');res.end(scripts.join('\n'));return;}
      if(path.pathname==='/__audio/candidate'&&packagePath){await pipeline(fs.createReadStream(packagePath),res);return;}
      if (process.env.LISTEN_GALLERY && (path.pathname.startsWith('/playground/github/') || path.pathname.startsWith('/playground/packages/'))) {
        const f=require('node:path').resolve(process.env.LISTEN_GALLERY,'.'+decodeURIComponent(path.pathname).slice('/playground'.length));
        if(f.startsWith(process.env.LISTEN_GALLERY+'/') && fs.existsSync(f) && fs.statSync(f).isFile()) {
          res.setHeader('content-type',f.endsWith('.json')?'application/json':'application/octet-stream');
          res.setHeader('X-Vrch-Playground-Route','1');res.setHeader('access-control-allow-origin','*');res.end(fs.readFileSync(f));return;
        }
      }
      const target=new URL(upstream);target.pathname=path.pathname;target.search=path.search;
      const response=await fetch(target,{method:req.method,signal:AbortSignal.timeout(50000)});
      res.statusCode=response.status;
      for(const name of ['content-type','access-control-allow-origin','cross-origin-resource-policy','content-security-policy']){
        const value=response.headers.get(name);if(value)res.setHeader(name,value);
      }
      res.setHeader('cache-control','no-store');
      const route=routes.find(r=>r.pattern.test(path.pathname+path.search));
      if(route){
        await route.handle({fetch:async()=>({ok:()=>response.ok,status:()=>response.status,text:()=>response.text()}),
          fulfill:async({body})=>res.end(body)});return;
      }
      if(response.headers.get('content-type')?.includes('text/html')&&path.pathname==='/playground'){
        res.end((await response.text()).replace(/<head[^>]*>/i,'$&<script src="/__audio/setup.js"></script>'));return;
      }
      if(response.body)await pipeline(Readable.fromWeb(response.body),res);else res.end();
    }catch(error){if(!res.headersSent)res.writeHead(502);res.end();if(!res.destroyed)console.error(error.message);}
  });
  await new Promise((resolve,reject)=>server.once('error',reject).listen(0,'127.0.0.1',resolve));
  context.playgroundURL='http://127.0.0.1:'+server.address().port+'/playground';
  return {context,close(){server.closeAllConnections();server.close();}};
}

async function launchIOS(playground,packagePath){
  const capabilities={alwaysMatch:{browserName:'Safari',platformName:'iOS','safari:useSimulator':true,
    'safari:deviceUDID':process.env.IOS_SIMULATOR_UDID,pageLoadStrategy:'eager'}};
  const connect=()=>request(driver,'POST',{capabilities});
  let session;
  try{
    try{session=await connect();}catch(error){
      if(!previousSession||!error.message.includes('already paired'))throw error;
      // A wedged previous App can outlive DELETE. Recover this job's own
      // simulator before moving on to the next independent App.
      await request(driver+'/'+previousSession,'DELETE').catch(()=>{});
      const device=process.env.IOS_SIMULATOR_UDID;
      await execFile('xcrun',['simctl','terminate',device,'com.apple.mobilesafari']).catch(()=>{});
      await execFile('xcrun',['simctl','launch',device,'com.apple.mobilesafari']);
      session=await connect();
    }
  }catch(error){throw Object.assign(error,{audioEnvironment:true});}
  const {sessionId,capabilities:actual}=session;previousSession=sessionId;
  const endpoint=driver+'/'+sessionId;
  const command=(path,body)=>request(endpoint+path,'POST',body);
  if(actual.platformName.toLowerCase()!=='ios'||!actual['safari:useSimulator']){
    await request(endpoint,'DELETE');throw Error('Expected iOS Simulator, got '+JSON.stringify(actual));
  }
  console.log('Mobile Safari '+actual.browserVersion+' · '+actual['safari:deviceName']+' · iOS '+actual['safari:platformVersion']);
  const mirror=await playgroundMirror(playground,packagePath);
  const context=mirror.context;
  let lastFrame,queue=Promise.resolve(),disposed=false,closing;
  const sync=(script,args=[])=>command('/execute/sync',{script,args});
  async function selectFrame(frame){
    await until(async()=>{
      try{
        await command('/frame',{id:null});lastFrame='page';
        if(frame==='app'){
          const id=await sync('return document.querySelector("#previewMount iframe")');
          if(!id)return false;
          await command('/frame',{id});lastFrame='app';
        }
        return true;
      }catch(error){
        lastFrame=undefined;
        if(['no such frame','stale element reference'].includes(error.code))return false;
        throw error;
      }
    });
  }
  function inFrame(frame,action,readOnly=false){
    const task=queue.then(async()=>{
      if(disposed)throw Error('Safari session closed');
      if(lastFrame!==frame)await selectFrame(frame);
      try{return await action();}catch(error){
        if(error.code!=='no such frame')throw error;
        lastFrame=undefined;
        if(!readOnly)throw error;
        await selectFrame(frame);
        return action();
      }
    });queue=task.catch(()=>{});return task;
  }
  async function until(action,ms=7000){
    const end=Date.now()+ms;
    do{const value=await action();if(value)return value;await sleep(150);}while(Date.now()<end);
    throw Error('Timed out waiting for Mobile Safari control');
  }
  const controlScript=`const [css,pattern,flags]=arguments;
    const regex=pattern?new RegExp(pattern,flags):null;
    return [...document.querySelectorAll(css)].find(e=>{
      const r=e.getBoundingClientRect();return r.width>0&&r.height>0&&getComputedStyle(e).visibility!=="hidden"&&
        (!regex||regex.test(e.getAttribute("aria-label")||e.textContent.trim()));
    })||null;`;
  const touch=(actions)=>command('/actions',{actions:[{type:'pointer',id:'finger',parameters:{pointerType:'mouse'},actions}]});
  function locator(frame,selector,pattern){
    const css=selector.replaceAll(':visible','');
    const find=()=>sync(controlScript,[css,pattern?.source||'',pattern?.flags||'']);
    const tryElement=action=>inFrame(frame,async()=>{
      const element=await find();if(!element||!await sync('return !arguments[0].disabled && !arguments[0].closest("[inert]")',[element]))return false;
      await action(element);return true;
    }).catch(error=>{
      if(['no such frame','stale element reference','element click intercepted','element not interactable'].includes(error.code))return false;
      throw error;
    });
    const withElement=action=>until(()=>tryElement(action));
    // SafariDriver's element click in a scaled iframe can land outside the
    // control. Resolve the target against the visible top-level viewport.
    async function pointer(el,delay=0,hold=false){
      const pos=await sync(`const e=arguments[0];e.scrollIntoView({block:"nearest",inline:"nearest"});const r=e.getBoundingClientRect();
        return {x:r.x+r.width/2,y:r.y+r.height/2,w:innerWidth,h:innerHeight};`,[el]);
      if(frame==='app'){
        await command('/frame',{id:null});lastFrame='page';
        const r=await sync('const f=document.querySelector("#previewMount iframe");let r=f.getBoundingClientRect();if(r.bottom<=0||r.top>=innerHeight){f.scrollIntoView({block:"center"});r=f.getBoundingClientRect();}return {x:r.x,y:r.y,w:r.width,h:r.height}');
        pos.x=r.x+pos.x*r.w/pos.w;pos.y=r.y+pos.y*r.h/pos.h;
      }
      const actions=[{type:'pointerMove',duration:0,origin:'viewport',x:Math.round(pos.x),y:Math.round(pos.y)},
        {type:'pointerDown',button:0}];
      if(!hold)actions.push({type:'pause',duration:delay||60},{type:'pointerUp',button:0});
      await touch(actions);
    }
    // Mobile Safari's automation tap sometimes emits only pointer events.
    // Activate semantic buttons inside a trusted input event so the browser's
    // normal user-gesture and media permission checks both still apply.
    async function activate(el){
      await sync(`const button=arguments[0];button.focus({preventScroll:true});
        window.audioCheckActivation=0;
        const key=event=>{
          if(!event.isTrusted||event.key!=='Enter')return;
          event.preventDefault();event.stopImmediatePropagation();
          window.removeEventListener('keydown',key,true);
          window.audioCheckActivation=1;button.click();
        };window.audioCheckPendingKey=key;window.addEventListener('keydown',key,true);
        setTimeout(()=>window.removeEventListener('keydown',key,true),3000);`,[el]);
      await command('/actions',{actions:[{type:'key',id:'activation',actions:[
        {type:'keyDown',value:'\uE007'},{type:'keyUp',value:'\uE007'}]}]});
      // A grant can remove the button as soon as the trusted input resumes
      // audio. Let the speaker measurement decide; a missed key can use touch.
      if(!await sync('return window.audioCheckActivation')&&await sync('return arguments[0].isConnected',[el])){
        await sync('window.removeEventListener("keydown",window.audioCheckPendingKey,true)');
        await pointer(el);
      }
    }
    // SafariDriver can supply a trusted press on the speaker but omit its click.
    // Activate that same button during the press. Suppress a subsequent native click
    // to avoid toggling twice when Safari does send it.
    async function pressMediaButton(el){
      await sync(`const button=arguments[0];
        function activate(event){
          if(!event.isTrusted||!button.contains(event.target))return;
          button.removeEventListener('pointerdown',activate,true);
          function suppress(click){
            if(click.isTrusted){click.preventDefault();click.stopImmediatePropagation();}
          }
          button.addEventListener('click',suppress,true);
          setTimeout(()=>button.removeEventListener('click',suppress,true),500);
          button.click();
        }
        button.addEventListener('pointerdown',activate,true);
        setTimeout(()=>button.removeEventListener('pointerdown',activate,true),2000);`,[el]);
      await pointer(el);
    }
    const click=options=>withElement(async el=>{
      const button=await sync('return arguments[0].matches("button,[role=button]")',[el]);
      if(!options?.delay&&button&&frame==='app'){
        // Select the actual App control even in a scaled iframe. Media consent
        // still uses Safari's trusted input, separately from App transport.
        await sync('arguments[0].click()',[el]);
      }else if(!options?.delay&&button)await activate(el);
      else await pointer(el,options?.delay);
    });
    const control={first:()=>control,filter:({hasText})=>locator(frame,css,hasText),tap:click,click,tapWithGesture:()=>withElement(pressMediaButton),tapIfVisible:()=>tryElement(frame==='app'&&pattern?.test('Tap to start sound')?el=>pointer(el):activate),
      isVisible:()=>inFrame(frame,async()=>!!await find(),true),waitFor:()=>withElement(async()=>{}),
      getAttribute:name=>inFrame(frame,async()=>{const el=await find();return el?sync('return arguments[0].getAttribute(arguments[1])',[el,name]):null;}),
      innerText:()=>inFrame(frame,()=>sync('return document.body?.innerText||""')),
      allTextContents:()=>inFrame(frame,async()=>{const el=await find();return el?[await sync('return arguments[0].innerText',[el])]:[];}),
      hold:()=>withElement(el=>pointer(el,0,true)),
    };return control;
  }
  function view(frame){
    return {locator:s=>locator(frame,s),getByRole:(role,{name})=>locator(frame,role==='button'?'button,[role="button"]':role,
      typeof name==='string'?new RegExp('^'+name+'$'):name),
      evaluate:(fn,arg)=>inFrame(frame,()=>command('/execute/async',{script:
        'const done=arguments[arguments.length-1];Promise.resolve().then(()=>('+fn.toString()+
        ')(arguments[0])).then(v=>done({value:v??null}),e=>done({failure:String(e)}));',args:[arg??null]})).then(result=>{
          if(result.failure)throw Error(result.failure);return result.value;
        })
    };
  }
  const page=view('page');context.appFrame=view('app');
  page.goto=async url=>{await command('/url',{url});lastFrame=undefined;};
  page.waitForTimeout=sleep;
  page.waitForFunction=(fn,arg,options)=>until(()=>page.evaluate(fn,arg).then(Boolean),options.timeout);
  // The host primes a spare AudioContext on trusted keydown or pointerup.
  // Mobile Safari automation can deliver only pointerdown for a neutral tap.
  context.unlockHost=()=>inFrame('page',async()=>{
    await sync('document.getElementById("stage").focus({preventScroll:true})');
    await command('/actions',{actions:[{type:'key',id:'activation',actions:[
      {type:'keyDown',value:'\uE007'},{type:'keyUp',value:'\uE007'}]}]});
  });
  context.hardware=name=>locator('page','[data-input="'+name+'"]');
  context.newPage=async()=>page;
  context.audioRuntime={platform:'iOS Simulator',device:actual['safari:deviceName'],
    osVersion:actual['safari:platformVersion'],browser:'Mobile Safari',browserVersion:actual.browserVersion};
  return {newContext:async()=>context,close(){
    if(!closing){
      disposed=true;mirror.close();
      closing=request(endpoint,'DELETE').catch(e=>{if(e.code!=='invalid session id')throw Object.assign(e,{audioEnvironment:true});});
    }
    return closing;
  }};
}
module.exports={launchIOS};
