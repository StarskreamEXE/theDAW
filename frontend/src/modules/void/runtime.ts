import type { RackEffectInstance } from '../../lib/rackEffects';
import { VOID_DEFAULTS, VOID_PARAMS } from './schema';
import type { AutomationPoint, VoidEvent, VoidParams, VoidRuntime, VoidTelemetry } from './types';

const loadCache = new WeakMap<BaseAudioContext, Promise<void>>();
const pending = new WeakMap<BaseAudioContext, Set<Promise<void>>>();
const failures = new WeakMap<BaseAudioContext, Error[]>();
const runtimes = new WeakMap<RackEffectInstance, VoidRuntime>();
const registry = new Map<string, Set<VoidRuntime>>();
const byKey = new Map(VOID_PARAMS.map(p => [p.key, p]));
export const voidAssetBase = `${(import.meta as ImportMeta & { env?: { BASE_URL?: string } }).env?.BASE_URL ?? '/'}void/`;

export function cleanVoidParams(raw: VoidParams): VoidParams {
  const p = { ...VOID_DEFAULTS };
  for (const d of VOID_PARAMS) {
    const v = raw[d.key];
    if (typeof v !== 'number' || !Number.isFinite(v)) continue;
    const n = Math.max(d.min, Math.min(d.max, v));
    p[d.key] = d.step === 1 ? Math.round(n) : n;
  }
  return p;
}
export function ensureVoidModule(ctx: BaseAudioContext): Promise<void> {
  let promise = loadCache.get(ctx);
  if (!promise) {
    promise = ctx.audioWorklet
      ? ctx.audioWorklet.addModule(`${voidAssetBase}void.worklet.js`)
      : Promise.reject(new Error('VOID requires AudioWorklet in a secure Electron/HTTPS/localhost context'));
    loadCache.set(ctx, promise);
    void promise.catch(() => loadCache.delete(ctx));
  }
  return promise;
}
/** Call before OfflineAudioContext.startRendering, including rack export paths. */
export async function awaitVoidEffects(ctx: BaseAudioContext): Promise<void> {
  await Promise.all(Array.from(pending.get(ctx) ?? []));
  const errors = failures.get(ctx);
  if (errors?.length) throw new Error(`VOID could not initialize: ${errors.map(e => e.message).join('; ')}`);
}
export function bindVoidInstance(entryId: string, instance: RackEffectInstance): void {
  const rt = runtimes.get(instance);
  if (!rt || rt.offline || rt.disposed) return;
  let set = registry.get(entryId);
  if (!set) { set = new Set(); registry.set(entryId, set); }
  set.add(rt);
}
/** Existing EffectControls idPrefix includes its ChainEntry.id. Ambiguous matches
 * intentionally return null instead of sending MIDI to a different effect. */
