const PHOSPHOR='#d9ee4a';
function ordered(array,pos){const out=new Float32Array(array.length);for(let i=0;i<array.length;i++)out[i]=array[(i+pos)%array.length];return out;}
/** Real FFT magnitudes, UI thread only. Windowed data; DC omitted by renderer. */
export function spectrum(samples) {
  const n=2**Math.floor(Math.log2(samples.length));const re=new Float64Array(n),im=new Float64Array(n);
  for(let i=0;i<n;i++)re[i]=samples[i]*(.5-.5*Math.cos(2*Math.PI*i/(n-1)));
  for(let i=1,j=0;i<n;i++){let bit=n>>1;for(;j&bit;bit>>=1)j^=bit;j^=bit;if(i<j){const a=re[i];re[i]=re[j];re[j]=a;}}
  for(let len=2;len<=n;len<<=1){const ang=-2*Math.PI/len,wr=Math.cos(ang),wi=Math.sin(ang);
    for(let i=0;i<n;i+=len){let ur=1,ui=0;for(let j=0;j<len/2;j++){
      const a=i+j,b=a+len/2,vr=re[b]*ur-im[b]*ui,vi=re[b]*ui+im[b]*ur;
      re[b]=re[a]-vr;im[b]=im[a]-vi;re[a]+=vr;im[a]+=vi;
      const next=ur*wr-ui*wi;ui=ur*wi+ui*wr;ur=next;
    }}
  }
  const mags=new Float32Array(n/2);for(let i=0;i<mags.length;i++)mags[i]=20*Math.log10(Math.max(1e-7,Math.hypot(re[i],im[i])*4/n));return mags;
}
export class CRT {
  constructor(canvas,mode='wave') {
    this.canvas=canvas;this.ctx=canvas.getContext('2d');this.mode=mode;this.packet=null;this.arrived=0;this.hold=false;this.source=1;this.history=new Float32Array(128);this.historyPos=0;
    this.trace=document.createElement('canvas');this.t=this.trace.getContext('2d');this.last=performance.now();this.lastFrame=0;this.spectrum=null;
    this.observer=new ResizeObserver(()=>this.resize());this.observer.observe(canvas);this.resize();
    this.running=true;this.tick=this.tick.bind(this);this.raf=requestAnimationFrame(this.tick);
  }
  resize(){const r=this.canvas.getBoundingClientRect(),dpr=Math.min(2,devicePixelRatio||1);this.w=Math.max(180,Math.round(r.width*dpr));this.h=Math.max(120,Math.round(r.height*dpr));this.canvas.width=this.trace.width=this.w;this.canvas.height=this.trace.height=this.h;}
  setMode(mode){this.mode=mode;this.t.clearRect(0,0,this.w,this.h);}
  setSource(source){this.source=source;this.history.fill(0);this.historyPos=0;this.setMode('mod');}
  clear(){this.packet=null;this.t.clearRect(0,0,this.w,this.h);}
  push(packet){if(this.hold)return;this.history[this.historyPos]=packet.sources[this.source]??0;this.historyPos=(this.historyPos+1)%this.history.length;this.packet=packet;this.arrived=performance.now();this.samples=ordered(packet.wave,packet.wavePos);this.right=ordered(packet.waveR,packet.wavePos);this.modSamples=this.source===1?ordered(packet.modWave,packet.modPos):ordered(this.history,this.historyPos);this.spectrum=spectrum(this.samples);}
  warp(x,y){const nx=x*2-1,ny=y*2-1;return[(.5+nx*(1+.05*ny*ny)*.5)*this.w,(.5+ny*(1+.04*nx*nx)*.5)*this.h];}
  path(ctx,points){ctx.beginPath();for(let i=0;i<points.length;i++){const[x,y]=this.warp(points[i][0],points[i][1]);i?ctx.lineTo(x,y):ctx.moveTo(x,y);}ctx.stroke();}
  tick(now){if(!this.running)return;this.raf=requestAnimationFrame(this.tick);if(document.hidden||now-this.lastFrame<33)return;this.lastFrame=now;
    const dt=Math.min(.15,(now-this.last)/1000);this.last=now;const c=this.ctx,t=this.t,w=this.w,h=this.h;
    const live=this.packet&&(this.hold||now-this.arrived<800),points=[];
    t.globalCompositeOperation='destination-in';t.fillStyle=`rgba(0,0,0,${Math.exp(-dt/.09)})`;t.fillRect(0,0,w,h);t.globalCompositeOperation='source-over';
    t.strokeStyle=PHOSPHOR;t.lineWidth=Math.max(1.3,w/340);t.shadowColor=PHOSPHOR;t.shadowBlur=w*.018;
    if(live&&this.mode==='wave'){
      const a=this.samples;let start=0;for(let i=1;i<a.length/2;i++)if(a[i-1]<=0&&a[i]>0){start=i;break;}
      const count=Math.min(a.length-start,Math.max(256,Math.floor(a.length/2)));
      for(let i=0;i<count;i++)points.push([.045+.91*i/(count-1),.53-Math.max(-1,Math.min(1,a[start+i]))*.34]);
    }else if(live&&this.mode==='spectrum'){
      const a=this.spectrum,n=a.length;for(let i=0;i<120;i++){const bin=Math.max(1,Math.min(n-1,Math.round(Math.exp(i/119*Math.log(n-1)))));points.push([.045+.91*i/119,.83-Math.max(0,Math.min(1,(a[bin]+90)/90))*.64]);}
    }else if(live&&this.mode==='xy'){
      for(let i=0;i<this.samples.length;i+=3)points.push([.5+Math.max(-1,Math.min(1,this.samples[i]))*.34,.5-Math.max(-1,Math.min(1,this.right[i]))*.34]);
    }else if(live&&this.mode==='mod'){
      const a=this.modSamples;for(let i=0;i<a.length;i++)points.push([.045+.91*i/(a.length-1),.53-a[i]*.30]);
    }else points.push([.05,.53],[.95,.53]);
    t.globalAlpha=live?1:.2;this.path(t,points);t.globalAlpha=1;
    c.fillStyle='#0a110b';c.fillRect(0,0,w,h);
    const glow=c.createRadialGradient(w*.5,h*.48,5,w*.5,h*.5,w*.65);glow.addColorStop(0,'#202717');glow.addColorStop(1,'#040806');c.fillStyle=glow;c.fillRect(0,0,w,h);
    c.lineWidth=1;c.strokeStyle='rgba(190,210,76,.105)';for(let x=.08;x<.95;x+=.105)this.path(c,Array.from({length:17},(_,i)=>[x,.13+i*.045]));for(let y=.16;y<.91;y+=.11)this.path(c,Array.from({length:17},(_,i)=>[.04+i*.0575,y]));
    c.drawImage(this.trace,0,0);c.fillStyle='rgba(0,0,0,.15)';for(let y=0;y<h;y+=4)c.fillRect(0,y,w,1);
    c.font=`${Math.max(10,w*.034)}px ui-monospace,monospace`;c.fillStyle=PHOSPHOR;
    const title=this.mode==='mod'?'MOD / '+(['','LFO 1','LFO 2','ENVELOPE','FOLLOWER','SEQUENCER'][this.source]??'LFO 1'):this.mode==='xy'?'STEREO / X–Y':this.mode==='spectrum'?'OUTPUT / SPECTRUM':'OUTPUT / OSCILLOSCOPE';
    c.fillText(title,w*.065,h*.115);c.font=`${Math.max(9,w*.028)}px ui-monospace,monospace`;
    const rms=live?20*Math.log10(Math.max(1e-6,this.packet.rms)):-120;
    c.fillText(live?(rms<-90?'SILENCE':rms.toFixed(1)+' dBFS RMS'):'READY / NO SIGNAL',w*.065,h*.92);
    if(live)c.fillText('STEP '+String(this.packet.step+1).padStart(2,'0'),w*.70,h*.92);
    const shade=c.createRadialGradient(w*.5,h*.5,w*.2,w*.5,h*.5,w*.68);shade.addColorStop(0,'transparent');shade.addColorStop(1,'rgba(0,0,0,.8)');c.fillStyle=shade;c.fillRect(0,0,w,h);
  }
  dispose(){this.running=false;cancelAnimationFrame(this.raf);this.observer.disconnect();}
}
