import { describe, expect, it } from 'vitest';
import { loadLibrary } from '../../mcp/src/library';
import {
  type Door, type Layout, type Point, addElement, createLayout, deriveWms, doorPlace, mezzanineStairs, outlines, removeElement,
  sceneSolids, standardsChecks, validateLayout, validateSchema, validateWmsExport,
} from './index';

const lib = loadLibrary('components');
const rect = (x0: number, y0: number, x1: number, y1: number): Point[] => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];

function site(): Layout {
  const l = createLayout({ name: 'Elements' });
  addElement(l, { type: 'building', id: 'b', outline: rect(0, 0, 50000, 30000), heightMm: 10000 });
  addElement(l, { type: 'zone', id: 'z', name: 'Packing', zoneType: 'packing', polygon: rect(0, 0, 50000, 30000) });
  return l;
}

describe('doors in walls', () => {
  it('places a door along a wall element, cuts an opening and checks it fits', () => {
    const l = site();
    addElement(l, { type: 'wall', id: 'w', componentId: 'cold-room.panel-150.global', start: [10000, 10000], end: [10000, 20000] }, lib);
    const d = addElement(l, { type: 'door', id: 'd', componentId: 'cold-room.door-high-speed.global', wallId: 'w', offsetMm: 5000 }, lib) as Door;
    expect(d).toMatchObject({ doorType: 'high_speed', widthMm: 3000 });
    const p = doorPlace(l, d)!;
    expect(p.center[1]).toBeCloseTo(15000);
    expect(p.thicknessMm).toBe(150);
    expect(validateSchema(l)).toEqual([]);
    // The wall is drawn in pieces round the opening: either side and above it.
    expect(sceneSolids(l).filter((s) => s.elementId === 'w').length).toBe(3);
    (l.elements.find((e) => e.id === 'd') as Door).offsetMm = 9500;
    expect(validateLayout(l).some((i) => i.message.includes('runs off the end'))).toBe(true);
    expect(removeElement(l, 'w')).toEqual(['w', 'd']);
  });

  it('needs a building edge or a wall', () => {
    const l = site();
    l.elements.push({ id: 'x', type: 'door', doorType: 'personnel', offsetMm: 0, widthMm: 900, heightMm: 2100 } as Door);
    expect(validateSchema(l).length).toBeGreaterThan(0);
  });
});

describe('mezzanines, conveyors, equipment and areas', () => {
  it('lays out mezzanine stairs from the deck height', () => {
    const l = site();
    const m = addElement(l, { type: 'mezzanine', componentId: 'mezzanine.storage.eu', position: [20000, 10000] }, lib);
    if (m.type !== 'mezzanine') throw new Error('not a mezzanine');
    const [st] = mezzanineStairs(m);
    expect(st.steps).toBe(Math.ceil(2900 / 190));
    // The front flight runs out south of the deck.
    expect(Math.min(...st.footprint.map((q) => q[1]))).toBeCloseTo(10000 - st.steps * 250);
    expect(outlines(l, m)).toHaveLength(2);
    expect(sceneSolids(l).filter((s) => s.elementId === m.id && s.kind === 'box').length).toBeGreaterThan(st.steps);
    expect(validateSchema(l)).toEqual([]);
  });

  it('draws inclined and spiral conveyors', () => {
    const l = site();
    const belt = addElement(l, { type: 'conveyor', componentId: 'conveyor.belt.global', points: [[1000, 25000], [11000, 25000]], endHeightMm: 2800 }, lib);
    const spiral = addElement(l, { type: 'conveyor', componentId: 'conveyor.spiral.global', points: [[30000, 25000]] }, lib);
    const tops = sceneSolids(l).filter((s) => s.elementId === belt.id && s.kind === 'box' && s.material === 'conveyor').map((s) => (s.kind === 'box' ? s.center[2] : 0));
    expect(Math.max(...tops)).toBeGreaterThan(Math.min(...tops) + 1500);
    expect(sceneSolids(l).some((s) => s.elementId === spiral.id && s.kind === 'cylinder')).toBe(true);
    expect(validateSchema(l)).toEqual([]);
    // A spiral needs its diameter and top.
    l.elements.push({ id: 'cnv_bad', type: 'conveyor', conveyorType: 'spiral', points: [[0, 0]], widthMm: 500, heightMm: 800 } as never);
    expect(validateSchema(l).length).toBeGreaterThan(0);
  });

  it('gives FinnWMS a pack station bin for each packing bench, and keeps the export valid', () => {
    const l = site();
    addElement(l, { type: 'equipment', id: 'pb1', componentId: 'equipment.packing-bench.eu', position: [5000, 5000], code: 'PS01' }, lib);
    addElement(l, { type: 'equipment', id: 'pb2', componentId: 'equipment.packing-bench.eu', position: [8000, 5000] }, lib);
    addElement(l, { type: 'equipment', componentId: 'equipment.sprinkler-tank.global', position: [60000, 5000] }, lib);
    addElement(l, { type: 'area', componentId: 'area.mhe-charging.eu', polygon: rect(40000, 20000, 46000, 26000) }, lib);
    const w = deriveWms(l);
    const benches = w.bins.filter((b) => b.binType === 'pack_station').sort((a, b) => a.id.localeCompare(b.id));
    expect(benches.map((b) => [b.id, b.label, b.zoneId])).toEqual([['pb1/bench', 'PS01', 'z'], ['pb2/bench', 'PACK-02', 'z']]);
    expect(w.zones).toHaveLength(1);
    expect(validateWmsExport(JSON.parse(JSON.stringify(w)))).toEqual([]);
    expect(validateSchema(l)).toEqual([]);
  });

  it('flags racking that runs into equipment or a conveyor', () => {
    const l = site();
    addElement(l, { type: 'racking_run', id: 'r', position: [5000, 15000], bays: 4 });
    addElement(l, { type: 'conveyor', componentId: 'conveyor.roller.global', points: [[6000, 14000], [6000, 18000]] }, lib);
    expect(standardsChecks(l, lib).issues.some((i) => i.check === 'racking.overlap' && i.message.includes('Conveyor'))).toBe(true);
  });
});
