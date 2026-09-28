import { sanitize } from './params.js';
export function encodeWav(buffer) {
  const channels=buffer.numberOfChannels,n=buffer.length,bytes=new ArrayBuffer(44+n*channels*2),v=new DataView(bytes);
  const text=(offset,s)=>{for(let i=0;i<s.length;i++)v.setUint8(offset+i,s.charCodeAt(i));};
  text(0,'RIFF');v.setUint32(4,36+n*channels*2,true);text(8,'WAVE');text(12,'fmt ');v.setUint32(16,16,true);v.setUint16(20,1,true);v.setUint16(22,channels,true);v.setUint32(24,buffer.sampleRate,true);v.setUint32(28,buffer.sampleRate*channels*2,true);v.setUint16(32,channels*2,true);v.setUint16(34,16,true);text(36,'data');v.setUint32(40,n*channels*2,true);
  const data=Array.from({length:channels},(_,c)=>buffer.getChannelData(c));
  for(let i=0,k=44;i<n;i++)for(let c=0;c<channels;c++,k+=2){const f=Math.max(-1,Math.min(1,data[c][i]));v.setInt16(k,f<0?f*32768:f*32767,true);}
  return new Blob([bytes],{type:'audio/wav'});
}
export function saveFile(blob,name){const url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),3000);}
/** Standalone audition harness only. The embedded surface never calls this class. */
export class DemoEngine {
  constructor(params,onTelemetry){this.params=sanitize(params);this.onTelemetry=onTelemetry;this.ctx=null;this.node=null;this.buffer=null;this.source=null;this.promise=null;}
  async ensure(){if(this.promise){await this.promise;await this.ctx.resume();return;}
    this.ctx=new AudioContext();
    this.promise=(async()=>{await this.ctx.audioWorklet.addModule(new URL('./void.worklet.js',import.meta.url));
      this.node=new AudioWorkletNode(this.ctx,'gantasmo-void-v1',{numberOfInputs:1,numberOfOutputs:1,outputChannelCount:[2],channelCount:2,channelCountMode:'explicit',parameterData:this.params,processorOptions:{params:this.params}});
      this.node.connect(this.ctx.destination);this.node.port.onmessage=e=>{if(e.data?.type==='telemetry')this.onTelemetry(e.data);};
      this.node.onprocessorerror=()=>console.error('VOID demo worklet stopped');await this.ctx.resume();
    })();
    try{await this.promise;}catch(e){this.promise=null;await this.ctx.close();this.ctx=null;throw e;}
  }
  setParams(patch){this.params=sanitize({...this.params,...patch});if(this.node)for(const[k,v]of Object.entries(patch))this.node.parameters.get(k)?.setValueAtTime(this.params[k],this.ctx.currentTime);}
  async midi(data){await this.ensure();this.node.port.postMessage({type:'event',event:{type:'midi',frame:Math.round(this.ctx.currentTime*this.ctx.sampleRate),data}});}
  panic(){this.node?.port.postMessage({type:'event',event:{type:'panic',frame:Math.round(this.ctx.currentTime*this.ctx.sampleRate)}});}
  async load(file){if(file.size>128*1024*1024)throw new Error('Audition file is larger than 128 MB');await this.ensure();this.stop();this.buffer=await this.ctx.decodeAudioData(await file.arrayBuffer());return this.buffer.duration;}
  async play(){await this.ensure();if(!this.buffer)throw new Error('Load an audio file first');this.stop();this.source=this.ctx.createBufferSource();this.source.buffer=this.buffer;this.source.loop=true;this.source.connect(this.node);this.source.start();}
  stop(){if(this.source){try{this.source.stop();}catch{}this.source.disconnect();this.source=null;}}
  async render(){
    const sr=this.buffer?.sampleRate??48000,duration=this.buffer?.duration??2,tail=2,ctx=new OfflineAudioContext(2,Math.ceil((duration+tail)*sr),sr);
    await ctx.audioWorklet.addModule(new URL('./void.worklet.js',import.meta.url));
    const events=this.buffer?[]:[{type:'midi',frame:0,data:[144,36,110]},{type:'midi',frame:Math.round(duration*sr),data:[128,36,0]}];
    const params={...this.params,...(!this.buffer?{synthOn:1}:{})};
    const node=new AudioWorkletNode(ctx,'gantasmo-void-v1',{numberOfInputs:1,numberOfOutputs:1,outputChannelCount:[2],channelCount:2,channelCountMode:'explicit',parameterData:params,processorOptions:{params,events,telemetry:false}});
    node.connect(ctx.destination);let source=null;
    if(this.buffer){source=ctx.createBufferSource();source.buffer=this.buffer;source.connect(node);source.start(0);}
    try{return await ctx.startRendering();}finally{source?.disconnect();node.disconnect();node.port.close();}
  }
  async dispose(){this.stop();this.node?.disconnect();this.node?.port.close();if(this.ctx&&this.ctx.state!=='closed')await this.ctx.close();}
}
