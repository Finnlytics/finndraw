/**
 * Checks of the yard for the future FinnYMS: swept paths against the buildings, kerbs, parking and
 * other things they could hit, the clear apron in front of each dock door against the design
 * vehicle, and trailer bays against the vehicle's size.
 */
import { type Collector, count } from './checks';
import { type ComponentLibrary, findComponent, vehicleFrom } from './components';
import { buildingEdge, columnFootprints, doorPlace, ofType, outlines, rowCells, stripQuads } from './geometry';
import { FIGURES, type Figure } from './standards';
import { type SweptResult, reverses, steeringLockDeg, sweptEnd, sweptLegs, sweptPath, type VehiclePose } from './swept';
import type { Door, Element, Layout, Parking, Point, SiteRegion, SweptPath, TrailerBays, VehicleProfile } from './types';
import { add, bounds, dist, dot, edges, pointInPolygon, rotate, scale, sub } from './vec2';

const label = (el: { id: string; name?: string }) => el.name ?? el.id;
const metres = (mm: number) => `${(Math.round(mm / 100) / 10).toLocaleString('en-GB')} m`;

/** The vehicle a site's yard is designed for: its own, or the region's usual one from the library. */
export function designVehicle(layout: Layout, library: ComponentLibrary, region = layout.site.region): VehicleProfile | null {
  if (layout.site.designVehicle) return layout.site.designVehicle;
  if (!region) return null;
  const c = findComponent(library, region === 'na' ? 'vehicle.tractor-trailer-53ft.na' : 'vehicle.artic-16.5m.eu');
  return c ? vehicleFrom(c) : null;
}

// --- geometry ---------------------------------------------------------------------

function segmentsCross(a: Point, b: Point, c: Point, d: Point): boolean {
  const d1 = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
  const d2 = (b[0] - a[0]) * (d[1] - a[1]) - (b[1] - a[1]) * (d[0] - a[0]);
  const d3 = (d[0] - c[0]) * (a[1] - c[1]) - (d[1] - c[1]) * (a[0] - c[0]);
  const d4 = (d[0] - c[0]) * (b[1] - c[1]) - (d[1] - c[1]) * (b[0] - c[0]);
  return ((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0));
}

/** True when two polygons (either may be concave) overlap or one holds the other. */
export function polygonsTouch(a: Point[], b: Point[]): boolean {
  const ba = bounds(a), bb = bounds(b);
  if (!ba || !bb || ba.max[0] < bb.min[0] || bb.max[0] < ba.min[0] || ba.max[1] < bb.min[1] || bb.max[1] < ba.min[1]) return false;
  for (const [p, q] of edges(a)) for (const [r, s] of edges(b)) if (segmentsCross(p, q, r, s)) return true;
  return a.some((p) => pointInPolygon(p, b)) || b.some((p) => pointInPolygon(p, a));
}

/** Something in the yard a vehicle mustn't hit. */
export interface YardObstacle {
  id: string;
  what: string;
  poly: Point[];
  kind: 'building' | 'wall' | 'column' | 'kerb' | 'parking' | 'trailer_bay' | 'gate' | 'equipment';
}

