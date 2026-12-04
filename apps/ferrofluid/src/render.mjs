import {makeCanvas,prepareMaterial,Reservoir} from './reservoir.mjs';
const TAU=2*Math.PI;
let gravityPlate,freePlate;
export const artworkNames=['assets/cell.webp','assets/cell-free.webp','assets/studio-film.webp','assets/iron-grain.webp'];
export function prepareArtwork(images){
  [gravityPlate,freePlate]=images;
  prepareMaterial(images[2],images[3]);
}
export function viewport(canvas){
  const dpr=Math.min(devicePixelRatio||1,1.5,1920/Math.max(1,canvas.clientWidth,canvas.clientHeight));
  return [Math.max(2,Math.round(canvas.clientWidth*dpr)),Math.max(2,Math.round(canvas.clientHeight*dpr))];
}
function plate(ctx,w,h,x,y,r,space){
  const bed=ctx.createLinearGradient(0,0,w,h);bed.addColorStop(0,'#202326');bed.addColorStop(.6,'#191c1e');bed.addColorStop(1,'#17191a');ctx.fillStyle=bed;ctx.fillRect(0,0,w,h);
  const span=r*1.21,img=space?freePlate:gravityPlate;
  ctx.drawImage(img,x-span,y-span,span*2,span*2);
  if(x>span){ctx.drawImage(img,0,0,2,img.height,0,y-span,x-span,span*2);ctx.drawImage(img,img.width-2,0,2,img.height,x+span,y-span,w-x-span,span*2);}

}

