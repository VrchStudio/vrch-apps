import {reachAt} from './fluid.mjs';
import {SurfaceFlow,flowCols,flowRows} from './surface-flow.mjs';

const clamp=(x,a,b)=>Math.min(b,Math.max(a,x));
const mix=(a,b,t)=>a+(b-a)*t;
const smooth=(a,b,x)=>{const t=clamp((x-a)/(b-a),0,1);return t*t*(3-2*t);};
const tau=Math.PI*2;
const coreCount=23;
const materialStep=3;
function sampleMaterial(field,j,row,ch,fx,fy){
  const top=mix(field[j+ch],field[j+4+ch],fx);
  const bottom=mix(field[j+row+ch],field[j+row+4+ch],fx);
  return mix(top,bottom,fy);
}

export function loadImage(path){
  return new Promise((resolve,reject)=>{
    const image=new Image();image.crossOrigin='anonymous';
    image.onload=()=>resolve(image);image.onerror=()=>reject(new Error('Missing image '+path));image.src=path;
  });
}
async function texture(path){
  const image=await loadImage(path),canvas=document.createElement('canvas');
  canvas.width=image.width;canvas.height=image.height;
  const ctx=canvas.getContext('2d');ctx.drawImage(image,0,0);
  return {w:image.width,h:image.height,data:ctx.getImageData(0,0,image.width,image.height).data};
}
const [studio,ore]=await Promise.all(['assets/studio-film.webp','assets/iron-grain.webp'].map(texture));
const lensSize=256,lens=new Float32Array(3*lensSize*lensSize);
for(let j=0;j<lensSize;j++)for(let i=0;i<lensSize;i++){
  const nx=2*i/(lensSize-1)-1,ny=2*j/(lensSize-1)-1;
  const k=3*(j*lensSize+i),r=Math.min(1,Math.hypot(nx,ny)),z=Math.sqrt(1-r*r);
  const u=Math.round((.5+.5*nx)*(studio.w-1)),v=Math.round((.5+.5*ny)*(studio.w-1)),t=4*(v*studio.w+u);
  // The iron suspension reflects two continuous panels through a thin oil coat.
  // A broad reflection remains visible on black iron even between sharp glints.
  const key=(((nx+.28+.19*ny)/.24)**4+((ny+.49-.18*nx)/.115)**4)**.25;
  const edge=(((nx-.57+.10*ny)/.094)**4+((ny+.18+.28*nx)/.25)**4)**.25;
  const fill=28*Math.exp(-4*((nx+.35)**2+(ny+.51)**2));
  const white=45*(1-smooth(.37,1.34,key))+41*(1-smooth(.40,1.26,edge));
  const glints=218*(1-smooth(.13,.68,key))+197*(1-smooth(.10,.61,edge));
  const rim=29*(1-z)**2*(.35+.65*smooth(-.68,.35,-nx-.5*ny));
  const reflectY=2*z*ny,reflectZ=2*z*z-1;
  const chamber=smooth(-.04,.97,reflectY-.37*reflectZ);
  const broadSky=Math.exp(-2.65*((nx-.07)**2+(ny-.16)**2));
  // Extended side illumination rolls across the dark face as its normal turns.
  const sideFill=Math.exp(-2.8*(nx+.25*ny+.15)**2-1.8*(ny-.39)**2);
  const sideFalloff=Math.exp(-12*(nx+.53*ny-.35)**2-2.2*(ny-.23)**2);
  const rimImage=Math.exp(-((reflectY-.29*reflectZ-.48)**2)/.0065)*smooth(.18,.83,r);
  for(let ch=0;ch<3;ch++)lens[k+ch]=[9,8,7][ch]+fill+white+glints+rim
    +sideFill*[11,12,13][ch]+sideFalloff*[9,10,10][ch]+chamber*[13,12,11][ch]+broadSky*[8,9,10][ch]+rimImage*[17,16,15][ch]+103*(studio.data[t+ch]/255)**2.3+12*(studio.data[t+ch+studio.w*studio.w*4]/255)**1.35;
}
export class Reservoir {
  constructor(size){
    this.n=clamp(size,160,565);this.canvas=document.createElement('canvas');
    this.canvas.width=this.canvas.height=this.n;this.ctx=this.canvas.getContext('2d');
    this.image=this.ctx.createImageData(this.n,this.n);
    this.field=new Float32Array(this.n*this.n);this.thickness=new Float32Array(this.field.length);
    this.coating=new Int8Array(3*this.field.length);
    this.materialWidth=Math.ceil(this.n/materialStep)+1;
    this.material=new Float32Array(4*this.materialWidth*this.materialWidth);
    this.z=new Float32Array(this.field.length);this.flow=new SurfaceFlow();this.last=0;this.core=[];this.previousKick=0;this.crestAge=2;
  }

  // Integrate compact anisotropic parcel kernels. A shared isosurface eliminates
  // the permanent creases of a skinned mesh, including where a neck touches home.
  deposit(x,y,rx,ry,angle,weight,depth,skin=false){
    const n=this.n,unit=(n-2)/2,cx=n*.5+x*unit,cy=n*.5+y*unit;
    const cs=Math.cos(angle),sn=Math.sin(angle);rx=Math.max(.008,rx)*unit;ry=Math.max(.008,ry)*unit;
    const ex=Math.hypot(rx*cs,ry*sn),ey=Math.hypot(rx*sn,ry*cs);
    const x0=clamp(Math.floor(cx-ex),1,n-2),x1=clamp(Math.ceil(cx+ex),1,n-2);
    const y0=clamp(Math.floor(cy-ey),1,n-2),y1=clamp(Math.ceil(cy+ey),1,n-2);
    this.x0=Math.min(this.x0,x0);this.y0=Math.min(this.y0,y0);
    this.x1=Math.max(this.x1,x1);this.y1=Math.max(this.y1,y1);
    const ux=cs/rx,uy=sn/rx,vx=-sn/ry,vy=cs/ry,field=this.field,h=this.thickness;
    for(let py=y0;py<=y1;py++){
      let a=(x0-cx)*ux+(py-cy)*uy,b=(x0-cx)*vx+(py-cy)*vy;
      for(let px=x0,k=py*n+x0;px<=x1;px++,k++,a+=ux,b+=vx){
        const q=1-a*a-b*b;if(q<=0)continue;
        const v=q*q*q*weight,old=field[k];
        // A surface filament adds oil to an existing column. Its thin tip
        // cannot carve a groove by pulling down the column beneath it.
        const layer=skin&&old>0?depth+Math.max(0,h[k]/old-depth)*smooth(.015,.16,old):depth;
        field[k]=old+v;h[k]+=v*layer;
      }
    }
  }