/** Buildings, walls, columns, kerbs, parking and trailer bays (each bay), gate posts and equipment, as plan shapes. */
export function yardObstacles(layout: Layout): YardObstacle[] {
  const out: YardObstacle[] = [];
  const push = (el: Element, what: string, kind: YardObstacle['kind'], polys: Point[][]) => {
    for (const poly of polys) if (poly.length >= 3) out.push({ id: el.id, what, poly, kind });
  };
  for (const el of layout.elements) {
    switch (el.type) {
      case 'building': push(el, label(el), 'building', [el.outline]); break;
      case 'wall': push(el, label(el), 'wall', outlines(layout, el)); break;
      case 'column': case 'column_grid': push(el, `a column of ${label(el)}`, 'column', columnFootprints(el)); break;
      case 'kerb': push(el, label(el), 'kerb', el.closed && el.points.length > 2 ? [el.points] : stripQuads(el.points, Math.max(el.widthMm, 1))); break;
      case 'equipment': push(el, label(el), 'equipment', outlines(layout, el)); break;
      case 'parking':
        rowCells(el.position, el.rotationDeg, el.count, el.bayWidthMm, el.bayDepthMm).forEach((c, i) => push(el, `${label(el)}, bay ${i + 1}`, 'parking', [c]));
        break;
      case 'trailer_bays':
        rowCells(el.position, el.rotationDeg, el.count, el.bayWidthMm, el.bayDepthMm).forEach((c, i) => push(el, `${label(el)}, bay ${i + 1}`, 'trailer_bay', [c]));
        break;
      case 'gate': {
        const r = (el.rotationDeg * Math.PI) / 180, d: Point = [Math.cos(r), Math.sin(r)];
        const post = (c: Point): Point[] => [[c[0] - 250, c[1] - 250], [c[0] + 250, c[1] - 250], [c[0] + 250, c[1] + 250], [c[0] - 250, c[1] + 250]];
        push(el, `the posts of ${label(el)}`, 'gate', [post(el.position), post([el.position[0] + d[0] * el.widthMm, el.position[1] + d[1] * el.widthMm])]);
        break;
      }
      default: break;
    }
  }
  return out;
}


// --- swept paths ----------------------------------------------------------------------

export interface SweptHit {
  /** The thing hit. */
  id: string;
  what: string;
  /** How far along the path the vehicle first touches it, and where it is then. */
  atMm: number;
  pose: VehiclePose;
  /** Which part touches: the tractor (or rigid vehicle) or the trailer. */
  part: 'tractor' | 'trailer';
}

/**
 * Where a reversing swept path ends: the dock door it backs onto (or a level door in an outside wall, such as a
 * roller shutter a van loads at), how square and how far off centre.
 */
export interface DockArrival {
  door: Door;
  /** True for a level door rather than a dock door: no leveller, so its lip isn't checked. */
  level: boolean;
  /** From the door's centre line to the middle of the back of the vehicle, across the door. */
  offsetMm: number;
  /** Angle between the last unit (the trailer) and straight out from the door, degrees. */
  skewDeg: number;
  /** From the wall's outside face to the back of the vehicle; negative is into the wall. */
  gapMm: number;
}

/** Doors in an outside wall a vehicle can back up to at ground level. */
const LEVEL_DOORS = new Set<Door['doorType']>(['roller_shutter', 'high_speed', 'strip_curtain']);

/** The back of a reversing path ends this near a dock door to count as backing onto it. */
const ARRIVE_ACROSS_MM = 1500, ARRIVE_OUT_MM = 3000;

/** Whether a swept path's last leg reverses: only then can it arrive at a dock door or back into a bay. */
export const endsReversing = (el: SweptPath) => sweptLegs(el).at(-1)?.direction === 'reverse';

/** The dock door a reversing swept path backs onto, or null if it doesn't end at one. */
export function dockArrival(layout: Layout, el: SweptPath, r: SweptResult = sweptPath(el)): DockArrival | null {
  if (!r.reverse || !endsReversing(el)) return null;
  const end = r.poses[r.poses.length - 1];
  if (!end) return null;
  let best: DockArrival | null = null, score = Infinity;
  for (const d of ofType(layout, 'door')) {
    // Dock doors, and doors a vehicle can back up to at ground level; not doors for people or into cold rooms.
    const level = LEVEL_DOORS.has(d.doorType);
    if (d.doorType !== 'dock' && !level) continue;
    const place = doorPlace(layout, d);
    if (!place?.building) continue;
    const out = scale(place.edge.inward, -1), along = place.edge.dir;
    const u = dot(sub(end.rear, place.center), along), v = dot(sub(end.rear, place.center), out);
    if (Math.abs(u) > d.widthMm / 2 + ARRIVE_ACROSS_MM || v < -ARRIVE_OUT_MM || v > ARRIVE_OUT_MM) continue;
    // A dock door wins over a level door just as near.
    const sc = Math.abs(u) + Math.abs(v) + (level ? 1 : 0);
    if (sc >= score) continue;
    score = sc;
    const skew = (Math.acos(Math.max(-1, Math.min(1, dot(end.rearHeading, out)))) * 180) / Math.PI;
    best = { door: d, level, offsetMm: Math.round(Math.abs(u)), skewDeg: Math.round(skew * 10) / 10, gapMm: Math.round(v) };
  }
  return best;
}

