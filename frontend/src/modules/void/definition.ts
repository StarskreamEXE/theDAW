import type { RackEffectDef } from '../../lib/rackEffects';
import { VOID_DEFAULTS, VOID_PARAMS } from './schema';
import { makeVoid } from './runtime';
export const VOID_EFFECT: RackEffectDef = {
  id: 'gantasmo_void', label: 'VOID', group: 'Performance',
  description: 'Patchable modulation processor: dual LFOs, envelope follower, 8-step sequencer, eight MIDI voices, filter, drive, crusher and delay.',
  params: VOID_PARAMS,
  make: makeVoid,
  mixKey: 'mix',
  presets: [
    { label: 'Neutral', values: { ...VOID_DEFAULTS, filterOn: 0, drive: 0, bits: 16, crushRate: 48000, delayMix: 0, output: 0, r0on: 0 } },
    { label: 'Ritual pulse', values: { ...VOID_DEFAULTS, filterOn: 1, cutoff: 900, resonance: 2, drive: 9, lfo1Sync: 1, lfo1Division: .5, r0src: 1, r0dst: 1, r0on: 1, r0amt: .35 } },
  ],
  xy: [{ label: 'Filter', x: 'cutoff', y: 'resonance' }],
  // (a)(c): a feedback delay line, plus dual LFOs and a step sequencer whose phase is the effect.
  chunkUnsafe: true,
};
