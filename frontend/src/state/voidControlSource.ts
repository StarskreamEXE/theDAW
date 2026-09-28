/**
 * VOID control source for the XR control bus. The other areas (DJ, LIVE,
 * PROCESS, MAKE) publish hand-written target registries; VOID instead derives
 * its targets from the chains themselves — one full parameter surface per
 * `gantasmo_void` ChainEntry in a track, bus, or master rack, so a VOID added
 * in EDIT EFFECTS appears on the bus the moment the chain updates, and
 * disappears when it is removed.
 *
 * Writes go through the editorStore param actions (the same undo-exempt path
 * EffectControls uses), so a bus-driven move persists in the entry AND reaches
 * the live AudioWorklet through the existing chain → setParams push. Every
 * DAW-side param edit is mirrored out as `control-changed`, so a Foundry
 * element LISTEN-bound to a VOID target follows the panel too.
 */
import type { XrControlSource, XrControlValue, XrManifestEntry } from './xrControlClient';
import { publishControlChanged, registerXrControlSource } from './xrControlClient';
import { useEditorStore } from './editorStore';
import type { ChainEntry } from './effectChainStore';
import { VOID_DEFAULTS, VOID_PARAMS } from '../modules/void/schema';

const VOID_EFFECT_ID = 'gantasmo_void';

type VoidScope =
  | { kind: 'master' }
  | { kind: 'track'; trackId: string }
  | { kind: 'bus'; busId: string };

interface VoidSlot {
  scope: VoidScope;
  entry: ChainEntry;
  label: string;
}

function collectSlots(st = useEditorStore.getState()): VoidSlot[] {
  const slots: VoidSlot[] = [];
  for (const e of st.masterFxChain) {
    if (e.effect === VOID_EFFECT_ID) slots.push({ scope: { kind: 'master' }, entry: e, label: 'VOID — Master' });
  }
  for (const t of st.tracks) {
    for (const e of t.fxChain ?? []) {
      if (e.effect === VOID_EFFECT_ID) slots.push({ scope: { kind: 'track', trackId: t.id }, entry: e, label: `VOID — ${t.name}` });
    }
  }
  for (const b of st.buses) {
    for (const e of b.fxChain) {
      if (e.effect === VOID_EFFECT_ID) slots.push({ scope: { kind: 'bus', busId: b.id }, entry: e, label: `VOID — ${b.name}` });
    }
  }
  return slots;
}

const byKey = new Map(VOID_PARAMS.map((p) => [p.key, p]));

/** Manifest-facing value for one param: selects carry the option string,
 *  toggles a boolean, everything else the number. */
function manifestValue(key: string, raw: number | undefined): XrControlValue {
  const spec = byKey.get(key)!;
  const n = typeof raw === 'number' && Number.isFinite(raw) ? raw : VOID_DEFAULTS[key];
  if (spec.kind === 'toggle') return n >= 0.5;
  if (spec.options) return spec.options[Math.max(0, Math.min(spec.options.length - 1, Math.round(n)))];
  return n;
}

/** Inbound value → the numeric param the engine stores. Clamped here so the
 *  persisted entry never carries an out-of-range value. */
function numericValue(key: string, value: XrControlValue): number | null {
  const spec = byKey.get(key);
  if (!spec) return null;
  let n: number;
  if (spec.options && typeof value === 'string') {
    const idx = spec.options.indexOf(value);
    if (idx < 0) return null;
    n = idx;
  } else if (typeof value === 'boolean') {
    n = value ? 1 : 0;
  } else {
    n = Number(value);
  }
  if (!Number.isFinite(n)) return null;
  n = Math.max(spec.min, Math.min(spec.max, n));
  return spec.step === 1 ? Math.round(n) : n;
}

export const voidControlSource: XrControlSource = {
  area: 'void',

  buildEntries(): XrManifestEntry[] {
    const entries: XrManifestEntry[] = [];
    const slots = collectSlots();
    for (const slot of slots) {
      // `void.focus.*` are STABLE aliases for the first instance, so a saved
      // Foundry surface binds once and drives whichever VOID is in a rack —
      // per-instance ids (`void.<entryId>.*`) address a specific one.
      const ids = slot === slots[0] ? ['focus', slot.entry.id] : [slot.entry.id];
      for (const addr of ids) {
        for (const p of VOID_PARAMS) {
          entries.push({
            id: `void.${addr}.${p.key}`,
            area: 'void',
            group: addr === 'focus' ? `VOID (active) · ${p.group}` : `${slot.label} · ${p.group}`,
            label: p.label,
            kind: p.kind === 'toggle' ? 'toggle' : p.options ? 'select' : 'knob',
            min: p.min,
            max: p.max,
            step: p.step,
            options: p.options ? [...p.options] : undefined,
            unit: p.unit,
            value: manifestValue(p.key, slot.entry.params[p.key]),
          });
        }
      }
    }
    return entries;
  },

  apply(id: string, value: XrControlValue): boolean {
    const [, entryId, key] = id.split('.');
    if (!entryId || !key) return false;
    const n = numericValue(key, value);
    if (n === null) return false;
    const slots = collectSlots();
    const slot = entryId === 'focus' ? slots[0] : slots.find((s) => s.entry.id === entryId);
    if (!slot) return false;
    const st = useEditorStore.getState();
    if (slot.scope.kind === 'master') st.updateMasterEffectParams(entryId, { [key]: n });
    else if (slot.scope.kind === 'track') st.updateTrackEffectParams(slot.scope.trackId, entryId, { [key]: n });
    else st.updateBusEffectParams(slot.scope.busId, entryId, { [key]: n });
    // Mirror the move so LISTEN-bound Foundry displays (and XR widgets) follow.
    publishControlChanged(id, manifestValue(key, n));
    return true;
  },
};

/** One line per instance: identity + label, so a rename or add/remove bumps
 *  the manifest while ordinary param moves do not. */
function instanceSignature(slots: VoidSlot[]): string {
  return slots.map((s) => `${s.entry.id}|${s.label}`).join('\n');
}

/**
 * Register the source and keep it live: re-publish the manifest when VOID
 * instances appear/disappear/rename, and mirror DAW-side param edits as
 * `control-changed` events. Returns the unsubscribe for App's effect cleanup.
 */
export function startVoidControlSource(): () => void {
  registerXrControlSource(voidControlSource);
  let slots = collectSlots();
  let signature = instanceSignature(slots);
  let lastParams = new Map(slots.map((s) => [s.entry.id, s.entry.params]));
  return useEditorStore.subscribe((state) => {
    const next = collectSlots(state);
    const nextSignature = instanceSignature(next);
    if (nextSignature !== signature) {
      signature = nextSignature;
      registerXrControlSource(voidControlSource); // idempotent; bumps + republishes
    }
    const nextParams = new Map(next.map((s) => [s.entry.id, s.entry.params]));
    for (const s of next) {
      const prev = lastParams.get(s.entry.id);
      if (!prev || prev === s.entry.params) continue;
      for (const p of VOID_PARAMS) {
        const a = prev[p.key] ?? VOID_DEFAULTS[p.key];
        const b = s.entry.params[p.key] ?? VOID_DEFAULTS[p.key];
        if (a === b) continue;
        publishControlChanged(`void.${s.entry.id}.${p.key}`, manifestValue(p.key, b));
        if (s === next[0]) publishControlChanged(`void.focus.${p.key}`, manifestValue(p.key, b));
      }
    }
    slots = next;
    lastParams = nextParams;
  });
}