/** Where a swept path that ends reversing stands in a trailer bay (or an HGV parking bay). */
export interface BayArrival {
  bays: TrailerBays | Parking;
  /** The bay, from 1. */
  bay: number;
  /** The whole vehicle is meant to stand in the bay (bays for tractors, HGV parking), not just the trailer. */
  whole: boolean;
  /** How far the furthest corner of what should be in the bay stands outside it; 0 when it's all inside. */
  outMm: number;
  /** Angle between the last unit and the bay's length, degrees. */
  skewDeg: number;
}

/** The trailer bay a swept path backs into: the bay the back of the vehicle ends in, or null. */
export function bayArrival(layout: Layout, el: SweptPath, r: SweptResult = sweptPath(el)): BayArrival | null {
  if (!r.reverse || !endsReversing(el)) return null;
  const end = r.poses[r.poses.length - 1];
  if (!end) return null;
  const rows = [...ofType(layout, 'trailer_bays'), ...ofType(layout, 'parking').filter((p) => p.vehicle === 'hgv')];
  for (const row of rows) {
    // In the row's own frame each bay is a box: x across the bays, y along their length.
    const local = (p: Point) => rotate(sub(p, row.position), -row.rotationDeg);
    const back = local(end.rear);
    const bay = Math.floor(back[0] / row.bayWidthMm);
    if (bay < 0 || bay >= row.count || back[1] < -500 || back[1] > row.bayDepthMm + 500) continue;
    const whole = row.type === 'parking' || !!row.withTractor || !end.trailer;
    const corners = whole ? [...end.tractor, ...(end.trailer ?? [])] : end.trailer!;
    const x0 = bay * row.bayWidthMm, x1 = x0 + row.bayWidthMm;
    const outMm = Math.max(0, ...corners.map(local).map(([x, y]) => Math.max(x0 - x, x - x1, -y, y - row.bayDepthMm)));
    const along = rotate([0, 1], row.rotationDeg);
    const cos = Math.abs(dot(end.rearHeading, along));
    const skewDeg = Math.round(((Math.acos(Math.min(1, cos)) * 180) / Math.PI) * 10) / 10;
    return { bays: row, bay: bay + 1, whole, outMm: Math.round(outMm), skewDeg };
  }
  return null;
}

/** The trailer's outline with its back pulled in, for testing a trailer backed up to a dock against that building. */
const DOCK_TRIM_MM = 300;
function trimBack(poly: Point[], heading: Point): Point[] {
  const t = scale(heading, DOCK_TRIM_MM);
  return [add(poly[0], t), poly[1], poly[2], add(poly[3], t)];
}

/**
 * Where a swept path's vehicle hits something: the first touch with each obstacle. The bay a path
 * starts or ends in (where the vehicle parks) doesn't count, and nor does the back of a vehicle
 * reversing onto a dock door touching that building's wall (it's meant to: the last 300 mm of it
 * are left out of the test against that building).
 */
export function sweptHits(layout: Layout, el: SweptPath): SweptHit[] {
  const r = sweptPath(el);
  if (!r.poses.length) return [];
  const ends = [el.points[0], sweptEnd(el)];
  const obs = yardObstacles(layout).filter((o) => !((o.kind === 'parking' || o.kind === 'trailer_bay') && ends.some((p) => pointInPolygon(p, o.poly))));
  const dockBuilding = dockArrival(layout, el, r)?.door.buildingId;
  const hits: SweptHit[] = [];
  const done = new Set<string>();
  for (const pose of r.poses) {
    for (const [part, body] of [['tractor', pose.tractor], ['trailer', pose.trailer]] as const) {
      if (!body) continue;
      const lastBody = part === 'trailer' || !pose.trailer;
      for (const o of obs) {
        const key = `${o.id}|${o.what}`;
        if (done.has(key)) continue;
        const poly = pose.reverse && lastBody && o.id === dockBuilding ? trimBack(body, pose.rearHeading) : body;
        if (!polygonsTouch(poly, o.poly)) continue;
        done.add(key);
        hits.push({ id: o.id, what: o.what, atMm: pose.s, pose, part });
      }
    }
  }
  return hits;
}

