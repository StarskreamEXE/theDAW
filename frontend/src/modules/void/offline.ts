import type { AutomationPoint } from './types';
import { awaitVoidEffects, makeVoid, runtimeForVoid } from './runtime';
export interface VoidMidiNote { note: number; velocity: number; start: number; duration: number; channel?: number }
/** One AudioWorklet path for real-time and export. Audio clock times are seconds.
 * All MIDI is queued before awaiting module readiness, so processorOptions carries
 * every event into the constructor before the first offline sample is rendered.
 */
export async function renderVoid(options: {
  input?: AudioBuffer; params: Record<string, number>; duration?: number;
  tail?: number; sampleRate?: number; notes?: VoidMidiNote[]; automation?: AutomationPoint[];
}): Promise<AudioBuffer> {
  const sr = options.sampleRate ?? options.input?.sampleRate ?? 48000;
  if (!Number.isFinite(sr) || sr < 8000 || sr > 192000) throw new RangeError('Sample rate must be 8000–192000 Hz');
  const notes = options.notes ?? [];
  for (const n of notes) {
    if (![n.note,n.velocity,n.start,n.duration,n.channel ?? 0].every(Number.isFinite)
      || !Number.isInteger(n.note) || n.note < 0 || n.note > 127
      || n.velocity < 0 || n.velocity > 1 || n.start < 0 || n.duration <= 0
      || !Number.isInteger(n.channel ?? 0) || (n.channel ?? 0) < 0 || (n.channel ?? 0) > 15)
      throw new RangeError('Invalid MIDI note');
  }
  let noteEnd = 0;
  for (const n of notes) noteEnd = Math.max(noteEnd, n.start + n.duration);
  const duration = options.duration ?? Math.max(options.input?.duration ?? 0, noteEnd);
  if (!Number.isFinite(duration) || duration <= 0) throw new RangeError('Render duration must be positive');
  if (!Number.isFinite(options.tail ?? 2)) throw new RangeError('Tail must be finite');
  const tail = Math.max(0, Math.min(30, options.tail ?? 2));
  const ctx = new OfflineAudioContext(2, Math.ceil((duration + tail) * sr), sr);
  const effect = makeVoid(ctx, options.params), rt = runtimeForVoid(effect)!;
  let source: AudioBufferSourceNode | null = null;
  try {
    effect.output.connect(ctx.destination);
    if (options.input) { source = ctx.createBufferSource(); source.buffer = options.input; source.connect(effect.input); source.start(0); }
    for (const n of notes) {
      if (n.velocity === 0) continue;
      const ch = n.channel ?? 0;
      rt.midi([0x90 | ch, n.note, Math.max(1, Math.round(n.velocity * 127))], n.start);
      rt.midi([0x80 | ch, n.note, 0], n.start + n.duration);
    }
    rt.schedule(options.automation ?? []);
    await awaitVoidEffects(ctx);
    return await ctx.startRendering();
  } finally { source?.disconnect(); effect.dispose(); }
}
