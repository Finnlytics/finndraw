import { describe, expect, it } from 'vitest';
import { loadLibrary } from '../../mcp/src/library';
import {
  type Point, type SweptPath, type VehicleProfile, REVERSE_MAX_ARTICULATION_DEG, addElement, createLayout, dist, dockArrival, findComponent, polygonsTouch,
  reverseSide, reverseTurnRadius, roundPath, sceneSolids, steadyTurn, sweep, sweptEnd, sweptHits, sweptLegs, sweptPath, translateElement, validateSchema, vehicleFrom,
} from './index';

const lib = loadLibrary('components');
const eu = vehicleFrom(findComponent(lib, 'vehicle.artic-16.5m.eu')!);
const na = vehicleFrom(findComponent(lib, 'vehicle.tractor-trailer-53ft.na')!);

describe('the vehicle library', () => {
  it('has a 16.5 m articulated lorry that turns within the EU swept circle', () => {
    expect(eu.overallLengthMm).toBeLessThanOrEqual(16500);
    expect(eu.frontOverhangMm + eu.wheelbaseMm - (eu.fifthWheelLeadMm ?? 0) - eu.kingpinToFrontMm! + eu.trailerLengthMm!).toBeCloseTo(eu.overallLengthMm, -1);
    // Kingpin to the rear of the trailer is within the 12 m limit.
    expect(eu.trailerLengthMm! - eu.kingpinToFrontMm!).toBeLessThanOrEqual(12000);
    const t = steadyTurn(eu)!;
    expect(t.outerMm).toBeCloseTo(12500, -2);
    expect(t.innerMm).toBeGreaterThan(5000);
    const c = findComponent(lib, 'vehicle.artic-16.5m.eu')!;
    expect(c.clearances?.find((x) => x.valueMm === 12500)).toMatchObject({ confirmed: true });
  });

  it('has the WB-67, 73.5 ft long, whose trailer never settles at the tightest turn', () => {
    expect(na.overallLengthMm).toBe(22403);
    expect(na.frontOverhangMm + na.wheelbaseMm - na.kingpinToFrontMm! + na.trailerLengthMm!).toBeCloseTo(na.overallLengthMm, -1);
    expect(steadyTurn(na)).toBeNull();
    expect(findComponent(lib, 'vehicle.tractor-trailer-53ft.na')!.clearances?.find((x) => /centreline/.test(x.name))?.confirmed).toBe(false);
  });
});

describe('rounding a path', () => {
  it('rounds a right angle with an arc of the radius, keeping the ends', () => {
    const { points, tight } = roundPath([[0, 0], [40000, 0], [40000, 40000]], 10000, 100);
    expect(tight).toEqual([]);
    expect(points[0]).toEqual([0, 0]);
    expect(points[points.length - 1]).toEqual([40000, 40000]);
    // The arc's middle is 10 m from (30000, 10000).
    const mid = points.reduce((b, p) => (dist(p, [40000, 0]) < dist(b, [40000, 0]) ? p : b));
    expect(dist(mid, [30000, 10000])).toBeCloseTo(10000, 0);
    expect(points.every((p, i) => i === 0 || dist(p, points[i - 1]) <= 101)).toBe(true);
  });

  it('says when the legs are too short for the radius', () => {
    const { tight } = roundPath([[0, 0], [5000, 0], [5000, 5000]], 10000);
    expect(tight).toHaveLength(1);
    expect(tight[0].radiusMm).toBe(5000);
  });
});

