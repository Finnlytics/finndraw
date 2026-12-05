import { runFootprint } from './racking';
import { underlayCorners } from './underlay';
import { cadCorners } from './cad';
import { dimensionGeometry } from './dimensions';
import { sweptLegs } from './swept';
import type { Building, Column, ColumnGrid, Door, Element, Layout, Point, RackingRun, Side, Wall, Zone } from './types';
import {
  add, closestOnSegment, dist, edges, len, norm, perp, pointInPolygon, rectCorners, rotate, scale, signedArea, sub,
} from './vec2';

export function findElement<T extends Element['type']>(layout: Layout, id: string | undefined, type?: T): Extract<Element, { type: T }> | undefined {
  if (!id) return undefined;
  const el = layout.elements.find((e) => e.id === id);
  if (!el || (type && el.type !== type)) return undefined;
  return el as Extract<Element, { type: T }>;
}

export function ofType<T extends Element['type']>(layout: Layout, type: T): Extract<Element, { type: T }>[] {
  return layout.elements.filter((e): e is Extract<Element, { type: T }> => e.type === type);
}

/** An edge of a building outline, with its direction and the normal pointing into the building. */
export interface BuildingEdge {
  a: Point;
  b: Point;
  length: number;
  dir: Point;
  inward: Point;
}

export function buildingEdge(b: Building, i: number): BuildingEdge | null {
  const n = b.outline.length;
  if (n < 3 || i < 0 || i >= n) return null;
  const a = b.outline[i], c = b.outline[(i + 1) % n];
  const dir = norm(sub(c, a));
  const ccw = signedArea(b.outline) > 0;
  const left = perp(dir);
  return { a, b: c, length: dist(a, c), dir, inward: ccw ? left : scale(left, -1) };
}

/**
 * A wall element as an edge doors can sit on: along the wall from its start, on one face, with
 * "inward" pointing through the wall to the other face (to the wall's left).
 */
export function wallEdge(w: Wall): BuildingEdge {
  const dir = norm(sub(w.end, w.start));
  const inward = perp(dir);
  const off = scale(inward, -w.thicknessMm / 2);
  return { a: add(w.start, off), b: add(w.end, off), length: dist(w.start, w.end), dir, inward };
}

/**
 * Where a door sits: its centre on the outside face of the wall (one face of a wall element), the
 * ends of the opening, the edge, and the thickness and height of the wall it's in.
 */
export interface DoorPlace {
  center: Point;
  a: Point;
  b: Point;
  edge: BuildingEdge;
  /** The building, for a door in a building's outside wall. */
  building?: Building;
  /** The wall, for a door in a wall element. */
  wall?: Wall;
  thicknessMm: number;
  wallHeightMm: number;
}

/** The edge a door sits on: its wall element's, or its building's outline edge. */
export function doorEdge(layout: Layout, door: Door): { edge: BuildingEdge; building?: Building; wall?: Wall } | null {
  if (door.wallId) {
    const wall = findElement(layout, door.wallId, 'wall');
    return wall ? { edge: wallEdge(wall), wall } : null;
  }
  const building = findElement(layout, door.buildingId, 'building');
  const edge = building && door.edge !== undefined ? buildingEdge(building, door.edge) : null;
  return edge && building ? { edge, building } : null;
}

export function doorPlace(layout: Layout, door: Door): DoorPlace | null {
  const at = doorEdge(layout, door);
  if (!at) return null;
  const { edge, building, wall } = at;
  const center = add(edge.a, scale(edge.dir, door.offsetMm));
  const half = scale(edge.dir, door.widthMm / 2);
  return {
    center, a: sub(center, half), b: add(center, half), edge, building, wall,
    thicknessMm: wall ? wall.thicknessMm : building!.wallThicknessMm,
    wallHeightMm: wall ? wall.heightMm : building!.heightMm,
  };
}

