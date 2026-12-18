import { describe, expect, it } from 'vitest';
import {
  type Dimension, type Door, type Layout, type Point, addElement, createLayout, DETAIL_TEXT_MARGIN_MM, detailDimensions, detailDragged, detailDrawn, detailTagPlace, detailWindow, dimensionValues, insideDetail, faceElevation, faceTargets, faceTitle, panelMarks,
  panelTitle, sectionAcross, sectionAngle, sectionAt, sectionDragged, sectionFacing, sectionOffsetThrough, sectionView, validateLayout, validateSchema,
} from './index';

const rect = (x0: number, y0: number, x1: number, y1: number): Point[] => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
const values = (dims: Dimension[], id: string) => dimensionValues(dims.find((d) => d.id === id)!).map(Math.round);

/** A building 40 m by 20 m, 10 m high with 250 mm walls, a run of racking across the middle and two dock doors on its south face. */
function site(): Layout {
  const l = createLayout({ name: 'Views' });
  addElement(l, { type: 'building', id: 'bld', outline: rect(0, 0, 40000, 20000), heightMm: 10000, wallThicknessMm: 250 });
  addElement(l, {
    type: 'racking_run', id: 'run', rackingType: 'selective_pallet', position: [5000, 9000], bays: 4, bayWidthMm: 2700, depthMm: 1100,
    uprightHeightMm: 8000, levels: [0, 2000, 4000, 6000], configuration: 'single',
  });
  addElement(l, {
    type: 'door', id: 'd1', buildingId: 'bld', edge: 0, offsetMm: 6000, doorType: 'dock', widthMm: 3000, heightMm: 3000, sillHeightMm: 1200, doorNumber: 'D01',
    leveller: { levellerType: 'hydraulic_swing_lip', lengthMm: 2500, widthMm: 2000 }, dockShelter: { shelterType: 'shelter', projectionMm: 600, widthMm: 3500 },
    restraint: { restraintType: 'wheel_restraint' },
  });
  addElement(l, { type: 'door', id: 'd2', buildingId: 'bld', edge: 0, offsetMm: 10000, doorType: 'dock', widthMm: 3000, heightMm: 3000, sillHeightMm: 1200, doorNumber: 'D02' });
  return l;
}

describe('a section dragged across the plan', () => {
  it('looks to the left of the drag, through where it started, past the buildings at both ends', () => {
    const l = site();
    // Dragged west to east along y 9000, a little off level: put square, looking north, as the print dialog's north cut.
    const cut = sectionDragged(l, [5000, 9000], [30000, 9500])!;
    expect(sectionFacing(cut.from, cut.to)).toEqual({ looking: 'north', at: 9000 });
    expect(cut).toEqual(sectionAcross(l, 'north', 9000));
    // Dragged back the other way it looks south.
    expect(sectionFacing(...Object.values(sectionDragged(l, [30000, 9000], [5000, 9000])!) as [Point, Point])).toEqual({ looking: 'south', at: 9000 });
  });

  it('keeps an angle that isn\'t near a square one, to a whole degree, through the drag\'s first point', () => {
    const l = site();
    const cut = sectionDragged(l, [10000, 5000], [20000, 11000])!;
    const a = sectionAngle(l, cut.from, cut.to);
    // atan2(6000, 10000) is 30.96 degrees along, so it looks 120.96 round, taken to 121.
    expect(a.lookingDeg).toBeCloseTo(121, 1);
    expect(a.offsetMm).toBe(sectionOffsetThrough(l, 121, [10000, 5000]));
    // Nearly diagonal goes onto 45.
    expect(sectionAngle(l, ...Object.values(sectionDragged(l, [0, 0], [10000, -9500])!) as [Point, Point]).lookingDeg).toBeCloseTo(45, 1);
    expect(sectionDragged(l, [100, 100], [100.5, 100])).toBeNull();
  });
});