describe('sweeping a vehicle along a path', () => {
  it('keeps a vehicle driving straight in its lane', () => {
    const r = sweep([[0, 0], [50000, 0]], eu);
    const last = r.poses[r.poses.length - 1];
    expect(last.front).toEqual([50000, 0]);
    expect(dist(last.drive, last.front)).toBeCloseTo(eu.wheelbaseMm, 3);
    expect(Math.abs(last.bogie![1])).toBeLessThan(1);
    expect(r.maxArticulationDeg).toBeLessThan(0.01);
    // The body stays within half its width of the line.
    expect(Math.max(...r.poses.flatMap((p) => [...p.tractor, ...p.trailer!].map((q) => Math.abs(q[1]))))).toBeCloseTo(1275, 3);
  });

  it('cuts in on a turn: the trailer runs inside the steering axle\'s path', () => {
    const r = sweep([[0, 0], [30000, 0], [30000, 30000]], eu);
    // At the end the trailer's bogie is inside the corner, left of the line x = 30000.
    const last = r.poses[r.poses.length - 1];
    expect(last.bogie![0]).toBeLessThan(30000);
    // The inside of the swept area reaches further in than a line 1.3 m inside the path would.
    const corner: Point = [30000 - 10800, 10800];
    const closest = Math.min(...r.poses.flatMap((p) => p.trailer!.map((q) => dist(q, corner))));
    expect(closest).toBeLessThan(10800 - 1275);
    expect(r.maxArticulationDeg).toBeGreaterThan(20);
    expect(r.maxArticulationDeg).toBeLessThan(90);
    expect(r.tracks).toHaveLength(6);
  });

  it('is a valid element with its vehicle from the library, drawn as the vehicle at the end in 3D', () => {
    const l = createLayout();
    const p = addElement(l, { type: 'swept_path', points: [[0, 0], [40000, 0]], vehicleComponentId: 'vehicle.tractor-trailer-53ft.na' }, lib) as SweptPath;
    expect(validateSchema(l)).toEqual([]);
    expect(p.vehicle).toMatchObject({ id: 'tractor-trailer-53ft.na', overallLengthMm: 22403 });
    expect(p.id).toMatch(/^swp_/);
    expect(sweptPath(p)).toBe(sweptPath(p));
    expect(sceneSolids(l).filter((s) => s.elementId === p.id).length).toBe(2);
    const q = addElement(l, { type: 'swept_path', points: [[0, 0], [1, 1]] }, lib) as SweptPath;
    expect(q.vehicle.id).toBe('artic-16.5m.eu');
  });

  it('finds what the body hits, the first touch of each', () => {
    const l = createLayout();
    addElement(l, { type: 'building', id: 'b', name: 'Warehouse', outline: [[0, 3000], [60000, 3000], [60000, 40000], [0, 40000]], heightMm: 10000 });
    addElement(l, { type: 'kerb', id: 'k', name: 'Island', points: [[20000, -1000], [25000, -1000], [25000, 1000], [20000, 1000]], closed: true }, lib);
    const p = addElement(l, { type: 'swept_path', points: [[-30000, -1500], [50000, -1500]] }, lib) as SweptPath;
    const hits = sweptHits(l, p);
    expect(hits.map((h) => h.what)).toEqual(['Island']);
    expect(hits[0].part).toBe('tractor');
    p.points = [[-30000, 2000], [50000, 2000]];
    expect(sweptHits(l, p).map((h) => h.what).sort()).toEqual(['Island', 'Warehouse']);
  });

  it('tests concave shapes for overlap', () => {
    const L: Point[] = [[0, 0], [10, 0], [10, 2], [2, 2], [2, 10], [0, 10]];
    expect(polygonsTouch([[5, 5], [6, 5], [6, 6], [5, 6]], L)).toBe(false);
    expect(polygonsTouch([[1, 5], [3, 5], [3, 6], [1, 6]], L)).toBe(true);
    expect(polygonsTouch([[-5, -5], [20, -5], [20, 20], [-5, 20]], L)).toBe(true);
  });
});