export function resolveVoidRuntime(entryIdOrPrefix: string): VoidRuntime | null {
  const direct = registry.get(entryIdOrPrefix);
  if (direct) return [...direct].reverse().find(rt => !rt.disposed) ?? null;
  const matches = [...registry].filter(([id, items]) => entryIdOrPrefix.includes(id) && [...items].some(rt => !rt.disposed));
  return matches.length === 1 ? [...matches[0][1]].reverse().find(rt => !rt.disposed) ?? null : null;
}
export function sendVoidMidi(entryId: string, data: number[], when?: number): boolean {
  const rt = resolveVoidRuntime(entryId); if (!rt) return false; rt.midi(data, when); return true;
}
export function syncVoidTransport(entryId: string, beat: number, bpm: number, playing: boolean, when?: number): boolean {
  const rt = resolveVoidRuntime(entryId); if (!rt) return false; rt.transport(beat, bpm, playing, when); return true;
}
export function makeVoid(ctx: BaseAudioContext, initial: VoidParams): RackEffectInstance {
  const input = ctx.createGain(), output = ctx.createGain(), temporaryDry = ctx.createGain(), wet = ctx.createGain();
  const offline = 'startRendering' in ctx;
  let params = cleanVoidParams(initial), node: AudioWorkletNode | null = null;
  let disposed = false, telemetry: VoidTelemetry | null = null, error: Error | null = null;
  const listeners = new Set<() => void>();
  const eventQueue: VoidEvent[] = [];
  const automationQueue: AutomationPoint[] = [];
  const notify = () => { for (const f of listeners) f(); };
  input.connect(temporaryDry).connect(output);
  // An initialization failure is visible; live audio stays dry, offline export rejects.
  const event = (e: VoidEvent) => {
    if (disposed) return;
    if (node) node.port.postMessage({ type: 'event', event: e });
    else if (eventQueue.length < 8192) eventQueue.push(e);
    else throw new Error('VOID event queue limit reached');
  };
  const frameAt = (when = ctx.currentTime) => Math.max(0, Math.round(when * ctx.sampleRate));
  const schedule = (points: AutomationPoint[]) => {
    const valid = points.filter(p => byKey.has(p.key) && Number.isFinite(p.time) && p.time >= 0 && Number.isFinite(p.value));
    if (valid.length !== points.length) throw new TypeError('Invalid VOID automation point');
    if (!node) { automationQueue.push(...valid); return; }
    for (const p of [...valid].sort((a, b) => a.time - b.time)) {
      const spec = byKey.get(p.key)!; const value = Math.max(spec.min, Math.min(spec.max, p.value));
      const param = node.parameters.get(p.key)!;
      if (p.ramp === 'linear' && !spec.options && spec.kind !== 'toggle') param.linearRampToValueAtTime(value, p.time);
      else if (p.ramp === 'exponential' && value > 0 && spec.min > 0) param.exponentialRampToValueAtTime(value, p.time);
      else param.setValueAtTime(spec.step === 1 ? Math.round(value) : value, p.time);
    }
  };
  const ready = ensureVoidModule(ctx).then(() => {
    if (disposed) return;
    node = new AudioWorkletNode(ctx, 'gantasmo-void-v1', {
      numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [2],
      channelCount: 2, channelCountMode: 'explicit', channelInterpretation: 'speakers',
      parameterData: params,
      processorOptions: { params, events: eventQueue, telemetry: !offline },
    });
    eventQueue.length = 0;
    node.port.onmessage = ({ data }: MessageEvent) => {
      if (data?.type === 'telemetry') { telemetry = data as VoidTelemetry; notify(); }
    };
    node.onprocessorerror = () => {
      error = new Error('VOID AudioWorklet processor stopped. Remove/re-add the effect to restart it.');
      const errors = failures.get(ctx) ?? []; errors.push(error); failures.set(ctx, errors);
      if (!offline) { wet.gain.setTargetAtTime(0, ctx.currentTime, .005); temporaryDry.gain.setTargetAtTime(1, ctx.currentTime, .005); }
      notify();
    };
    wet.gain.value = offline ? 1 : 0;
    input.connect(node).connect(wet).connect(output);
    if (offline) { input.disconnect(temporaryDry); temporaryDry.disconnect(); }
    else {
      // Crossfade instead of switching abruptly from the initialization dry path.
      temporaryDry.gain.setValueAtTime(1, ctx.currentTime);
      temporaryDry.gain.linearRampToValueAtTime(0, ctx.currentTime + .02);
      wet.gain.setValueAtTime(0, ctx.currentTime);
      wet.gain.linearRampToValueAtTime(1, ctx.currentTime + .02);
    }
    schedule(automationQueue); automationQueue.length = 0;
  });
  const queue = pending.get(ctx) ?? new Set<Promise<void>>(); pending.set(ctx, queue); queue.add(ready);
  void ready.then(() => queue.delete(ready), cause => {
    error = cause instanceof Error ? cause : new Error(String(cause));
    const errors = failures.get(ctx) ?? []; errors.push(error); failures.set(ctx, errors);
    queue.delete(ready); notify();
  });
  const setParams = (next: VoidParams) => {
    const clean = cleanVoidParams({ ...params, ...next });
    if (node) for (const key of Object.keys(clean)) if (clean[key] !== params[key]) node.parameters.get(key)?.setValueAtTime(clean[key], ctx.currentTime);
    params = clean;
  };
  const rt: VoidRuntime = {
    context: ctx, ready, offline,
    get disposed() { return disposed; }, get telemetry() { return telemetry; }, get error() { return error; },
    setParams, schedule,
    midi: (data, when) => event({ type: 'midi', frame: frameAt(when), data: data.slice(0, 3).map(n => Math.max(0, Math.min(255, Math.round(n)))) }),
    transport: (beat, bpm, playing, when) => {
      if (!Number.isFinite(beat) || !Number.isFinite(bpm)) return;
      schedule([{ key: 'bpm', value: bpm, time: when ?? ctx.currentTime }]);
      event({ type: 'transport', frame: frameAt(when), beat, bpm, playing });
    },
    panic: () => event({ type: 'panic', frame: frameAt() }),
    subscribe: fn => { listeners.add(fn); return () => listeners.delete(fn); },
  };
  const instance: RackEffectInstance = {
    input, output, setParams,
    dispose: () => {
      if (disposed) return;
      disposed = true;
      node?.port.postMessage({ type: 'dispose' });
      if (node) { node.port.onmessage = null; node.disconnect(); node.port.close(); }
      input.disconnect(); temporaryDry.disconnect(); wet.disconnect(); output.disconnect();
      listeners.clear(); eventQueue.length = 0; automationQueue.length = 0;
      for (const [id, items] of registry) { items.delete(rt); if (!items.size) registry.delete(id); }
    },
  };
  runtimes.set(instance, rt);
  return instance;
}
export function runtimeForVoid(instance: RackEffectInstance): VoidRuntime | null { return runtimes.get(instance) ?? null; }

/** Installer redirects existing offline start calls through this readiness gate.
 * Contexts without VOID effects are unaffected apart from one resolved await.
 */
export async function startRenderingWithVoid(ctx: OfflineAudioContext): Promise<AudioBuffer> {
  await awaitVoidEffects(ctx);
  const buffer = await ctx.startRendering();
  await awaitVoidEffects(ctx);
  return buffer;
}

/** MIX receives explicit tail allocation for VOID only. Series delays add tails.
 * A 30 s budget is intentional; very high feedback can outlast this boundary.
 */
export function voidTailFrames(entries: readonly { effect: string; enabled: boolean; params: VoidParams }[], sampleRate: number): number {
  let seconds = 0;
  for (const entry of entries) {
    if (entry.effect !== 'gantasmo_void' || !entry.enabled) continue;
    const p = cleanVoidParams(entry.params);
    if (!p.power || !p.mix || !p.delayMix) continue;
    let time = p.delayTime, feedback = p.feedback;
    for (let i = 0; i < 8; i++) {
      if (!p[`r${i}on`] || !p[`r${i}src`] || !p[`r${i}amt`]) continue;
      // Conservative bound when a cable can move delay time/feedback during the tail.
      if (p[`r${i}dst`] === 6) time = 2;
      if (p[`r${i}dst`] === 7) feedback = .92;
    }
    const repeats = feedback > 0 ? Math.max(1, Math.ceil(Math.log(.0001) / Math.log(feedback))) : 1;
    seconds += time * (repeats + 1);
  }
  return Math.ceil(Math.min(30, seconds) * sampleRate);
}