describe('sections', () => {
  it('cuts through the walls and the racking, with the walls\' faces along the bottom and the heights up the side', () => {
    const l = site();
    // North to south through the run's second frame line, looking east.
    const { from, to } = sectionAcross(l, 'east', 7700);
    expect(sectionFacing(from, to)).toEqual({ looking: 'east', at: 7700 });
    const v = sectionView(l, from, to);
    const cut = v.parts.filter((p) => p.cut);
    expect(cut.filter((p) => p.kind === 'wall')).toHaveLength(2);
    expect(cut.some((p) => p.kind === 'rack_upright')).toBe(true);
    // The north and south walls, 250 thick and 19.5 m apart inside.
    expect(values(v.dimensions, 'sec_walls')).toEqual([250, 19500, 250]);
    expect(values(v.dimensions, 'sec_heights')).toEqual([8000, 10000]);
    // Cut parts are drawn last, over what's seen beyond.
    const firstCut = v.parts.findIndex((p) => p.cut);
    expect(v.parts.slice(firstCut).every((p) => p.cut)).toBe(true);
  });

  it('sees what\'s beyond the cut up to its depth, and nothing behind it', () => {
    const l = site();
    // Looking north from y 5000: the run (from 9000) is 4 m beyond, the south wall behind.
    const near = sectionView(l, ...Object.values(sectionAcross(l, 'north', 5000)) as [Point, Point]);
    expect(near.parts.some((p) => p.kind === 'rack_upright' && !p.cut)).toBe(true);
    // The far (north) wall is drawn however far off; the south wall is behind and isn't.
    expect(near.parts.filter((p) => p.kind === 'wall' && !p.cut).length).toBeGreaterThan(0);
    const { from, to } = sectionAcross(l, 'north', 5000);
    const shallow = sectionView(l, from, to, { depthMm: 2000 });
    expect(shallow.parts.some((p) => p.kind === 'rack_upright')).toBe(false);
    // Looking south from the same line, the run is behind.
    const back = sectionAcross(l, 'south', 5000);
    expect(sectionView(l, back.from, back.to).parts.some((p) => p.kind === 'rack_upright')).toBe(false);
    // A pallet seen again further along a lane is drawn once.
    const keys = near.parts.map((p) => `${p.kind}${p.cut}${Math.round(p.x)},${Math.round(p.z)},${Math.round(p.w)},${Math.round(p.h)}`);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it('makes a line square to the plan looking each way', () => {
    const l = site();
    for (const looking of ['north', 'south', 'east', 'west'] as const) {
      const { from, to } = sectionAcross(l, looking, 7000);
      expect(sectionFacing(from, to)).toEqual({ looking, at: 7000 });
    }
    expect(sectionFacing([0, 0], [1000, 1000])).toBeNull();
  });

  it('cuts at any angle, through the buildings and past them, and reads its angle back', () => {
    const l = site();
    // The building's middle is (20000, 10000). Looking north-east (45 degrees) through the middle.
    const { from, to } = sectionAt(l, 45, 0);
    expect(sectionFacing(from, to)).toBeNull();
    expect(sectionAngle(l, from, to)).toEqual({ lookingDeg: 45, offsetMm: 0 });
    // The line runs from the north-west to the south-east, a quarter turn clockwise of the way it looks.
    expect(from[0]).toBeLessThan(to[0]);
    expect(from[1]).toBeGreaterThan(to[1]);
    // Past the corners at both ends: each end 2 m beyond the furthest corner along the line.
    const along = (p: Point) => ((p[0] - 20000) - (p[1] - 10000)) / Math.SQRT2;
    expect(Math.round(along(from))).toBe(Math.round(along([0, 20000]) - 2000));
    expect(Math.round(along(to))).toBe(Math.round(along([40000, 0]) + 2000));
    // At 45 degrees the south and east walls, 250 thick, are cut over 250 x sqrt 2 = 354 each.
    const v = sectionView(l, from, to);
    const walls = v.parts.filter((p) => p.cut && p.kind === 'wall').map((p) => Math.round(p.w));
    expect(walls).toEqual([354, 354]);
    // Square angles come out square, the same line as cutting across.
    expect(sectionAt(l, 90, -1000)).toEqual(sectionAcross(l, 'north', 9000));
    expect(sectionFacing(...Object.values(sectionAt(l, 0, 5000)) as [Point, Point])).toEqual({ looking: 'east', at: 25000 });
    expect(sectionAngle(l, ...Object.values(sectionAt(l, -120, 3000)) as [Point, Point])).toEqual({ lookingDeg: -120, offsetMm: 3000 });
    // Through a point at an angle: the line passes through it.
    const through: Point = [6000, 9000];
    const cut = sectionAt(l, 30, sectionOffsetThrough(l, 30, through));
    const d = [cut.to[0] - cut.from[0], cut.to[1] - cut.from[1]];
    const cross = (d[0] * (through[1] - cut.from[1]) - d[1] * (through[0] - cut.from[0])) / Math.hypot(d[0], d[1]);
    expect(Math.abs(cross)).toBeLessThan(1);
  });
});

describe('building faces and walls seen square on', () => {
  it('draws a dock face with its doors, levellers, shelters and restraints, and dimensions their heights', () => {
    const l = site();
    const v = faceElevation(l, { buildingId: 'bld', edge: 0 })!;
    const kinds = new Set(v.parts.map((p) => p.kind));
    for (const k of ['wall', 'opening', 'door_dock', 'leveller', 'shelter', 'restraint']) expect(kinds.has(k as never)).toBe(true);
    // Seen from outside the south face, across runs east: the doors' centres from the west corner.
    expect(values(v.dimensions, 'face_doors')).toEqual([6000, 10000]);
    expect(values(v.dimensions, 'face_length')).toEqual([40000]);
    // Sill (the dock height), door heads, the shelter's top and the wall.
    expect(values(v.dimensions, 'face_heights')).toEqual([1200, 4200, 4600, 10000]);
    expect(values(v.dimensions, 'face_door_0')).toEqual([3000]);
    // The second door is the same size: its width isn't written again.
    expect(v.dimensions.some((d) => d.id === 'face_door_1')).toBe(false);
    // The opening sits at the sill, the leveller's lip just under it.
    const opening = v.parts.find((p) => p.kind === 'opening')!;
    expect([opening.x, opening.z, opening.w, opening.h]).toEqual([4500, 1200, 3000, 3000]);
    const lip = v.parts.find((p) => p.kind === 'leveller')!;
    expect(lip.z + lip.h).toBe(1200);
    expect(faceTitle(l, { buildingId: 'bld', edge: 0 })).toBe('Building, dock face 1 elevation');
  });

  it('shows the floor inside at the dock height and the bumpers either side of each leveller', () => {
    const l = site();
    const v = faceElevation(l, { buildingId: 'bld', edge: 0 })!;
    // Both docks are at 1200, so the floor inside is drawn there, the whole face's length.
    expect(v.levels).toEqual([{ z: 1200, x0: 0, x1: 40000, label: 'Floor inside' }]);
    // D01 (centre 6000) has a 2000 wide leveller: bumpers 50 outside it, 250 wide, tops at the sill, 500 high.
    // D02 (centre 10000) has none: a 2000 wide space, narrowed to the door less two bumpers (3000 - 500 = 2500 is wider).
    const bumpers = v.parts.filter((p) => p.kind === 'bumper').map((p) => [p.x, p.z, p.w, p.h]);
    expect(bumpers).toEqual([[4700, 700, 250, 500], [7050, 700, 250, 500], [8700, 700, 250, 500], [11050, 700, 250, 500]]);
    // A door turned to no bumpers has none, and a door at the yard's level has none by default.
    (l.elements.find((e) => e.id === 'd2') as Door).bumpers = false;
    addElement(l, { type: 'door', id: 'g', buildingId: 'bld', edge: 0, offsetMm: 20000, doorType: 'dock', widthMm: 3000, heightMm: 3000, sillHeightMm: 0 });
    expect(faceElevation(l, { buildingId: 'bld', edge: 0 })!.parts.filter((p) => p.kind === 'bumper')).toHaveLength(2);
    expect(validateSchema(l)).toEqual([]);
  });

  it('takes the floor inside from the sill most dock doors share, and draws none on a wall', () => {
    const l = site();
    addElement(l, { type: 'door', id: 'd3', buildingId: 'bld', edge: 0, offsetMm: 14000, doorType: 'dock', widthMm: 3000, heightMm: 3000, sillHeightMm: 1000 });
    expect(faceElevation(l, { buildingId: 'bld', edge: 0 })!.levels?.[0].z).toBe(1200);
    addElement(l, { type: 'wall', id: 'w', start: [20000, 2000], end: [30000, 2000], thicknessMm: 150, heightMm: 5000 });
    addElement(l, { type: 'door', id: 'wd', wallId: 'w', offsetMm: 2000, doorType: 'dock', widthMm: 3000, heightMm: 3000, sillHeightMm: 1200 });
    expect(faceElevation(l, { wallId: 'w' })!.levels).toBeUndefined();
  });

  it('sees the north face from outside, so across runs west', () => {
    const l = site();
    addElement(l, { type: 'door', id: 'n1', buildingId: 'bld', edge: 2, offsetMm: 5000, doorType: 'personnel', widthMm: 1000, heightMm: 2100 });
    // Edge 2 runs from (40000, 20000) west; 5 m along it is x 35000, 5 m from the east corner, which is on the left as seen from the north.
    const v = faceElevation(l, { buildingId: 'bld', edge: 2 })!;
    expect(values(v.dimensions, 'face_doors')).toEqual([5000]);
  });

  it('draws a wall with doors from either side', () => {
    const l = site();
    addElement(l, { type: 'wall', id: 'w', name: 'Cold room', start: [20000, 2000], end: [30000, 2000], thicknessMm: 150, heightMm: 5000, wallType: 'insulated' });
    addElement(l, { type: 'door', id: 'cd', wallId: 'w', offsetMm: 2000, doorType: 'cold_room', widthMm: 1200, heightMm: 2400 });
    const front = faceElevation(l, { wallId: 'w' })!;
    const back = faceElevation(l, { wallId: 'w', face: 'back' })!;
    expect(values(front.dimensions, 'face_doors')).toEqual([2000]);
    expect(values(back.dimensions, 'face_doors')).toEqual([8000]);
    expect(values(front.dimensions, 'face_heights')).toEqual([2400, 5000]);
    expect(faceTargets(l).map((f) => f.label)).toEqual(['Building, face 1', 'Cold room']);
    expect(faceTargets(l)[0].docks).toBe(2);
    expect(faceElevation(l, { wallId: 'gone' })).toBeNull();
  });
});

describe('details and marks on the sheet', () => {
  it('draws a detail at the largest standard scale its width fits, or its own', () => {
    expect(detailWindow({ center: [100, 200], widthMm: 8000 }, 150, 90)).toEqual({ center: [100, 200], scale: 100, w: 15000, h: 9000, shape: 'rectangle' });
    expect(detailWindow({ center: [0, 0], widthMm: 2500 }, 150, 90).scale).toBe(20);
    expect(detailWindow({ center: [0, 0], scale: 25 }, 150, 90).w).toBe(3750);
  });

  it('draws a circular detail with its diameter across the view\'s shorter side, and a file without a shape as a rectangle', () => {
    // 150 by 90 of paper: the circle is 90 across, so 8 m fits at 1:100 (9 m across), 2.5 m at 1:50 (4.5 m) not 1:20 (1.8 m).
    expect(detailWindow({ center: [100, 200], widthMm: 8000, shape: 'circle' }, 150, 90)).toEqual({ center: [100, 200], scale: 100, w: 15000, h: 9000, shape: 'circle', r: 4500 });
    expect(detailWindow({ center: [0, 0], widthMm: 2500, shape: 'circle' }, 150, 90).scale).toBe(50);
    expect(detailWindow({ center: [0, 0], scale: 20, shape: 'circle' }, 60, 120).r).toBe(600);
    expect(detailWindow({ center: [0, 0], widthMm: 2500, shape: 'rectangle' }, 150, 90)).toEqual(detailWindow({ center: [0, 0], widthMm: 2500 }, 150, 90));
  });

  it('keeps labels and dimensions inside a circle a line of text in from its edge, and everything in a rectangle', () => {
    const circle = detailWindow({ center: [0, 0], scale: 50, shape: 'circle' }, 100, 100);
    expect(circle.r).toBe(2500);
    // 3 mm of paper at 1:50 is 150 mm on the plan.
    expect(insideDetail(circle, [2300, 0], DETAIL_TEXT_MARGIN_MM)).toBe(true);
    expect(insideDetail(circle, [2400, 0], DETAIL_TEXT_MARGIN_MM)).toBe(false);
    expect(insideDetail(circle, [1800, 1800])).toBe(false);
    const rect = detailWindow({ center: [0, 0], scale: 50 }, 100, 100);
    expect(insideDetail(rect, [1800, 1800], DETAIL_TEXT_MARGIN_MM)).toBe(true);
    const dim = (id: string, points: Point[], offsetMm = 300): Dimension => ({ id, type: 'dimension', dimensionType: 'aligned', points, offsetMm });
    const dims = [dim('in', [[-1000, 0], [1000, 0]]), dim('across', [[-4000, 0], [4000, 0]]), dim('chain', [[-1000, 0], [0, 0], [1500, 0]])];
    // Across has its figure in the middle, but runs out of the circle, so it goes.
    expect(detailDimensions(circle, dims).map((d) => d.id)).toEqual(['in', 'chain']);
    // A chain is kept or dropped whole: its last point is past the edge.
    expect(detailDimensions(circle, [dim('far', [[-1000, 0], [0, 0], [2400, 0]])])).toEqual([]);
    // Measured points outside are fine when the dimension line itself is inside.
    expect(detailDimensions(circle, [dim('offset', [[-1000, -2600], [1000, -2600]], 2600)])).toHaveLength(1);
    expect(detailDimensions(rect, dims)).toHaveLength(3);
  });

  it('moves a detail dragged on the plan by the drag, to a whole millimetre, whatever its shape', () => {
    const circle = { kind: 'detail' as const, center: [100, 200] as Point, widthMm: 8000, shape: 'circle' as const, label: '4' };
    expect(detailDragged(circle, 150, 90, 'move', [100, 100], [350.4, -49.6])).toEqual({ ...circle, center: [350, 50] });
    const rect = { kind: 'detail' as const, center: [0, 0] as Point, scale: 25 };
    expect(detailDragged(rect, 150, 90, 'move', [0, 0], [-1000, 500])).toEqual({ ...rect, center: [-1000, 500] });
  });

  it('resizes a circle by its edge to the standard scale whose circle is nearest, and leaves the scale at Fit', () => {
    // 90 mm across the view: at Fit, 8 m wants 1:100, a 9 m circle (radius 4500).
    const circle = { kind: 'detail' as const, center: [0, 0] as Point, widthMm: 8000, shape: 'circle' as const };
    // Taken on the edge and dragged in to a 4 m circle: 1:50 (4.5 m) is nearer than 1:25 (2.25 m).
    const smaller = detailDragged(circle, 150, 90, 'edge', [4500, 0], [2000, 0]);
    expect(smaller).toEqual({ ...circle, widthMm: 4500 });
    expect(detailWindow(smaller, 150, 90)).toMatchObject({ scale: 50, r: 2250 });
    // Taken 100 mm outside the edge, the edge still follows the drag, so the same drag gives the same circle.
    expect(detailDragged(circle, 150, 90, 'edge', [0, 4600], [2100, 0])).toEqual(smaller);
    // Dragged just past the edge it keeps its scale; well past it, the next one up.
    expect(detailWindow(detailDragged(circle, 150, 90, 'edge', [4500, 0], [5000, 0]), 150, 90).scale).toBe(100);
    expect(detailWindow(detailDragged(circle, 150, 90, 'edge', [4500, 0], [7000, 0]), 150, 90).scale).toBe(200);
    // Past 1:200 in hundreds, as Fit does, and never under 1:5.
    const big = detailDragged(circle, 150, 90, 'edge', [4500, 0], [20000, 0]);
    expect(big.widthMm).toBe(45000);
    expect(detailWindow(big, 150, 90).scale).toBe(500);
    expect(detailWindow(detailDragged(circle, 150, 90, 'edge', [4500, 0], [1, 0]), 150, 90).scale).toBe(5);
    // A scale of its own goes back to Fit, at the width that keeps the circle dragged.
    const fixed = detailDragged({ ...circle, scale: 20 }, 150, 90, 'edge', [900, 0], [2000, 0]);
    expect('scale' in fixed).toBe(false);
    expect(detailWindow(fixed, 150, 90)).toMatchObject({ scale: 50, r: 2250 });
  });

  it('resizes a rectangle by a side, an end or a corner to the standard scale nearest, keeping its view\'s shape', () => {
    // 150 by 90 mm of view: at Fit, 8 m wants 1:100, 15 m by 9 m (7.5 m and 4.5 m from the centre).
    const rect = { kind: 'detail' as const, center: [0, 0] as Point, widthMm: 8000, label: '3' };
    // The right side taken and dragged in to 6 m wide: 1:50 (7.5 m) is nearer than 1:25 (3.75 m).
    const narrower = detailDragged(rect, 150, 90, 'side', [7500, 0], [3000, 0]);
    expect(narrower).toEqual({ ...rect, widthMm: 7500 });
    expect(detailWindow(narrower, 150, 90)).toMatchObject({ scale: 50, w: 7500, h: 4500 });
    // The left side taken 100 mm inside: the side follows the drag, so it's near the same size.
    expect(detailDragged(rect, 150, 90, 'side', [-7400, 100], [-3100, 100])).toEqual(narrower);
    // The bottom end dragged out to 18 m high: 30 m wide at the view's shape, 1:200.
    const higher = detailDragged(rect, 150, 90, 'end', [0, -4500], [0, -9000]);
    expect(detailWindow(higher, 150, 90)).toMatchObject({ scale: 200, w: 30000, h: 18000 });
    // An edge without saying which takes the one nearest where the drag starts, for the view's shape.
    expect(detailDragged(rect, 150, 90, 'edge', [7500, 4000], [3000, 4000])).toEqual(narrower);
    expect(detailDragged(rect, 150, 90, 'edge', [7000, -4500], [7000, -9000])).toEqual(higher);
    // A corner takes the larger of the width and the height it's dragged to.
    expect(detailWindow(detailDragged(rect, 150, 90, 'corner', [7500, 4500], [3000, 4500]), 150, 90).scale).toBe(100);
    expect(detailWindow(detailDragged(rect, 150, 90, 'corner', [7500, 4500], [3000, 1800]), 150, 90).scale).toBe(50);
    expect(detailWindow(detailDragged(rect, 150, 90, 'corner', [-7500, 4500], [-15000, 4500]), 150, 90).scale).toBe(200);
    // Past 1:200 in hundreds, and a scale of its own goes back to Fit.
    expect(detailDragged(rect, 150, 90, 'side', [7500, 0], [30000, 0])).toEqual({ ...rect, widthMm: 60000 });
    const fixed = detailDragged({ ...rect, scale: 20 }, 150, 90, 'side', [1500, 0], [3000, 0]);
    expect(fixed).toEqual({ ...rect, widthMm: 7500 });
    // The centre stays where it was.
    expect(detailDragged({ ...rect, center: [1000, 2000] }, 150, 90, 'corner', [8500, 6500], [4000, 3800]).center).toEqual([1000, 2000]);
  });

  it('draws a circle from its centre out, at the standard scale whose circle is nearest, with the scale at Fit', () => {
    // A view 150 by 90 mm: a circle 90 mm across on the paper.
    const circle = { kind: 'detail' as const, center: [0, 0] as Point, widthMm: 8000, scale: 20, shape: 'circle' as const, label: '2' };
    // Pressed at (10000, 5000.4) and dragged out 2 m: a 4 m circle, nearest 1:50 (4.5 m across).
    const drawn = detailDrawn(circle, 150, 90, [10000, 5000.4], [10000, 7000]);
    expect(drawn).toEqual({ kind: 'detail', center: [10000, 5000], widthMm: 4500, shape: 'circle', label: '2' });
    expect(detailWindow(drawn, 150, 90)).toMatchObject({ scale: 50, r: 2250 });
    // Dragged the other way, the same circle.
    expect(detailDrawn(circle, 150, 90, [10000, 5000], [8000, 5000])).toEqual({ ...drawn, center: [10000, 5000] });
    // A small one comes out at 1:5, a large one past 1:200 in hundreds.
    expect(detailWindow(detailDrawn(circle, 150, 90, [0, 0], [50, 0]), 150, 90).scale).toBe(5);
    expect(detailWindow(detailDrawn(circle, 150, 90, [0, 0], [30000, 0]), 150, 90).scale).toBe(700);
  });

  it('draws a rectangle corner to corner, centred between them, wide enough for both sides of the drag', () => {
    const rect = { kind: 'detail' as const, center: [0, 0] as Point, widthMm: 8000 };
    // 6 m wide and 1 m high: the width decides, 6 m across 150 mm nearest 1:50 (7.5 m) rather than 1:25 (3.75 m).
    const wide = detailDrawn(rect, 150, 90, [1000, 1000], [7000, 2000]);
    expect(wide).toEqual({ kind: 'detail', center: [4000, 1500], widthMm: 7500 });
    // 1 m wide and 4.5 m high: the height decides, 4.5 m over 90 mm is 1:50, so 7.5 m across.
    expect(detailDrawn(rect, 150, 90, [0, 0], [-1000, -4500])).toEqual({ kind: 'detail', center: [-500, -2250], widthMm: 7500 });
  });

  it('only moves a detail\'s centre when the drag was a click, keeping its size and scale', () => {
    const circle = { kind: 'detail' as const, center: [0, 0] as Point, widthMm: 8000, scale: 20, shape: 'circle' as const };
    expect(detailDrawn(circle, 150, 90, [500, 500], [520.2, 500], 40)).toEqual({ ...circle, center: [520, 500] });
  });

  it('puts a circular detail\'s tag up and to the right, or the first corner that keeps it on the plan', () => {
    const room = { x: 0, y: 0, w: 200, h: 200 };
    const s = Math.SQRT1_2;
    const up = detailTagPlace([100, 100], 20, 3, 3, room);
    expect(up.from[0]).toBeCloseTo(100 + 20 * s);
    expect(up.from[1]).toBeCloseTo(100 - 20 * s);
    expect(up.at[0]).toBeCloseTo(100 + 26 * s);
    expect(up.at[1]).toBeCloseTo(100 - 26 * s);
    // Against the top right corner it goes down and to the left.
    const corner = detailTagPlace([190, 10], 10, 3, 3, room);
    expect(corner.at[0]).toBeLessThan(190);
    expect(corner.at[1]).toBeGreaterThan(10);
    // Against the right edge only, up and to the left.
    const right = detailTagPlace([190, 100], 5, 3, 3, room);
    expect(right.at[0]).toBeLessThan(190);
    expect(right.at[1]).toBeLessThan(100);
  });

  it('marks sections A, B and details 1, 2 in the order on the sheet, and titles them', () => {
    const l = site();
    const panels = [{ kind: 'section' as const }, { kind: 'detail' as const }, { kind: 'section' as const, label: 'X' }];
    expect(panelMarks({ panels })).toEqual(['A', '1', 'X']);
    expect(panelTitle(l, panels[0], 'A')).toBe('Section A-A');
    expect(panelTitle(l, panels[1], '1')).toBe('Detail 1');
    expect(panelTitle(l, { kind: 'face', buildingId: 'bld', edge: 0 }, null)).toBe('Building, dock face 1 elevation');
  });

  it('keeps the new views in the layout\'s sheets, and warns about a face that isn\'t there', () => {
    const l = site();
    const { from, to } = sectionAcross(l, 'north', 9500);
    l.sheets = [{
      id: 'sh', title: 'Sections', paper: 'A1', orientation: 'landscape', scale: 0, colour: true,
      panels: [{ kind: 'section', from, to, depthMm: 4000 }, { kind: 'detail', center: [6000, 1000], widthMm: 6000, scale: 50, shape: 'circle' }, { kind: 'face', buildingId: 'bld', edge: 7 }],
    }];
    expect(validateSchema(l).map((e) => `${e.path} ${e.message}`)).toEqual([]);
    expect(validateSchema({ ...l, sheets: [{ ...l.sheets[0], panels: [{ kind: 'detail', center: [0, 0], shape: 'oval' as 'circle' }] }] })).not.toEqual([]);
    expect(validateLayout(l).map((i) => i.message).join(' ')).toMatch(/face elevation is of a building face or wall that isn't in the layout/);
  });
});
