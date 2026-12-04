const {loopFrame}=require('./vibelive_loop_fixture.cjs');


// The simulator constructs the App realm in a sandboxed srcdoc. Install
// virtual peripheral inputs when its host SDK loads; package bytes stay intact.
async function appPeripheral(context, install) {
  await context.route(/\/vrch_apps_sdk_v1\.js(?:\?|$)/,async route=>{
    const response=await route.fetch();
    if(!response.ok())throw Error('Cannot load the App SDK');
    await route.fulfill({response,body:(await response.text())+'\n;('+install.toString()+')();'});
  });
}

async function midiKeyboard(context){
  await appPeripheral(context,()=>{
    if(!navigator.requestMIDIAccess)Object.defineProperty(navigator,'requestMIDIAccess',{value:async()=>{throw Error('Use the host MIDI port');}});
  });

  await context.addInitScript(()=>{
    if(window!==top)return;
    const input=Object.assign(new EventTarget(),{id:'audio-test',name:'Audio test keyboard',state:'connected',type:'input',
      async open(){return this;},async close(){return this;}});
    const access=Object.assign(new EventTarget(),{inputs:new Map([[input.id,input]]),outputs:new Map()});
    Object.defineProperty(navigator,'requestMIDIAccess',{value:async()=>access});
    window.playTestNote=()=>{
      const deliver=bytes=>input.dispatchEvent(Object.assign(new Event('midimessage'),{data:Uint8Array.from(bytes)}));
      deliver([144,60,96]);setTimeout(()=>deliver([128,60,0]),350);
    };
  });
}
async function macLoop(context){
  // Playground's local JSON peer carries messages. Supply the external Mac's
  // binary VLS1 recording at that incoming port, before the App decodes it.
  await context.addInitScript(base64=>{
    if(window!==top)return;
    const send=MessagePort.prototype.postMessage;
    MessagePort.prototype.postMessage=function(message,...rest){
      if(message?.type==='message' && message.data==='{"audioCheckMacLoop":true}'){
        const data=Uint8Array.from(atob(base64),c=>c.charCodeAt(0)).buffer;
        return send.call(this,{...message,data},[data]);
      }
      return send.call(this,message,...rest);
    };
  },loopFrame(1).toString('base64'));
}
async function deliverLoop({app}){
  await app.evaluate(async()=>{
    const peer=await VrchApp.websocket.open({channel:7,format:'json'});
    let ready=false,decoded=false;
    peer.onMessage(message=>{
      const value=typeof message==='string'?JSON.parse(message):message;
      if(value.src==='app'&&value.type==='hello')ready=true;
      if(value.src==='app'&&value.type==='playing'&&value.id===1)decoded=true;
    });
    for(let i=0;i<35&&!ready;i++){
      await peer.send({src:'mac',type:'hello'});await new Promise(r=>setTimeout(r,250));
    }
    if(!ready)throw Error('App did not connect to the test Mac peer');
    await peer.send({audioCheckMacLoop:true});
    for(let i=0;i<40&&!decoded;i++)await new Promise(r=>setTimeout(r,200));
    if(!decoded)throw Error('App did not begin the supplied Mac loop');
  });
}

async function testCamera(context){
  // This is an audio release check. Supply completed detector results for the
  // synthetic camera: the Linux WebKit worker has no WebGL2 inference context.
  await appPeripheral(context,()=>{
    const send=Worker.prototype.postMessage, tracking=new WeakMap();
    Worker.prototype.postMessage=function(message,...rest){
      if(message?.type==='init'&&['hand','pose'].includes(message.kind)&&message.modelUrl){
        tracking.set(this,message.kind);
        queueMicrotask(()=>this.dispatchEvent(new MessageEvent('message',{data:{type:'ready'}})));
        return;
      }
      if(message?.type==='frame'&&tracking.has(this)){
        const data={type:'result',generation:message.generation,frameId:message.frameId,sourceRevision:message.sourceRevision,
          capturedAtMs:message.timestamp,sourceWidth:message.bitmap.width,sourceHeight:message.bitmap.height,
          durationMs:0,tracks:window.mobileAudioTestTracks||[]};
        message.bitmap.close();
        queueMicrotask(()=>this.dispatchEvent(new MessageEvent('message',{data})));
        return;
      }
      return send.call(this,message,...rest);
    };
  });
  await context.grantPermissions(['camera']);
}
async function gesture({app,hardware},kind){
  // The App maps the supplied landmarks to its own notes and synth controls.
  await app.evaluate(kind=>{
    let tracks;
    if(kind==='pose'){
      const points=Array.from({length:33},()=>[.5,.78,0,1]);
      for(const [i,x,y] of [[11,.38,.53],[12,.62,.53],[13,.27,.61],[14,.7,.53],[15,.25,.76],[16,.76,.4],[23,.4,.27],[24,.6,.27]])points[i]=[x,y,0,1];
      tracks=[{landmarks:points}];
    }else{
      const fingers=[[0,0,0],[-.2,.2,0],[-.4,.4,0],[-.6,.6,0],[-.8,.8,0]];
      for(const x of [-.37,-.12,.12,.37])for(const y of [.45,.7,.95,1.2])fingers.push([x,y,0]);
      const fist=fingers.map((point,i)=>i===0||i===5||i===17?point:[0,.4,0]);
      tracks=['Left','Right'].map((handedness,i)=>({handedness,confidence:1,
        world_landmarks:handedness==='Right'?fingers:fist,
        landmarks:fingers.map(([x,y,z])=>[(i?.7:.3)+x*.2,.45+y*.2,z])}));
    }
    window.mobileAudioTestTracks=tracks;
  },kind);
  await hardware('K1').tap();
}
module.exports={midiKeyboard,macLoop,deliverLoop,testCamera,gesture};