function sweptChecks(layout: Layout, c: Collector) {
  const paths = ofType(layout, 'swept_path');
  for (const p of paths) {
    const r = sweptPath(p);
    const v = p.vehicle.name ?? p.vehicle.id;
    const hits = sweptHits(layout, p);
    // Parking bays in a row are many obstacles: say each element once, with its first bay.
    const byElement = new Map<string, SweptHit[]>();
    for (const h of hits) byElement.set(h.id, [...(byElement.get(h.id) ?? []), h]);
    for (const list of byElement.values()) {
      const h = list[0];
      const more = list.length > 1 ? ` and ${list.length - 1} more of its ${list[0].what.includes(', bay ') ? 'bays' : 'parts'}` : '';
      c.warn('yard.swept', `${label(p)}: the ${h.part === 'trailer' ? 'trailer' : v.includes('rigid') ? 'vehicle' : 'tractor'} of the ${v} hits ${h.what}${more}, ${metres(h.atMm)} along the path`, p.id);
    }
    for (const t of r.tight) {
      c.warn('yard.swept', `${label(p)}: the turn at point ${t.index + 1} is rounded to ${metres(t.radiusMm)}, tighter than the ${v} can turn (${metres(Math.max(p.turnRadiusMm ?? 0, p.vehicle.minTurningRadiusMm))}), because the legs either side are too short`, p.id);
    }
    if (r.maxArticulationDeg > 90) c.warn('yard.swept', `${label(p)}: the trailer turns ${Math.round(r.maxArticulationDeg)}° to the tractor, past 90°, so it would jackknife${r.reverse ? ' (reversing is worked out approximately)' : ''}`, p.id);
    const several = r.reverses.length > 1;
    r.reverses.forEach((rev, i) => {
      const leg = several ? `the ${ORDINALS[i] ?? `${i + 1}th`} reversing leg` : 'the reversing leg';
      for (const t of rev.tight) {
        c.warn('yard.swept', `${label(p)}: reversing, the turn at point ${t.index} of ${leg} is rounded to ${metres(t.radiusMm)}, tighter than the back of the ${v} can follow (${metres(rev.turnRadiusMm)}), because the legs either side are too short`, p.id);
      }
      if (rev.startSwingDeg > REVERSE_SWING_DEG) {
        c.warn('yard.swept', `${label(p)}: to start ${several ? leg : 'reversing'}, the ${p.vehicle.vehicleType === 'articulated' ? 'tractor' : 'vehicle'} would have to swing ${rev.startSwingDeg}° from where it stopped. Stop further on, or start the reversing leg in line with the ${p.vehicle.vehicleType === 'articulated' ? 'trailer' : 'vehicle'}`, p.id);
      }
    });
    const lock = Math.round(steeringLockDeg(p.vehicle));
    r.forwards.forEach((f, i) => {
      const leg = r.forwards.length > 1 ? `the ${ORDINALS[i + 1] ?? `${i + 2}th`} forward leg` : 'driving forwards again';
      for (const t of f.tight) {
        c.warn('yard.swept', `${label(p)}: ${leg}, the turn at point ${t.index} is rounded to ${metres(t.radiusMm)}, tighter than the ${v} can turn, because the legs either side are too short`, p.id);
      }
      if (f.startSwingDeg > lock + 1) {
        c.warn('yard.swept', `${label(p)}: ${leg}, the steering axle sets off ${f.startSwingDeg}° from the way the ${p.vehicle.vehicleType === 'articulated' ? 'tractor' : 'vehicle'} points, more than its steering lock (about ${lock}°). Start the leg more in line with it`, p.id);
      }
    });
  }
  const reversing = paths.filter((p) => reverses(p)).length;
  c.summary('yard.swept', 'Swept paths', paths.length,
    paths.length
      ? `${count(paths.length, 'swept path')}, driven with the corners rounded to each vehicle's tightest turn, against buildings, walls, columns, kerbs, parking and trailer bays (not the bay a path starts or ends in), gate posts and equipment.${reversing ? ` ${reversing} of them reverse: the trailer's line follows from the back of the vehicle exactly, the tractor's is an approximation, so confirm a reversing manoeuvre with swept path software` : ''}`
      : 'No swept paths (draw one with the Swept path tool, S)');
}

