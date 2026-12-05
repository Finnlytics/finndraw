/**
 * Checks of the yard for the future FinnYMS: swept paths against the buildings, kerbs, parking and
 * other things they could hit, the clear apron in front of each dock door against the design
 * vehicle, and trailer bays against the vehicle's size.
 */
import type { Collector } from './checks';
import { type ComponentLibrary, findComponent, vehicleFrom } from './components';
import { buildingEdge, doorPlace, ofType, outlines, rowCells, stripQuads } from './geometry';
import { FIGURES, type Figure } from './standards';
import { sweptPath, type VehiclePose } from './swept';
import type { Door, Element, Layout, Point, SiteRegion, VehicleProfile } from './types';
import { bounds, dot, edges, pointInPolygon, scale, sub } from './vec2';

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
      case 'column': case 'column_grid': push(el, `a column of ${label(el)}`, 'column', columnBoxes(el)); break;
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

function columnBoxes(el: Extract<Element, { type: 'column' | 'column_grid' }>): Point[][] {
  const box = (c: Point): Point[] => {
    const hw = el.widthMm / 2, hd = el.depthMm / 2;
    return [[c[0] - hw, c[1] - hd], [c[0] + hw, c[1] - hd], [c[0] + hw, c[1] + hd], [c[0] - hw, c[1] + hd]];
  };
  if (el.type === 'column') return [box(el.position)];
  const r = (el.rotationDeg * Math.PI) / 180, co = Math.cos(r), si = Math.sin(r);
  const out: Point[][] = [];
  for (let i = 0; i < el.countX; i++) for (let j = 0; j < el.countY; j++) {
    const x = i * el.spacingXMm, y = j * el.spacingYMm;
    out.push(box([el.origin[0] + x * co - y * si, el.origin[1] + x * si + y * co]));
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
 * Where a swept path's vehicle hits something: the first touch with each obstacle. The bay a path
 * starts or ends in (where the vehicle parks) doesn't count.
 */
export function sweptHits(layout: Layout, el: Extract<Element, { type: 'swept_path' }>): SweptHit[] {
  const r = sweptPath(el);
  if (!r.poses.length) return [];
  const ends = [el.points[0], el.points[el.points.length - 1]];
  const obs = yardObstacles(layout).filter((o) => !((o.kind === 'parking' || o.kind === 'trailer_bay') && ends.some((p) => pointInPolygon(p, o.poly))));
  const hits: SweptHit[] = [];
  const done = new Set<string>();
  for (const pose of r.poses) {
    for (const [part, poly] of [['tractor', pose.tractor], ['trailer', pose.trailer]] as const) {
      if (!poly) continue;
      for (const o of obs) {
        const key = `${o.id}|${o.what}`;
        if (done.has(key) || !polygonsTouch(poly, o.poly)) continue;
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
    if (r.maxArticulationDeg > 90) c.warn('yard.swept', `${label(p)}: the trailer turns ${Math.round(r.maxArticulationDeg)}° to the tractor, past 90°, so it would jackknife`, p.id);
  }
  c.summary('yard.swept', 'Swept paths', paths.length,
    paths.length
      ? `${paths.length} swept paths, driven forwards with the corners rounded to each vehicle's tightest turn, against buildings, walls, columns, kerbs, parking and trailer bays (not the bay a path starts or ends in), gate posts and equipment. Reversing isn't modelled yet`
      : 'No swept paths (draw one with the Swept path tool, S)');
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
        c.warn('yard.apron', `Dock door ${d.doorNumber ?? label(d)} has ${metres(a.depthMm)} clear in front of it${a.what ? ` to ${a.what}` : ''}; the ${v.name ?? v.id} needs about ${metres(need.needMm)} (its ${metres(v.overallLengthMm)} plus ${metres(need.roomMm)} to manoeuvre)`, d.id, need.f);
      }
    }
  }
  c.summary('yard.apron', 'Apron in front of dock doors', looked,
    !docks.length ? 'No dock doors in outside walls'
      : !region ? 'Not checked: the site has no region, so there\'s no figure or design vehicle (set the region under Site)'
        : !v ? 'Not checked: no design vehicle'
          : `${looked} dock doors: the clear depth straight out from each, across its width, to the nearest building, wall, kerb, parking, trailer bay (not ones starting at the dock), gate post, equipment or the site boundary, against the ${v.name ?? v.id}. Up to ${metres(APRON_LOOK_MM)} is measured`,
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
        : `${rows.length} rows of trailer bays and HGV parking against the ${v.name ?? v.id}: the trailer's length for bays for dropped trailers, the whole vehicle for bays with tractors and HGV parking, and the regional bay width`,
    fig);
}

/** Run the yard checks. */
export function yardChecks(layout: Layout, library: ComponentLibrary, c: Collector) {
  sweptChecks(layout, c);
  apronChecks(layout, library, c);
  bayChecks(layout, library, c);
}

/** A swept path's hit points, for the plan to mark. */
export const hitPoint = (h: SweptHit): Point => {
  const poly = h.part === 'trailer' ? h.pose.trailer! : h.pose.tractor;
  return [poly.reduce((s, p) => s + p[0], 0) / poly.length, poly.reduce((s, p) => s + p[1], 0) / poly.length];
};

