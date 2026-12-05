import { runFootprint } from './racking';
import type { Building, Door, Element, Layout, Point } from './types';
import {
  add, closestOnSegment, dist, edges, len, norm, perp, pointInPolygon, rectCorners, scale, signedArea, sub,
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

/** Where a door sits: its centre on the outside face of the wall, the ends of the opening, and the edge. */
export interface DoorPlace {
  center: Point;
  a: Point;
  b: Point;
  edge: BuildingEdge;
  building: Building;
}

export function doorPlace(layout: Layout, door: Door): DoorPlace | null {
  const building = findElement(layout, door.buildingId, 'building');
  if (!building) return null;
  const edge = buildingEdge(building, door.edge);
  if (!edge) return null;
  const center = add(edge.a, scale(edge.dir, door.offsetMm));
  const half = scale(edge.dir, door.widthMm / 2);
  return { center, a: sub(center, half), b: add(center, half), edge, building };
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
    case 'mapping_study': return el.loggers.length ? uniquePoints(el.loggers.map((l) => l.position)).map((p) => rectCorners(p, 0, -300, -300, 300, 300)) : [];
    case 'column':
      return [rectCorners(el.position, 0, -el.widthMm / 2, -el.depthMm / 2, el.widthMm / 2, el.depthMm / 2)];
    case 'column_grid':
      return [rectCorners(el.origin, el.rotationDeg, -el.widthMm / 2, -el.depthMm / 2,
        (el.countX - 1) * el.spacingXMm + el.widthMm / 2, (el.countY - 1) * el.spacingYMm + el.depthMm / 2)];
    case 'door': {
      const p = doorPlace(layout, el);
      if (!p) return [];
      const t = scale(p.edge.inward, Math.max(p.building.wallThicknessMm, 200));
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
  }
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
    case 'mapping_study': return uniquePoints(el.loggers.map((l) => l.position));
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
    case 'door': return [];
    case 'mapping_study': return [];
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
    case 'mapping_study': el.loggers = el.loggers.map((l) => ({ ...l, position: mv(l.position) })); break;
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

/** The smallest zone containing p, so a pick zone inside a chilled zone wins over the chilled zone. */
export function zoneAt(layout: Layout, p: Point) {
  let best: { id: string; area: number } | null = null;
  for (const z of ofType(layout, 'zone')) {
    if (!pointInPolygon(p, z.polygon)) continue;
    const a = Math.abs(signedArea(z.polygon));
    if (!best || a < best.area) best = { id: z.id, area: a };
  }
  return best ? findElement(layout, best.id, 'zone') : undefined;
}

/** Points with near-duplicates (within 1 mm) dropped, in first-seen order. */
export function uniquePoints(points: Point[]): Point[] {
  const out: Point[] = [];
  for (const p of points) if (!out.some((q) => dist(p, q) < 1)) out.push(p);
  return out;
}
