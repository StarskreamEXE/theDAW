export type VoidParams = Record<string, number>;
export interface VoidTelemetry {
  type: 'telemetry'; seq: number; frame: number; sampleRate: number;
  wave: Float32Array; waveR: Float32Array; wavePos: number;
  modWave: Float32Array; modPos: number; sources: Float64Array;
  effective: Float64Array; rms: number; peak: number; beat: number; step: number;
}
export type VoidEvent =
  | { type: 'midi'; frame: number; data: number[] }
  | { type: 'panic'; frame: number }
  | { type: 'transport'; frame: number; beat: number; playing: boolean; bpm?: number; reset?: boolean }
  | { type: 'params'; frame: number; params: VoidParams };
export interface AutomationPoint { key: string; time: number; value: number; ramp?: 'step' | 'linear' | 'exponential' }
export interface VoidRuntime {
  readonly context: BaseAudioContext;
  readonly ready: Promise<void>;
  readonly offline: boolean;
  readonly disposed: boolean;
  readonly telemetry: VoidTelemetry | null;
  readonly error: Error | null;
  setParams(p: VoidParams): void;
  midi(data: number[], when?: number): void;
  transport(beat: number, bpm: number, playing: boolean, when?: number): void;
  schedule(points: AutomationPoint[]): void;
  panic(): void;
  subscribe(fn: () => void): () => void;
}