/** A row of equal cells along local +x from the origin, each running back along +y. */
export function rowCells(origin: Point, rotationDeg: number, count: number, width: number, depth: number): Point[][] {
  const out: Point[][] = [];
  for (let i = 0; i < count; i++) out.push(rectCorners(origin, rotationDeg, i * width, 0, (i + 1) * width, depth));
  return out;
}

/** Outline of a polyline thickened to a width, as one quad per segment. */
export function stripQuads(points: Point[], width: number): Point[][] {
  const out: Point[][] = [];
  for (let i = 0; i + 1 < points.length; i++) {
    const a = points[i], b = points[i + 1];
    if (dist(a, b) < 1e-6) continue;
    const n = scale(perp(norm(sub(b, a))), width / 2);
    out.push([add(a, n), add(b, n), sub(b, n), sub(a, n)]);
  }
  return out;
}

/** The plan outline of an element, for selecting it and framing the view. Roads give one quad per segment. */
export function outlines(layout: Layout, el: Element): Point[][] {
  switch (el.type) {
    case 'building': return [el.outline];
    case 'zone': return [el.polygon];
    case 'racking_run': return [runFootprint(el)];
    case 'wall': return stripQuads([el.start, el.end], Math.max(el.thicknessMm, 1));
    case 'aisle': return stripQuads([el.start, el.end], el.widthMm);
    case 'road': return stripQuads(el.points, el.widthMm);
    case 'kerb': return el.closed && el.points.length > 2 ? [el.points] : stripQuads(el.points, Math.max(el.widthMm, 1));
    case 'swept_path': {
      // Each leg from the last point drawn: close enough to pick the path by, as the legs start where the vehicle stopped.
      const legs = sweptLegs(el);
      return legs.flatMap((l, i) => stripQuads(i === 0 ? l.points : [legs[i - 1].points[legs[i - 1].points.length - 1], ...l.points], 1000));
    }
    case 'mezzanine': return [rectCorners(el.position, el.rotationDeg, 0, 0, el.widthMm, el.depthMm), ...mezzanineStairs(el).map((st) => st.footprint)];
    case 'conveyor':
      return el.conveyorType === 'spiral'
        ? [circlePoly(el.points[0], (el.diameterMm ?? 2000) / 2)]
        : [...stripQuads(el.points, el.widthMm), ...sorterDestinations(el).map((d) => d.polygon)];
    case 'equipment': return [rectCorners(el.position, el.rotationDeg, -el.widthMm / 2, -el.depthMm / 2, el.widthMm / 2, el.depthMm / 2)];
    case 'area': return [el.polygon];
    case 'underlay': return [underlayCorners(el)];
    case 'cad_underlay': return [cadCorners(el)];
    case 'mapping_study': return el.loggers.length ? uniquePoints(el.loggers.map((l) => l.position)).map((p) => rectCorners(p, 0, -300, -300, 300, 300)) : [];
    case 'column':
      return columnFootprints(el);
    case 'column_grid':
      return [rectCorners(el.origin, el.rotationDeg, -el.widthMm / 2, -el.depthMm / 2,
        (el.countX - 1) * el.spacingXMm + el.widthMm / 2, (el.countY - 1) * el.spacingYMm + el.depthMm / 2)];
    case 'door': {
      const p = doorPlace(layout, el);
      if (!p) return [];
      const t = scale(p.edge.inward, Math.max(p.thicknessMm, 200));
      const leveller = el.leveller ? scale(p.edge.inward, el.leveller.lengthMm) : t;
      return [[sub(p.a, scale(t, 0.5)), sub(p.b, scale(t, 0.5)), add(p.b, leveller), add(p.a, leveller)]];
    }
    case 'gate':
      return [rectCorners(el.position, el.rotationDeg, 0, -500, el.widthMm, 500)];
    case 'parking':
    case 'trailer_bays':
      return [rectCorners(el.position, el.rotationDeg, 0, 0, el.count * el.bayWidthMm, el.bayDepthMm)];
    case 'marshalling_lanes':
      return [rectCorners(el.position, el.rotationDeg, 0, 0, el.count * el.laneWidthMm, el.laneLengthMm)];
    case 'dimension': {
      const g = dimensionGeometry(el);
      return g ? stripQuads(g.line, 400) : [];
    }
  }
}

