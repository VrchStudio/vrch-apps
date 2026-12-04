import {Chamber,prepareArtwork} from './render.mjs';
let chamber;
self.onmessage=async({data})=>{
  try{
    if(data.artwork){
      const images=await Promise.all(data.artwork.map(blob=>createImageBitmap(blob)));
      prepareArtwork(images);
      chamber=new Chamber(new OffscreenCanvas(1,1),data.output);
      self.postMessage({ready:true});return;
    }
    chamber.draw(data.pose,data.size);
    const bitmap=chamber.canvas.transferToImageBitmap();
    self.postMessage({bitmap},[bitmap]);
  }catch(error){self.postMessage({error:String(error)});}
};
