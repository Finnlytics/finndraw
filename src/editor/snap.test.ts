import { describe, expect, it } from 'vitest';
import { loadLibrary } from '../../mcp/src/library';
import { addElement, createLayout } from '@/model';
import { newInference } from './inference';
import { aisleGuides, gridStep, infer, snapTargets } from './snap';

const library = loadLibrary('components');

function site() {
  const layout = createLayout();
  addElement(layout, { type: 'building', outline: [[0, 0], [40000, 0], [40000, 30000], [0, 30000]] });
  addElement(layout, { type: 'racking_run', componentId: 'racking.selective-pallet.eu', position: [2000, 10000], bays: 5 }, library);
  return layout;
}

describe('plan snapping', () => {
  const layout = site();
  const targets = snapTargets(layout, library);
  // 0.02 px per mm: 10 px is 500 mm.
  const ctx = { layout, library, zoom: 0.02, inf: newInference(), lock: null };

  it('snaps to a nearby corner', () => {
    expect(infer(ctx, targets, [40200, 29800])).toMatchObject({ kind: 'endpoint', p: [40000, 30000] });
  });

  it('snaps along an axis from the last point', () => {
    const s = infer(ctx, targets, [20000, 20300], [10000, 20000]);
    expect(s).toMatchObject({ kind: 'axis', axis: 0 });
    expect(s.p[1]).toBe(20000);
  });

  it('offers an aisle guide in front of racking', () => {
    const g = aisleGuides(layout, library);
    // The EU selective component works with a 3200 mm aisle; the front faces -y.
    expect(g.some((x) => Math.abs(x.p[1] - (10000 - 3200)) < 1e-6)).toBe(true);
    expect(infer(ctx, targets, [25000, 6700])).toMatchObject({ kind: 'guide' });
  });

  it('falls back to the grid', () => {
    expect(infer(ctx, targets, [21234, 15678]).p).toEqual([21200, 15700]);
    expect(gridStep(0.02)).toBe(500);
  });

  it('locks to a direction when asked', () => {
    const s = infer({ ...ctx, lock: [0, 1] }, targets, [12000, 25000], [10000, 20000]);
    expect(s.p).toEqual([10000, 25000]);
  });
});