/** Each column's outline: one for a column, every column of a grid, turned with it. */
export function columnFootprints(el: Column | ColumnGrid): Point[][] {
  const box = (c: Point, rot: number) => rectCorners(c, rot, -el.widthMm / 2, -el.depthMm / 2, el.widthMm / 2, el.depthMm / 2);
  if (el.type === 'column') return [box(el.position, el.rotationDeg ?? 0)];
  const out: Point[][] = [];
  for (let i = 0; i < el.countX; i++) {
    for (let j = 0; j < el.countY; j++) out.push(box(add(el.origin, rotate([i * el.spacingXMm, j * el.spacingYMm], el.rotationDeg)), el.rotationDeg));
  }
  return out;
}

/** True when plan point p is on the element, within tol millimetres of its outline. */
export function hitElement(layout: Layout, el: Element, p: Point, tol: number): boolean {
  for (const poly of outlines(layout, el)) {
    if (pointInPolygon(p, poly)) return true;
    for (const [a, b] of edges(poly)) if (closestOnSegment(p, a, b).d <= tol) return true;
  }
  return false;
}

/** Corners an element offers for snapping. */
export function cornerPoints(layout: Layout, el: Element): Point[] {
  switch (el.type) {
    case 'wall': return [el.start, el.end];
    case 'aisle': return [el.start, el.end];
    case 'road': return el.points;
    case 'kerb': return el.points;
    case 'swept_path': return sweptLegs(el).flatMap((l) => l.points);
    case 'mapping_study': return uniquePoints(el.loggers.map((l) => l.position));
    case 'underlay': return [];
    case 'cad_underlay': return [];
    case 'dimension': return [];
    case 'conveyor': return el.points;
    case 'equipment': return [el.position, ...outlines(layout, el).flat()];
    case 'column': return [el.position];
    case 'gate': return [el.position, add(el.position, scale([Math.cos((el.rotationDeg * Math.PI) / 180), Math.sin((el.rotationDeg * Math.PI) / 180)], el.widthMm))];
    case 'door': {
      const p = doorPlace(layout, el);
      return p ? [p.a, p.center, p.b] : [];
    }
    default: return outlines(layout, el).flat();
  }
}

/** Segments an element offers for snapping (on-edge, parallel and perpendicular). */
export function snapSegments(layout: Layout, el: Element): [Point, Point][] {
  switch (el.type) {
    case 'wall': return [[el.start, el.end]];
    case 'aisle': return [[el.start, el.end]];
    case 'road': return el.points.slice(1).map((p, i) => [el.points[i], p] as [Point, Point]);
    case 'kerb': return (el.closed ? [...el.points, el.points[0]] : el.points).slice(1).map((p, i) => [el.points[i], p] as [Point, Point]);
    case 'swept_path': return [];
    case 'door': return [];
    case 'mapping_study': return [];
    case 'underlay': return [];
    case 'cad_underlay': return [];
    case 'dimension': return [];
    case 'conveyor': return el.conveyorType === 'spiral' ? [] : el.points.slice(1).map((p, i) => [el.points[i], p] as [Point, Point]);
    default: return outlines(layout, el).flatMap((poly) => edges(poly));
  }
}

/** Every point an element is drawn through, for framing the view. */
export const elementPoints = (layout: Layout, el: Element): Point[] => outlines(layout, el).flat();

