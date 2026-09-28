import { PARAMS, DEFAULTS, DEST_KEYS, BY_KEY, sanitize } from './params.js';

const TAU = Math.PI * 2;
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
const frac = x => x - Math.floor(x);
const finite = x => Number.isFinite(x) ? x : 0;
const LN1000 = Math.log(1000);
const ROUTES = Array.from({length:8},(_,i)=>({src:`r${i}src`,dst:`r${i}dst`,amt:`r${i}amt`,bip:`r${i}bip`,on:`r${i}on`}));
const LFOS = [1,2].map(i=>({rate:`lfo${i}Rate`,shape:`lfo${i}Shape`,sync:`lfo${i}Sync`,division:`lfo${i}Division`,phase:`lfo${i}Phase`}));
const STEPS=Array.from({length:8},(_,i)=>`step${i}`);
const GATES=Array.from({length:8},(_,i)=>`gate${i}`);


function blep(t, dt) {
  if (t < dt) { t /= dt; return t+t-t*t-1; }
  if (t > 1-dt) { t = (t-1)/dt; return t*t+t+t+1; }
  return 0;
}
function noiseAt(seed, cycle) {
  let x = (seed ^ Math.imul(cycle | 0, 0x9e3779b1)) | 0;
  x ^= x << 13; x ^= x >>> 17; x ^= x << 5;
  return (x >>> 0) / 2147483648 - 1;
}
function shapeLfo(phase, shape, seed, cycle) {
  switch (Math.round(shape)) {
    case 1: return 1 - 4 * Math.abs(phase-.5);
    case 2: return phase*2-1;
    case 3: return phase<.5 ? 1 : -1;
    case 4: return noiseAt(seed, cycle);
    default: return Math.sin(TAU*phase);
  }
}

/** Shared deterministic DSP: used unchanged by the AudioWorklet and Node tests.
 * Incoming base params are physical units. Patch amounts offset normalized
 * destination travel. Eight fixed voices, eight patch slots, eight sequencer steps.
 * No arrays, objects, or closures are allocated in the steady-state sample loop;
 * event handling and block/telemetry work are separate bounded operations.
 */
