import { makeVoid, runtimeForVoid } from './runtime';
import type { VoidParams, VoidRuntime } from './types';

export interface VoidInstrument {
  runtime: VoidRuntime;
  noteOn(note: number, velocity: number, when?: number, channel?: number): void;
  noteOff(note: number, when?: number, channel?: number): void;
  dispose(): void;
}
/** Explicit instrument adapter for host schedulers. Pass the track's PRE-FADER
 * input as destination so host volume/mute/solo affect generated audio.
 * This does not register itself as a global Piano Roll instrument or double
 * an existing soundfont voice. The caller owns instrument selection and routing.
 */
export async function createVoidInstrument(ctx: BaseAudioContext, destination: AudioNode, params: VoidParams): Promise<VoidInstrument> {
  const instance = makeVoid(ctx, { ...params, synthOn: 1 });
  const rt = runtimeForVoid(instance)!;
  try { await rt.ready; instance.output.connect(destination); }
  catch (error) { instance.dispose(); throw error; }
  function check(note: number, channel: number) {
    if (!Number.isInteger(note) || note < 0 || note > 127 || !Number.isInteger(channel) || channel < 0 || channel > 15)
      throw new RangeError('MIDI note/channel outside supported range');
  }
  return {
    runtime: rt,
    noteOn(note, velocity, when, channel = 0) {
      check(note, channel);
      if (!Number.isFinite(velocity) || velocity < 0 || velocity > 1) throw new RangeError('Velocity must be 0–1');
      rt.midi([0x90 | channel, note, Math.round(velocity * 127)], when);
    },
    noteOff(note, when, channel = 0) { check(note, channel); rt.midi([0x80 | channel, note, 0], when); },
    dispose: () => instance.dispose(),
  };
}