/** Move an element by d on the plan. Doors stay on their wall, so they slide along it instead. */
export function translateElement(layout: Layout, el: Element, d: Point): void {
  const mv = (p: Point): Point => add(p, d);
  switch (el.type) {
    case 'building': el.outline = el.outline.map(mv); break;
    case 'zone': el.polygon = el.polygon.map(mv); break;
    case 'road': el.points = el.points.map(mv); break;
    case 'kerb': el.points = el.points.map(mv); break;
    case 'swept_path':
      el.points = el.points.map(mv);
      if (el.reversePoints) el.reversePoints = el.reversePoints.map(mv);
      if (el.legs) el.legs = el.legs.map((l) => ({ ...l, points: l.points.map(mv) }));
      break;
    case 'mapping_study': el.loggers = el.loggers.map((l) => ({ ...l, position: mv(l.position) })); break;
    case 'area': el.polygon = el.polygon.map(mv); break;
    case 'conveyor': el.points = el.points.map(mv); break;
    case 'dimension': el.points = el.points.map(mv); break;
    case 'wall':
    case 'aisle': el.start = mv(el.start); el.end = mv(el.end); break;
    case 'column_grid': el.origin = mv(el.origin); break;
    case 'door': {
      const p = doorPlace(layout, el);
      if (!p) return;
      const along = d[0] * p.edge.dir[0] + d[1] * p.edge.dir[1];
      el.offsetMm = clampDoorOffset(p.edge.length, el.widthMm, el.offsetMm + along);
      break;
    }
    default: el.position = mv(el.position);
  }
}

export const clampDoorOffset = (edgeLength: number, width: number, offset: number) =>
  Math.max(width / 2, Math.min(edgeLength - width / 2, offset));

/**
 * The nearest building edge to p within maxDist, and how far along it p falls. Used to place doors.
 */
export function nearestBuildingEdge(layout: Layout, p: Point, maxDist: number): { building: Building; edge: number; offset: number; d: number } | null {
  let best: { building: Building; edge: number; offset: number; d: number } | null = null;
  for (const b of ofType(layout, 'building')) {
    b.outline.forEach((a, i) => {
      const c = b.outline[(i + 1) % b.outline.length];
      const hit = closestOnSegment(p, a, c);
      if (hit.d <= maxDist && (!best || hit.d < best.d)) best = { building: b, edge: i, offset: hit.t * len(sub(c, a)), d: hit.d };
    });
  }
  return best;
}

/** The nearest wall element to p within maxDist, and how far along it p falls. Used to place doors in walls. */
export function nearestWall(layout: Layout, p: Point, maxDist: number): { wall: Wall; offset: number; d: number } | null {
  let best: { wall: Wall; offset: number; d: number } | null = null;
  for (const w of ofType(layout, 'wall')) {
    const hit = closestOnSegment(p, w.start, w.end);
    if (hit.d <= maxDist && (!best || hit.d < best.d)) best = { wall: w, offset: hit.t * dist(w.start, w.end), d: hit.d };
  }
  return best;
}

/** Height of the floor a racking run stands on: the top of its mezzanine's deck, or 0. */
export function runBase(layout: Layout, run: RackingRun): number {
  return findElement(layout, run.mezzanineId, 'mezzanine')?.deckHeightMm ?? 0;
}

/** How high an element reaches above the floor, for framing it in 3D. 0 for what lies on the floor. */
export function elementTopMm(layout: Layout, el: Element): number {
  switch (el.type) {
    case 'racking_run': return runBase(layout, el) + Math.max(el.uprightHeightMm, el.levels[el.levels.length - 1]?.heightMm ?? 0);
    case 'mezzanine': return el.deckHeightMm + 1100;
    case 'conveyor': return Math.max(el.heightMm, el.endHeightMm ?? 0);
    case 'door': return (el.sillHeightMm ?? 0) + el.heightMm;
    case 'building': case 'wall': case 'column': case 'column_grid': case 'equipment': return el.heightMm;
    case 'area': return el.heightMm ?? 0;
    default: return 0;
  }
}

/** The deck of a mezzanine on the plan, anticlockwise from its front left corner. */
export const mezzanineDeck = (m: Extract<Element, { type: 'mezzanine' }>): Point[] => rectCorners(m.position, m.rotationDeg, 0, 0, m.widthMm, m.depthMm);