const ORDINALS = ['first', 'second', 'third', 'fourth', 'fifth', 'sixth', 'seventh', 'eighth', 'ninth', 'tenth'];

/** A swing at the start of reversing bigger than this is reported: the tractor can't turn on the spot. */
const REVERSE_SWING_DEG = 15;

/** Which seat the driver sits in for a region's traffic: left-hand drive cabs drive on the right. */
export function driverSeat(region: SiteRegion | undefined): 'left' | 'right' | null {
  if (region === 'uk') return 'right';
  if (region === 'na' || region === 'eu' || region === 'latam' || region === 'mena') return 'left';
  return null;
}

/** Sight side when the back swings to the driver's side (the driver sees the trailer come round), blind side otherwise. */
export function reverseSide(turn: 'left' | 'right' | 'straight', seat: 'left' | 'right' | null): 'sight' | 'blind' | 'straight' | null {
  if (turn === 'straight') return 'straight';
  if (!seat) return null;
  return turn === seat ? 'sight' : 'blind';
}

// --- reversing onto dock doors and into bays ----------------------------------------------

/** A vehicle backed into a bay can stand this far outside its lines before it's reported: the width of a painted line. */
const BAY_SLACK_MM = 100;

function dockApproachChecks(layout: Layout, c: Collector) {
  const paths = ofType(layout, 'swept_path').filter((p) => endsReversing(p));
  const seat = driverSeat(layout.site.region);
  let intoBays = 0;
  const f = FIGURES.dockLip;
  const slack = f.value - 102;
  const sides: string[] = [];
  for (const p of paths) {
    const r = sweptPath(p);
    const end = r.poses[r.poses.length - 1];
    if (!r.reverse || !end) continue;
    const side = reverseSide(r.reverse.turn, seat);
    const a = dockArrival(layout, p, r);
    const name = label(p);
    if (!a) {
      const bay = bayArrival(layout, p, r);
      if (bay) {
        intoBays++;
        const where = `bay ${bay.bay} of ${label(bay.bays)}`;
        sides.push(`${name} backs into ${where}${side ? `, ${side === 'straight' ? 'straight back' : `${side} side`}` : ''}`);
        const what = bay.whole ? 'vehicle' : 'trailer';
        if (bay.outMm > BAY_SLACK_MM) {
          c.warn('yard.dock', `${name}: the ${what} ends ${metres(bay.outMm)} outside ${where}${bay.skewDeg >= 1 ? `, ${bay.skewDeg}° to the bay` : ''} (reversing is worked out approximately)`, p.id);
        }
        continue;
      }
      const docks = ofType(layout, 'door').filter((d) => d.doorType === 'dock').map((d) => doorPlace(layout, d)?.center).filter((x): x is Point => !!x);
      const near = docks.length ? Math.min(...docks.map((q) => dist(q, end.rear))) : null;
      c.warn('yard.dock', `${name}: the reversing leg doesn't end at a dock door, a level door or in a trailer bay${near !== null ? ` (the nearest dock door is ${metres(near)} from the back of the vehicle)` : ''}`, p.id);
      continue;
    }
    const door = a.level ? `${label(a.door)} (a level door)` : `dock door ${a.door.doorNumber ?? label(a.door)}`;
    sides.push(`${name} backs onto ${door}${side ? `, ${side === 'straight' ? 'straight back' : `${side} side`}` : ''}`);
    const width = p.vehicle.trailerWidthMm ?? p.vehicle.widthMm;
    const skewMm = width * Math.sin((a.skewDeg * Math.PI) / 180);
    if (!a.level && skewMm > slack) {
      c.warn('yard.dock', `${name}: the ${p.vehicle.vehicleType === 'articulated' ? 'trailer' : 'vehicle'} arrives at ${door} ${a.skewDeg}° off square, so one back corner is ${Math.round(skewMm)} mm further out than the other, more than the ${slack} mm the leveller's lip allows (reversing is worked out approximately)`, p.id, f);
    }
    if (a.door.leveller) {
      const allowed = (width - a.door.leveller.widthMm) / 2;
      if (a.offsetMm > Math.max(allowed, 0)) {
        c.warn('yard.dock', `${name}: the back of the vehicle is ${a.offsetMm} mm off the centre of ${door}, so the ${Math.round(a.door.leveller.widthMm)} mm leveller wouldn't land wholly on its ${Math.round(width)} mm bed (it allows ${Math.round(Math.max(allowed, 0))} mm)`, p.id);
      }
      if (a.gapMm > f.value) {
        c.warn('yard.dock', `${name}: the back of the vehicle stops ${a.gapMm} mm out from ${door}; the leveller's lip reaches about ${f.value} mm out with 4 in inside the trailer`, p.id, f);
      }
    }
    if (a.gapMm < -50) c.warn('yard.dock', `${name}: the back of the vehicle goes ${-a.gapMm} mm into the wall at ${door}`, p.id);
  }
  c.summary('yard.dock', 'Reversing onto dock doors and into bays', paths.length,
    paths.length
      ? `${paths.length} swept paths ending with a reversing leg: the dock door (or level door) each backs onto, how square the trailer arrives (the leveller's lip allows ${slack} mm between its back corners), how far off the door's centre against the leveller's width, and how far out it stops${intoBays ? `; and for the ${intoBays} backing into a trailer bay, whether the trailer (or the whole vehicle, for bays with tractors and HGV parking) ends inside the bay` : ''}.${sides.length ? ` ${sides.join('; ')}.` : ''}${seat ? ` Sight and blind side are for a ${seat}-hand drive cab.` : ' Set the region for sight and blind side.'} Reversing is worked out approximately`
      : 'No swept paths ending with a reversing leg (draw one with the Swept path tool, S, and press R where the vehicle stops to reverse)',
    paths.length ? f : null);
}

