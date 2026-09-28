import { el } from './controls.js';
import { SOURCES, DESTINATIONS } from '../params.js';
const NS='http://www.w3.org/2000/svg';
function s(tag,attrs={}){const e=document.createElementNS(NS,tag);for(const[k,v]of Object.entries(attrs))e.setAttribute(k,String(v));return e;}
function curve(a,b){const sag=Math.min(145,45+Math.abs(b.x-a.x)*.16+Math.abs(b.y-a.y)*.12);return`M ${a.x} ${a.y} C ${a.x} ${a.y+sag}, ${b.x} ${b.y+sag}, ${b.x} ${b.y}`;}
export class PatchBay {
  constructor(container,state,onSelect,status){
    this.container=container;this.state=state;this.onSelect=onSelect;this.status=status;this.drag=null;this.active=0;this.telemetry=null;
    this.sources=new Map();this.destinations=new Map();this.groups=[];this.reduced=matchMedia('(prefers-reduced-motion: reduce)');
    const top=el('div','jack-bank sources'),bottom=el('div','jack-bank destinations');
    top.append(el('div','bank-label','MODULATION SOURCES'));bottom.append(el('div','bank-label','DESTINATIONS'));
    const createJack=(label,index,kind,bank,map)=>{
      const wrap=el('div','jack-wrap'),b=el('button','jack');b.type='button';b.dataset[kind]=String(index);b.setAttribute('aria-label',`${kind} ${label}`);
      const img=el('img');img.src='./assets/jack-empty.png';img.alt='';img.draggable=false;b.append(img);wrap.append(b,el('span','jack-label',label));bank.append(wrap);map.set(index,b);
      b.addEventListener('pointerdown',e=>this.startFromJack(e,kind,index));
      b.addEventListener('click',e=>{
        if(e.detail!==0)return;const slot=this.active;
        state.change({[`r${slot}${kind==='source'?'src':'dst'}`]:index,[`r${slot}on`]:1});this.onSelect(slot);
      });
    };
    SOURCES.slice(1).forEach((label,i)=>createJack(label,i+1,'source',top,this.sources));
    DESTINATIONS.slice(1).forEach((label,i)=>createJack(label,i+1,'destination',bottom,this.destinations));
    this.svg=s('svg',{class:'cable-layer','aria-label':'Patch cables'});this.svg.style.overflow='visible';
    const defs=s('defs');const filter=s('filter',{id:'cable-glow',x:'-50%',y:'-50%',width:'200%',height:'220%'});filter.append(s('feGaussianBlur',{stdDeviation:3}));defs.append(filter);this.svg.append(defs);
    for(let i=0;i<8;i++){
      const g=s('g',{'data-route':i}),glow=s('path',{class:'cable-glow',fill:'none',stroke:'#b477ef','stroke-width':15,filter:'url(#cable-glow)'}),body=s('path',{class:'cable-body',fill:'none',stroke:'#18101f','stroke-width':13});
      const metal=s('path',{fill:'none',stroke:'#71637e','stroke-width':9}),purple=s('path',{fill:'none',stroke:'#8654b5','stroke-width':6}),braid=s('path',{fill:'none',stroke:'#dbc9e6','stroke-width':2,'stroke-dasharray':'1 9'}),pulse=s('path',{fill:'none',stroke:'#f2dfff','stroke-width':3,'stroke-dasharray':'2 68'});
      const hit=s('path',{class:'cable-hit',fill:'none',stroke:'transparent','stroke-width':22});hit.style.pointerEvents='stroke';hit.style.cursor='pointer';hit.addEventListener('click',()=>{this.active=i;this.onSelect(i);this.draw();});
      const plugA=this.plug(i,'source'),plugB=this.plug(i,'destination');
      g.append(glow,body,metal,purple,braid,pulse,hit,plugA,plugB);this.svg.append(g);this.groups.push({g,paths:[glow,body,metal,purple,braid,pulse,hit],glow,pulse,plugA,plugB});
    }
    container.append(top,bottom,this.svg);
    this.observer=new ResizeObserver(()=>this.draw());this.observer.observe(container);
    this.unsubscribe=state.subscribe(()=>this.draw());
    this.svg.addEventListener('pointermove',e=>this.move(e));this.svg.addEventListener('pointerup',e=>this.finish(e));this.svg.addEventListener('pointercancel',()=>this.cancel());
    this.onEscape=e=>{if(e.key==='Escape'&&this.drag){e.preventDefault();this.cancel();}};window.addEventListener('keydown',this.onEscape);
    this.lastPulse=0;this.animate=this.animate.bind(this);this.raf=requestAnimationFrame(this.animate);
  }
  plug(slot,end){const g=s('g',{class:'cable-plug',role:'button',tabindex:0,'aria-label':`Move patch ${slot+1} ${end}`});
    const image=s('image',{href:'./assets/plug.png',width:58.4,height:36.8,x:-3.2,y:-12});image.style.pointerEvents='none';
    const hit=s('circle',{r:19,fill:'transparent'});g.append(image,hit);g.style.pointerEvents='all';g.style.cursor='grab';
    g.addEventListener('pointerdown',e=>this.start(e,slot,end));g.addEventListener('keydown',e=>{
      if(e.key==='Enter'||e.key===' '){e.preventDefault();this.active=slot;this.onSelect(slot);this.status('Edit this patch using the source and destination selectors.');}
      if(e.key==='Delete'||e.key==='Backspace'){e.preventDefault();this.state.change({[`r${slot}on`]:0});}
    });return g;
  }
  coordinates(e){const r=this.container.getBoundingClientRect();return{x:e.clientX-r.left,y:e.clientY-r.top};}
  point(kind,index){const jack=(kind==='source'?this.sources:this.destinations).get(index);if(!jack)return null;const b=jack.getBoundingClientRect(),r=this.container.getBoundingClientRect();return{x:b.left+b.width/2-r.left,y:b.top+b.height/2-r.top};}
  startFromJack(e,kind,index){if(e.button!==0)return;
    let slot=-1;
    if(kind==='destination')slot=Array.from({length:8},(_,i)=>i).find(i=>this.state.params[`r${i}on`]&&this.state.params[`r${i}dst`]===index)??-1;
    if(slot>=0){this.start(e,slot,'destination');return;}
    if(kind==='destination'){this.status('Drag from a source jack, or choose a source in the patch editor.');return;}
    slot=Array.from({length:8},(_,i)=>i).find(i=>!this.state.params[`r${i}on`])??-1;
    if(slot<0){this.status('All eight patch slots are used. Disconnect a cable first.');return;}
    this.state.begin();this.state.set({[`r${slot}src`]:index,[`r${slot}dst`]:0,[`r${slot}on`]:1,[`r${slot}amt`]:.25});
    this.start(e,slot,'destination');
  }
  start(e,slot,end){if(e.button!==0)return;e.preventDefault();e.stopPropagation();this.state.begin();
    this.active=slot;this.drag={slot,end,pointerId:e.pointerId,point:this.coordinates(e)};this.onSelect(slot);
    this.svg.style.pointerEvents='all';this.svg.setPointerCapture(e.pointerId);this.container.classList.add('patching');this.draw();
  }
  move(e){if(!this.drag||e.pointerId!==this.drag.pointerId)return;this.drag.point=this.coordinates(e);this.draw();}
  dropTarget(point,end){let best=null,distance=32;const map=end==='source'?this.sources:this.destinations;
    for(const [index]of map){const q=this.point(end,index),d=Math.hypot(q.x-point.x,q.y-point.y);if(d<distance){best=index;distance=d;}}
    return best;
  }
  finish(e){if(!this.drag)return;const d=this.drag,target=this.dropTarget(this.coordinates(e),d.end);
    if(target!==null)this.state.set({[`r${d.slot}${d.end==='source'?'src':'dst'}`]:target,[`r${d.slot}on`]:1});
    else this.state.set({[`r${d.slot}on`]:0});
    this.state.commit();this.clearDrag();this.status(target===null?'Patch disconnected.':'Patch routed.');
  }
  cancel(){this.state.cancel();this.clearDrag();this.status('Patch move cancelled.');}
  clearDrag(){const id=this.drag?.pointerId;this.drag=null;this.svg.style.pointerEvents='none';this.container.classList.remove('patching');if(id!==undefined&&this.svg.hasPointerCapture(id))this.svg.releasePointerCapture(id);this.draw();}
  select(slot){this.active=slot;this.draw();}
  push(packet){this.telemetry=packet;}
  draw(){const r=this.container.getBoundingClientRect();if(!r.width)return;this.svg.setAttribute('viewBox',`0 0 ${r.width} ${r.height}`);this.svg.setAttribute('width',r.width);this.svg.setAttribute('height',r.height);
    for(let i=0;i<8;i++){
      const p={...this.state.params,...this.state.display},g=this.groups[i],drag=this.drag?.slot===i?this.drag:null;
      let a=this.point('source',p[`r${i}src`]),b=this.point('destination',p[`r${i}dst`]);
      if(drag){if(drag.end==='source')a=drag.point;else b=drag.point;}
      const visible=(p[`r${i}on`]||drag)&&a&&b;g.g.style.display=visible?'':'none';if(!visible)continue;
      const path=curve(a,b);for(const line of g.paths)line.setAttribute('d',path);
      g.plugA.setAttribute('transform',`translate(${a.x} ${a.y}) rotate(75)`);g.plugB.setAttribute('transform',`translate(${b.x} ${b.y}) rotate(75)`);
      g.g.style.opacity=i===this.active?'1':'.72';g.g.classList.toggle('selected',i===this.active);
    }
    const target=this.drag?this.dropTarget(this.drag.point,this.drag.end):null;
    for(const [i,jack]of this.sources)jack.classList.toggle('snap-target',this.drag?.end==='source'&&target===i);
    for(const [i,jack]of this.destinations){jack.classList.toggle('snap-target',this.drag?.end==='destination'&&target===i);jack.classList.toggle('connected',Array.from({length:8},(_,n)=>n).some(n=>this.state.params[`r${n}on`]&&this.state.params[`r${n}dst`]===i));}
  }
  animate(now){this.raf=requestAnimationFrame(this.animate);if(document.hidden||now-this.lastPulse<33)return;this.lastPulse=now;
    for(let i=0;i<8;i++){const p={...this.state.params,...this.state.display},g=this.groups[i],energy=Math.abs((this.telemetry?.sources[p[`r${i}src`]]??0)*p[`r${i}amt`]);
      g.glow.style.opacity=String(.18+energy*.65);g.pulse.style.opacity=String(.25+energy*.75);
      if(!this.reduced.matches)g.pulse.setAttribute('stroke-dashoffset',String(-(now*.025*(.4+energy))%70));
    }
  }
  dispose(){cancelAnimationFrame(this.raf);this.observer.disconnect();this.unsubscribe();window.removeEventListener('keydown',this.onEscape);}
}