/** The mezzanine whose deck a plan point is on, if any. */
export function mezzanineAt(layout: Layout, p: Point) {
  return ofType(layout, 'mezzanine').find((m) => pointInPolygon(p, mezzanineDeck(m)));
}

/** The smallest zone containing p, so a pick zone inside a chilled zone wins over the chilled zone. */
export function zoneAt(layout: Layout, p: Point) {
  return zoneLocator(layout)(p);
}

/**
 * zoneAt for many points: the zones' areas and bounding boxes worked out once, smallest first, so
 * finding the zone for each of 40,000 bins doesn't test every zone's polygon every time. Gives the
 * same zone as zoneAt: the smallest containing the point, the earliest drawn of equal ones.
 */
export function zoneLocator(layout: Layout): (p: Point) => Zone | undefined {
  const zones = ofType(layout, 'zone').map((z) => {
    const xs = z.polygon.map((q) => q[0]), ys = z.polygon.map((q) => q[1]);
    return { z, area: Math.abs(signedArea(z.polygon)), box: [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)] };
  }).sort((a, b) => a.area - b.area);
  return (p) => {
    for (const { z, box } of zones) {
      if (p[0] < box[0] || p[0] > box[2] || p[1] < box[1] || p[1] > box[3]) continue;
      if (pointInPolygon(p, z.polygon)) return z;
    }
    return undefined;
  };
}

/** Points with near-duplicates (within 1 mm) dropped, in first-seen order. */
export function uniquePoints(points: Point[]): Point[] {
  const out: Point[] = [];
  for (const p of points) if (!out.some((q) => dist(p, q) < 1)) out.push(p);
  return out;
}

/** A circle as a polygon of n sides, for plan outlines. */
export function circlePoly(c: Point, r: number, n = 24): Point[] {
  const out: Point[] = [];
  for (let i = 0; i < n; i++) out.push([c[0] + r * Math.cos((2 * Math.PI * i) / n), c[1] + r * Math.sin((2 * Math.PI * i) / n)]);
  return out;
}

/** Stair risers and goings used to lay out mezzanine stairs: planning figures, not a stair design. */
export const STAIR_RISE_MM = 190;
export const STAIR_GOING_MM = 250;

/**
 * Each flight of a mezzanine's stairs: the plan footprint, running out from the deck's edge, and
 * the direction of travel up (towards the deck) with the number of steps.
 */
export function mezzanineStairs(m: Extract<Element, { type: 'mezzanine' }>): { side: Side; footprint: Point[]; foot: Point; up: Point; steps: number; widthMm: number; along: Point }[] {
  const steps = Math.max(1, Math.ceil(m.deckHeightMm / STAIR_RISE_MM));
  const run = steps * STAIR_GOING_MM;
  return (m.stairs ?? []).map((st) => {
    // Local rectangle and the direction up, per side. Offsets run along the side from the local origin end.
    const o = st.offsetMm, w = st.widthMm;
    const box = {
      front: [o, -run, o + w, 0, [0, 1], [1, 0]],
      back: [o, m.depthMm, o + w, m.depthMm + run, [0, -1], [1, 0]],
      left: [-run, o, 0, o + w, [1, 0], [0, 1]],
      right: [m.widthMm, o, m.widthMm + run, o + w, [-1, 0], [0, 1]],
    }[st.side] as [number, number, number, number, Point, Point];
    const [x0, y0, x1, y1, upLocal, alongLocal] = box;
    const footprint = rectCorners(m.position, m.rotationDeg, x0, y0, x1, y1);
    const r = (v: Point): Point => {
      const a = (m.rotationDeg * Math.PI) / 180;
      return [v[0] * Math.cos(a) - v[1] * Math.sin(a), v[0] * Math.sin(a) + v[1] * Math.cos(a)];
    };
    // The foot of the flight: the middle of its outer end.
    const footLocal: Point = st.side === 'front' ? [o + w / 2, -run] : st.side === 'back' ? [o + w / 2, m.depthMm + run] : st.side === 'left' ? [-run, o + w / 2] : [m.widthMm + run, o + w / 2];
    return { side: st.side, footprint, foot: add(m.position, r(footLocal)), up: r(upLocal), steps, widthMm: w, along: r(alongLocal) };
  });
}