  // Find the liquid-air boundary from the actual deposited mass.
  surfaceY(x, fallback){
    const n=this.n,unit=(n-2)/2,col=clamp(Math.round(n/2+x*unit),1,n-2);
    for(let row=this.y0;row<=this.y1;row++)
      if(this.field[row*n+col]>.56)return (row-n/2)/unit;
    return fallback;
  }

  // Keep a connected, smooth filament at all lengths, including its thin tip.
  filament(ax,ay,bx,by,cx,cy,base,tip,gap=0){
    const arc=Math.hypot(bx-ax,by-ay)+Math.hypot(cx-bx,cy-by);
    const n=Math.ceil(arc/Math.min(.012,.34*Math.max(tip,.008)))+1;
    const mass=(2+Math.ceil(arc/.014))/(n+1);
    for(let j=0;j<=n;j++){
      const t=j/n,u=1-t;
      if(gap>.03&&Math.abs(t-.62)<.26*gap)continue;
      const x=u*u*ax+2*u*t*bx+t*t*cx,y=u*u*ay+2*u*t*by+t*t*cy;
      const angle=Math.atan2(u*(by-ay)+t*(cy-by),u*(bx-ax)+t*(cx-bx));
      const r=(tip+(base-tip)*u**1.55)*(1-.63*gap*Math.sin(Math.PI*t));
      this.deposit(x,y,Math.max(r*.97,.018),r,angle,mass*clamp(.25+.011/(r+.004),.26,.92),.04+.69*r,true);
    }
  }