// --- apron depth ----------------------------------------------------------------------

/** Clear depths beyond this aren't measured. */
export const APRON_LOOK_MM = 120000;

/**
 * How far the yard is clear straight out from a dock door, across the door's width: to the
 * nearest obstacle or the site boundary. Trailer bays that start at the dock (within 1 m) are
 * where the trailers stand, so they don't count. Null for a door not in a building's outside wall.
 */
export function apronDepth(layout: Layout, door: Door, obstacles = yardObstacles(layout)): { depthMm: number; what: string | null } | null {
  const place = doorPlace(layout, door);
  if (!place?.building || door.edge === undefined) return null;
  const e = buildingEdge(place.building, door.edge);
  if (!e) return null;
  const out = scale(e.inward, -1), along = e.dir, c = place.center, half = door.widthMm / 2;
  let best = APRON_LOOK_MM, what: string | null = null;
  /** The parts of a shape's edges in the strip straight out from the door, as distances out. */
  const inStrip = (polyEdges: [Point, Point][]) => {
    const spans: [number, number][] = [];
    for (const [a, b] of polyEdges) {
      // The edge in the door's frame: u across the door, v straight out.
      const ua = dot(sub(a, c), along), va = dot(sub(a, c), out), ub = dot(sub(b, c), along), vb = dot(sub(b, c), out);
      let t0 = 0, t1 = 1;
      const du = ub - ua;
      if (Math.abs(du) < 1e-9) {
        if (ua < -half || ua > half) continue;
      } else {
        const ta = (-half - ua) / du, tb = (half - ua) / du;
        t0 = Math.max(t0, Math.min(ta, tb));
        t1 = Math.min(t1, Math.max(ta, tb));
        if (t0 > t1) continue;
      }
      spans.push([va + (vb - va) * t0, va + (vb - va) * t1]);
    }
    return spans;
  };
  const consider = (spans: [number, number][], name: string) => {
    for (const [v0, v1] of spans) {
      const near = v0 < 1 !== v1 < 1 ? 1 : Math.min(v0, v1);
      if (near >= 1 && near < best) { best = near; what = name; }
    }
  };
  for (const o of obstacles) {
    if (o.id === place.building.id) continue;
    const spans = inStrip(edges(o.poly));
    // A trailer bay starting at the dock is where the trailer stands.
    if (o.kind === 'trailer_bay' && spans.some(([v0, v1]) => Math.min(v0, v1) < 1000)) continue;
    consider(spans, o.what);
  }
  if (layout.site.boundary && layout.site.boundary.length > 2) consider(inStrip(edges(layout.site.boundary)), 'the site boundary');
  return { depthMm: Math.round(best), what };
}

