// The 3D solids worked out from a layout: walls round doors and corners, and what's drawn in the racking.
import { describe, expect, it } from 'vitest';
import { loadLibrary } from '../../mcp/src/library';
import { type BoxSolid, type Door, type Layout, type Point, addElement, createLayout, pointInPolygon, sceneSolids } from './index';
import { rotate } from './vec2';

const lib = loadLibrary('components');
const rect = (x0: number, y0: number, x1: number, y1: number): Point[] => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
const boxesOf = (l: Layout, id: string, material?: string) =>
  sceneSolids(l).filter((s): s is BoxSolid => s.kind === 'box' && s.elementId === id && (!material || s.material === material));

/** A box's four plan corners. */
const corners = (b: BoxSolid): Point[] => [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([sx, sy]) => {
  const r = rotate([(sx * b.size[0]) / 2, (sy * b.size[1]) / 2], b.rotationDeg);
  return [b.center[0] + r[0], b.center[1] + r[1]] as Point;
});
const zRange = (b: BoxSolid) => [b.center[2] - b.size[2] / 2, b.center[2] + b.size[2] / 2];

describe('building walls in 3D', () => {
  it('stand inside the outline when it was drawn clockwise, doors or none', () => {
    const l = createLayout({ name: 'Clockwise' });
    // Clockwise: up the west side, along the north, down the east.
    addElement(l, { type: 'building', id: 'b', outline: [[0, 0], [0, 20000], [30000, 20000], [30000, 0]], heightMm: 8000, wallThicknessMm: 300 });
    addElement(l, { type: 'door', id: 'd', doorType: 'personnel', buildingId: 'b', edge: 0, offsetMm: 5000, widthMm: 1000, heightMm: 2100 });
    const walls = boxesOf(l, 'b', 'wall');
    expect(walls.length).toBeGreaterThan(4);
    const outline = l.elements.find((e) => e.id === 'b') as { outline: Point[] };
    for (const w of walls) expect(pointInPolygon([w.center[0], w.center[1]], outline.outline)).toBe(true);
  });

  it('leave both openings clear where two doors on a face overlap', () => {
    const l = createLayout({ name: 'Overlap' });
    addElement(l, { type: 'building', id: 'b', outline: rect(0, 0, 20000, 10000), heightMm: 8000 });
    addElement(l, { type: 'door', id: 'd1', doorType: 'roller_shutter', buildingId: 'b', edge: 0, offsetMm: 3000, widthMm: 3000, heightMm: 4000 });
    addElement(l, { type: 'door', id: 'd2', doorType: 'roller_shutter', buildingId: 'b', edge: 0, offsetMm: 4000, widthMm: 3000, heightMm: 4000 });
    // Along the south face (y about 0), nothing stands from the floor between x 1500 and 5500.
    const low = boxesOf(l, 'b', 'wall').filter((w) => w.center[1] < 1000 && zRange(w)[0] < 1);
    for (const w of low) {
      const xs = corners(w).map((p) => p[0]);
      const overlap = Math.min(Math.max(...xs), 5500) - Math.max(Math.min(...xs), 1500);
      expect(overlap).toBeLessThanOrEqual(1);
    }
  });

  it('close the inside of a corner that turns back on itself', () => {
    const l = createLayout({ name: 'L shape' });
    // An L, anticlockwise; the corner at (10000, 10000) turns back into the building.
    addElement(l, { type: 'building', id: 'b', outline: [[0, 0], [20000, 0], [20000, 10000], [10000, 10000], [10000, 20000], [0, 20000]], heightMm: 8000, wallThicknessMm: 400 });
    const walls = boxesOf(l, 'b', 'wall');
    // Just inside the building from that corner, diagonally: within both walls' thickness.
    const p: Point = [10000 - 200, 10000 - 200];
    expect(walls.some((w) => pointInPolygon(p, corners(w)))).toBe(true);
  });
});

