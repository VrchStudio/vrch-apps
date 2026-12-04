import {Chamber,artworkNames,prepareArtwork,viewport} from './render.mjs';

async function inlineChamber(canvas,output){
  const images=await Promise.all(artworkNames.map(path=>new Promise((resolve,reject)=>{
    const image=new Image();image.crossOrigin='anonymous';
    image.onload=()=>resolve(image);image.onerror=()=>reject(Error('Missing image '+path));
    image.src=path;
  })));
  prepareArtwork(images);
  return new Chamber(canvas,output);
}

export async function openChamber(canvas,output,hostClock){
  if(!hostClock||typeof Worker==='undefined'||typeof OffscreenCanvas==='undefined'
      ||!OffscreenCanvas.prototype.transferToImageBitmap)return inlineChamber(canvas,output);
  let worker;
  try{
    const artwork=await Promise.all(artworkNames.map(async path=>{
      const response=await fetch(path);
      if(!response.ok)throw Error('Missing image '+path);
      return response.blob();
    }));
    worker=new Worker('chamber-worker.mjs',{type:'module'});
    await new Promise((resolve,reject)=>{
      worker.onerror=reject;
      worker.onmessage=({data})=>data.ready?resolve():reject(Error(data.error));
      worker.postMessage({artwork,output});
    });
  }catch{worker?.terminate();return inlineChamber(canvas,output);}

  const ctx=canvas.getContext('2d',{alpha:false});
  let busy=false,pending=null,lastPose=null,inline=null,closed=false;
  // One image in flight. Coalesce intermediate poses so a slow paint never
  // delays the next audio acknowledgement or draws an old beat afterwards.
  function paint(){
    busy=true;worker.postMessage({pose:pending,size:viewport(canvas)});pending=null;
  }
  async function useInline(){
    if(!worker||closed)return;
    worker.terminate();worker=null;
    inline=await inlineChamber(canvas,output);
    if(!closed&&lastPose)inline.draw(lastPose);
  }
  worker.onerror=useInline;
  worker.onmessage=({data})=>{
    if(data.error){void useInline();return;}
    const image=data.bitmap;
    if(!closed){
      if(canvas.width!==image.width||canvas.height!==image.height){
        canvas.width=image.width;canvas.height=image.height;
      }
      ctx.drawImage(image,0,0);
    }
    image.close();busy=false;
    if(pending&&!closed&&worker)paint();
  };
  return {
    draw(pose){
      lastPose=pose;
      if(inline){inline.draw(pose);return;}
      pending=pose;if(!busy&&worker)paint();
    },
    close(){closed=true;worker?.terminate();}
  };
}
