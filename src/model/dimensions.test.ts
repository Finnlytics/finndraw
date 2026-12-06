import { describe, expect, it } from 'vitest';
import {
  type Dimension, type Layout, type Point, addAutoDimensions, addElement, autoDimensions, checkLayout, createLayout, deriveWms, dimensionGeometry,
  dimensionText, dimensionValues, extensionLines, followDimensions, outlines, pointInPolygon, removeElement, sceneSolids, translateElement, updateElement, validateSchema,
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

describe('automatic dimensions following what they measure', () => {
  const site = () => {
    const l = createLayout();
    addElement(l, { type: 'building', id: 'b', outline: rect(0, 0, 40000, 30000) });
    addElement(l, { type: 'racking_run', id: 'r', name: 'R1', position: [2000, 2000], rotationDeg: 0, bays: 3, bayWidthMm: 2700 });
    addAutoDimensions(l, 'r');
    addAutoDimensions(l, 'b');
    return l;
  };
  const byMeasure = (l: Layout, forId: string, m: string) => l.elements.find((e) => e.type === 'dimension' && e.forId === forId && e.measures === m) as Dimension;

  it('records what each one measures', () => {
    const l = site();
    expect(autoDimensions(l, 'r').map((d) => d.measures)).toEqual(['bays', 'length', 'depth']);
    expect(autoDimensions(l, 'b').map((d) => d.measures)).toEqual(['width', 'depth']);
  });

  it('a run made longer takes its bays and length with it, and keeps an offset the person changed', () => {
    const l = site();
    byMeasure(l, 'r', 'length').offsetMm = -4500;
    byMeasure(l, 'r', 'length').text = 'about 8 m';
    updateElement(l, 'r', { bays: 5 });
    expect(followDimensions(l)).toBe(true);
    expect(dimensionValues(byMeasure(l, 'r', 'bays'))).toEqual([2700, 2700, 2700, 2700, 2700]);
    expect(dimensionValues(byMeasure(l, 'r', 'length'))).toEqual([13500]);
    expect(byMeasure(l, 'r', 'length').offsetMm).toBe(-4500);
    expect(byMeasure(l, 'r', 'length').text).toBe('about 8 m');
    // Nothing more to do the second time.
    expect(followDimensions(l)).toBe(false);
  });

  it('drops a run\'s bay chain once it is too long to chain, and turns with the run', () => {
    const l = site();
    updateElement(l, 'r', { bays: 40 });
    followDimensions(l);
    expect(byMeasure(l, 'r', 'bays')).toBeUndefined();
    expect(dimensionValues(byMeasure(l, 'r', 'length'))).toEqual([108000]);
    updateElement(l, 'r', { rotationDeg: 90 });
    followDimensions(l);
    const g = dimensionGeometry(byMeasure(l, 'r', 'length'))!;
    expect(g.dir[0]).toBeCloseTo(0);
    expect(g.dir[1]).toBeCloseTo(1);
  });

  it('a building reshaped takes its overall sizes with it, and its door centres follow the doors', () => {
    const l = site();
    addElement(l, { type: 'door', id: 'd1', buildingId: 'b', edge: 0, offsetMm: 5000 });
    addElement(l, { type: 'door', id: 'd2', buildingId: 'b', edge: 0, offsetMm: 10000 });
    addAutoDimensions(l, 'b');
    updateElement(l, 'b', { outline: rect(0, 0, 50000, 30000) });
    updateElement(l, 'd2', { offsetMm: 14000 });
    followDimensions(l);
    expect(dimensionValues(byMeasure(l, 'b', 'width'))).toEqual([50000]);
    expect(dimensionValues(byMeasure(l, 'b', 'doors:0'))).toEqual([5000, 14000]);
    // One door left on the face: its running dimension has nothing to run along, so it goes.
    removeElement(l, 'd2');
    followDimensions(l);
    expect(byMeasure(l, 'b', 'doors:0')).toBeUndefined();
  });

  it('follows in a file from before measures was written, going by the dimension\'s name', () => {
    const l = site();
    for (const e of l.elements) if (e.type === 'dimension') delete e.measures;
    updateElement(l, 'r', { bays: 4 });
    followDimensions(l);
    const length = l.elements.find((e) => e.type === 'dimension' && e.name === 'R1 length') as Dimension;
    expect(dimensionValues(length)).toEqual([10800]);
    expect(length.measures).toBe('length');
  });

  it('leaves dimensions drawn by hand alone', () => {
    const l = site();
    addElement(l, { type: 'dimension', id: 'mine', dimensionType: 'aligned', points: [[2000, 2000], [10100, 2000]], offsetMm: -3000 });
    updateElement(l, 'r', { bays: 6 });
    followDimensions(l);
    expect((l.elements.find((e) => e.id === 'mine') as Dimension).points).toEqual([[2000, 2000], [10100, 2000]]);
    expect(validateSchema(l)).toEqual([]);
  });
});

describe('automatic dimensions for more element types', () => {
  const values = (l: Layout, id: string, measures: string) =>
    dimensionValues(l.elements.find((e) => e.type === 'dimension' && e.forId === id && e.measures === measures) as Dimension).map(Math.round);
  const outside = (l: Layout, id: string, poly: Point[]) => {
    // Every dimension line stands outside what it measures.
    for (const d of l.elements.filter((e): e is Dimension => e.type === 'dimension' && e.forId === id)) {
      const g = dimensionGeometry(d)!;
      const mid: Point = [(g.line[0][0] + g.line[1][0]) / 2, (g.line[0][1] + g.line[1][1]) / 2];
      expect(pointInPolygon(mid, poly)).toBe(false);
    }
  };

  it('dimensions a mezzanine across its front and up its side, and follows it when it grows', () => {
    const l = createLayout({ name: 'm' });
    const m = addElement(l, { type: 'mezzanine', position: [10000, 10000], rotationDeg: 0, widthMm: 12000, depthMm: 8000, deckHeightMm: 3500 });
    addAutoDimensions(l, m.id);
    expect(values(l, m.id, 'width')).toEqual([12000]);
    expect(values(l, m.id, 'depth')).toEqual([8000]);
    outside(l, m.id, rect(10000, 10000, 22000, 18000));
    updateElement(l, m.id, { widthMm: 15000 });
    followDimensions(l);
    expect(values(l, m.id, 'width')).toEqual([15000]);
  });

  it('dimensions a zone\'s overall sizes, and every edge when it isn\'t a rectangle', () => {
    const l = createLayout({ name: 'z' });
    const z = addElement(l, { type: 'zone', name: 'Chilled', zoneType: 'storage', polygon: rect(0, 0, 20000, 10000) });
    addAutoDimensions(l, z.id);
    expect(values(l, z.id, 'width')).toEqual([20000]);
    expect(values(l, z.id, 'depth')).toEqual([10000]);
    expect(l.elements.filter((e) => e.type === 'dimension')).toHaveLength(2);
    outside(l, z.id, rect(0, 0, 20000, 10000));
    const ell: Point[] = [[0, 0], [20000, 0], [20000, 5000], [10000, 5000], [10000, 10000], [0, 10000]];
    const a = addElement(l, { type: 'area', areaType: 'office', polygon: ell });
    addAutoDimensions(l, a.id);
    expect(values(l, a.id, 'edge:2')).toEqual([10000]);
    expect(l.elements.filter((e) => e.type === 'dimension' && e.forId === a.id)).toHaveLength(8);
    outside(l, a.id, ell);
  });

  it('chains a column grid\'s spacings along its first row and up its first column', () => {
    const l = createLayout({ name: 'g' });
    const g = addElement(l, { type: 'column_grid', origin: [0, 0], rotationDeg: 0, countX: 4, countY: 3, spacingXMm: 12000, spacingYMm: 15000, widthMm: 400, depthMm: 400, heightMm: 10000 });
    addAutoDimensions(l, g.id);
    expect(values(l, g.id, 'spacing-x')).toEqual([12000, 12000, 12000]);
    expect(values(l, g.id, 'spacing-y')).toEqual([15000, 15000]);
    updateElement(l, g.id, { countX: 5 });
    followDimensions(l);
    expect(values(l, g.id, 'spacing-x')).toHaveLength(4);
  });

  it('dimensions a wall, a piece of equipment and a tank', () => {
    const l = createLayout({ name: 'w' });
    const w = addElement(l, { type: 'wall', start: [0, 0], end: [9000, 0], thicknessMm: 150, heightMm: 3000 });
    const bench = addElement(l, { type: 'equipment', position: [5000, 5000], rotationDeg: 90, widthMm: 2000, depthMm: 800, heightMm: 900 });
    const tank = addElement(l, { type: 'equipment', position: [20000, 5000], rotationDeg: 0, widthMm: 6000, depthMm: 6000, heightMm: 8000, shape: 'cylinder' });
    for (const id of [w.id, bench.id, tank.id]) addAutoDimensions(l, id);
    expect(values(l, w.id, 'length')).toEqual([9000]);
    expect(values(l, bench.id, 'width')).toEqual([2000]);
    expect(values(l, bench.id, 'depth')).toEqual([800]);
    expect(values(l, tank.id, 'width')).toEqual([6000]);
  });

  it('chains parking, trailer bays and marshalling lanes along their front, with their depth', () => {
    const l = createLayout({ name: 'y' });
    const p = addElement(l, { type: 'trailer_bays', position: [0, 0], rotationDeg: 0, count: 5, bayWidthMm: 3500, bayDepthMm: 16000 });
    const m = addElement(l, { type: 'marshalling_lanes', position: [0, 30000], rotationDeg: 0, count: 1, laneWidthMm: 1500, laneLengthMm: 12000 });
    addAutoDimensions(l, p.id);
    addAutoDimensions(l, m.id);
    expect(values(l, p.id, 'bays')).toEqual([3500, 3500, 3500, 3500, 3500]);
    expect(values(l, p.id, 'depth')).toEqual([16000]);
    // One lane: its width, not a chain, and how long it is.
    expect(values(l, m.id, 'width')).toEqual([1500]);
    expect(values(l, m.id, 'length')).toEqual([12000]);
    outside(l, p.id, rect(0, 0, 17500, 16000));
  });

  it('chains a wall\'s openings for the doors in it, and follows a door moved along it', () => {
    const l = createLayout({ name: 'w' });
    const w = addElement(l, { type: 'wall', start: [0, 0], end: [10000, 0], thicknessMm: 150, heightMm: 4000, wallType: 'insulated' });
    const d1 = addElement(l, { type: 'door', wallId: w.id, offsetMm: 2000, doorType: 'cold_room', widthMm: 1200, heightMm: 2400 });
    addElement(l, { type: 'door', wallId: w.id, offsetMm: 7000, doorType: 'high_speed', widthMm: 3000, heightMm: 4000 });
    addAutoDimensions(l, w.id);
    // Wall, opening, wall, opening, wall.
    expect(values(l, w.id, 'openings')).toEqual([1400, 1200, 2900, 3000, 1500]);
    expect(values(l, w.id, 'length')).toEqual([10000]);
    // The openings on the wall's right, the length on its left.
    const openings = l.elements.find((e): e is Dimension => e.type === 'dimension' && e.measures === 'openings')!;
    expect(dimensionGeometry(openings)!.line[0][1]).toBeLessThan(0);
    updateElement(l, d1.id, { offsetMm: 3000 });
    followDimensions(l);
    expect(values(l, w.id, 'openings')).toEqual([2400, 1200, 1900, 3000, 1500]);
    // Without doors, a wall has only its length.
    removeElement(l, d1.id);
    removeElement(l, l.elements.find((e) => e.type === 'door')!.id);
    followDimensions(l);
    expect(l.elements.filter((e) => e.type === 'dimension').map((e) => (e as Dimension).measures)).toEqual(['length']);
  });

  it('dimensions a conveyor\'s lengths and width clear of a sorter\'s chutes, and a spiral\'s diameter', () => {
    const l = createLayout({ name: 'c' });
    const c = addElement(l, { type: 'conveyor', conveyorType: 'roller', points: [[0, 0], [12000, 0], [12000, 8000]], widthMm: 800, heightMm: 750 });
    const sorter = addElement(l, {
      type: 'conveyor', conveyorType: 'belt', points: [[0, 20000], [30000, 20000]], widthMm: 1000, heightMm: 900,
      sorter: { sorterType: 'sliding_shoe', destinations: 10, destinationSide: 'left', destinationSpacingMm: 2000, chuteLengthMm: 3000, chuteWidthMm: 900 },
    });
    const spiral = addElement(l, { type: 'conveyor', conveyorType: 'spiral', points: [[50000, 0]], widthMm: 600, heightMm: 500, endHeightMm: 6000, diameterMm: 3200 });
    for (const id of [c.id, sorter.id, spiral.id]) addAutoDimensions(l, id);
    expect(values(l, c.id, 'segment:0')).toEqual([12000]);
    expect(values(l, c.id, 'segment:1')).toEqual([8000]);
    expect(values(l, c.id, 'width')).toEqual([800]);
    expect(values(l, spiral.id, 'width')).toEqual([3200]);
    // The chutes are on the sorter's left (north): its length goes on the right (south).
    const len = l.elements.find((e): e is Dimension => e.type === 'dimension' && e.forId === sorter.id && e.measures === 'segment:0')!;
    expect(dimensionGeometry(len)!.line[0][1]).toBeLessThan(20000 - 500);
    // Made longer, it follows.
    updateElement(l, c.id, { points: [[0, 0], [15000, 0], [15000, 8000]] });
    followDimensions(l);
    expect(values(l, c.id, 'segment:0')).toEqual([15000]);
  });

  it('dimensions a road along each length and across its first', () => {
    const l = createLayout({ name: 'r' });
    const r = addElement(l, { type: 'road', points: [[0, 0], [40000, 0], [40000, 30000]], widthMm: 7300 });
    addAutoDimensions(l, r.id);
    expect(values(l, r.id, 'segment:0')).toEqual([40000]);
    expect(values(l, r.id, 'segment:1')).toEqual([30000]);
    expect(values(l, r.id, 'width')).toEqual([7300]);
    // A length clear of the road's edge.
    const len = l.elements.find((e): e is Dimension => e.type === 'dimension' && e.measures === 'segment:0')!;
    expect(dimensionGeometry(len)!.line[0][1]).toBeGreaterThan(3650);
  });

  it('makes none for a type it has nothing to say about', () => {
    const l = createLayout({ name: 'n' });
    const g = addElement(l, { type: 'gate', position: [0, 0], widthMm: 8000, rotationDeg: 0 } as never);
    expect(autoDimensions(l, g.id)).toEqual([]);
  });
});
