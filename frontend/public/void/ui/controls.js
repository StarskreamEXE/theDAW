import { BY_KEY, DEST_KEYS, normalize, denormalize } from '../params.js';
export function el(tag,cls='',text='') {const e=document.createElement(tag);e.className=cls;if(text)e.textContent=text;return e;}
export function format(spec,value) {
  if(spec.key==='crushRate'&&value>=spec.max)return 'FULL';
  if(spec.options)return spec.options[Math.round(value)]??String(value);
  if(spec.unit==='Hz')return value>=1000?(value/1000).toFixed(2)+' kHz':value.toFixed(value<10?2:0)+' Hz';
  if(spec.unit==='s')return value<1?(value*1000).toFixed(0)+' ms':value.toFixed(2)+' s';
  if(spec.step===1)return String(Math.round(value));
  return value.toFixed(spec.unit==='dB'?1:2)+(spec.unit?' '+spec.unit:'');
}
export function knob(key,state,{label,size=74}={}) {
  const spec=BY_KEY.get(key),root=el('div','knob-control');root.dataset.param=key;
  const caption=el('span','control-label',label??spec.label),dial=el('div','knob');
  dial.style.width=dial.style.height=`${size}px`;dial.tabIndex=0;dial.role='slider';
  dial.setAttribute('aria-label',label??spec.label);dial.setAttribute('aria-valuemin',spec.min);dial.setAttribute('aria-valuemax',spec.max);
  const img=el('img');img.src='./assets/knob.png';img.alt='';img.draggable=false;
  const pointer=el('span','knob-pointer'),readout=el('output','readout');
  const ns='http://www.w3.org/2000/svg',ring=document.createElementNS(ns,'svg'),arc=document.createElementNS(ns,'path'),dot=document.createElementNS(ns,'circle');
  ring.setAttribute('viewBox','0 0 100 100');ring.classList.add('knob-modulation');ring.setAttribute('aria-hidden','true');
  arc.setAttribute('fill','none');arc.setAttribute('stroke','currentColor');arc.setAttribute('stroke-width','2.7');arc.setAttribute('stroke-linecap','round');
  dot.setAttribute('r','2.3');dot.setAttribute('fill','currentColor');ring.append(arc,dot);ring.style.opacity='0';
  dial.append(img,pointer,ring);root.append(caption,dial,readout);
  let drag=null,wheelTimer=null;
  function apply(n){state.set({[key]:denormalize(spec,n)});}
  function end(cancel=false){if(!drag)return;drag=null;cancel?state.cancel():state.commit();dial.classList.remove('dragging');}
  dial.addEventListener('pointerdown',e=>{
    if(e.button!==0)return;e.preventDefault();state.begin();drag={y:e.clientY,n:normalize(spec,state.params[key])};
    dial.setPointerCapture(e.pointerId);dial.classList.add('dragging');dial.focus({preventScroll:true});
  });
  dial.addEventListener('pointermove',e=>{if(drag)apply(drag.n+(drag.y-e.clientY)/(e.shiftKey?1600:220));});
  dial.addEventListener('pointerup',()=>end());dial.addEventListener('pointercancel',()=>end(true));
  dial.addEventListener('lostpointercapture',()=>end());
  dial.addEventListener('dblclick',()=>state.change({[key]:spec.default}));
  dial.addEventListener('wheel',e=>{
    if(document.activeElement!==dial)return;e.preventDefault();state.begin();
    apply(normalize(spec,state.params[key])-Math.sign(e.deltaY)*(e.shiftKey?.001:.015));
    clearTimeout(wheelTimer);wheelTimer=setTimeout(()=>state.commit(),220);
  },{passive:false});
  dial.addEventListener('keydown',e=>{
    if(e.key==='Escape'){end(true);return;}
    const d={ArrowUp:1,ArrowRight:1,ArrowDown:-1,ArrowLeft:-1,PageUp:10,PageDown:-10}[e.key];
    if(d!==undefined){e.preventDefault();state.begin();apply(normalize(spec,state.params[key])+d*(e.shiftKey?.001:.01));state.commit();}
    if(e.key==='Home'||e.key==='End'){e.preventDefault();state.change({[key]:e.key==='Home'?spec.min:spec.max});}
  });
  state.subscribe(p=>{
    const n=normalize(spec,p[key]);dial.style.setProperty('--angle',`${-135+n*270}deg`);
    readout.textContent=format(spec,p[key]);dial.setAttribute('aria-valuenow',String(p[key]));dial.setAttribute('aria-valuetext',readout.textContent);
  });
  return root;
}
export function toggle(key,state,label) {
  const spec=BY_KEY.get(key),b=el('button','hardware-button',label??spec.label);b.type='button';b.dataset.param=key;
  b.addEventListener('click',()=>state.change({[key]:state.params[key]>=.5?0:1}));
  state.subscribe(p=>{b.classList.toggle('on',p[key]>=.5);b.setAttribute('aria-pressed',String(p[key]>=.5));});return b;
}
export function choice(key,state,label) {
  const spec=BY_KEY.get(key),wrap=el('label','choice'),name=el('span','control-label',label??spec.label),s=el('select');
  for(let i=0;i<(spec.options??[]).length;i++){const o=el('option','',spec.options[i]);o.value=String(i);s.append(o);}
  s.setAttribute('aria-label',label??spec.label);s.addEventListener('change',()=>state.change({[key]:Number(s.value)}));
  state.subscribe(p=>{s.value=String(p[key]);});wrap.append(name,s);return wrap;
}
export function numberControl(key,state) {
  const spec=BY_KEY.get(key),wrap=el('label','numeric-control'),label=el('span','',spec.label),input=el('input');
  input.type='number';input.min=String(spec.min);input.max=String(spec.max);input.step=String(spec.step);
  input.setAttribute('aria-label',spec.label);input.addEventListener('focus',()=>state.begin());
  input.addEventListener('change',()=>{const n=Number(input.value);if(Number.isFinite(n))state.set({[key]:n});state.commit();});
  input.addEventListener('blur',()=>state.commit());
  state.subscribe(p=>{if(document.activeElement!==input)input.value=String(p[key]);});wrap.append(label,input);return wrap;
}
export function sequencerPad(i,state) {
  const root=el('div','seq-step'),b=el('button','seq-pad'),n=el('span','step-index',String(i+1).padStart(2,'0')),v=el('span','step-value');
  b.type='button';b.setAttribute('aria-label',`Step ${i+1} enabled`);b.append(n,v);
  b.addEventListener('click',()=>state.change({['gate'+i]:1-state.params['gate'+i]}));
  const slider=el('input','step-slider');slider.type='range';slider.min='-1';slider.max='1';slider.step='.01';slider.setAttribute('aria-label',`Step ${i+1} value`);
  slider.addEventListener('pointerdown',()=>state.begin());slider.addEventListener('input',()=>{state.begin();state.set({['step'+i]:Number(slider.value)});});
  slider.addEventListener('change',()=>state.commit());slider.addEventListener('pointercancel',()=>state.cancel());
  state.subscribe(p=>{b.classList.toggle('on',!!p['gate'+i]);b.setAttribute('aria-pressed',String(!!p['gate'+i]));v.textContent=p['step'+i].toFixed(2);slider.value=String(p['step'+i]);});
  root.append(b,slider);root.dataset.step=String(i);return root;
}

/** Actual processed value is a purple moving arc; the metal pointer remains the base value. */
export function updateKnobTelemetry(packet,params) {
  for(const root of document.querySelectorAll('.knob-control[data-param]')) {
    const key=root.dataset.param,destination=DEST_KEYS.indexOf(key),ring=root.querySelector('.knob-modulation');
    if(!ring||destination<1)continue;
    const spec=BY_KEY.get(key),base=normalize(spec,params[key]),value=normalize(spec,packet.effective[destination]);
    if(!Number.isFinite(value)||Math.abs(base-value)<.002){ring.style.opacity='0';continue;}
    ring.style.opacity='1';
    const a=(-135+270*base-90)*Math.PI/180,b=(-135+270*value-90)*Math.PI/180;
    const x0=50+46*Math.cos(a),y0=50+46*Math.sin(a),x1=50+46*Math.cos(b),y1=50+46*Math.sin(b);
    ring.querySelector('path').setAttribute('d',`M ${x0} ${y0} A 46 46 0 ${Math.abs(value-base)*270>180?1:0} ${value>base?1:0} ${x1} ${y1}`);
    const dot=ring.querySelector('circle');dot.setAttribute('cx',x1);dot.setAttribute('cy',y1);
  }
}
