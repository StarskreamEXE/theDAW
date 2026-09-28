/**
 * Clip magnetism on the EDIT timeline, under plain node.
 *
 * Pins: that a clip's trailing edge sticks to a neighbour's start (the flush
 * butt-join the grid could never express); that a cue in reach beats the grid,
 * even a grid line nearer the pointer (so a fine division cannot swallow object
 * snap); that nothing outside the tolerance moves; that the clip being dragged
 * is never a target for itself; and that a tie resolves the same way every time.
 *
 * Run: `npx tsx src/lib/timelineMagnet.test.ts` (or just `npm test`).
 */
import assert from 'node:assert/strict';
import { magnetStart, magnetTargetsFor } from './timelineMagnet';

const clip = (id: string, startSec: number, durationSec: number) => ({ id, startSec, durationSec });
const none = { clipEdges: [], cues: [] };

// -- target collection -------------------------------------------------------
{
  const t = magnetTargetsFor([clip('a', 0, 4), clip('b', 10, 2)], []);
  assert.deepEqual(t.clipEdges, [0, 4, 10, 12], 'both edges of every clip');
}
{
  const t = magnetTargetsFor([clip('a', 0, 4), clip('b', 10, 2)], ['a']);
  assert.deepEqual(t.clipEdges, [10, 12], 'the dragged clip is not its own target');
}
{
  const t = magnetTargetsFor([], [], [3, null, undefined, NaN, 7]);
  assert.deepEqual(t.cues, [3, 7], 'null/undefined/NaN cues are dropped');
}

// -- the butt-join: trailing edge onto a neighbour's start -------------------
{
  const targets = magnetTargetsFor([clip('next', 10, 2)], ['me']);
  assert.equal(magnetStart(5.9, 4, targets, 0.25, null), 6, 'end snaps flush to 10');
}
{
  const targets = magnetTargetsFor([clip('prev', 0, 4)], ['me']);
  assert.equal(magnetStart(4.1, 2, targets, 0.25, null), 4, 'start snaps flush to 4');
}

// -- a cue in reach beats the grid, even a closer grid line ------------------
{
  const targets = { clipEdges: [4.0], cues: [] };
  assert.equal(magnetStart(4.05, 1, targets, 0.5, 3.95), 4.0, 'edge in reach beats grid');
  assert.equal(magnetStart(4.4, 1, targets, 0.5, 4.45), 4.0, 'edge in reach beats a CLOSER grid line');
}

// -- a fine grid no longer swallows object snap (the 1/16-at-120bpm bug) -----
{
  // Grid every 0.125 s: the nearest line is always <= 0.0625 s from the drop,
  // nearer than the playhead being dragged onto. The playhead must still win,
  // or "snap to the playhead" can never fire under a fine grid.
  const targets = magnetTargetsFor([], [], [420.06]);
  assert.equal(magnetStart(420.1, 2, targets, 0.5, 420.125), 420.06, 'playhead beats a closer fine-grid line');
}
{
  // Butting two clips together: the trailing edge lands flush on the neighbour's
  // start though a grid line sits nearer the pointer.
  const targets = magnetTargetsFor([clip('next', 218, 193.97)], ['me']);
  assert.equal(magnetStart(216.1, 2, targets, 0.5, 216.125), 216, 'trailing edge butt-joins over a closer grid line');
}

// -- tolerance is a hard boundary -------------------------------------------
{
  const targets = { clipEdges: [4.0], cues: [] };
  assert.equal(magnetStart(9, 1, targets, 0.25, null), 9, 'far from everything: unmoved');
  assert.equal(magnetStart(9, 1, targets, 0.25, 8.75), 8.75, 'far from an edge still grids');
  assert.equal(magnetStart(5, 1, none, 0, 4.5), 4.5, 'zero tolerance disables magnetism');
}

// -- never negative ----------------------------------------------------------
{
  const targets = { clipEdges: [0], cues: [] };
  assert.equal(magnetStart(0.1, 4, targets, 0.5, null), 0, 'clamped at the timeline start');
}

// -- deterministic ties ------------------------------------------------------
{
  const targets = { clipEdges: [4.5, 5.5], cues: [] };
  assert.equal(magnetStart(5, 1, targets, 1, null), 4.5, 'ties resolve to the earlier edge');
  assert.equal(magnetStart(5, 1, targets, 1, null), 4.5, 'and do so repeatably');
}

// -- cues stick too ----------------------------------------------------------
{
  const targets = magnetTargetsFor([], [], [30]);
  assert.equal(magnetStart(29.9, 2, targets, 0.25, null), 30, 'start sticks to the playhead');
  assert.equal(magnetStart(28.1, 2, targets, 0.25, null), 28, 'end sticks to the playhead');
}

console.log('timelineMagnet tests passed');
