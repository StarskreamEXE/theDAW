import { PARAMS, DEFAULTS, BY_KEY, SOURCES, DESTINATIONS, sanitize } from './params.js';
import { ModuleState } from './ui/state.js';
import { el, knob, toggle, choice, numberControl, sequencerPad, format, updateKnobTelemetry } from './ui/controls.js';
import { CRT } from './ui/crt.js';
import { PatchBay } from './ui/cable.js';
import { DemoEngine, encodeWav, saveFile } from './demo.js';

const standalone=window.parent===window&&!new URLSearchParams(location.search).has('embedded');
const app=document.querySelector('#app'),module=el('section','module'),status=el('output','status','READY — no signal');
let port=null,engine=null,activeRoute=0,lastTelemetry=null;
const state=new ModuleState(DEFAULTS,patch=>{
  if(engine)engine.setParams(patch);
  if(port)port.postMessage({type:'change',patch});
  else if(!standalone)for(const[id,value]of Object.entries(patch))window.parent.postMessage({type:'updateValue',id,value},location.origin);
});
const say=message=>{status.textContent=String(message);};
const action=(text,fn,cls='plain-button')=>{const b=el('button',cls,text);b.type='button';b.addEventListener('click',()=>Promise.resolve().then(fn).catch(e=>say(e.message)));return b;};
const head=el('header','module-header'),brand=el('div','brand'),title=el('h1','','VOID'),subtitle=el('span','','PATCHABLE MODULATION / DESTRUCTION');brand.append(title,subtitle);
const badge=el('span','maker','GANTASMO');head.append(brand,badge);module.append(head);
const toolbar=el('div','toolbar');toolbar.append(toggle('power',state,'POWER'),toggle('synthOn',state,'SYNTH'),toggle('filterOn',state,'FILTER'),action('UNDO',()=>state.undo()),action('REDO',()=>state.redo()),action('PANIC',()=>{engine?.panic();port?.postMessage({type:'panic'});}));module.append(toolbar);
const scopes=el('div','scopes');
function scope(mode,label){const root=el('div','screen-module'),screen=el('div','screen'),canvas=el('canvas');
  canvas.setAttribute('aria-label',label);const bezel=el('img','bezel');bezel.src='./assets/crt-bezel.png';bezel.alt='';bezel.draggable=false;
  const glass=el('img','glass');glass.src='./assets/crt-glass.png';glass.alt='';screen.append(canvas,bezel,glass);root.append(screen);scopes.append(root);return{root,crt:new CRT(canvas,mode)};
}
const left=scope('wave','Output waveform'),right=scope('mod','Modulation trace');
// Transparent hit regions sit on the FIVE physical buttons already in each bezel.
function bezelButtons(scope,items){
  items.forEach(([label,run],i)=>{
    const b=action('',run,'crt-hit');b.setAttribute('aria-label',label);b.title=label;
    b.style.left=`${29.5+i*10-4}%`;scope.root.querySelector('.screen').append(b);
  });
}
bezelButtons(left,[['CRT waveform',()=>left.crt.setMode('wave')],['CRT spectrum',()=>left.crt.setMode('spectrum')],['CRT stereo XY',()=>left.crt.setMode('xy')],['CRT hold display',()=>{left.crt.hold=!left.crt.hold;say(left.crt.hold?'Left display held':'Left display running');}],['CRT clear trace',()=>left.crt.clear()]]);
bezelButtons(right,[['CRT LFO 1',()=>right.crt.setSource(1)],['CRT LFO 2',()=>right.crt.setSource(2)],['CRT envelope',()=>right.crt.setSource(3)],['CRT follower',()=>right.crt.setSource(4)],['CRT sequencer',()=>right.crt.setSource(5)]]);