/** Rite-Hite's extra 5 to 15 ft over twice the vehicle, read as 15 ft at 12 ft door centres or less and 5 ft at 14 ft or more. */
export function apronExtraNa(centresMm: number): number {
  const lo = 3658, hi = 4267;
  if (centresMm <= lo) return 4572;
  if (centresMm >= hi) return 1524;
  return Math.round(4572 - ((centresMm - lo) / (hi - lo)) * (4572 - 1524));
}

/** The apron a vehicle needs in a region: its length plus room to manoeuvre. */
export function apronNeeded(v: VehicleProfile, region: SiteRegion, centresMm: number): { needMm: number; roomMm: number; f: Figure } {
  if (region === 'na') {
    const f = FIGURES.apronNa;
    const room = v.overallLengthMm + apronExtraNa(centresMm);
    return { needMm: v.overallLengthMm + room, roomMm: room, f };
  }
  const f = FIGURES.apronEu;
  const room = f.value - 16500;
  return { needMm: v.overallLengthMm + room, roomMm: room, f };
}

function apronChecks(layout: Layout, library: ComponentLibrary, c: Collector) {
  const docks = ofType(layout, 'door').filter((d) => d.doorType === 'dock' && d.buildingId && d.edge !== undefined);
  const region = layout.site.region ?? null;
  const v = designVehicle(layout, library, region ?? undefined);
  let looked = 0;
  let fig: Figure | undefined;
  const arrivals = ofType(layout, 'swept_path').filter((p) => endsReversing(p)).flatMap((p) => {
    const a = dockArrival(layout, p);
    if (!a) return [];
    const r = sweptPath(p);
    const clear = !sweptHits(layout, p).length && r.maxArticulationDeg <= 90 && !r.tight.length && r.legs.every((l) => !l.tight.length);
    return [{ door: a.door, path: p, clear }];
  });
  if (v && region) {
    const obs = yardObstacles(layout);
    // Door centres: the nearest neighbouring dock door on the same wall.
    const centres = (d: Door) => {
      const others = docks.filter((o) => o !== d && o.buildingId === d.buildingId && o.edge === d.edge).map((o) => Math.abs(o.offsetMm - d.offsetMm));
      return others.length ? Math.min(...others) : Infinity;
    };
    for (const d of docks) {
      const a = apronDepth(layout, d, obs);
      if (!a) continue;
      looked++;
      const need = apronNeeded(v, region, centres(d));
      fig = need.f;
      if (a.depthMm < need.needMm) {
        // A reversing swept path onto the door shows whether the shorter apron works for that approach.
        const onto = arrivals.filter((x) => x.door.id === d.id);
        const clear = onto.find((x) => x.clear);
        const shown = clear
          ? `; the reversing swept path ${label(clear.path)} backs onto it clear, so it may work for that approach (reversing is worked out approximately: confirm it with swept path software)`
          : onto.length ? `; the reversing swept path ${label(onto[0].path)} onto it has problems (see Swept paths)` : '';
        c.warn('yard.apron', `Dock door ${d.doorNumber ?? label(d)} has ${metres(a.depthMm)} clear in front of it${a.what ? ` to ${a.what}` : ''}; the ${v.name ?? v.id} needs about ${metres(need.needMm)} (its ${metres(v.overallLengthMm)} plus ${metres(need.roomMm)} to manoeuvre)${shown}`, d.id, need.f);
      }
    }
  }
  c.summary('yard.apron', 'Apron in front of dock doors', looked,
    !docks.length ? 'No dock doors in outside walls'
      : !region ? 'Not checked: the site has no region, so there\'s no figure or design vehicle (set the region under Site)'
        : !v ? 'Not checked: no design vehicle'
          : `${count(looked, 'dock door')}: the clear depth straight out from each, across its width, to the nearest building, wall, kerb, parking, trailer bay (not ones starting at the dock), gate post, equipment or the site boundary, against the ${v.name ?? v.id}. Up to ${metres(APRON_LOOK_MM)} is measured. ${arrivals.length ? `${new Set(arrivals.map((x) => x.door.id)).size} of them have a reversing swept path onto them, which a short apron is judged against` : 'A reversing swept path onto a door (S, then R where it stops) shows whether a short apron works for that approach'}`,
    fig ?? (region === 'na' ? FIGURES.apronNa : region ? FIGURES.apronEu : null));
}

