// A Lagrangian sheet suspended in a carrier liquid. Equal-mass samples exchange
// momentum and resist compression. Only neighbouring samples exert capillary tension.
// Positions, rather than a prescribed contour or a translated centre, reach the glass.
const h=.205, wall=.95, restDensity=2.35;
const clamp=(x,lo,hi)=>Math.max(lo,Math.min(hi,x));

export class Liquid {
  constructor(){this.reset();}
  reset(){
    const p=this.points=[];
    for(let ring=0;ring<=4;ring++){
      const count=ring===0?1:Math.round(2*Math.PI*ring);
      for(let j=0;j<count;j++){
        const a=2*Math.PI*(j/count+ring*.137),r=ring*.085;
        const u=r*Math.cos(a),v=r*Math.sin(a);
        const x=u*1.16+.64*v*v-.022,y=v*.86+.041*Math.sin(u*10);
        p.push({x,y,band:clamp(Math.floor((x/.35+1)*4),0,7),vx:0,vy:0,density:0,near:0});
      }
    }
    this.centre=[0,0];this.flight=[0,0];this.wallReturn=[0,0];this.impact=0;this.contact=[0,1,0];this.strain=[1,0,0,0];
    this.pairs=[];this.bud=[1,0,0,0,0,0];this.budAge=-1;this.budWait=1.15;
  }
  release(lobes){
    this.reset();
    // Release a contiguous sheet with the centre, principal axis and velocity
    // of the supported mass. A long gap between gravity parcels must not seed
    // a shower of disconnected particles when the support is removed.
    let mass=0,cx=0,cy=0,vx=0,vy=0;
    for(const a of lobes){const m=a.size*a.size;mass+=m;cx+=a.x*m;cy+=a.y*m;vx+=a.vx*m;vy+=a.vy*m;}
    cx/=mass;cy/=mass;vx/=mass;vy/=mass;
    let xx=0,xy=0,yy=0;
    for(const a of lobes){const m=a.size*a.size/mass,x=a.x-cx,y=a.y-cy;xx+=m*x*x;xy+=m*x*y;yy+=m*y*y;}
    const axis=.5*Math.atan2(2*xy,xx-yy),c=Math.cos(axis),s=Math.sin(axis);
    const stretch=clamp(1+Math.sqrt((xx-yy)**2+4*xy*xy)*2.4,1,1.39);
    for(const p of this.points){
      const u=p.x*stretch,v=p.y/stretch;
      p.x=cx+c*u-s*v;p.y=cy+s*u+c*v;
      const r=Math.hypot(p.x,p.y);
      if(r>.93){p.x*=.93/r;p.y*=.93/r;}
      p.vx=vx-cx*.46;p.vy=vy-cy*.46;
    }
    this.measure();
  }
  measure(){
    let x=0,y=0,vx=0,vy=0;
    for(const p of this.points){x+=p.x;y+=p.y;vx+=p.vx;vy+=p.vy;}
    const count=this.points.length;
    this.centre=[x/count,y/count];this.flight=[vx/count,vy/count];
  }
  nudge(x,y,z=0,turn=0){
    const length=Math.hypot(x,y),dx=length?x/length:0,dy=length?y/length:0;
    if(length>.012){
      const strain=this.strain;
      // Tension has an axis, so opposite shakes stretch the same line of iron.
      const sign=(strain[0]*dx+strain[1]*dy)<0?-1:1;
      const sx=strain[0]*strain[3]*.4+sign*x,sy=strain[1]*strain[3]*.4+sign*y;
      const norm=Math.hypot(sx,sy)||1;strain[0]=sx/norm;strain[1]=sy/norm;
      strain[3]=Math.min(1,strain[3]+length*.67);
    }
    const returning=clamp(-(this.flight[0]*dx+this.flight[1]*dy),0,1);
    const coupling=1+.33*returning*clamp(this.strain[2]/.6,0,1);
    for(const p of this.points){
      const u=p.x-this.centre[0],v=p.y-this.centre[1];
      // The carrier loads the leading side first. Exchange between neighbours then
      // pulls the tail along. A shake normal to the display squeezes the sheet radially.
      const loading=1+clamp((u*dx+v*dy)*1.95,-.62,.62)
        *(1-.82*clamp((this.strain[2]-.14)/.62,0,1));
      // A reversal brings the carrier into contact with the trailing side.
      // Drag removes only momentum opposing the new stroke; a released or
      // perpendicular stroke keeps coasting.
      const opposing=Math.min(0,p.vx*dx+p.vy*dy);
      const transferred=-opposing*(1-Math.exp(-1.85*coupling*length));
      p.vx=clamp(p.vx+transferred*dx+x*(loading+coupling-1)-turn*v+z*u,-3.2,3.2);
      p.vy=clamp(p.vy+transferred*dy+y*(loading+coupling-1)+turn*u+z*v,-3.2,3.2);
    }
    this.impact=Math.min(1,this.impact+length*.12+Math.abs(z)*.18);
  }
  step(dt,field,hit,viscosity,heading,life,manual=0,poles=0,dance){
    const points=this.points,limit=points.length;
    const [cx,cy]=this.centre;
    const ax=Math.sin(heading+.42),ay=-Math.cos(heading+.42);
    const drag=Math.exp(-dt*(.40+.47*viscosity));
    const recoil=this.wallReturn,bleed=1-Math.exp(-dt/(.19+.11*viscosity));
    const returnX=recoil[0]*bleed,returnY=recoil[1]*bleed;
    recoil[0]-=returnX;recoil[1]-=returnY;
    this.impact*=Math.exp(-dt*3.8);
    const strain=this.strain;
    strain[3]*=Math.exp(-dt*2.4);
    strain[2]+=(strain[3]-strain[2])*(1-Math.exp(-dt*21));
    // A rotating, traceless contraction elongates one axis and draws the other
    // in. Its forces sum to zero about the centre of mass, including in silence.
    const stress=(1-field*.66)*(1-this.impact)*Math.min(1,life)*2.7*Math.sin(life*1.2);
    const a=stress*Math.cos(life*.75),b=stress*Math.sin(life*.75);
    // Surface tension transmits load across the neck. A rapid alternating
    // stroke can otherwise pump the two banks farther apart on every cycle.
    // This stress has zero net force and leaves the free centre in flight.
    let xx=0,xy=0,yy=0;
    for(const p of points){const u=p.x-cx,v=p.y-cy;xx+=u*u;xy+=u*v;yy+=v*v;}
    xx/=limit;xy/=limit;yy/=limit;
    const anisotropy=Math.hypot(xx-yy,2*xy),axis=.5*Math.atan2(2*xy,xx-yy);
    const ux=Math.cos(axis),uy=Math.sin(axis),rms=Math.sqrt((xx+yy+anisotropy)*.5);
    const elongation=clamp((rms-.205)/.145,0,1),neckTension=elongation*(1-.79*manual);
    for(const p of points){
      const x=p.x-cx,y=p.y-cy,r=Math.hypot(x,y);
      const along=x*ax+y*ay,across=x*(-ay)+y*ax;
      // A field gradient elongates the free surface along the magnetic axis. Two
      // locally stronger poles draw off tips; their populations can exchange freely.
      const pole=.33*Math.tanh(along/.17);
      const pull=(pole-along)*field*(1-manual)*5.5,focus=-across*field*(1-manual)*7;
      const collect=Math.max(0,r-.26)*(13+field*9);
      const radial=(hit*.20-collect)/Math.max(.08,r);
      const bound=dance.phrase*2.1,orbit=dance.twist*4.4;
      const mx=(.72*Math.sin(poles)-p.x)*manual*7+dance.vx*.65+bound*(.45*dance.sway-cx)-orbit*y;
      const my=(-.72*Math.cos(poles)-p.y)*manual*7-dance.vy*(.36+.32*along)+bound*(.14*Math.sin(life*.7)-cy)+orbit*x;
      const nearGlass=1+clamp(1.8*(x*this.contact[0]+y*this.contact[1]),-.58,.58);
      const offset=x*ux+y*uy,rate=(p.vx-this.flight[0])*ux+(p.vy-this.flight[1])*uy;
      const capillary=-neckTension*(67*offset+(offset*rate>0?7.2*rate:0));
      p.vx=(p.vx+returnX*nearGlass+dt*ux*capillary+dt*(ax*pull-ay*focus+x*radial+a*x+b*y+mx))*drag;
      p.vy=(p.vy+returnY*nearGlass+dt*uy*capillary+dt*(ay*pull+ax*focus+y*radial+b*x-a*y+my))*drag;
      p.ox=p.x;p.oy=p.y;p.x+=dt*p.vx;p.y+=dt*p.vy;p.density=p.near=p.dx=p.dy=0;
    }
    // Double-density relaxation (Clavet et al.). The near pressure prevents clumping;
    // bounded negative pressure and neighbour viscosity keep a stretched neck cohesive.
    let used=0;
    for(let i=0;i<limit;i++){
      const a=points[i];
      for(let j=i+1;j<limit;j++){
        const b=points[j],x=b.x-a.x,y=b.y-a.y,d2=x*x+y*y;
        if(d2>=h*h||d2<1e-10)continue;
        const d=Math.sqrt(d2),q=1-d/h,q2=q*q;
        a.density+=q2;b.density+=q2;a.near+=q2*q;b.near+=q2*q;
        const pair=this.pairs[used]||(this.pairs[used]={});
        pair.a=a;pair.b=b;pair.x=x/d;pair.y=y/d;pair.q=q;used++;
      }
    }
    for(const p of points){p.pressure=clamp(105*(p.density-restDensity),-21,150);p.nearPressure=65*p.near;}
    for(let i=0;i<used;i++){
      const {a,b,x,y,q}=this.pairs[i];
      const separation=dt*dt*.5*q*(a.pressure+b.pressure+(a.nearPressure+b.nearPressure)*q);
      const transfer=dt*dt*(1.2+4.5*viscosity)*q;
      const dx=x*separation+(a.vx-b.vx)*transfer,dy=y*separation+(a.vy-b.vy)*transfer;
      a.dx-=dx;a.dy-=dy;b.dx+=dx;b.dy+=dy;
    }
    let impulseX=0,impulseY=0,normalLoad=0;
    for(const p of points){
      p.x+=p.dx;p.y+=p.dy;
      const r=Math.hypot(p.x,p.y),nx=p.x/(r||1),ny=p.y/(r||1);
      p.vx=clamp((p.x-p.ox)/dt,-3.4,3.4);p.vy=clamp((p.y-p.oy)/dt,-3.4,3.4);
      if(r>wall){
        p.x=wall*nx;p.y=wall*ny;
        const speed=Math.max(0,p.vx*nx+p.vy*ny);
        impulseX+=nx*speed;impulseY+=ny*speed;normalLoad+=speed;
        p.vx=(p.vx-1.31*speed*nx)*.97;p.vy=(p.vy-1.31*speed*ny)*.97;
        this.impact=Math.max(this.impact,Math.min(.85,speed*.25));
      }
    }
    const pressure=this.contact;pressure[2]*=Math.exp(-dt*3.65);
    if(normalLoad>.06){
      const n=Math.hypot(impulseX,impulseY)||1,load=1-Math.exp(-.65*normalLoad);
      if(load>pressure[2]*.5){pressure[0]=impulseX/n;pressure[1]=impulseY/n;}
      pressure[2]=Math.max(pressure[2],load);
      const nx=impulseX/n,ny=impulseY/n;
      const approach=this.flight[0]*nx+this.flight[1]*ny;
      if(approach>.33){
        const rebound=Math.min(.69,approach*.54)*load;
        if(rebound>-(recoil[0]*nx+recoil[1]*ny)){recoil[0]=-rebound*nx;recoil[1]=-rebound*ny;}
      }
    }
    this.stepBud(dt,viscosity,heading,field,hit,dance);
    this.measure();
  }
  stepBud(dt,viscosity,heading,field,hit,dance){
    const bud=this.bud;
    this.budWait=Math.max(0,this.budWait-dt);
    if(this.budAge<0){
      const impulse=this.strain[3],sound=(dance?.force||0)*Math.exp(-12*(dance?.hitAge??2));
      if(this.budWait>0||Math.max(impulse,sound*.85,field*.72)<.61)return;
      let x=impulse>.41?this.strain[0]:Math.sin(heading+.9),y=impulse>.41?this.strain[1]:-Math.cos(heading+.9);
      // The neighbouring parcel withdraws along the loaded edge. At the
      // glass the returning wave peels the neck toward the open carrier.
      if(this.centre[0]*x+this.centre[1]*y>.10){x=-x;y=-y;}
      bud[0]=x;bud[1]=y;this.budAge=0;this.budForce=clamp(.48+.44*impulse+.24*hit,.48,1);
    }
    this.budAge+=dt/(1.16+.61*viscosity);
    const t=this.budAge;
    const ease=x=>{x=clamp(x,0,1);return x*x*(3-2*x);};
    const feed=ease(t/.78),flight=feed*(1-ease((t-1.12)/1.37));
    bud[2]=this.budForce*flight;
    bud[3]=ease((t-.64)/.36)*(1-ease((t-1.35)/.56));
    bud[4]=Math.sin(t*2.65)*flight;
    bud[5]=.29*bud[2]**2.40;
    if(t>=2.50){this.budAge=-1;this.budWait=1.73+.96*viscosity;bud[2]=bud[3]=bud[4]=bud[5]=0;}
  }

}

