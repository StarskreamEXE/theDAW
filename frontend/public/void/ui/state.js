import { sanitize, BY_KEY } from '../params.js';
export class ModuleState {
  constructor(params,onWrite) {this.params=sanitize(params);this.display={};this.onWrite=onWrite;this.listeners=new Set();this.past=[];this.future=[];this.before=null;}
  subscribe(fn){this.listeners.add(fn);fn({...this.params,...this.display});return()=>this.listeners.delete(fn);}
  emit(){for(const f of this.listeners)f({...this.params,...this.display});}
  fromHost(params,display={}){this.params=sanitize(params);const valid=Object.fromEntries(Object.entries(display).filter(([k,v])=>BY_KEY.has(k)&&typeof v==='number'&&Number.isFinite(v)));const shown=sanitize({...this.params,...valid});this.display=Object.fromEntries(Object.keys(valid).map(k=>[k,shown[k]]));this.emit();}
  begin(){if(!this.before)this.before={...this.params};}
  set(patch){
    for(const [k,v]of Object.entries(patch))if(!BY_KEY.has(k)||typeof v!=='number'||!Number.isFinite(v))throw new TypeError(`Invalid parameter ${k}`);
    for(const k of Object.keys(patch))delete this.display[k];this.params=sanitize({...this.params,...patch});this.emit();this.onWrite(patch);
  }
  commit(){if(!this.before)return;
    if(JSON.stringify(this.before)!==JSON.stringify(this.params)){this.past.push(this.before);if(this.past.length>100)this.past.shift();this.future=[];}
    this.before=null;
  }
  cancel(){if(!this.before)return;const old=this.before;this.before=null;this.params=old;this.display={};this.emit();this.onWrite(old);}
  change(patch){this.begin();this.set(patch);this.commit();}
  undo(){this.commit();const p=this.past.pop();if(!p)return;this.future.push({...this.params});this.params=p;this.display={};this.emit();this.onWrite(p);}
  redo(){const p=this.future.pop();if(!p)return;this.past.push({...this.params});this.params=p;this.display={};this.emit();this.onWrite(p);}
}