  draw(p){
    const n=this.n,unit=(n-2)/2,mid=n*.5,now=performance.now();
    const dt=clamp((now-this.last)*.001,.002,.12);this.last=now;
    this.flow.step(p,dt);
    this.field.fill(0);this.thickness.fill(0);this.z.fill(0);this.image.data.fill(0);
    this.x0=this.y0=n-2;this.x1=this.y1=1;
    const d=p.dance||[],time=p.intentTime??p.life,act=reachAt(time),visc=p.viscosity??.5;
    const bass=d[19]||0,snare=d[20]||0,high=d[21]||0,note=d[16]||0;
    const strike=p.tap||0;
    const drive=Math.max(0,bass,.88*strike);
    // The low-frequency pressure enters a massive body over several frames.
    // Integrate a damped spring so isolated kicks can rebound after the snare.
    this.squeeze??=0;this.squeezeVelocity??=0;
    for(let remaining=Math.min(.10,dt);remaining>.00001;){
      const step=Math.min(.012,remaining);
      this.squeezeVelocity+=(610*(drive-this.squeeze)-(28+4*visc)*this.squeezeVelocity)*step;
      this.squeeze+=this.squeezeVelocity*step;remaining-=step;
    }
    const beat=Math.max(0,this.squeeze),hand=p.manual||0,magnetic=p.field||0;
    const edge=d[23]||0;
    const force=Math.max(edge,beat*.75,snare*.62,p.tap||0);
    if(force-this.previousKick>.085&&this.crestAge>.15){this.crestAge=0;this.pressure=force;this.impactX=.24*note+.18*(act.side||1);}
    this.previousKick=force;this.crestAge+=dt;
    this.snareAge=(this.snareAge??1)+dt;
    if(snare-(this.lastSnare||0)>.055&&this.snareAge>.11){
      this.snareAge=0;this.snareStrength=snare;
      this.snareBank=.12+.10*note;
    }else if(this.snareAge<.08)this.snareStrength=Math.max(this.snareStrength||0,snare);
    this.lastSnare=snare;
    const cos=Math.cos(p.angle),sin=Math.sin(p.angle),slope=p.slope??1;
    const px=Math.sin((p.poles||0)-p.angle),py=-Math.cos((p.poles||0)-p.angle);
    const lobes=p.lobes,local=lobes.map(a=>[cos*a[0]+sin*a[1],-sin*a[0]+cos*a[1]]);
    const meanX=local.reduce((sum,v)=>sum+v[0],0)/local.length;
    const meanY=local.reduce((sum,v)=>sum+v[1],0)/local.length;
    const half=.415+.36*(1-visc)+.18*beat+.06*edge-.085*hand;
    const surge=p.slosh||[0,0],along=cos*surge[0]+sin*surge[1],normal=-sin*surge[0]+cos*surge[1];
    const cx=clamp(.71*along+meanX*(.32+.55*hand)+.13*(d[15]||0),-.55,.55);
    const bankFlow=.72*Math.sin(time*1.07+.87*Math.sin(time*.37))+.32*(d[0]||0)+.29*note;
    const backSide=Math.tanh(6*Math.sin(time*.87+.63*note));
    const bankShift=.135*Math.sin(time*1.16+.72*Math.cos(time*.42));
    const pump=act.grip*(1-.55*(d[4]||0)),sway=pump*act.side;
    const toneLoad=smooth(.58,.96,magnetic)*(.07+.93*smooth(.07,.53,p.air||0));
    const poleLoad=clamp(.91*hand+.40*toneLoad,0,1);
    const target=[],source=p.points||[];
    let freeX=0,freeY=0;
    for(const q of source){freeX+=cos*q[0]+sin*q[1];freeY+=-sin*q[0]+cos*q[1];}
    freeX/=source.length||1;freeY/=source.length||1;
    if(p.space){
      const gx=cos*freeX-sin*freeY,gy=sin*freeX+cos*freeY;
      const resetFrame=(p.gather??1)<(this.lastGather??1)-.08;
      if(this.space&&this.freeCentre&&!resetFrame){
        // Convey the material with its physical centre immediately. Filtering
        // world-space positions separately makes successive strokes look sliced
        // and lets the drawing continue in the old direction after the liquid turns.
        const dx=gx-this.freeCentre[0],dy=gy-this.freeCentre[1];
        for(const q of this.core){q[0]+=dx;q[1]+=dy;}
        for(const name of ['root','elbow','tip','drop','dropRoot']){
          const q=this[name];if(q){q[0]+=dx;q[1]+=dy;}
        }
      }
      this.freeCentre=[gx,gy];
    }
    this.lastGather=p.gather??1;
    const contact=p.contact||[0,1,0],wall=contact[2];
    if(wall>.025){
      const last=this.wallNormal;
      if(!last||last[0]*contact[0]+last[1]*contact[1]<.3)this.wallNormal=contact.slice(0,2);
      else{
        const f=1-Math.exp(-dt/.088);
        const nx=mix(last[0],contact[0],f),ny=mix(last[1],contact[1],f),len=Math.hypot(nx,ny)||1;
        this.wallNormal=[nx/len,ny/len];
      }
    }else this.wallNormal=null;
    const contactNormal=this.wallNormal||contact;
    const wx=cos*contactNormal[0]+sin*contactNormal[1],wy=-sin*contactNormal[0]+cos*contactNormal[1];
    const flight=p.flight||[0,0],speed=Math.hypot(...flight);
    const fx=(cos*flight[0]+sin*flight[1])/(speed||1),fy=(-sin*flight[0]+cos*flight[1])/(speed||1);
    const stretch=smooth(.18,2.45,speed)*(1-smooth(.1,.7,wall)),free=p.space;
    for(let i=0;i<coreCount;i++){
      let x,y,rx,ry,a,volume,z;
      const u=(i%8)/7,tip=i>=16,upper=i>=8,lane=2*u-1;
      const bank=Math.exp(-((lane+.44-bankShift)**2)/.15)*(.28-.20*bankFlow)+
        Math.exp(-((lane-.36-bankShift)**2)/.18)*(.29+.20*bankFlow);
      if(!free){
        x=cx+half*lane+(.07*bankFlow+.053*sway)*Number(upper);
        const floor=Math.sqrt(Math.max(.1,.953**2-x*x));
        const breathe=.074*Math.sin(time*1.45-3.3*lane+.65*Math.cos(.63*time))*(1-.65*hand);
        const liveLift=(.035+.15*bank)*pump+.075*(d[1]||0)+breathe+.72*along*lane+.46*Math.max(0,-normal);
        y=slope*floor-(slope*.10+.07)+(.08+.09*slope)*lane*lane;
        if(upper)y-=((tip?.20:.11)*slope+bank*(.79+.19*slope)+liveLift)*(.49+.97*visc);
        if(tip){
          x+=.135*bankFlow+.09*(d[2]||0);
          y-=.034*Math.sin(time*1.1+lane*3.1)+.055*sway*lane;
        }
        const shoulder=Math.exp(-((lane-.47*backSide)**2)/.24);
        y+=Number(upper)*((tip?.35:.23)*beat-(tip?.37:.22)*snare*shoulder);
        const kickHeel=Math.exp(-((lane+.36-.10*note)**2)/.18);
        y+=Number(upper)*edge*.22*kickHeel;
        x+=(.11*note+.095*snare*backSide)*Number(tip);
        const strikeAge=strike>0?-.145*Math.log(Math.min(1,strike)):2;
        const front=clamp((strikeAge-.052)*3.7,-.4,1.5);
        const slap=Math.sin(Math.min(1,strikeAge/.10)*Math.PI*.5)*Math.exp(-4.1*Math.max(0,strikeAge-.10));
        y-=Number(upper)*.45*slap*Math.exp(-((lane+.52-front)**2)/.14);
        if(slope<.97){
          const t=smooth(.10,.97,slope),radius=.29*Math.sqrt((i+.3)/coreCount),angle=i*2.39996+.15*Math.sin(time*.67+i);
          x=mix(radius*Math.cos(angle)+.18*meanX,x,t);
          y=mix(radius*Math.sin(angle)+.18*meanY,y,t);
        }
        // Collect on the nearest wet edge, retaining a broad heel, two
        // shoulders and the liquid that is still feeding the magnet.
        const across=lane*(.39-.10*Number(upper))+.065*bankFlow;
        const heel=smooth(-.72,.78,lane*(px>=0?1:-1));
        const row=tip?.19:upper?.098:0;
        const radial=.91-.19*lane*lane-row*(1.16+.66*heel)-.066*(1-heel);
        const coil=across+.079*Math.sin(3.6*lane+time*.71)*Number(upper);
        const demand=poleLoad*(.77+.23*heel);
        x=mix(x,radial*px-coil*py,demand);y=mix(y,radial*py+coil*px,demand);
        rx=(.33+.075*(1-lane*lane))*(1+.18*beat);ry=(tip?.24:upper?.32:.28)*(.75+.50*visc)*(1-.23*beat);
        a=(upper?.17*lane+.23*bankFlow:Math.atan2(-x,floor))+.14*(d[2]||0);
        volume=tip?.77:upper?1.06:.91;z=.13+.10*(1-lane*lane)+.04*Number(upper);
      }else{
        const q=source[(i*19)%source.length]||[0,0];
        const dx=(cos*q[0]+sin*q[1]-freeX)*1.08,dy=(-sin*q[0]+cos*q[1]-freeY)*1.08;
        const along=dx*fx+dy*fy,across=-dx*fy+dy*fx,tail=smooth(.035,.36,-along);
        x=freeX+dx+fx*(along*.33-.095*tail)*stretch+fy*across*.26*tail*stretch;
        y=freeY+dy+fy*(along*.33-.095*tail)*stretch-fx*across*.26*tail*stretch;
        const tilt=1+.65*stretch,angle=Math.atan2(fy,fx);
        rx=.285*tilt;ry=.257/Math.sqrt(tilt);a=angle;
        const radius=Math.hypot(freeX,freeY);
        const wet=smooth(.035,.60,wall)*smooth(.45,.70,radius);
        if(wet>.001){
          const tangent=-wy*x+wx*y,side=-wy*freeX+wx*freeY,rel=tangent-side;
          const normal=wx*dx+wy*dy,feed=smooth(-.26,.28,rel+.12*Math.sin(time));
          const az=(side+rel*(1.23+1.14*feed))/.94;
          const r=.93-(.30-normal)*(.26+.40*(1-feed));
          x=mix(x,r*(wx*Math.cos(az)-wy*Math.sin(az)),wet);
          y=mix(y,r*(wy*Math.cos(az)+wx*Math.sin(az)),wet);
          a=mix(a,Math.atan2(wx,-wy)+az,wet);rx=mix(rx,.29+.082*feed,wet);ry=mix(ry,.204-.040*feed,wet);
        }
        const low=(beat+.42*edge)*(1-.57*wet)*(1-.62*hand);
        // A bass stroke loads one belly. Only its neighbours supply the
        // displaced iron; the opposite side keeps its rounded profile.
        const qx=x-freeX,qy=y-freeY,bellyX=.14+.10*note;
        const turn=.37*(d[0]||0)+.24*Math.sin(time*.79)*(d[21]||0);
        const ribbon=.45+.55*smooth(-.29,.27,qy);
        x-=turn*qy*ribbon;y+=turn*qx*ribbon;
        const belly=Math.exp(-((qx-bellyX)**2)/.046-((qy-.11)**2)/.053);
        const back=Math.exp(-((qx+.13)**2)/.056-((qy+.16)**2)/.052);
        x+=low*(.14*belly+.026*back);
        y+=low*(.22*belly+.075*back);
        rx*=1+.36*low*belly-.062*low*back;
        ry*=1+.16*low*belly-.18*low*back;
        const slap=snare*(1-.51*hand);
        const left=Math.exp(-((qx+.19)**2)/.043-((qy+.10)**2)/.069);
        x-=.19*slap*left;y-=.29*slap*left;
        rx*=1+.13*slap*left;ry*=1+.34*slap*left;
        a-=.30*slap*left;
        volume=.92;z=.16+.044*Math.sin(i*2.11)+.115*low*belly+.13*slap*left;
        const radiusNow=Math.hypot(x,y);
        if(radiusNow>.71){
          const radial=Math.atan2(y,x)-a;
          const support=Math.hypot(rx*Math.cos(radial),ry*Math.sin(radial));
          const outer=.971-.49*support;
          if(radiusNow>outer){x*=outer/radiusNow;y*=outer/radiusNow;}
        }
      }
      target.push([cos*x-sin*y,sin*x+cos*y,rx,ry,a+p.angle,volume,z]);
    }
    const switchMode=this.space!==undefined&&this.space!==free;
    if(!this.core.length)this.core=target.map(v=>v.slice());
    if(switchMode){
      // Match parcels by position, keeping a half-turn of the housing from
      // pulling every point through the same point at the centre of a reset.
      const unused=new Set(target.map((_,i)=>i));
      this.order=this.core.map(v=>{
        let chosen,best=Infinity;
        for(const k of unused){const a=target[k],dist=(a[0]-v[0])**2+(a[1]-v[1])**2;if(dist<best){best=dist;chosen=k;}}
        unused.delete(chosen);return chosen;
      });
      this.modeAt=now;
    }
    const modeAge=(now-(this.modeAt??-Infinity))*.001,landing=modeAge<.69;
    const gathering=p.gather??1;
    const calmReturn=.08+.92*smooth(.07,.62,gathering);
    const follow=1-Math.exp(-Math.min(dt,.067)*calmReturn*(landing?.18+.82*smooth(0,.39,modeAge):1)/
      (landing?.15:free?.037+.052*visc:.044+.089*visc));
    const connected=[];
    for(let i=0;i<coreCount;i++){
      const q=this.core[i],to=target[this.order?.[i]??i];
      const dist=Math.hypot(to[0]-q[0],to[1]-q[1]);
      const maxTravel=(free?1.58:2.90)*Math.min(dt,.043);
      const move=dist>.001?Math.min(follow,maxTravel/dist):follow;
      for(let j=0;j<7;j++){
        const delta=j===4?Math.atan2(Math.sin(2*(to[j]-q[j])),Math.cos(2*(to[j]-q[j])))*.5:to[j]-q[j];
        q[j]+=(j<2?move:follow)*delta;
      }
      if(free){
        const radius=Math.hypot(q[0],q[1]);
        if(radius>.71){
          const angle=Math.atan2(q[1],q[0]),radial=angle-q[4];
          const support=Math.hypot(q[2]*Math.cos(radial),q[3]*Math.sin(radial));
          const outer=.965-.50*support;
          if(radius>outer){
            const centre=this.freeCentre,tx=-Math.sin(angle),ty=Math.cos(angle);
            const side=Math.tanh(8*((q[0]-centre[0])*tx+(q[1]-centre[1])*ty));
            const arc=angle+.84*side*(radius-outer);
            q[0]=outer*Math.cos(arc);q[1]=outer*Math.sin(arc);
          }
        }
      }
      connected[this.order?.[i]??i]=q;
      this.deposit(cos*q[0]+sin*q[1],-sin*q[0]+cos*q[1],q[2],q[3],q[4]-p.angle,q[5],q[6]);
    }
    if(!free){
      const refill=smooth(.015,.56,modeAge);
      // The lifting shoulder draws from a continuous reservoir down to the
      // glass. Deposit the material between those boundary samples as well.
      for(let i=0;i<8;i++){
        const a=connected[i],b=connected[i+8],dx=b[0]-a[0],dy=b[1]-a[1];
        const x=.49*a[0]+.51*b[0],y=.49*a[1]+.51*b[1];
        this.deposit(cos*x+sin*y,-sin*x+cos*y,.64*Math.hypot(dx,dy)+.17,.265,
          Math.atan2(dy,dx)-p.angle,1.22*refill,.18+.04*Math.cos(i*.73+time*.53));
      }
    }
    if(free&&speed>.22&&wall<.77){
      // Under a hard reversal the leading and trailing banks feed through
      // one viscous interior, including while the direction of strain flips.
      let x=0,y=0,xx=0,xy=0,yy=0;
      for(const q of connected){x+=q[0];y+=q[1];}
      x/=connected.length;y/=connected.length;
      for(const q of connected){const u=q[0]-x,v=q[1]-y;xx+=u*u;xy+=u*v;yy+=v*v;}
      xx/=connected.length;xy/=connected.length;yy/=connected.length;
      const spread=Math.hypot(xx-yy,2*xy),axis=.5*Math.atan2(2*xy,xx-yy);
      const wide=.17+2.18*Math.sqrt(Math.max(0,(xx+yy+spread)*.5));
      const narrow=.14+2.01*Math.sqrt(Math.max(0,(xx+yy-spread)*.5));
      this.deposit(cos*x+sin*y,-sin*x+cos*y,wide,narrow,axis-p.angle,
        1.75*smooth(.22,.95,speed)*(1-smooth(.36,.77,wall)),.16);
    }
    // In a splat the stretched parcels share a continuous sheet along the
    // glass. Keep it with the material as the pressure drains after a reset.
    const contactPull=free?smooth(.06,.51,wall)*smooth(.42,.66,Math.hypot(freeX,freeY)):0;
    this.filmLoad=mix(this.filmLoad||0,contactPull,1-Math.exp(-dt/(contactPull>(this.filmLoad||0)?.067:.23)));
    if(contactPull>.10){this.filmX=wx;this.filmY=wy;}
    if(this.filmLoad>.025&&this.filmX!==undefined){
      const tx=-this.filmY,ty=this.filmX;
      const cells=connected.map(q=>{
        const x=cos*q[0]+sin*q[1],y=-sin*q[0]+cos*q[1];
        return {x,y,t:x*tx+y*ty};
      }).sort((u,v)=>u.t-v.t);
      const mean=cells.reduce((v,q)=>v+(q.x*this.filmX+q.y*this.filmY),0)/cells.length;
      for(let i=1;i<cells.length;i++){
        const a=cells[i-1],b=cells[i],x=.5*(a.x+b.x),y=.5*(a.y+b.y);
        const depth=mean-x*this.filmX-y*this.filmY;
        const blend=.42+.19*Math.cos((a.t+b.t)*4);
        this.deposit(x+blend*depth*this.filmX,y+blend*depth*this.filmY,
          .15+.52*Math.hypot(b.x-a.x,b.y-a.y),.17,Math.atan2(ty,tx),.58*this.filmLoad,.105);
      }
    }
    if(free){
      const radius=Math.hypot(freeX,freeY);
      if(radius<.42&&gathering>.88&&modeAge>.65&&force<.28&&this.visibleArea>.15){
        this.freeArea=mix(this.freeArea??this.visibleArea,this.visibleArea,1-Math.exp(-dt/(this.visibleArea>this.freeArea?.19:.68)));
      }
      if(radius>.39&&this.freeArea&&gathering>.63){
        // On impact the same iron spreads over the inner face of the glass.
        // Estimate the footprint already deposited and feed only its deficit.
        let filled=0;
        for(let y=this.y0;y<=this.y1;y+=4)for(let x=this.x0;x<=this.x1;x+=4){
          const u=(x-mid)/unit,v=(y-mid)/unit;
          if(u*u+v*v<.941&&this.field[y*n+x]>.42)filled++;
        }
        const area=16*filled/(unit*unit),loss=clamp(1-area/(1.06*this.freeArea),0,.65);
        if(loss>.014){
          const angle=Math.atan2(freeY,freeX),wet=smooth(.39,.62,radius);
          const strain=Math.sqrt(loss),range=.48+1.06*strain,w=.24+.15*strain;
          for(let j=-6;j<=6;j++){
            const t=j/6,arc=angle+t*range;
            // A compressed wall sheet keeps a deep inner heel. Its centre
            // remains visible through the face instead of hiding at the rim.
            const r=.61+.13*t*t+.030*t*Math.sin(time*.7);
            const weight=wet*loss*(7.4-3.2*t*t);
            this.deposit(r*Math.cos(arc),r*Math.sin(arc),w,.25+.30*strain,arc+Math.PI/2,weight,.15);
          }
        }
      }
    }
    this.space=free;
    const centreX=free?freeX:cx,centreY=free?freeY:.68*slope;
    const freeShoulderX=freeX-.21;
    const freeShoulderY=free?this.surfaceY(freeShoulderX,freeY-.15):0;
    const centreLocalY=free?freeY:centreY;
    const rootX=centreX+(free?.16:.31)*act.side;
    const rootY=this.surfaceY(rootX,centreLocalY)+.078;
    const reach=smooth(.52,1,gathering)*(free?.48:.58)*act.probe*(1-.56*hand)*(.71+.48*visc);
    const lift=.82+.20*Math.cos(time*.79),curl=.27*Math.sin(time*.76+.8);
    // Express each anchor in housing coordinates so the old tip can drain
    // into the advancing surface during a change of gravity or a reset.
    const followPoint=(name,x,y,r,tau)=>{
      const tx=cos*x-sin*y,ty=sin*x+cos*y;
      const q=this[name]??=[tx,ty,r],k=1-Math.exp(-dt/(tau*(gathering<.45?.50:1)));
      q[0]+=(tx-q[0])*k;q[1]+=(ty-q[1])*k;q[2]+=(r-q[2])*k;
      return [cos*q[0]+sin*q[1],-sin*q[0]+cos*q[1],q[2]];
    };
    const base=followPoint('root',rootX,rootY,.115,.09);
    const elbow=followPoint('elbow',rootX+act.side*(.17+.19*sway)*reach,rootY-lift*reach,.06,.13);
    let tx=rootX+act.side*(.55+curl)*reach,ty=rootY-(.83-.36*Math.sin(time*.67))*reach;
    const radius=Math.hypot(tx,ty);if(radius>.94){tx*=.94/radius;ty*=.94/radius;}
    const tip=followPoint('tip',tx,ty,.010+.018*act.grip,.12);
    if(Math.hypot(base[0]-tip[0],base[1]-tip[1])>.025)
      this.filament(base[0],base[1],elbow[0],elbow[1],tip[0],tip[1],.132,tip[2]);

    const divide=smooth(.52,1,gathering)*smooth(.04,.74,act.direction)*smooth(.12,.52,act.probe)*(1-.71*hand);
    if(divide>.018){
      const forkX=.73*base[0]+.27*elbow[0]-.068*act.side,forkY=.73*base[1]+.27*elbow[1]+.018;
      this.filament(forkX,forkY,forkX-.095*act.side*divide,forkY-.13*divide,
        forkX-.16*act.side*divide+curl*.16*divide,forkY-(.072+.063*Math.cos(time*.64))*divide,.061*divide+.016,.010);
    }
    const jet=p.jet||[],bud=p.bud||[],separate=free?(bud[2]||0):(jet[0]||0);
    const dx=free?cos*(bud[0]||0)+sin*(bud[1]||0):.33*(jet[2]||0),dy=free?-sin*(bud[0]||0)+cos*(bud[1]||0):-1;
    const pin=free?(bud[3]||0)*(1-.89*smooth(.32,1.34,speed)):smooth(.65,.88,separate)*smooth(.25,.65,jet[5]||0);
    const startX=centreX+dx*(free?.26:.07),startY=centreY+dy*(free?.23:.24);
    const gap=(free?.32:.59)*separate+.09*pin;
    const drop=followPoint('drop',startX+dx*gap,startY+dy*gap+.039*Math.sin(time*1.4),
      (free?.166:.112)*Math.sqrt(separate),.077);
    const bed=followPoint('dropRoot',startX,startY,0,.085);
    if(drop[2]>.028){
      const mx=.5*(bed[0]+drop[0])-dy*.096*separate,my=.5*(bed[1]+drop[1])+dx*.096*separate;
      this.filament(bed[0],bed[1],mx,my,drop[0],drop[1],.091,.032,pin);
      const r=drop[2],angle=Math.atan2(dy,dx),peel=.22+.35*(1-pin);
      this.deposit(drop[0],drop[1],r*(1.02+peel),r*.87,angle,1.42,.087);
      this.deposit(drop[0]+dx*r*.36-dy*r*.18,drop[1]+dy*r*.36+dx*r*.18,r*.83,r*.65,angle+.46,.92,.094);
    }
    if(free){
      const backbeat=this.backbeat??0;
      this.backbeat=mix(backbeat,snare*(1-hand),1-Math.exp(-dt/(snare>backbeat?.039:.13)));
      const x=freeShoulderX,y=freeShoulderY;
      const lift=this.backbeat*.66;
      if(lift>.018){
        this.filament(x,y+.073,x-.08*lift,y-.17*lift,x-.47*lift,y-lift,.133,.026);
        this.deposit(x-.16*lift,y-.39*lift,.108,.09+.16*lift,-.22,.96,.13,true);
        this.deposit(x+.036+.12*lift,y+.023-.15*lift,.148+.09*lift,
          .087+.105*lift,-.53,2.2*this.backbeat,.20+.12*lift,true);
      }
    }else this.backbeat=0;
    const crown=p.crown??1;
    const fieldActivity=Math.max(strike*1.29,hand*.72,high*.79,snare*1.16,(p.spikes||0)*.56);
    const spike=crown*fieldActivity+.61*Math.max(0,crown-1);
    if(spike>.15&&!free){
      const bankX=clamp(cx+.28*backSide+.12*note+.12*strike,-.46,.46);
      // Adjacent peaks compete for the same material. A barely excited
      // pole stays submerged until its own shoulder has enough pressure.
      const offsets=[-.105,.046],heights=[1,.36+.36*smooth(-.55,.72,bankFlow)];
      const roots=offsets.map((off,i)=>{
        const x=clamp(bankX+off+.032*Math.sin(time*(.29+.12*i)+1.7*i),-.77,.77);
        return [x,this.surfaceY(x,centreY)+.067];
      });
      for(let i=0;i<roots.length;i++){
        const [x,y]=roots[i],len=Math.min(.69,(spike-.13)*heights[i]*(.42+.15*Math.cos(time*.73+i)));
        const emerging=smooth(.026,.16,len);
        if(emerging>.006){
          const root=.027+.061*emerging,tip=.006+.006*emerging;
          this.filament(x,y,x+.035*backSide*emerging,y-.63*len,x+(.12*backSide+.054*i)*len,y-len,root,tip);
        }
      }
    }
    this.shade(p,unit,mid,cos,sin,centreX,centreY,time);
  }

