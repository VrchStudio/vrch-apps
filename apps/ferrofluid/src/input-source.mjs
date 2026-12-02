const holdMs=500;

export function bindInputSource(sdk,{toggle,refresh,notify}){
  const dialog=document.querySelector('#sourceDialog'),list=document.querySelector('#sourceList');
  const status=document.querySelector('#sourceStatus'),retry=document.querySelector('#sourceRetry');
  const back=document.querySelector('#sourceBack'),openButton=document.querySelector('#sourceButton');
  const listen=document.querySelector('#listen');
  let cursor=null,request=0,busy=false,press=null,holdTimer,screenTimer,screenFill,screenHeld=false;
  const routeName=openButton.querySelector('span');
  function route(label){
    routeName.textContent=label||'Choose input';
    openButton.title='Input source: '+routeName.textContent+' · Hold E1 to change';
  }
  async function readRoute(){
    const serial=request;
    try{
      const {devices,selected}=await sdk.audio.devices();
      if(serial===request)route(devices.find(item=>item.id===selected)?.label);
    }catch{/* The picker offers retry when the host cannot list inputs. */}
  }
  const declareHold=ms=>sdk.monitor.hold({E1:ms}).catch(()=>{});

  function message(text){
    status.textContent=text;
    status.hidden=!text;
  }
  function close(){
    if(busy)return;
    ++request;
    dialog.close();
    void declareHold(holdMs);
    openButton.setAttribute('aria-expanded','false');
    refresh();
  }
  function show(){
    if(dialog.open)return;
    list.replaceChildren();
    cursor=null;retry.hidden=true;
    dialog.showModal();
    if(press!=='hold')void declareHold(0);
    openButton.setAttribute('aria-expanded','true');
    refresh();
    void load();
  }
  async function load(){
    if(!dialog.open||busy)return;
    const serial=++request;
    const previous=cursor;
    if(!list.children.length)message('Finding inputs…');
    retry.hidden=true;
    try{
      const {devices,selected}=await sdk.audio.devices();
      if(serial!==request||!dialog.open||busy)return;
      list.replaceChildren();
      route(devices.find(item=>item.id===selected)?.label);
      for(const item of devices){
        const row=document.createElement('button');
        row.type='button';row.textContent=item.label;row.dataset.id=item.id;
        row.disabled=item.available===false;
        row.setAttribute('aria-label',item.label);
        row.setAttribute('aria-pressed',String(item.id===selected));
        row.onfocus=()=>highlight(row);
        row.onclick=()=>void choose(row);
        list.append(row);
      }
      const choices=[...list.querySelectorAll('button:enabled')];
      message(choices.length?'':'No audio inputs available');
      retry.hidden=choices.length>0;
      const initial=choices.find(b=>b.dataset.id===previous)||choices.find(b=>b.dataset.id===selected)||choices[0];
      if(initial){highlight(initial);initial.focus();}else{cursor=null;retry.focus();}
    }catch{
      if(serial!==request||!dialog.open)return;
      list.replaceChildren();message('Could not list audio inputs.');retry.hidden=false;retry.focus();
    }
  }
  async function choose(row){
    if(busy||!dialog.open||row.disabled)return;
    busy=true;++request;
    list.inert=true;back.disabled=true;retry.hidden=true;
    message('Switching input…');
    try{
      await sdk.audio.selectInput(row.dataset.id);
    }catch{
      busy=false;list.inert=false;back.disabled=false;
      await load();
      if(dialog.open){message('Input unavailable. Choose another or retry.');retry.hidden=false;}
      return;
    }
    busy=false;list.inert=false;back.disabled=false;
    route(row.textContent);close();
    notify(document.querySelector('#listen').dataset.live==='true'?'Listening · '+row.textContent:row.textContent+' selected · E1 to listen');
  }
  function highlight(row){
    cursor=row.dataset.id;
    for(const button of list.children)button.toggleAttribute('data-cursor',button===row);
  }
  function move(delta){
    const choices=[...list.querySelectorAll('button:enabled')];
    if(busy||!choices.length||!delta)return;
    const index=choices.findIndex(row=>row.dataset.id===cursor);
    const row=choices[Math.max(0,Math.min(choices.length-1,index+delta))];
    highlight(row);row.focus();
  }
  function stopScreenFill(){
    clearTimeout(screenTimer);
    if(screenFill==null)return;
    clearInterval(screenFill);screenFill=null;
    void sdk.monitor.set({E1:{holdProgress:0}}).catch(()=>{});
  }
  function cancelPress(){
    clearTimeout(holdTimer);press=null;
    if(dialog.open)void declareHold(0);
    stopScreenFill();
  }
  function hardware(e){
    if(e.control!=='E1'){
      if(!dialog.open)return false;
      if(e.control==='K4'&&e.type==='down')close();
      return e.type!=='up'&&e.type!=='cancel';
    }
    if(e.type==='rotate'){
      if(!dialog.open)return false;
      move(e.delta);return true;
    }
    if(e.type==='down'&&press===null){
      press=dialog.open?'select':'tap';
      if(press==='tap')holdTimer=setTimeout(()=>{
        if(press==='tap'&&!dialog.open){press='hold';show();}
      },holdMs);
    }else if(e.type==='up'){
      const action=press;
      clearTimeout(holdTimer);press=null;
      if(action==='hold'&&dialog.open)void declareHold(0);
      if(action==='tap'&&!dialog.open)toggle();
      if(action==='select'&&dialog.open&&!busy){
        const row=list.querySelector('button[data-cursor]:enabled');
        if(row)void choose(row);else if(!retry.hidden)void load();
      }
    }else if(e.type==='cancel')cancelPress();
    return true;
  }
  openButton.onclick=show;back.onclick=close;retry.onclick=()=>void load();
  dialog.addEventListener('cancel',e=>{e.preventDefault();close();});
  dialog.addEventListener('keydown',e=>{
    if(['ArrowDown','ArrowUp'].includes(e.key)){e.preventDefault();move(e.key==='ArrowDown'?1:-1);}
  });
  listen.addEventListener('pointerdown',e=>{
    if(e.button!==0||!e.isPrimary)return;
    screenHeld=false;stopScreenFill();
    const since=performance.now();
    // Touchscreen holds use the same host monitor cell as physical encoder presses.
    screenFill=setInterval(()=>void sdk.monitor.set({E1:{holdProgress:Math.min(1,(performance.now()-since)/holdMs)}}).catch(()=>{}),45);
    screenTimer=setTimeout(()=>{screenHeld=true;stopScreenFill();show();},holdMs);
  });
  for(const name of ['pointerup','pointerleave','pointercancel'])listen.addEventListener(name,stopScreenFill);
  listen.oncontextmenu=e=>e.preventDefault();
  listen.onclick=e=>{if(!dialog.open&&(!screenHeld||e.detail===0))toggle();screenHeld=false;};
  sdk.audio.onAvailable(()=>{if(busy)return;if(dialog.open)void load();else void readRoute();});
  void readRoute();
  addEventListener('blur',cancelPress);
  addEventListener('pagehide',()=>{++request;cancelPress();},{once:true});
  void declareHold(holdMs);
  return {hardware,open:()=>dialog.open};
}