const screenButtons=el('div','screen-buttons');for(const [mode,label]of[['wave','SCOPE'],['spectrum','SPECTRUM'],['xy','X–Y']])screenButtons.append(action(label,()=>left.crt.setMode(mode)));left.root.append(screenButtons);
const modButtons=el('div','screen-buttons');modButtons.append(toggle('lfo1Sync',state,'LFO 1 SYNC'),toggle('lfo2Sync',state,'LFO 2 SYNC'));right.root.append(modButtons);module.append(scopes);
const primary=el('div','primary-knobs');for(const key of['cutoff','resonance','drive','bits','delayTime','feedback','lfo1Rate','mix'])primary.append(knob(key,state));module.append(primary);
const performance=el('div','performance'),seq=el('section','sequencer'),seqHeader=el('div','section-header');
seqHeader.append(el('h2','','EIGHT-STEP MODULATION'),toggle('clockRun',state,'RUN'));seq.append(seqHeader);
const pads=el('div','pads');for(let i=0;i<8;i++)pads.append(sequencerPad(i,state));seq.append(pads);
const seqControls=el('div','seq-controls');seqControls.append(numberControl('bpm',state),numberControl('seqDivision',state),numberControl('seqSlew',state));seq.append(seqControls);
const sourceControls=el('section','source-controls');sourceControls.append(el('h2','','CONTROL SOURCES'),choice('lfo1Shape',state,'LFO 1 SHAPE'),choice('lfo2Shape',state,'LFO 2 SHAPE'),numberControl('lfo1Division',state),numberControl('lfo2Rate',state),numberControl('lfo2Division',state));performance.append(seq,sourceControls);module.append(performance);
const patchHeading=el('div','section-header');patchHeading.append(el('h2','','PATCH FIELD'),el('span','hint','DRAG A SOURCE TO A DESTINATION · DRAG A PLUG TO REPATCH'));module.append(patchHeading);
const bayContainer=el('div','patch-bay');module.append(bayContainer);
const patchEditor=el('div','patch-editor'),slotLabel=el('label','choice'),slotSelect=el('select');slotLabel.append(el('span','control-label','PATCH SLOT'),slotSelect);
for(let i=0;i<8;i++){const o=el('option','',String(i+1).padStart(2,'0'));o.value=String(i);slotSelect.append(o);}
const routeControls=el('div','route-controls');patchEditor.append(slotLabel,routeControls);module.append(patchEditor);
let routeViews=[];
// Build editors once. Hiding inactive ones avoids accumulating store subscriptions.
for(let i=0;i<8;i++){const v=el('div','route-fields');v.append(choice(`r${i}src`,state),choice(`r${i}dst`,state),knob(`r${i}amt`,state,{label:'DEPTH',size:56}),toggle(`r${i}bip`,state,'BIPOLAR'),toggle(`r${i}on`,state,'CONNECTED'));routeControls.append(v);routeViews.push(v);}
function selectRoute(i){activeRoute=i;slotSelect.value=String(i);routeViews.forEach((v,n)=>v.hidden=n!==i);bay?.select(i);}
let bay=null;bay=new PatchBay(bayContainer,state,selectRoute,say);slotSelect.addEventListener('change',()=>selectRoute(Number(slotSelect.value)));selectRoute(0);
const effective=el('div','effective-readout','DESTINATION VALUES APPEAR WHEN AUDIO IS RUNNING');module.append(effective);
const midiPanel=el('section','midi-panel'),keyboard=el('div','keyboard');midiPanel.append(el('h2','','VOICE AUDITION / MIDI'),keyboard);
const held=new Set(),keyMap={'a':48,'w':49,'s':50,'e':51,'d':52,'f':53,'t':54,'g':55,'y':56,'h':57,'u':58,'j':59,'k':60};
async function sendMidi(data){if(engine)await engine.midi(data);else if(port)port.postMessage({type:'midi',data});else say('Open this surface as the native VOID effect to route MIDI.');}
function on(note){if(held.has(note))return;held.add(note);if(!state.params.synthOn)state.change({synthOn:1});sendMidi([144,note,100]).catch(e=>say(e.message));}
function off(note){if(!held.delete(note))return;sendMidi([128,note,0]).catch(e=>say(e.message));}
function releaseKeys(){for(const n of [...held])off(n);}
['C','C♯','D','D♯','E','F','F♯','G','G♯','A','A♯','B','C'].forEach((label,i)=>{
  const b=el('button',label.includes('♯')?'black-key':'white-key',label);b.type='button';b.setAttribute('aria-label',`Play ${label} ${i===12?4:3}`);
  b.addEventListener('pointerdown',e=>{if(e.button!==0)return;b.setPointerCapture(e.pointerId);on(48+i);});b.addEventListener('pointerup',()=>off(48+i));b.addEventListener('pointercancel',()=>off(48+i));b.addEventListener('lostpointercapture',()=>off(48+i));
  b.addEventListener('keydown',e=>{if([' ','Enter'].includes(e.key)){e.preventDefault();on(48+i);}});b.addEventListener('keyup',e=>{if([' ','Enter'].includes(e.key)){e.preventDefault();off(48+i);}});keyboard.append(b);
});
let midiAccess=null;const midiInputs=new Map();
async function connectMidi(){
  if(!navigator.requestMIDIAccess)throw new Error('Web MIDI is unavailable in this browser');
  if(midiAccess){for(const input of midiInputs.values())input.onmidimessage=null;midiInputs.clear();midiAccess.onstatechange=null;midiAccess=null;say('MIDI input disconnected');return;}
  midiAccess=await navigator.requestMIDIAccess({sysex:false});
  const sync=()=>{for(const input of midiInputs.values())input.onmidimessage=null;midiInputs.clear();for(const input of midiAccess.inputs.values()){midiInputs.set(input.id,input);input.onmidimessage=e=>sendMidi(Array.from(e.data)).catch(err=>say(err.message));}say(`${midiInputs.size} MIDI input(s) connected`);};midiAccess.onstatechange=sync;sync();
}
midiPanel.append(action('MIDI INPUT',connectMidi),el('span','hint','COMPUTER KEYS A–K · ENABLE SYNTH TO HEAR MIDI'));module.append(midiPanel);
window.addEventListener('keydown',e=>{if(e.repeat||e.ctrlKey||e.metaKey||e.altKey||['INPUT','SELECT','TEXTAREA'].includes(document.activeElement?.tagName))return;if(keyMap[e.key.toLowerCase()]!==undefined){e.preventDefault();on(keyMap[e.key.toLowerCase()]);}});
window.addEventListener('keyup',e=>{const note=keyMap[e.key.toLowerCase()];if(note!==undefined)off(note);});window.addEventListener('blur',releaseKeys);
const details=el('details','advanced'),summary=el('summary','','ENGINE / ENVELOPE / FOLLOWER PARAMETERS'),groups=el('div','advanced-groups');
const excluded=new Set(['Sequencer','Clock']);
for(const name of [...new Set(PARAMS.map(p=>p.group))]){
  if(excluded.has(name)||name.startsWith('Patch '))continue;const group=el('section','parameter-group');group.append(el('h3','',name));
  for(const p of PARAMS.filter(p=>p.group===name))group.append(p.options?choice(p.key,state):p.kind==='toggle'?toggle(p.key,state):numberControl(p.key,state));groups.append(group);
}
details.append(summary,groups);module.append(details);
const presets=el('section','presets'),presetSelect=el('select');presetSelect.setAttribute('aria-label','Preset');
presets.append(el('h2','','PRESETS'),presetSelect);const presetName=el('input');presetName.type='text';presetName.maxLength=80;presetName.setAttribute('aria-label','New preset name');presets.append(presetName);
let factory=[],userPresets=[];
async function api(path,options={}){const response=await fetch('/api/void'+path,{...options,headers:{'Content-Type':'application/json',...options.headers}});if(!response.ok){let detail='';try{detail=(await response.json()).detail??'';}catch{}throw new Error(`Preset service ${response.status}${detail?': '+JSON.stringify(detail):''}`);}return response.status===204?null:response.json();}
function presetOptions(){presetSelect.replaceChildren(el('option','','Select preset…'));presetSelect.options[0].value='';for(const p of factory){const o=el('option','','FACTORY / '+p.name);o.value='factory:'+p.id;presetSelect.append(o);}for(const p of userPresets){const o=el('option','','USER / '+p.name);o.value='user:'+p.id;presetSelect.append(o);}}
async function refreshPresets(){userPresets=await api('/presets');presetOptions();say('User presets refreshed');}
presetSelect.addEventListener('change',async()=>{try{const[type,id]=presetSelect.value.split(':');if(!id)return;const p=type==='factory'?factory.find(p=>p.id===id):await api('/presets/'+encodeURIComponent(id));state.change(sanitize(p.params));say(`Loaded ${p.name}`);}catch(e){say(e.message);}});
presets.append(action('SAVE',async()=>{if(!presetName.value.trim())throw new Error('Enter a preset name');const p=await api('/presets',{method:'POST',body:JSON.stringify({name:presetName.value,version:1,params:state.params})});await refreshPresets();presetSelect.value='user:'+p.id;say('Preset saved');}),action('REFRESH',refreshPresets),action('EXPORT JSON',()=>saveFile(new Blob([JSON.stringify({format:'gantasmo-void',version:1,name:presetName.value.trim()||'VOID preset',params:state.params},null,2)],{type:'application/json'}),'void-preset.json')));
const importLabel=el('label','plain-button','IMPORT JSON'),importFile=el('input');importFile.type='file';importFile.accept='.json,application/json';importFile.hidden=true;importLabel.append(importFile);presets.append(importLabel);
importFile.addEventListener('change',async()=>{try{const f=importFile.files?.[0];if(!f)return;if(f.size>256*1024)throw new Error('Preset exceeds 256 KB');const p=JSON.parse(await f.text());if(p.format!=='gantasmo-void'||p.version!==1||!p.params||typeof p.params!=='object')throw new Error('Unsupported VOID preset format');for(const[k,v]of Object.entries(p.params))if(!BY_KEY.has(k)||typeof v!=='number'||!Number.isFinite(v))throw new Error('Invalid preset parameter: '+k);state.change(sanitize(p.params));say('Preset imported');}catch(e){say(e.message);}finally{importFile.value='';}});
module.append(presets);
const demoControls=el('div','demo-controls');
function telemetry(packet){lastTelemetry=packet;updateKnobTelemetry(packet,{...state.params,...state.display});left.crt.push(packet);right.crt.push(packet);bay.push(packet);for(const e of pads.children)e.classList.toggle('current',Number(e.dataset.step)===packet.step);
  const d=state.params[`r${activeRoute}dst`];effective.textContent=d?`${SOURCES[state.params[`r${activeRoute}src`]]} → ${DESTINATIONS[d]}  /  ${packet.effective[d].toFixed(2)}  /  DEPTH ${state.params[`r${activeRoute}amt`].toFixed(2)}`:'PATCH DISCONNECTED';
}
if(standalone){
  engine=new DemoEngine(state.params,telemetry);
  demoControls.append(el('span','hint','STANDALONE AUDITION — AUDIO STARTS ONLY WHEN REQUESTED'),action('START AUDIO',async()=>{await engine.ensure();say('Audio running');}));
  const fileLabel=el('label','plain-button','LOAD AUDIO'),file=el('input');file.type='file';file.accept='audio/*';file.hidden=true;fileLabel.append(file);demoControls.append(fileLabel);
  file.addEventListener('change',async()=>{try{if(file.files?.[0]){const d=await engine.load(file.files[0]);say(`${file.files[0].name} / ${d.toFixed(1)} s`);}}catch(e){say(e.message);}});
  demoControls.append(action('PLAY / LOOP',()=>engine.play()),action('STOP',()=>{engine.stop();releaseKeys();}),action('RENDER WAV',async()=>{say('Rendering…');saveFile(encodeWav(await engine.render()),'void-render.wav');say('Render complete');}));
}else demoControls.append(action('RESUME HOST AUDIO',()=>port?.postMessage({type:'resume'})));
module.append(demoControls,status);app.append(module);
fetch('./factory-presets.json').then(r=>{if(!r.ok)throw new Error('Factory preset file missing');return r.json();}).then(p=>{factory=p;presetOptions();}).catch(e=>say(e.message));
window.addEventListener('message',e=>{
  if(e.source!==window.parent||e.origin!==location.origin||!e.data)return;
  if(e.data.type==='VOID_CONNECT'&&e.ports[0]){
    port?.close();port=e.ports[0];port.onmessage=({data:d})=>{
      if(d?.type==='state'){state.fromHost(d.params,d.display??{});}
      else if(d?.type==='telemetry')telemetry(d.packet);
      else if(d?.type==='status')say(d.message);
    };port.start();port.postMessage({type:'ready'});port.postMessage({type:'height',height:Math.ceil(module.getBoundingClientRect().height)});
  } else if(e.data.type==='setValue'&&BY_KEY.has(e.data.id)&&Number.isFinite(e.data.value))state.fromHost({...state.params,[e.data.id]:e.data.value});
});
Promise.all([...document.images].map(img=>img.decode().catch(()=>{}))).then(()=>{if(!standalone)window.parent.postMessage({type:'gan-ready'},location.origin);});
window.addEventListener('pagehide',()=>{releaseKeys();for(const input of midiInputs.values())input.onmidimessage=null;if(midiAccess)midiAccess.onstatechange=null;left.crt.dispose();right.crt.dispose();bay.dispose();port?.close();engine?.dispose();});
// Test hooks expose local state, never application stores or other plugin instances.
if(new URLSearchParams(location.search).has('test'))window.voidTest={state,bay,engine,telemetry,selectRoute};
const pageSizeObserver=new ResizeObserver(()=>port?.postMessage({type:'height',height:Math.ceil(module.getBoundingClientRect().height)}));pageSizeObserver.observe(module);
window.addEventListener('pagehide',()=>pageSizeObserver.disconnect());