export class VoidDSP {
  constructor(sampleRate, options={}) {
    if (!Number.isFinite(sampleRate) || sampleRate < 8000 || sampleRate > 384000)
      throw new RangeError('Invalid sample rate');
    this.sr = sampleRate;
    this.state = sanitize(options.params);
    this.smooth = { ...this.state };
    this.activeParams=[];this.blockTargets={...this.state};this.blockArrays={};
    this.alpha = 1-Math.exp(-1/(.008*sampleRate));
    this.modAlpha = 1-Math.exp(-1/(.005*sampleRate));
    this.bypassAlpha = 1-Math.exp(-1/(.005*sampleRate));
    this.power = this.state.power;
    this.frame = 0;
    this.beat = finite(options.beat ?? 0);
    this.playing = options.playing !== false;
    this.phases = new Float64Array(2);
    this.cycles = new Float64Array(2);
    this.modTarget = new Float64Array(13);
    this.mod = new Float64Array(13);
    this.sources = new Float64Array(8);
    this.effective = new Float64Array(13);
    this.follower = 0; this.sequence = 0; this.step = 0;
    this.velocity = 0; this.modwheel = 0; this.bend = 0;
    this.sustainPedal = false;
    this.age = 0;
    this.voices = Array.from({length:8},()=>({note:-1,channel:0,velocity:0,phase:0,fmPhase:0,env:0,stage:0,age:0,held:false}));
    this.ic1 = new Float64Array(2); this.ic2 = new Float64Array(2);
    this.held = new Float64Array(2); this.holdPhase=1;
    this.delayLength = Math.ceil(sampleRate*2)+4;
    this.delay = [new Float32Array(this.delayLength),new Float32Array(this.delayLength)];
    this.delayPos=0;
    this.dcX=new Float64Array(2); this.dcY=new Float64Array(2);
    this.events=[]; this.eventIndex=0;
    this.wave = new Float32Array(2048);
    this.waveR = new Float32Array(2048);
    this.modWave = new Float32Array(256);
    this.wavePos=0; this.modPos=0; this.modCounter=0;
    this.rms=0; this.peak=0;
    if (Array.isArray(options.events)) for (const event of options.events) this.schedule(event);
  }
  setParams(p) {
    this.state=sanitize({...this.state,...p});
  }
  schedule(event) {
    if (!event || !Number.isFinite(event.frame) || event.frame<0) return false;
    if (!['midi','transport','panic','params','trigger'].includes(event.type)) return false;
    // Bound queued work. Do not silently run an unbounded MIDI/event backlog.
    if (this.events.length-this.eventIndex>=8192) { this.panic(); return false; }
    if(this.eventIndex>2048) { this.events=this.events.slice(this.eventIndex); this.eventIndex=0; }
    const e={...event,frame:Math.round(event.frame)};
    let i=this.events.length;
    while(i>this.eventIndex && this.events[i-1].frame>e.frame) i--;
    this.events.splice(i,0,e);
    return true;
  }
  panic() {
    for (const v of this.voices) { v.stage=0; v.env=0; v.note=-1; v.held=false; }
    this.sustainPedal=false; this.velocity=0;
    this.delay[0].fill(0); this.delay[1].fill(0);
    this.ic1.fill(0);this.ic2.fill(0);this.dcX.fill(0);this.dcY.fill(0);
  }
  midi(data) {
    if (!data || data.length<1) return;
    const status=Number(data[0])&0xf0, channel=Number(data[0])&15;
    const a=clamp(Number(data[1])||0,0,127), b=clamp(Number(data[2])||0,0,127);
    if(status===0x90 && b>0) {
      // Repeated note-on retriggers that pitch/channel rather than leaking voices.
      let v=this.voices.find(v=>v.stage && v.note===a && v.channel===channel)
        ?? this.voices.find(v=>v.stage===0);
      if(!v) v=this.voices.reduce((old,v)=>v.age<old.age?v:old,this.voices[0]);
      Object.assign(v,{note:a,channel,velocity:b/127,phase:0,fmPhase:0,stage:1,env:0,held:true,age:++this.age});
      this.velocity=b/127;
    } else if(status===0x80 || (status===0x90 && b===0)) {
      for(const v of this.voices) if(v.note===a && v.channel===channel && v.stage) {
        v.held=false; if(!this.sustainPedal) v.stage=4;
      }
    } else if(status===0xb0) {
      if(a===1) this.modwheel=b/127;
      else if(a===64) {
        this.sustainPedal=b>=64;
        if(!this.sustainPedal) for(const v of this.voices) if(!v.held&&v.stage) v.stage=4;
      } else if(a===120) this.panic();
      else if(a===123) { for(const v of this.voices) {v.held=false;if(v.stage)v.stage=4;} }
    } else if(status===0xe0) this.bend=clamp(((b*128+a)-8192)/8192,-1,1)*2;
  }
  applyEvent(e) {
    if(e.type==='midi') this.midi(e.data);
    else if(e.type==='panic') this.panic();
    else if(e.type==='trigger') { this.midi([0x90,60,100]); }
    else if(e.type==='params') this.setParams(e.params);
    else if(e.type==='transport') {
      if(Number.isFinite(e.beat)) this.beat=e.beat;
      if(typeof e.playing==='boolean') this.playing=e.playing;
      if(Number.isFinite(e.bpm)) this.state.bpm=clamp(e.bpm,20,300);
      if(e.reset) {this.phases.fill(0);this.cycles.fill(0);}
    }
  }
  value(key,i,automation) {
    const a=automation?.[key];
    const v=a?.length ? a[a.length===1?0:i] : this.state[key];
    return Number.isFinite(v) ? v : DEFAULTS[key];
  }
  target(key,destination) {
    const p=BY_KEY.get(key), base=this.smooth[key];
    const n=p.curve==='log' ? Math.log(Math.max(p.min,base)/p.min)/Math.log(p.max/p.min) : (base-p.min)/(p.max-p.min);
    const m=clamp(n+this.mod[destination],0,1);
    return p.curve==='log' ? p.min*(p.max/p.min)**m : p.min+(p.max-p.min)*m;
  }
  prepareBlock(automation,offset) {
    this.activeParams.length=0;
    for(const spec of PARAMS) {
      const a=automation[spec.key];this.blockArrays[spec.key]=a;
      const v=clamp(this.value(spec.key,offset,automation),spec.min,spec.max);
      this.blockTargets[spec.key]=v;
      if(spec.options||spec.kind==='toggle')this.smooth[spec.key]=Math.round(v);
      else if((a&&a.length>1)||Math.abs(v-this.smooth[spec.key])>1e-6)this.activeParams.push(spec);
      else this.smooth[spec.key]=v;
    }
  }
  process(inputs, outputs, automation={}, startFrame=this.frame) {
    const outL=outputs[0],outR=outputs[1]??outL;
    if(!outL) return;
    const n=outL.length, inL=inputs[0], inR=inputs[1]??inL;
    this.frame=startFrame;
    // Most controls are static for a block. Only smoothing/automated controls
    // enter the per-sample loop; routing selectors are k-rate by contract.
    this.prepareBlock(automation,0);
    let sum=0,peak=0;
    for(let i=0;i<n;i++,this.frame++) {
      while(this.eventIndex<this.events.length && this.events[this.eventIndex].frame<=this.frame) {
        const event=this.events[this.eventIndex++];
        this.applyEvent(event);
        if(event.type==='params'||event.type==='transport')this.prepareBlock(automation,i);
      }
      for(const spec of this.activeParams) {
        const a=this.blockArrays[spec.key];
        const v=a&&a.length>1?clamp(finite(a[i]),spec.min,spec.max):this.blockTargets[spec.key];
        this.smooth[spec.key]+=this.alpha*(v-this.smooth[spec.key]);
      }
      const p=this.smooth;
      const xL=finite(inL?.[i]??0),xR=finite(inR?.[i]??0);
      const amp=Math.max(Math.abs(xL),Math.abs(xR));
      const fc=1-Math.exp(-1/((amp>this.follower?p.followerAttack:p.followerRelease)*this.sr));
      this.follower+=(amp-this.follower)*fc;
      this.sources[4]=clamp(this.follower*p.followerGain,0,1);
      const run=this.playing&&p.clockRun>0.5;
      for(let l=0;l<2;l++) {
        const j=l+1,keys=LFOS[l];
        let phase, cycle;
        if(p[keys.sync]) {
          const pos=this.beat/p[keys.division]+p[keys.phase];
          phase=frac(pos);cycle=Math.floor(pos);
        } else {
          if(run) {
            const pos=this.phases[l]+p[keys.rate]/this.sr;
            this.cycles[l]+=Math.floor(pos);this.phases[l]=frac(pos);
          }
          const offset=this.phases[l]+p[keys.phase];
          phase=frac(offset);cycle=this.cycles[l]+Math.floor(offset);
        }
        this.sources[j]=shapeLfo(phase,p[keys.shape],j*3719,cycle);
      }
      this.step=((Math.floor(this.beat/p.seqDivision)%8)+8)%8;
      const seqTarget=p[GATES[this.step]] ? p[STEPS[this.step]]:0;
      const slew=p.seqSlew<=0?1:1-Math.exp(-1/(p.seqSlew*this.sr));
      this.sequence+=(seqTarget-this.sequence)*slew;
      this.sources[5]=this.sequence;
      let envMax=0;
      for(const v of this.voices) {
        if(v.stage===1) {v.env+=1/(p.attack*this.sr);if(v.env>=1){v.env=1;v.stage=2;}}
        else if(v.stage===2) {v.env=p.sustain+(v.env-p.sustain)*Math.exp(-LN1000/(p.decay*this.sr));if(Math.abs(v.env-p.sustain)<.0001)v.stage=3;}
        else if(v.stage===3) v.env=p.sustain;
        else if(v.stage===4) {v.env*=Math.exp(-LN1000/(p.release*this.sr));if(v.env<.00001){v.env=0;v.stage=0;v.note=-1;}}
        envMax=Math.max(envMax,v.env);
      }
      this.sources[3]=envMax;this.sources[6]=this.velocity;this.sources[7]=this.modwheel;
      this.modTarget.fill(0);
      for(let r=0;r<8;r++) {
        const keys=ROUTES[r],s=p[keys.src],d=p[keys.dst];
        if(!p[keys.on]||!s||!d)continue;
        let v=this.sources[s];
        const naturallyBipolar=s===1||s===2||s===5;
        if(p[keys.bip]) {if(!naturallyBipolar)v=v*2-1;}
        else if(naturallyBipolar)v=(v+1)*.5;
        this.modTarget[d]+=v*p[keys.amt];
      }
      for(let d=1;d<13;d++){
        this.mod[d]+=this.modAlpha*(this.modTarget[d]-this.mod[d]);
        this.effective[d]=Math.abs(this.mod[d])<1e-9?this.smooth[DEST_KEYS[d]]:this.target(DEST_KEYS[d],d);
      }
      const cutoff=clamp(this.effective[1],20,Math.min(20000,this.sr*.45));
      const q=this.effective[2],drive=this.effective[3],bits=this.effective[4];
      // The top rate setting is FULL/bypass, including 88.2/96/192 kHz hosts.
      const rate=this.effective[5]>=48000?this.sr:Math.min(this.sr,this.effective[5]);
      const time=this.effective[6],feedback=this.effective[7],pan=this.effective[8];
      let synth=0;
      for(const v of this.voices) if(v.stage) {
        const f=clamp(440*2**((v.note-69+this.effective[9]+this.bend)/12),1,this.sr*.45);
        v.fmPhase=frac(v.fmPhase+Math.min(this.sr*.45,f*p.fmRatio)/this.sr);
        const dt=clamp(f*(1+this.effective[10]*Math.sin(TAU*v.fmPhase))/this.sr,.000001,.45);
        v.phase=frac(v.phase+dt);
        const saw=2*v.phase-1-blep(v.phase,dt);
        const pulse=(v.phase<.5?1:-1)+blep(v.phase,dt)-blep(frac(v.phase+.5),dt);
        synth+=((1-this.effective[11])*saw+this.effective[11]*pulse)*v.env*v.velocity;
      }
      synth*=p.synthOn*this.effective[12]*.3535533905932738;
      const g=Math.tan(Math.PI*cutoff/this.sr),k=1/q,a1=1/(1+g*(g+k));
      const driveGain=10**(drive/20),quant=2**(bits-1);
      this.holdPhase+=rate/this.sr;
      const sampleNow=this.holdPhase>=1;
      if(sampleNow)this.holdPhase-=Math.floor(this.holdPhase);
      const delaySamples=clamp(time*this.sr,1,this.delayLength-2);
      let read=this.delayPos-delaySamples;
      if(read<0)read+=this.delayLength;
      const ri=Math.floor(read),rf=read-ri,rj=(ri+1)%this.delayLength;
      const gain=10**(p.output/20);
      this.power+=this.bypassAlpha*(p.power-this.power);
      for(let ch=0;ch<2;ch++) {
        const input=ch===0?xL:xR;
        let v=input+synth;
        const dry=v;
        const v1=a1*(this.ic1[ch]+g*(v-this.ic2[ch]));
        const v2=this.ic2[ch]+g*v1;
        this.ic1[ch]=finite(2*v1-this.ic1[ch]);this.ic2[ch]=finite(2*v2-this.ic2[ch]);
        if(p.filterOn) v=p.filterMode===0?v2:p.filterMode===1?v-k*v1-v2:p.filterMode===2?v1:v-k*v1;
        if(drive>.001) v=Math.tanh(v*driveGain)/Math.tanh(driveGain);
        if(sampleNow) this.held[ch]=bits>=15.99?v:Math.round(clamp(v,-8,8)*quant)/quant;
        v=this.held[ch];
        const echo=this.delay[ch][ri]*(1-rf)+this.delay[ch][rj]*rf;
        this.delay[ch][this.delayPos]=clamp(finite(v+Math.tanh(echo)*feedback),-8,8);
        v=v*(1-p.delayMix)+echo*p.delayMix;
        // DC rejection only on wet path; exact dry remains available.
        const dc=v-this.dcX[ch]+.997*this.dcY[ch];this.dcX[ch]=v;this.dcY[ch]=dc;
        const wet=(drive>.001||bits<15.99||rate<this.sr)?dc:v;
        v=(dry*(1-p.mix)+wet*p.mix)*gain;
        if(ch===0&&pan>0)v*=Math.cos(pan*Math.PI*.5);
        if(ch===1&&pan<0)v*=Math.cos(-pan*Math.PI*.5);
        v=finite(input*(1-this.power)+v*this.power);
        // Fail-safe ceiling, not a substitute for proper master limiting.
        v=clamp(v,-8,8);
        if(ch===0)outL[i]=v;else outR[i]=v;
        peak=Math.max(peak,Math.abs(v));sum+=v*v;
      }
      this.delayPos=(this.delayPos+1)%this.delayLength;
      this.wave[this.wavePos]=outL[i];this.waveR[this.wavePos]=outR[i];
      this.wavePos=(this.wavePos+1)%this.wave.length;
      if(++this.modCounter>=Math.max(1,Math.floor(this.sr/120))) {
        this.modCounter=0;this.modWave[this.modPos]=this.sources[1];this.modPos=(this.modPos+1)%this.modWave.length;
      }
      if(run)this.beat+=p.bpm/(60*this.sr);
    }
    this.rms=Math.sqrt(sum/Math.max(1,n*2));this.peak=peak;
  }
}
