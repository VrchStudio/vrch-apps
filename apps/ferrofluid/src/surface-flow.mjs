// A material-coordinate sheet carries capillary waves and transports the oil
// coating. Pressure is supplied by the live pose; both displays integrate the
// same field independently, without sending a texture on the frame channel.
export const flowCols=37,flowRows=27;
const count=flowCols*flowRows;
const clamp=(v,a,b)=>Math.min(b,Math.max(a,v));

export class SurfaceFlow{
  constructor(){
    for(const key of ['height','speed','next','vx','vy','u','v','nextU','nextV','crest']){
      this[key]=new Float32Array(count);
    }
    this.tap=this.wall=this.low=this.snare=this.lean=this.pour=0;
    this.frontAge=1;this.force=0;this.origin=.5;
  }
  step(p,elapsed){
    const dt=clamp(elapsed,0,.10);
    if(!dt)return;
    const d=p.dance||[],low=Math.max(0,d[19]||0),snare=d[20]||0;
    const lean=d[0]||0,pour=d[1]||0,visc=p.viscosity??.5;
    const kick=Math.max(0,low-this.low),slap=Math.max(0,snare-this.snare);
    const tap=p.tap||0,contact=p.contact||[0,0,0],wall=contact[2];
    const hand=Math.max(0,tap-this.tap),impact=Math.max(0,wall-this.wall);
    const local=p.angle||0,cs=Math.cos(local),sn=Math.sin(local);
    const wallU=.5+.30*(cs*contact[0]+sn*contact[1]),wallV=.5+.32*(-sn*contact[0]+cs*contact[1]);
    this.tap=tap;this.wall=wall;
    const side=clamp(.5+.24*(d[16]||0)+.09*lean,.17,.83);
    this.frontAge+=dt;
    const swing=Math.max(kick,.82*hand,slap*.64,.73*impact);
    if(swing>.073&&(this.frontAge>.19||swing>this.force*1.45)){
      this.frontAge=0;this.force=clamp(2.4*swing,.16,1.2);this.origin=slap>kick?.73:side;
      this.originY=impact>.16?wallV:slap>kick?.37:.67;
      if(impact>Math.max(kick,slap,hand))this.origin=wallU;
    }
    const eye=.52+.21*Math.sin(.79*(p.intentTime??p.life))+.07*lean;
    const drift=clamp((lean-this.lean)/dt,-3,3),rise=clamp((pour-this.pour)/dt,-3,3);
    this.low=low;this.snare=snare;this.lean=lean;this.pour=pour;
    const steps=Math.max(1,Math.ceil(dt/.012)),h=dt/steps,edge=flowCols-1,rows=flowRows-1;
    const wave=.70-.18*visc,wx=wave*wave*edge*edge,wy=wave*wave*rows*rows;
    const drag=Math.exp(-h*(3.7+2.0*visc));
    for(let pass=0;pass<steps;pass++){
      for(let y=1;y<rows;y++)for(let x=1;x<edge;x++){
        const i=y*flowCols+x,u=x/edge,v=y/rows;
        const xx=u-side,yy=v-.67,ss=u-.73,tt=v-.37;
        const source=Math.exp(-70*xx*xx-109*yy*yy),shoulder=Math.exp(-115*ss*ss-83*tt*tt);
        if(pass===0){
          this.speed[i]+=(5.40*kick+4.8*hand)*source+4.1*slap*shoulder;
          if(impact>.002)this.speed[i]+=5*impact*Math.exp(-65*((u-wallU)**2+(v-wallV)**2));
        }
        const z=this.height[i],slopeX=(this.height[i+1]-this.height[i-1])*edge*.5;
        const slopeY=(this.height[i+flowCols]-this.height[i-flowCols])*rows*.5;
        const lap=wx*(this.height[i+1]+this.height[i-1]-2*z)+wy*(this.height[i+flowCols]+this.height[i-flowCols]-2*z);
        this.speed[i]=(this.speed[i]+h*(lap-9*z))*drag;
        this.next[i]=clamp(z+h*this.speed[i],-.17,.21);
        // A bank rising beside its neighbour rolls the intervening oil in a
        // recirculating eddy. An impact adds outward flow along the wave.
        const dx=u-eye,dy=v-.52,eddy=Math.exp(-14*dx*dx-17*dy*dy);
        const spin=(.56+.54*rise+.44*drift+1.12*low)*eddy;
        const vx=-spin*dy-.72*slopeX+.135*drift*source;
        const vy=spin*dx-.72*slopeY+.055*(1-(p.release||0))-.12*rise*shoulder;
        const follow=1-Math.exp(-h/(.12+.14*visc));
        this.vx[i]+=(vx-this.vx[i])*follow;this.vy[i]+=(vy-this.vy[i])*follow;
        const du=clamp(this.vx[i],-.69,.69)*h,dv=clamp(this.vy[i],-.69,.69)*h;
        const gx=clamp(x-du*edge,0,edge-.001),gy=clamp(y-dv*rows,0,rows-.001);
        const a=Math.floor(gx),b=Math.floor(gy),j=b*flowCols+a,fx=gx-a,fy=gy-b;
        const A=(1-fx)*(1-fy),B=fx*(1-fy),C=(1-fx)*fy,D=fx*fy;
        const carry=Math.exp(-h*.64);
        this.nextU[i]=clamp(carry*(A*this.u[j]+B*this.u[j+1]+C*this.u[j+flowCols]+D*this.u[j+flowCols+1]-du),-.145,.145);
        this.nextV[i]=clamp(carry*(A*this.v[j]+B*this.v[j+1]+C*this.v[j+flowCols]+D*this.v[j+flowCols+1]-dv),-.145,.145);
      }
      [this.height,this.next]=[this.next,this.height];
      [this.u,this.nextU]=[this.nextU,this.u];[this.v,this.nextV]=[this.nextV,this.v];
    }
    // A travelling pressure crest rolls the surface normal toward the light
    // and back in sequence. It outruns the heavier bulk displacement.
    if(this.frontAge<.41){
      const front=.038+1.45*this.frontAge,decay=Math.exp(-6.4*this.frontAge)*this.force;
      for(let y=1;y<rows;y++)for(let x=1;x<edge;x++){
        const radius=Math.hypot(x/edge-this.origin,.75*(y/rows-this.originY));
        const k=(radius-front)/.057;
        this.crest[y*flowCols+x]=decay*(Math.exp(-k*k)-.46*Math.exp(-((k+1.45)**2)));
      }
    }else this.crest.fill(0);
  }
}

