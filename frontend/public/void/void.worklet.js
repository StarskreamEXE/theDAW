import { VoidDSP } from './dsp.js';
import { PARAMS } from './params.js';

class VoidProcessor extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    return PARAMS.map(p=>({name:p.key,defaultValue:p.default,minValue:p.min,maxValue:p.max,
      automationRate:(p.options||p.kind==='toggle')?'k-rate':'a-rate'}));
  }
  constructor(options) {
    super();
    this.core=new VoidDSP(sampleRate,options.processorOptions??{});
    this.disposed=false;this.telemetryEnabled=options.processorOptions?.telemetry!==false;
    this.nextTelemetry=0;this.seq=0;
    this.port.onmessage=({data:d})=>{
      if(!d||typeof d!=='object')return;
      if(d.type==='dispose'){this.disposed=true;this.core.panic();}
      else if(d.type==='telemetry')this.telemetryEnabled=!!d.enabled;
      else if(d.type==='event'){
        const e=d.event;
        if(e&&typeof e==='object')this.core.schedule(e);
      } else if(d.type==='sync'){
        // Acknowledgement lets an offline host guarantee event delivery before render.
        this.port.postMessage({type:'synced',id:d.id});
      }
    };
  }
  process(inputs,outputs,parameters) {
    if(this.disposed)return false;
    const out=outputs[0];if(!out?.length)return true;
    this.core.process(inputs[0]??[],out,parameters,currentFrame);
    if(this.telemetryEnabled && currentFrame>=this.nextTelemetry) {
      this.nextTelemetry=currentFrame+Math.round(sampleRate/20);
      this.port.postMessage({type:'telemetry',seq:++this.seq,frame:currentFrame,sampleRate,
        wave:this.core.wave,waveR:this.core.waveR,wavePos:this.core.wavePos,
        modWave:this.core.modWave,modPos:this.core.modPos,sources:this.core.sources,
        effective:this.core.effective,rms:this.core.rms,peak:this.core.peak,
        beat:this.core.beat,step:this.core.step});
    }
    return true;
  }
}
registerProcessor('gantasmo-void-v1',VoidProcessor);
