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

describe('moving by dragging (plan and 3D)', async () => {
  const { MoveDrag } = await import('./tools');
  /** Just enough of the editor for MoveDrag. */
  function fakeEditor() {
    const layout = site();
    const steps: string[] = [];
    const ed = {
      layout, library, inf: newInference(), axisLock: null, noSnap: false, overlay: null as unknown, measure: '', pxScale: 1,
      element: (id: string) => layout.elements.find((e) => e.id === id),
      targets: (ex?: Set<string>) => snapTargets(layout, library, ex),
      begin: () => steps.push('begin'), live: () => steps.push('live'), end: () => steps.push('end'), abandon: () => steps.push('abandon'),
      emit: () => {}, setMeasure: () => {}, fmt: (v: number) => `${v}`,
    };
    return { ed, steps, layout };
  }

  it('moves the selection, snapping the grabbed corner, with zoom from the caller', () => {
    const { ed, steps, layout } = fakeEditor();
    const run = layout.elements[1] as { id: string; position: [number, number] };
    const drag = new MoveDrag(ed as never, [run.id], run.position);
    // 3 mm from the building's corner at a zoom where 10 px is 500 mm: snaps onto it.
    const now = () => (ed.element(run.id) as { position: [number, number] }).position;
    const s = drag.to([3, 3], 0.02, false);
    expect(s.kind).toBe('endpoint');
    expect(now()).toEqual([0, 0]);
    // With Alt held it doesn't snap to points, only to the grid.
    expect(drag.to([1003, 2003], 0.02, true).kind).not.toBe('endpoint');
    expect(now()).toEqual([1000, 2000]);
    drag.end();
    expect(steps.filter((x) => x !== 'live')).toEqual(['begin', 'end']);
  });

  it('snaps from further away under a finger', () => {
    const { ed, layout } = fakeEditor();
    const run = layout.elements[1] as { id: string; position: [number, number] };
    const drag = new MoveDrag(ed as never, [run.id], run.position);
    // 20 px from the building's corner at 0.02 px/mm: out of a mouse's 10 px reach, within a finger's.
    expect(drag.to([700, 700], 0.02, false).kind).not.toBe('endpoint');
    ed.pxScale = 2.5;
    expect(drag.to([700, 700], 0.02, false).kind).toBe('endpoint');
    drag.cancel();
  });

  it('puts things back when cancelled', () => {
    const { ed, steps, layout } = fakeEditor();
    const run = layout.elements[1] as { id: string; position: [number, number] };
    const drag = new MoveDrag(ed as never, [run.id], run.position);
    drag.to([5000, 5000], 0.02, true);
    drag.cancel();
    expect(steps.at(-1)).toBe('abandon');
  });
});

describe('snapping to a CAD drawing', () => {
  const layout = createLayout();
  addElement(layout, {
    type: 'cad_underlay', source: { units: 'metres', unitsFrom: 'file', origin: [0, 0] }, position: [100000, 0], rotationDeg: 0, mmPerUnit: 1000,
    layers: [{ name: 'A' }, { name: 'B', hidden: true }],
    paths: [{ layer: 0, points: [0, 0, 20, 0, 20, 10] }, { layer: 1, points: [0, 5, 20, 5] }],
  });
  const targets = snapTargets(layout, library);
  const ctx = { layout, library, zoom: 0.02, inf: newInference(), lock: null };

  it('keeps its lines in a grid index, and snaps to their ends and corners', () => {
    expect(targets.segs).toEqual([]);
    expect(targets.cad?.segs.size).toBeGreaterThan(1);
    expect(infer(ctx, targets, [100300, -200])).toMatchObject({ kind: 'endpoint', p: [100000, 0] });
    expect(infer(ctx, targets, [120200, 300])).toMatchObject({ kind: 'endpoint', p: [120000, 0] });
  });

  it('snaps onto a line far from its ends, but not to hidden layers', () => {
    expect(infer(ctx, targets, [110000, 200])).toMatchObject({ kind: 'edge', p: [110000, 0] });
    expect(infer(ctx, targets, [110000, 5100]).kind).not.toBe('edge');
  });
});