describe('reversing', () => {
  const rigid: VehicleProfile = { id: 'rigid-10m', vehicleType: 'rigid', overallLengthMm: 10000, widthMm: 2500, frontOverhangMm: 1300, wheelbaseMm: 5500, rearOverhangMm: 3200, minTurningRadiusMm: 9000 };

  it('backs the trailer straight back along its own line', () => {
    const r = sweep([[0, 0], [40000, 0]], eu, { reversePoints: [[0, 0]] });
    const stop = r.poses.find((p) => p.reverse)!;
    const end = r.poses[r.poses.length - 1];
    expect(r.reverse).toMatchObject({ fromMm: 40000, turn: 'straight', startSwingDeg: 0, approximate: true });
    expect(end.reverse).toBe(true);
    expect(end.rear[0]).toBeCloseTo(0, 3);
    expect(Math.abs(end.rear[1])).toBeLessThan(1);
    expect(end.rearHeading[0]).toBeCloseTo(1, 6);
    // The tractor is still in front of the trailer, in line.
    expect(r.maxArticulationDeg).toBeLessThan(0.01);
    expect(end.front[0]).toBeGreaterThan(end.rear[0] + 12000);
    expect(stop.s).toBeGreaterThan(40000);
  });

  it('keeps the back of the vehicle on the reversing line and the trailer trailing it, round a corner', () => {
    // Drive east past the door, then back round to the left onto a door facing south at x = 30 m.
    const r = sweep([[0, -25000], [60000, -25000]], eu, { reversePoints: [[30000, -25000], [30000, -100]] });
    const rev = r.reverse!;
    expect(rev.tight).toEqual([]);
    expect(rev.turnRadiusMm).toBe(reverseTurnRadius(eu));
    // The back follows the rounded reversing path to within a few millimetres.
    const onPath = r.poses.filter((p) => p.reverse).every((p) => Math.min(...rev.path.map((q) => dist(q, p.rear))) < 60);
    expect(onPath).toBe(true);
    const end = r.poses[r.poses.length - 1];
    expect(dist(end.rear, [30000, -100])).toBeLessThan(1);
    // After 17 m straight the trailer is square to the door, pointing out (south).
    expect(end.rearHeading[1]).toBeLessThan(-0.999);
    // Its back swings to the left of the cab: sight side for a left-hand drive cab, blind side in the UK.
    expect(rev.turn).toBe('left');
    expect(reverseSide(rev.turn, 'left')).toBe('sight');
    expect(reverseSide(rev.turn, 'right')).toBe('blind');
    expect(r.maxArticulationDeg).toBeGreaterThan(20);
    expect(r.maxArticulationDeg).toBeLessThan(90);
  });

  it('rounds the reversing leg no tighter than the trailer can hold, and flags tighter corners', () => {
    // The WB-67's trailer never settles at the tractor's tightest turn, so its reversing legs are
    // rounded for the trailer at the articulation limit instead.
    const kp = na.kingpinToAxleMm! / Math.sin((REVERSE_MAX_ARTICULATION_DEG * Math.PI) / 180);
    expect(reverseTurnRadius(na)).toBe(Math.round(Math.hypot(Math.sqrt(kp ** 2 - na.kingpinToAxleMm! ** 2), na.trailerLengthMm! - na.kingpinToFrontMm! - na.kingpinToAxleMm!)));
    const r = sweep([[0, 0], [60000, 0]], eu, { reversePoints: [[40000, 0], [36000, 3000], [36000, 20000]] });
    // Point 2 of the reversing leg turns back on itself within 4 m; numbered from the first point clicked.
    expect(r.reverse!.tight.map((t) => t.index)).toContain(2);
    expect(sweep([[0, 0], [60000, 0]], eu, { reversePoints: [[30000, 0], [30000, 20000]] }).reverse!.tight).toEqual([]);
  });

  it('reports the swing the tractor needs when the reversing leg starts across the trailer', () => {
    const r = sweep([[0, 0], [40000, 0]], eu, { reversePoints: [[20000, 12000]] });
    expect(r.reverse!.startSwingDeg).toBeGreaterThan(15);
  });

  it('reverses a rigid vehicle with its rear axle trailing the back', () => {
    const r = sweep([[0, -25000], [40000, -25000]], rigid, { reversePoints: [[20000, -25000], [20000, -100]] });
    const end = r.poses[r.poses.length - 1];
    expect(end.trailer).toBeUndefined();
    expect(dist(end.rear, [20000, -100])).toBeLessThan(1);
    expect(dist(end.drive, end.rear)).toBeCloseTo(rigid.rearOverhangMm, 0);
    expect(r.reverse!.turn).toBe('left');
    expect(r.reverse!.turnRadiusMm).toBe(Math.round(Math.hypot(Math.sqrt(9000 ** 2 - 5500 ** 2), 3200)));
  });

  it('is part of the element: valid, moved with it, and backing onto a dock door doesn\'t count as hitting the wall', () => {
    const l = createLayout();
    addElement(l, { type: 'building', id: 'b', name: 'Warehouse', outline: [[0, 0], [60000, 0], [60000, 40000], [0, 40000]], heightMm: 10000 });
    addElement(l, { type: 'door', id: 'd', componentId: 'door.dock.eu', buildingId: 'b', edge: 0, offsetMm: 30000 }, lib);
    const p = addElement(l, { type: 'swept_path', points: [[0, -25000], [60000, -25000]], reversePoints: [[30000, -25000], [30000, -100]] }, lib) as SweptPath;
    expect(validateSchema(l)).toEqual([]);
    expect(dockArrival(l, p)).toMatchObject({ offsetMm: 0, gapMm: 100 });
    expect(sweptHits(l, p)).toEqual([]);
    // Backed 400 mm into the wall, the trailer hits it.
    p.reversePoints = [[30000, -25000], [30000, 400]];
    expect(sweptHits(l, p).map((h) => h.what)).toEqual(['Warehouse']);
    translateElement(l, p, [1000, 0]);
    expect(p.reversePoints).toEqual([[31000, -25000], [31000, 400]]);
  });
});

