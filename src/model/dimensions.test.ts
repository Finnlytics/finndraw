import { describe, expect, it } from 'vitest';
import {
  type Dimension, type Layout, type Point, addAutoDimensions, addElement, autoDimensions, checkLayout, createLayout, deriveWms, dimensionGeometry,
  dimensionText, dimensionValues, extensionLines, outlines, removeElement, sceneSolids, translateElement, validateSchema,
} from './index';

const rect = (x0: number, y0: number, x1: number, y1: number): Point[] => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
const dim = (o: Partial<Dimension>): Dimension => ({ id: 'dim_t', type: 'dimension', dimensionType: 'aligned', points: [], offsetMm: 0, ...o });

describe('dimension geometry', () => {
  it('measures an aligned dimension along the line between its points, offset to the left', () => {
    const g = dimensionGeometry(dim({ points: [[0, 0], [3000, 4000]], offsetMm: 1000 }))!;
    expect(g.segments).toHaveLength(1);
    expect(g.segments[0].valueMm).toBeCloseTo(5000);
    // Left of the direction (0.6, 0.8) is (-0.8, 0.6).
    expect(g.feet[0][0]).toBeCloseTo(-800);
    expect(g.feet[0][1]).toBeCloseTo(600);
    expect(g.textDeg).toBeCloseTo(53.13, 1);
  });

  it('measures a linear dimension along x or y only', () => {
    const x = dimensionGeometry(dim({ dimensionType: 'linear', axis: 'x', points: [[0, 0], [3000, 4000]], offsetMm: -500 }))!;
    expect(x.segments[0].valueMm).toBe(3000);
    // The line is below the first point, and both feet lie on it.
    expect(x.feet.map((p) => p[1])).toEqual([-500, -500]);
    const y = dimensionGeometry(dim({ dimensionType: 'linear', axis: 'y', points: [[0, 0], [3000, 4000]], offsetMm: 0 }))!;
    expect(y.segments[0].valueMm).toBe(4000);
    expect(y.textDeg).toBeCloseTo(90);
    // Without an axis it takes the larger of the two.
    expect(dimensionValues(dim({ dimensionType: 'linear', points: [[0, 0], [3000, 4000]] }))).toEqual([4000]);
  });

  it('chains an aligned dimension through more than two points', () => {
    expect(dimensionValues(dim({ points: [[0, 0], [2700, 0], [5400, 0], [9000, 0]] }))).toEqual([2700, 2700, 3600]);
  });

  it('runs every figure of a running dimension from its first point', () => {
    const d = dim({ dimensionType: 'running', points: [[0, 0], [4000, 100], [8000, -100], [12000, 0]] });
    expect(dimensionValues(d)).toEqual([4000, 8000, 12000]);
    const g = dimensionGeometry(d)!;
    expect(g.segments[2].at).toEqual(g.feet[3]);
  });

  it('keeps the figures readable: never upside down', () => {
    expect(dimensionGeometry(dim({ points: [[1000, 0], [0, 0]] }))!.textDeg).toBeCloseTo(0);
    expect(dimensionGeometry(dim({ points: [[0, 1000], [0, 0]] }))!.textDeg).toBeCloseTo(90);
  });

  it('draws extension lines from a gap off each point to a little past the line', () => {
    const g = dimensionGeometry(dim({ points: [[0, 0], [5000, 0]], offsetMm: 1000 }))!;
    const [a] = extensionLines(g, 200, 300);
    expect(a[0]).toEqual([0, 200]);
    expect(a[1]).toEqual([0, 1300]);
  });

  it('writes figures in whole millimetres, or feet and inches', () => {
    expect(dimensionText(72000.4, 'metric')).toBe('72000');
    expect(dimensionText(3657.6, 'imperial')).toBe(`12' 0"`);
  });
});

function site(): Layout {
  const l = createLayout({ name: 'Dimensions' });
  addElement(l, { type: 'building', id: 'bld', outline: rect(0, 0, 60000, 40000), heightMm: 10000 });
  addElement(l, { type: 'door', id: 'd1', buildingId: 'bld', edge: 0, offsetMm: 10000, doorType: 'dock' });
  addElement(l, { type: 'door', id: 'd2', buildingId: 'bld', edge: 0, offsetMm: 14000, doorType: 'dock' });
  addElement(l, { type: 'door', id: 'd3', buildingId: 'bld', edge: 0, offsetMm: 18000, doorType: 'dock' });
  // Two runs facing each other across an aisle 3200 mm wide: the front of 'north' faces south at y = 20000.
  addElement(l, { type: 'racking_run', id: 'south', rackingType: 'selective_pallet', position: [5000, 16800], rotationDeg: 180, bays: 4, bayWidthMm: 2700, depthMm: 1100 });
  addElement(l, { type: 'racking_run', id: 'north', rackingType: 'selective_pallet', position: [5000 - 10800, 20000], rotationDeg: 0, bays: 4, bayWidthMm: 2700, depthMm: 1100, configuration: 'back_to_back' });
  addElement(l, { type: 'aisle', id: 'ais', code: '01', start: [-5800, 18400], end: [5000, 18400], widthMm: 3600 });
  return l;
}