// --- trailer bays ------------------------------------------------------------------------

function bayChecks(layout: Layout, library: ComponentLibrary, c: Collector) {
  const region = layout.site.region ?? null;
  const v = designVehicle(layout, library, region ?? undefined);
  const rows = [
    ...ofType(layout, 'trailer_bays').map((t) => ({ el: t, whole: !!t.withTractor })),
    ...ofType(layout, 'parking').filter((p) => p.vehicle === 'hgv').map((p) => ({ el: p, whole: true })),
  ];
  let fig: Figure | null = null;
  if (v && region) {
    const wf = region === 'na' ? FIGURES.bayWidthNa : FIGURES.bayWidthEu;
    const lf = region === 'na' ? FIGURES.bayLengthNa : FIGURES.bayLengthEu;
    fig = wf;
    for (const { el, whole } of rows) {
      const name = v.name ?? v.id;
      if (el.bayWidthMm < wf.value) c.warn('yard.bays', `${label(el)}: its bays are ${metres(el.bayWidthMm)} wide, under the ${wf.name} of ${metres(wf.value)}`, el.id, wf);
      const length = whole || v.vehicleType !== 'articulated' ? v.overallLengthMm : v.trailerLengthMm ?? v.overallLengthMm;
      if (el.bayDepthMm < length) {
        c.warn('yard.bays', `${label(el)}: its bays are ${metres(el.bayDepthMm)} long, shorter than the ${whole ? '' : 'trailer of the '}${name} at ${metres(length)}`, el.id);
      } else if (whole && el.bayDepthMm < lf.value) {
        c.warn('yard.bays', `${label(el)}: its bays are ${metres(el.bayDepthMm)} long, under the ${lf.name} of ${metres(lf.value)}`, el.id, lf);
      }
      if (el.bayWidthMm < (v.trailerWidthMm ?? v.widthMm)) c.warn('yard.bays', `${label(el)}: its bays are narrower than the ${name}`, el.id);
    }
  }
  c.summary('yard.bays', 'Trailer bays for the vehicle', v && region ? rows.length : 0,
    !rows.length ? 'No trailer bays or HGV parking'
      : !region || !v ? 'Not checked: the site has no region, so there\'s no figure or design vehicle'
        : `${count(rows.length, 'row')} of trailer bays and HGV parking against the ${v.name ?? v.id}: the trailer's length for bays for dropped trailers, the whole vehicle for bays with tractors and HGV parking, and the regional bay width`,
    fig);
}

/** Run the yard checks. */
export function yardChecks(layout: Layout, library: ComponentLibrary, c: Collector) {
  sweptChecks(layout, c);
  dockApproachChecks(layout, c);
  apronChecks(layout, library, c);
  bayChecks(layout, library, c);
}

/** A swept path's hit points, for the plan to mark. */
export const hitPoint = (h: SweptHit): Point => {
  const poly = h.part === 'trailer' ? h.pose.trailer! : h.pose.tractor;
  return [poly.reduce((s, p) => s + p[0], 0) / poly.length, poly.reduce((s, p) => s + p[1], 0) / poly.length];
};