describe('walls with doors in 3D', () => {
  it('stop at the wall\'s ends when a door runs off one', () => {
    const l = createLayout({ name: 'Wall' });
    addElement(l, { type: 'wall', id: 'w', start: [0, 0], end: [8000, 0], thicknessMm: 150, heightMm: 3000 });
    addElement(l, { type: 'door', id: 'd', doorType: 'personnel', wallId: 'w', offsetMm: 2000, widthMm: 1000, heightMm: 2100 });
    addElement(l, { type: 'door', id: 'e', doorType: 'personnel', wallId: 'w', offsetMm: 6000, widthMm: 1000, heightMm: 2100 });
    // Doors moved part off each end, as the checks flag ("runs off the end"); the 3D view still draws the wall sensibly.
    (l.elements.find((e) => e.id === 'd') as Door).offsetMm = 400;
    (l.elements.find((e) => e.id === 'e') as Door).offsetMm = 7800;
    for (const w of boxesOf(l, 'w', 'wall')) {
      for (const c of corners(w)) {
        expect(c[0]).toBeGreaterThanOrEqual(-1);
        expect(c[0]).toBeLessThanOrEqual(8001);
      }
    }
  });
});

describe('dock bumpers in 3D', () => {
  /** A building 40 m by 20 m with a dock door at 1200 mm on its south face, centred 6000 along it, with a 2000 wide leveller. */
  function dock(extra: Partial<Door> = {}): Layout {
    const l = createLayout({ name: 'Dock' });
    addElement(l, { type: 'building', id: 'b', outline: rect(0, 0, 40000, 20000), heightMm: 10000, wallThicknessMm: 250 });
    addElement(l, {
      type: 'door', id: 'd', buildingId: 'b', edge: 0, offsetMm: 6000, doorType: 'dock', widthMm: 3000, heightMm: 3000, sillHeightMm: 1200,
      leveller: { levellerType: 'hydraulic_swing_lip', lengthMm: 2500, widthMm: 2000 }, ...extra,
    });
    return l;
  }

  it('stand either side of the leveller on the outside face, where the dock face draws them, their tops at the dock height', () => {
    const l = dock();
    const bumpers = boxesOf(l, 'd', 'bumper');
    expect(bumpers).toHaveLength(2);
    // As the face elevation: 50 outside the leveller's sides, 250 wide; 102 out from the wall into the yard; 700 to 1200 high.
    const spans = bumpers.map((b) => {
      const xs = corners(b).map((c) => Math.round(c[0])), ys = corners(b).map((c) => Math.round(c[1]));
      return [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys), ...zRange(b).map(Math.round)];
    }).sort((p, q) => p[0] - q[0]);
    expect(spans).toEqual([[4700, 4950, -102, 0, 700, 1200], [7050, 7300, -102, 0, 700, 1200]]);
  });

  it('are left out when the door says so, and by default at the yard\'s level', () => {
    expect(boxesOf(dock({ bumpers: false }), 'd', 'bumper')).toHaveLength(0);
    expect(boxesOf(dock({ sillHeightMm: 0 }), 'd', 'bumper')).toHaveLength(0);
    // Asked for on a door with a dock height but no leveller: either side of a 2000 wide space.
    const spans = boxesOf(dock({ leveller: null }), 'd', 'bumper').map((b) => Math.round(Math.min(...corners(b).map((c) => c[0])))).sort((p, q) => p - q);
    expect(spans).toEqual([4700, 7050]);
  });
});

describe('loads in 3D', () => {
  it('draw shelving loads at the load height given, not a fixed 350 mm', () => {
    const l = createLayout({ name: 'Shelves' });
    const run = addElement(l, {
      type: 'racking_run', componentId: 'racking.shelving-longspan.global', position: [0, 0], rotationDeg: 0, bays: 1,
      levels: [{ heightMm: 0 }, { heightMm: 1000 }, { heightMm: 2000 }], uprightHeightMm: 2500, loadHeightMm: 600,
    }, lib);
    const loads = boxesOf(l, run.id, 'load');
    expect(loads.length).toBeGreaterThan(0);
    for (const b of loads) expect(b.size[2]).toBe(600);
  });

  it('keep the 300 mm planning height on shelves when none is given', () => {
    const l = createLayout({ name: 'Shelves' });
    const run = addElement(l, {
      type: 'racking_run', componentId: 'racking.shelving-longspan.global', position: [0, 0], rotationDeg: 0, bays: 1,
      levels: [{ heightMm: 0 }, { heightMm: 1000 }], uprightHeightMm: 2000,
    }, lib);
    delete (run as { loadHeightMm?: number }).loadHeightMm;
    for (const b of boxesOf(l, run.id, 'load')) expect(b.size[2]).toBe(300);
  });
});