export class Chamber {
  constructor(canvas, output=false) {
    this.canvas=canvas;this.output=output;
    this.ctx=canvas.getContext('2d',{alpha:false});
    this.background=makeCanvas();this.freeBackground=makeCanvas();this.glass=makeCanvas();
    this.wet=makeCanvas();this.wet.width=this.wet.height=256;
    this.wetCtx=this.wet.getContext('2d');this.previousLife=-1;
  }
  meniscus(wet,pose,delta){
    const fluid=this.surface,n=fluid.n,alpha=fluid.image.data,r=126,mid=n*.5;
    wet.save();wet.translate(128,128);wet.rotate(pose.angle);
    // Transfer a small amount of iron where the visible film nears the inner
    // glass. A raised shoulder leaves an oily footprint that drains in place.
    wet.lineCap='round';
    for(let x=-.87;x<.87;x+=.021){
      const edge=Math.sqrt(.953*.953-x*x),ix=Math.round(mid+x*(mid-1));
      let gap=.21;
      for(let d=0;d<.20;d+=.012){
        const iy=Math.round(mid+(edge-d)*(mid-1));
        if(iy>=0&&iy<n&&alpha[4*(iy*n+ix)+3]>146){gap=d;break;}
      }
      const contact=Math.max(0,1-gap/.20)*(1-(pose.release||0))*(pose.slope??1);
      if(contact<.03)continue;
      const next=x+.024,other=Math.sqrt(.953*.953-next*next);
      wet.globalAlpha=1-Math.exp(-delta*5.4*contact);
      wet.strokeStyle='#392f25';wet.lineWidth=(1.2+3.9*contact)*(.95+.11*Math.sin(19.4*x)+.08*Math.sin(11.6*x));
      wet.beginPath();wet.moveTo(x*r,edge*r);wet.lineTo(next*r,other*r);wet.stroke();
    }
    wet.restore();
  }
  contactFilm(ctx,pose,r,contactScale){
    const strength=(1-(pose.release||0))*(pose.slope??1)*contactScale;
    if(strength<.03)return;
    const {n,image}=this.surface,mid=n*.5,unit=mid-1,data=image.data;
    ctx.save();ctx.rotate(pose.angle);ctx.lineCap='round';
    // Only the wetted part of the glass shows this shallow concave film.
    // Its outside lip protrudes beyond the black reservoir, with a small
    // reflected window on the light-facing side of the arc.
    const contact=this.wettingLip??=new Float32Array(51);
    contact.fill(0);
    for(let j=0;j<contact.length;j++){
      const a=.39+j*.047,dx=Math.cos(a),dy=Math.sin(a);
      for(let radial=.961;radial>.839;radial-=.010){
        const x=Math.round(mid+unit*radial*dx),y=Math.round(mid+unit*radial*dy);
        if(data[4*(y*n+x)+3]>152){
          contact[j]=radial+.013+.017*Math.min(1,(radial-.839)/.083);
          break;
        }
      }
    }
    for(let pass=0;pass<2;pass++)for(let j=1;j<contact.length-1;j++)
      if(contact[j]&&contact[j-1]&&contact[j+1])contact[j]=.5*contact[j]+.25*(contact[j-1]+contact[j+1]);
    function trace(offset){
      ctx.beginPath();let open=false;
      for(let j=0;j<contact.length;j++){
        if(!contact[j]){open=false;continue;}
        const a=.39+j*.047,rad=r*(contact[j]+offset),x=rad*Math.cos(a),y=rad*Math.sin(a);
        if(open)ctx.lineTo(x,y);else ctx.moveTo(x,y);
        open=true;
      }
      ctx.stroke();
    }
    ctx.lineJoin='round';ctx.globalAlpha=.41*strength;ctx.strokeStyle='#453e34';ctx.lineWidth=r*.018;trace(-.009);
    ctx.globalAlpha=.26*strength;ctx.strokeStyle='#beaa8f';ctx.lineWidth=Math.max(.62,r*.0048);trace(0);
    ctx.restore();
  }
  draw(pose,size=viewport(this.canvas)) {
    const canvas=this.canvas,ctx=this.ctx,[w,h]=size;
    // The photographed outer rim extends to 1.11 times the fluid radius.
    // Frame the whole cell on the output, including the ring above the fluid.
    const r=this.output ? .47*Math.min(w,h)/1.11 : Math.min(w*.446,h*.462);
    const x=w*.5,y=h*(this.output ? .5 : .484);
    const resized=!this.surface||canvas.width!==w||canvas.height!==h;
    if(resized){
      canvas.width=this.background.width=this.freeBackground.width=w;canvas.height=this.background.height=this.freeBackground.height=h;
      this.surface=new Reservoir(Math.max(160,Math.min(820,Math.round(r*2.04))));
      plate(this.background.getContext('2d'),w,h,x,y,r,false);
      plate(this.freeBackground.getContext('2d'),w,h,x,y,r,true);
      this.glass.width=w;this.glass.height=h;
      const front=this.glass.getContext('2d');front.save();front.translate(x,y);front.scale(r,r);
      const light=front.createLinearGradient(-.82,-.49,-.13,-.87);
      light.addColorStop(0,'rgba(247,249,249,0)');light.addColorStop(.34,'rgba(247,249,249,.12)');
      light.addColorStop(.69,'rgba(247,249,249,.065)');light.addColorStop(1,'rgba(247,249,249,0)');
      front.fillStyle=light;front.beginPath();front.moveTo(-.84,-.44);
      front.bezierCurveTo(-.76,-.68,-.53,-.85,-.18,-.919);
      front.bezierCurveTo(-.44,-.825,-.71,-.64,-.84,-.44);front.fill();front.restore();
    }
    const now=performance.now();
    if(pose.life<this.previousLife&&this.lastVisible){
      this.gather={...this.lastVisible,at:now,space:pose.space};
      this.wetCtx.clearRect(0,0,256,256);
    }
    this.surface.draw(pose);
    const mid=this.surface.n/2,unit=mid-1,centre=this.surface.bodyCentre||[mid,mid];
    const cs=Math.cos(pose.angle),sn=Math.sin(pose.angle),localX=(centre[0]-mid)/unit,localY=(centre[1]-mid)/unit;
    const cx=cs*localX-sn*localY,cy=sn*localX+cs*localY,area=this.surface.visibleArea||1;
    let offsetX=0,offsetY=0,gatherScale=1;
    if(this.gather){
      const saved=this.gather,age=(now-saved.at)/1000;
      if(age>=1.34||pose.space!==saved.space)this.gather=null;
      else{
        // Carry the measured wet footprint through the return. A parcel
        // compressed against the glass rounds off as it slides back. The
        // surface transport and the rounding of the lip have separate times.
        const t=Math.min(1,age/.59),travel=t*t*(3-2*t);
        const release=Math.max(0,Math.min(1,(age-.65)/.32));
        // A shake during gather carries the physical centre immediately.
        // The previous silhouette can finish settling around that centre.
        let slideX=0,slideY=0;
        if(pose.points?.length){
          for(const point of pose.points){slideX+=point[0];slideY+=point[1];}
          slideX/=pose.points.length;slideY/=pose.points.length;
        }
        const easeHome=Math.min(1,Math.max(0,(age-.79)/.55));
        const wake=easeHome*easeHome*(3-2*easeHome),floor=.56*(pose.slope??1);
        const destX=pose.space?(cx-slideX)*release:(-sn*floor)*(1-wake)+cx*wake;
        const destY=pose.space?(cy-slideY)*release:(cs*floor)*(1-wake)+cy*wake;
        const settle=Math.min(1,Math.max(0,(age-.62)/.72));
        const ratio=Math.max(.57,Math.min(1.58,Math.sqrt(saved.area/area)));
        gatherScale=ratio+(1-ratio)*settle*settle*(3-2*settle);
        offsetX=slideX+saved.x+(destX-saved.x)*travel-cx*gatherScale;
        offsetY=slideY+saved.y+(destY-saved.y)*travel-cy*gatherScale;
      }
    }
    this.lastVisible={x:cx*gatherScale+offsetX,y:cy*gatherScale+offsetY,area:area*gatherScale*gatherScale};
    const release=pose.release??Number(pose.space);
    // A reset moves the visible matter relative to its simulation footprint.
    // Transfer iron to the rim only when those two footprints coincide.
    const settleContact=Math.max(0,1-9*(Math.hypot(offsetX,offsetY)+Math.abs(1-gatherScale)));
    if(release<.999)ctx.drawImage(this.background,0,0);
    if(release>.001){ctx.globalAlpha=release>.999?1:release;ctx.drawImage(this.freeBackground,0,0);ctx.globalAlpha=1;}
    ctx.save();ctx.translate(x,y);ctx.beginPath();ctx.arc(0,0,r*.992,0,TAU);ctx.clip();
    // A withdrawing mass leaves a thin wetting film on the glass. Transfer only
    // during the elapsed simulation time, so repeated paints never build opacity.
    const wet=this.wetCtx,delta=pose.life-this.previousLife;
    if(delta<0||delta>1)wet.clearRect(0,0,256,256);
    if(delta>0 && delta<1){
      wet.save();wet.globalCompositeOperation='destination-out';wet.fillStyle='rgba(0,0,0,'+(1-Math.exp(-delta*(pose.space?3.7:.95+1.8*(pose.manual||0))))+')';wet.fillRect(0,0,256,256);
      wet.restore();
      if(settleContact>.02)this.meniscus(wet,pose,delta*settleContact);
    }
    this.previousLife=pose.life;ctx.globalAlpha=.46;ctx.filter='blur('+Math.max(.55,r*.006)+'px)';
    ctx.drawImage(this.wet,-r,-r,r*2,r*2);ctx.filter='none';ctx.globalAlpha=1;
    ctx.translate(r*offsetX,r*offsetY);ctx.scale(gatherScale,gatherScale);
    ctx.rotate(pose.angle);const span=r*this.surface.n/(this.surface.n-2);
    ctx.shadowColor='rgba(27,23,18,'+(.55-.14*release)+')';ctx.shadowBlur=r*(.028+.051*release);
    ctx.shadowOffsetX=r*(.013+.086*release);ctx.shadowOffsetY=r*(.022+.125*release);
    ctx.drawImage(this.surface.canvas,-span,-span,2*span,2*span);ctx.restore();
    ctx.save();ctx.translate(x,y);if(settleContact>.02)this.contactFilm(ctx,pose,r,settleContact);ctx.restore();ctx.drawImage(this.glass,0,0);
    ctx.save();ctx.translate(x,y);ctx.scale(r,r);ctx.lineCap='round';
    if(pose.guide>.01){
      const angle=(pose.poles||0)-Math.PI/2,nx=Math.cos(angle),ny=Math.sin(angle);
      ctx.globalAlpha=pose.guide;ctx.strokeStyle='#ffe0ea';ctx.shadowColor='#df4b84';ctx.shadowBlur=r*.032;
      ctx.lineWidth=.024;ctx.beginPath();ctx.arc(0,0,.971,angle-.15,angle+.15);ctx.stroke();
      ctx.fillStyle='#eabb84';ctx.beginPath();ctx.moveTo(.929*nx,.929*ny);
      ctx.lineTo(.989*nx-.035*ny,.989*ny+.035*nx);ctx.lineTo(.989*nx+.035*ny,.989*ny-.035*nx);ctx.closePath();ctx.fill();
      ctx.lineWidth=.009;ctx.beginPath();ctx.arc(.76*nx,.76*ny,.048,0,TAU);ctx.stroke();
    }
    ctx.restore();
  }
}