/** A sort destination of a sorter: a chute or spur standing out from the conveyor's edge. */
export interface SortDestination {
  /** From 1, in order along the line (left before right at the same place). */
  index: number;
  side: 'left' | 'right';
  /** Along the line from its first point, to the destination's centre. */
  alongMm: number;
  /** Where it meets the sorter's edge, and the way it points out from it. */
  base: Point;
  out: Point;
  /** The way goods travel along the sorter there. */
  along: Point;
  polygon: Point[];
}

/** How many sort destinations a sorter asks for. */
export function sortDestinationsWanted(c: Extract<Element, { type: 'conveyor' }>): number {
  return Math.max(0, Math.floor(c.sorter?.destinations ?? 0));
}

/**
 * The sort destinations along a sorter conveyor: `destinations` of them, set out at the spacing from the first one,
 * on the side or sides given (looking the way goods travel). Any that would fall past the end of the line are left
 * out, so the count drawn can be fewer than asked for.
 */
export function sorterDestinations(c: Extract<Element, { type: 'conveyor' }>): SortDestination[] {
  const s = c.sorter;
  if (!s || c.conveyorType === 'spiral' || c.points.length < 2) return [];
  const pts = c.direction === 'reverse' ? [...c.points].reverse() : c.points;
  const lengths = pts.slice(1).map((p, i) => dist(pts[i], p));
  const total = lengths.reduce((a, b) => a + b, 0);
  const spacing = Math.max(s.destinationSpacingMm, 1);
  const sides: ('left' | 'right')[] = s.destinationSide === 'both' ? ['left', 'right'] : [s.destinationSide];
  const out: SortDestination[] = [];
  const wanted = sortDestinationsWanted(c);
  for (let k = 0; out.length < wanted; k++) {
    const at = (s.firstDestinationMm ?? spacing) + k * spacing;
    if (at > total - s.chuteWidthMm / 2 + 1) break;
    // The segment the destination's centre falls on.
    let i = 0, from = 0;
    while (i < lengths.length - 1 && from + lengths[i] < at) from += lengths[i++];
    const dir = norm(sub(pts[i + 1], pts[i]));
    const mid = add(pts[i], scale(dir, at - from));
    for (const side of sides) {
      if (out.length >= wanted) break;
      const n: Point = side === 'left' ? perp(dir) : scale(perp(dir), -1);
      const base = add(mid, scale(n, c.widthMm / 2));
      const half = scale(dir, s.chuteWidthMm / 2), reach = scale(n, s.chuteLengthMm);
      out.push({ index: out.length + 1, side, alongMm: at, base, out: n, along: dir, polygon: [sub(base, half), add(base, half), add(add(base, half), reach), add(sub(base, half), reach)] });
    }
  }
  return out;
}

/**
 * The elements that move with a set being moved: racking standing on a mezzanine that moves, and dimensions made for
 * an element that moves. The ids given come first.
 */
export function movingTogether(layout: Layout, ids: string[]): string[] {
  const out = [...ids];
  const has = new Set(ids);
  const decks = new Set(ids.filter((id) => layout.elements.find((e) => e.id === id)?.type === 'mezzanine'));
  for (const e of layout.elements) {
    if (has.has(e.id)) continue;
    if ((e.type === 'racking_run' && e.mezzanineId && decks.has(e.mezzanineId)) || (e.type === 'dimension' && e.forId && has.has(e.forId))) {
      out.push(e.id);
      has.add(e.id);
    }
  }
  // Dimensions of racking that moved with its deck.
  for (const e of layout.elements) {
    if (e.type === 'dimension' && e.forId && has.has(e.forId) && !has.has(e.id)) out.push(e.id);
  }
  return out;
}
