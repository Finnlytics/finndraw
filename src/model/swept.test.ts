import { describe, expect, it } from 'vitest';
import { loadLibrary } from '../../mcp/src/library';
import {
  type Point, type SweptPath, addElement, createLayout, dist, findComponent, polygonsTouch, roundPath, sceneSolids, steadyTurn, sweep, sweptHits,
  sweptPath, validateSchema, vehicleFrom,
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