describe('more than one leg', () => {
  it('drives a shunt: reverse, forwards to straighten up, then back again, each leg from where the last stopped', () => {
    const r = sweep([[0, -35000], [60000, -35000]], eu, {
      reversePoints: [[30000, -35000], [30000, -5000]],
      legs: [{ direction: 'forward', points: [[30000, -30000]] }, { direction: 'reverse', points: [[30000, -100]] }],
    });
    expect(r.legs.map((l) => ('turn' in l ? 'reverse' : 'forward'))).toEqual(['reverse', 'forward', 'reverse']);
    expect(r.reverses).toHaveLength(2);
    expect(r.forwards).toHaveLength(1);
    // r.reverse is the last reversing leg, the one that arrives.
    expect(r.reverse).toBe(r.reverses[1]);
    expect(r.reverse!.leg).toBe(3);
    // Each leg starts further along than the last, and the poses run on without a jump.
    expect(r.legs[0].fromMm).toBeLessThan(r.legs[1].fromMm);
    expect(r.legs[1].fromMm).toBeLessThan(r.legs[2].fromMm);
    for (let i = 1; i < r.poses.length; i++) expect(dist(r.poses[i].rear, r.poses[i - 1].rear)).toBeLessThan(600);
    // Driving forwards again, the steering axle sets off from where the tractor stopped, in line with it.
    const f = r.forwards[0];
    expect(dist(f.path[0], r.poses.find((p) => p.s >= f.fromMm)!.front)).toBeLessThan(1);
    expect(f.startSwingDeg).toBeLessThan(5);
    const end = r.poses[r.poses.length - 1];
    expect(end.reverse).toBe(true);
    expect(dist(end.rear, [30000, -100])).toBeLessThan(1);
    expect(end.rearHeading[1]).toBeLessThan(-0.999);
  });

  it('keeps the legs in the element: valid, outlined, moved with it, and ending where the last leg ends', () => {
    const l = createLayout();
    const p = addElement(l, {
      type: 'swept_path', points: [[0, -25000], [60000, -25000]], reversePoints: [[30000, -25000], [30000, -12000]],
      legs: [{ direction: 'forward', points: [[30000, -34000]] }],
    }, lib) as SweptPath;
    expect(validateSchema(l)).toEqual([]);
    expect(sweptEnd(p)).toEqual([30000, -34000]);
    expect(sweptLegs(p).map((x) => x.direction)).toEqual(['forward', 'reverse', 'forward']);
    translateElement(l, p, [1000, 0]);
    expect(p.legs).toEqual([{ direction: 'forward', points: [[31000, -34000]] }]);
  });
});