describe('automatic dimensions', () => {
  it('dimensions a run: bays along the front, its length, and its depth across the end', () => {
    const l = site();
    const [bays, length, depth] = autoDimensions(l, 'north');
    expect(dimensionValues(bays as unknown as Dimension)).toEqual([2700, 2700, 2700, 2700]);
    expect(dimensionValues(length as unknown as Dimension)).toEqual([10800]);
    // Back to back: front row, flue, back row.
    expect(dimensionValues(depth as unknown as Dimension)).toEqual([1100, 300, 1100]);
    // The bays' line stands in the aisle, in front of the run.
    expect(dimensionGeometry(bays as unknown as Dimension)!.line[0][1]).toBeLessThan(20000);
  });

  it('dimensions an aisle between the racking faces either side, not its own edges', () => {
    const l = site();
    const [width, length] = autoDimensions(l, 'ais');
    expect(dimensionValues(width as unknown as Dimension)[0]).toBeCloseTo(3200);
    expect(dimensionValues(length as unknown as Dimension)).toEqual([10800]);
  });

  it('dimensions a building: overall sizes outside it, and the dock doors running from the corner', () => {
    const l = site();
    const dims = autoDimensions(l, 'bld') as unknown as Dimension[];
    const doors = dims.find((d) => d.dimensionType === 'running')!;
    expect(dimensionValues(doors)).toEqual([10000, 14000, 18000]);
    // Below the south face, outside the building.
    expect(dimensionGeometry(doors)!.line[0][1]).toBeLessThan(0);
    const overall = dims.filter((d) => d.dimensionType === 'linear').map(dimensionValues);
    expect(overall).toEqual([[60000], [40000]]);
    const westLine = dimensionGeometry(dims.find((d) => d.axis === 'y')!)!.line;
    expect(westLine[0][0]).toBeLessThan(0);
  });

  it('dimensions every edge of an outline that is not a rectangle', () => {
    const l = createLayout();
    addElement(l, { type: 'building', id: 'L', outline: [[0, 0], [30000, 0], [30000, 10000], [10000, 10000], [10000, 20000], [0, 20000]], heightMm: 8000 });
    const dims = autoDimensions(l, 'L') as unknown as Dimension[];
    expect(dims.filter((d) => d.dimensionType === 'aligned')).toHaveLength(6);
    // Each edge's line stands outside the building.
    const g = dimensionGeometry(dims[2])!;
    expect(g.line[0][1]).toBeGreaterThan(10000);
  });

  it('replaces an element\'s automatic dimensions, leaves hand-drawn ones, and removes them with it', () => {
    const l = site();
    addElement(l, { type: 'dimension', id: 'mine', points: [[0, 0], [1000, 0]], offsetMm: 500 });
    addAutoDimensions(l, 'north');
    addAutoDimensions(l, 'north');
    expect(l.elements.filter((e) => e.type === 'dimension' && e.forId === 'north')).toHaveLength(3);
    expect(validateSchema(l)).toEqual([]);
    removeElement(l, 'north');
    expect(l.elements.filter((e) => e.type === 'dimension').map((e) => e.id)).toEqual(['mine']);
  });

  it('is left out of the checks, the 3D view and the FinnWMS export', () => {
    const l = site();
    const before = { checks: JSON.stringify(checkLayout(l)), bins: deriveWms(l).bins.length };
    addAutoDimensions(l, 'bld');
    addAutoDimensions(l, 'north');
    expect(JSON.stringify(checkLayout(l))).toBe(before.checks);
    expect(deriveWms(l).bins.length).toBe(before.bins);
    expect(sceneSolids(l).some((s) => s.elementId.startsWith('dim_'))).toBe(false);
  });

  it('can be picked along its line and moved', () => {
    const l = createLayout();
    const d = addElement(l, { type: 'dimension', points: [[0, 0], [5000, 0]], offsetMm: 1000 }) as Dimension;
    expect(outlines(l, d)).toHaveLength(1);
    translateElement(l, d, [100, 200]);
    expect(d.points).toEqual([[100, 200], [5100, 200]]);
  });
});