  shade(p,unit,mid,cs,sn,cx,cy,time){
    const n=this.n,z=this.z,density=this.field,h=this.thickness,pixels=this.image.data;
    const coating=this.coating;
    const cut=.42,head=.65,phase=this.crestAge,ring=.04+phase*1.55,imp=this.pressure||0;
    const sh=ore.w,th=ore.h,grainDrift=.031*Math.sin(time*.34),eddy=.028*Math.cos(time*.43);
    const current=.18*Math.sin(.55*time+.63*Math.sin(.29*time)),oilPhase=.55*Math.sin(time*.43);
    const shearBase=.61+.32*(p.dance?.[4]||0),oilTime=time*.84,grains=ore.data;
    const roll=Math.sin(.89*time+.80*Math.sin(.41*time)),shift=.085*Math.cos(time*.69);
    const wind=.17*Math.sin(time*.63),slip=(p.dance?.[20]||0)*.23,swirl=.22+.16*roll;
    const grid=this.flow,angle=1.45*Math.sin(time*.45+1.25*Math.sin(time*.19))
      +.43*(p.dance?.[0]||0),cc=Math.cos(angle),ss=Math.sin(angle);
    // The snare strikes the thin shoulder. Its transverse ripple travels
    // across the oil while the slower bass stroke is still moving the mass.
    const snareAge=this.snareAge??1,snarePulse=(this.snareStrength||0)*smooth(0,.027,snareAge)
      *Math.exp(-6.1*snareAge),front=-.33+2.65*snareAge;
    const thick=smooth(.63,.99,p.viscosity??.5);
    const gridX=flowCols-1,gridY=flowRows-1;
    const x0=Math.max(1,this.x0-1),x1=Math.min(n-2,this.x1+1),y0=Math.max(1,this.y0-1),y1=Math.min(n-2,this.y1+1);
    const material=this.material,row=4*this.materialWidth;
    // The oil folds span tens of pixels. Advect and evaluate them on a small
    // lattice; silhouette, thickness, normals and iron grain use the full image.
    for(let my=Math.floor(y0/materialStep);my<=Math.ceil(y1/materialStep);my++){
      const fy=(my*materialStep-mid)/unit;
      for(let mx=Math.floor(x0/materialStep);mx<=Math.ceil(x1/materialStep);mx++){
        const fx=(mx*materialStep-mid)/unit;
        const u=fx-cx,v=fy-cy;
        const gx=clamp((.5+.57*u)*gridX,0,gridX-.001),gy=clamp((.50+.78*v)*gridY,0,gridY-.001);
        const ix=Math.floor(gx),iy=Math.floor(gy),j=iy*flowCols+ix,tx=gx-ix,ty=gy-iy;
        const w0=(1-tx)*(1-ty),w1=tx*(1-ty),w2=(1-tx)*ty,w3=tx*ty;
        const wave=w0*grid.height[j]+w1*grid.height[j+1]+w2*grid.height[j+flowCols]+w3*grid.height[j+flowCols+1];
        const flowU=u+1.85*(w0*grid.u[j]+w1*grid.u[j+1]+w2*grid.u[j+flowCols]+w3*grid.u[j+flowCols+1]);
        const flowV=v+1.42*(w0*grid.v[j]+w1*grid.v[j+1]+w2*grid.v[j+flowCols]+w3*grid.v[j+flowCols+1]);
        const uu=cc*flowU+ss*flowV,vv=-ss*flowU+cc*flowV;
        const line=vv+.38*uu+.16*Math.sin(5*uu+oilPhase)-.035*Math.cos(8*vv)-current;
        let relief=.41*wave;
        const split=line-.13-.051*Math.cos(9*uu+time*.72);
        const shear=shearBase+.32*Math.sin(oilTime+2.8*u);
        const tuck=uu+.28+.46*vv+1.35*(vv+shift)*(vv+shift)-wind;
        const fold=vv+.08+.42*uu+.19*Math.cos(5.8*uu+roll)-.29*roll-slip;
        const gathered=(.39+.35*Math.sin(3.4*uu-4*vv+oilTime))*(1-.84*Math.exp(-74*fold*fold));
        const taper=.58+.38*Math.sin(3.7*uu+2.8*vv+.67*oilTime);
        const width=.65+.49*Math.cos(2.3*uu-2.9*vv+.31*oilTime);
        const centre=.28*Math.sin(oilTime*.67)+.15*(p.dance?.[16]||0);
        const trail=(uu-centre)/(.26+.15*taper);
        const feeding=Math.exp(-1.02*trail*trail);
        // Fine capillary crests slip over the rolling shoulder and carry
        // the light along the oil. The wet grain travels below the crests.
        const driftX=grid.vx[j],driftY=grid.vy[j],stretch=Math.min(1,2.8*Math.hypot(driftX,driftY));
        const capillary=22*uu+7*vv+2.1*Math.sin(3.6*vv-oilTime*.41)-1.6*time;
        relief+=(.0028+.010*stretch)*feeding*Math.sin(capillary+.9*Math.sin(9*vv+oilTime*.51));
        relief+=feeding*shear*(.058*Math.exp(-56*width*line*line)-.014*feeding*Math.exp(-76*width*(line+.079)**2)+taper*.039*Math.exp(-94*split*split));
        const tuckFeed=Math.exp(-(((vv-.13*Math.sin(time*.43))/.37)**2));
        const foldFeed=Math.exp(-(((uu+.16*Math.cos(time*.51))/.39)**2));
        relief+=tuckFeed*(gathered*.050*Math.exp(-104*tuck*tuck)-.013*Math.exp(-118*(tuck+.085)**2));
        relief+=foldFeed*taper*((.044+.024*roll)*Math.exp(-77*width*fold*fold)-.010*Math.exp(-90*(fold+.093)**2));
        if(phase<.46){
          const dist=Math.hypot(fx-cx-(this.impactX||0),(fy-cy)*.85);
          const a=(dist-ring)/.072;
          relief+=.097*imp*Math.exp(-6.5*phase)*Math.exp(-a*a);
        }
        relief*=1-.28*thick*clamp(Math.abs(line-fold)*-3+1,0,1);
        if(snareAge<.33){
          const band=(u+.41*v-front)/.110,edge=band+1.38;
          const shoulder=Math.exp(-7.0*(v+(this.snareBank||.12))**2);
          relief+=(p.space?.135:.086)*snarePulse*shoulder*(Math.exp(-band*band)-.24*Math.exp(-edge*edge));
        }
        const cell=my*row+4*mx;
        material[cell]=relief;
        material[cell+1]=flowU+grainDrift+swirl*flowV;
        material[cell+2]=flowV+eddy-.14*flowU;
        material[cell+3]=.34+.37*Math.sin(5.5*flowU+3.4*flowV+oilPhase)
          +.23*Math.cos(8*flowV-3.1*flowU)-1.5*wave;
      }
    }
    let count=0,sx=0,sy=0;
    for(let y=y0;y<=y1;y++){
      const fy=(y-mid)/unit,gy=y/materialStep,iy=Math.floor(gy),ty=gy-iy,mrow=iy*row;
      for(let x=x0,i=y*n+x0;x<=x1;x++,i++){
        const rho=density[i];if(rho<cut-.08)continue;
        const fx=(x-mid)/unit,r=Math.hypot(fx,fy);if(r>.972)continue;
        const wall=clamp((.972-r)*unit/2.9,0,1);
        const skin=Math.max(0,1-Math.exp(-head*(rho-cut+.05)));
        let depth=Math.sqrt(skin)*(.16+1.15*h[i]/rho)*Math.sqrt(wall);
        const gx=x/materialStep,ix=Math.floor(gx),tx=gx-ix,cell=mrow+ix*4;
        depth+=skin*sampleMaterial(material,cell,row,0,tx,ty);
        const tox=(sampleMaterial(material,cell,row,1,tx,ty)+.31*depth)*sh*.96;
        const toy=(sampleMaterial(material,cell,row,2,tx,ty)-.24*depth)*th*.98;
        const mx=Math.floor(tox),my=Math.floor(toy),pu=tox-mx,pv=toy-my;
        const tx0=(mx%sh+sh)%sh,ty0=(my%th+th)%th;
        const i0=4*(ty0*sh+tx0),i1=4*(ty0*sh+(tx0+1)%sh);
        const i2=4*(((ty0+1)%th)*sh+tx0),i3=4*(((ty0+1)%th)*sh+(tx0+1)%sh);
        const coverage=clamp(sampleMaterial(material,cell,row,3,tx,ty)+.12*(1-skin),.075,.88)*smooth(.025,.45,skin);
        for(let ch=0;ch<3;ch++){
          const upper=mix(grains[i0+ch],grains[i1+ch],pu),lower=mix(grains[i2+ch],grains[i3+ch],pu);
          coating[i*3+ch]=Math.round((mix(upper,lower,pv)-128)*coverage);
        }
        z[i]=depth;
      }
    }
    for(let y=y0;y<=y1;y++){
      const fy=(y-mid)/unit;
      for(let x=x0,i=y*n+x0;x<=x1;x++,i++){
        if(z[i]<=0)continue;
        const fx=(x-mid)/unit;
        const alpha=clamp((density[i]-cut+.03)*unit*.17+.47,0,1)*clamp((.971-Math.hypot(fx,fy))*unit+.5,0,1);
        if(alpha<.01)continue;
        // Integrate the normal over the wet coating. A one-pixel derivative
        // can turn an oblique highlight into a row of equally spaced dots.
        let dx=(z[i-1]-z[i+1])*.5*unit,dy=(z[i-n]-z[i+n])*.5*unit;
        if(z[i-2]&&z[i+2]&&z[i-2*n]&&z[i+2*n]){
          const sx=(z[i-2]-z[i+2])*.5+(z[i-n-2]-z[i-n+2]+z[i+n-2]-z[i+n+2])*.25;
          const sy=(z[i-2*n]-z[i+2*n])*.5+(z[i-2*n-1]-z[i+2*n-1]+z[i-2*n+1]-z[i+2*n+1])*.25;
          dx=.25*dx+.1875*unit*sx;dy=.25*dy+.1875*unit*sy;
        }
        const j=i*3,oreX=coating[j]/128,oreY=coating[j+1]/128,gr=coating[j+2]/128;
        const rough=.15+.14*clamp(z[i]/.24,0,1);
        const nx=dx+rough*oreX,ny=dy+rough*oreY;
        const inv=1/Math.hypot(nx,ny,1),xx=(cs*nx-sn*ny)*inv,yy=(sn*nx+cs*ny)*inv;
        const address=3*(clamp(Math.round((.5+.5*yy)*(lensSize-1)),0,lensSize-1)*lensSize+
          clamp(Math.round((.5+.5*xx)*(lensSize-1)),0,lensSize-1));
        const facing=clamp(.5-.34*xx-.55*yy,0,1);
        const shade=.83+.16*clamp(z[i]/.24,0,1)-.035*gr;
        const plane=clamp(.39+.55*z[i]+.23*xx-.16*yy,.15,.91);
        const iron=1.2+6.9*facing*facing+7.1*plane+16*gr+.08*(p.dance?.[20]||0)*Math.max(0,lens[address]-26);
        for(let ch=0;ch<3;ch++)pixels[4*i+ch]=shade*lens[address+ch]+iron;
        pixels[4*i+3]=alpha*255;
        if(alpha>.5){count++;sx+=x;sy+=y;}
      }
    }
    this.bodyCentre=count?[sx/count,sy/count]:[mid,mid];this.visibleArea=count/(unit*unit);
    this.ctx.putImageData(this.image,0,0);
  }
}

