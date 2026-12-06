/**
 * Dimensions on the plan: where a dimension's line, extension lines and figures go, and dimensions made automatically
 * for a racking run, an aisle or a building. No UI code: the plan and a printed sheet draw from dimensionGeometry, at
 * their own text and tick sizes.
 */
import { buildingEdge, doorPlace, findElement, ofType } from './geometry';
import type { ElementInput } from './ops';
import { rackRows, runFootprint, runLength } from './racking';
import type { Dimension, Element, Layout, Point } from './types';
import { type Units, formatLength } from './units';
import { add, bounds, dist, dot, edges, lineCrossing, norm, perp, scale, signedArea, sub, toWorld } from './vec2';

/** One figure of a dimension: from a to b on the dimension line, with its value and where its text sits. */
export interface DimensionSegment {
  a: Point;
  b: Point;
  valueMm: number;
  /** The middle of the segment, or for a running dimension the end it measures to. */
  at: Point;
}

export interface DimensionGeometry {
  /** Along the dimension, a unit vector. */
  dir: Point;
  /** Square to it, to the left: the side a positive offset puts the line on. */
  normal: Point;
  /** Each measured point, and its foot on the dimension line. */
  points: Point[];
  feet: Point[];
  /** The whole dimension line. */
  line: [Point, Point];
  segments: DimensionSegment[];
  /** The figures' angle on the plan, degrees anticlockwise, turned so they read from below or the right. */
  textDeg: number;
}

/** The direction a dimension measures along. */
export function dimensionDirection(d: Pick<Dimension, 'dimensionType' | 'points' | 'axis'>): Point {
  const first = d.points[0], last = d.points[d.points.length - 1];
  const span = first && last ? sub(last, first) : [1, 0] as Point;
  const axis = d.axis ?? (d.dimensionType === 'linear' ? (Math.abs(span[0]) >= Math.abs(span[1]) ? 'x' : 'y') : undefined);
  if (axis === 'x') return [1, 0];
  if (axis === 'y') return [0, 1];
  const l = Math.hypot(span[0], span[1]);
  return l > 1e-6 ? [span[0] / l, span[1] / l] : [1, 0];
}

/** Where a dimension's parts go on the plan, or null when it has fewer than two points. */
export function dimensionGeometry(d: Pick<Dimension, 'dimensionType' | 'points' | 'axis' | 'offsetMm'>): DimensionGeometry | null {
  if (d.points.length < 2) return null;
  const dir = dimensionDirection(d);
  const normal = perp(dir);
  const first = d.points[0];
  const origin = add(first, scale(normal, d.offsetMm));
  const ts = d.points.map((p) => dot(sub(p, first), dir));
  const feet = ts.map((t) => add(origin, scale(dir, t)));
  const lo = Math.min(...ts), hi = Math.max(...ts);
  const segments: DimensionSegment[] = [];
  if (d.dimensionType === 'running') {
    for (let i = 1; i < feet.length; i++) segments.push({ a: feet[0], b: feet[i], valueMm: Math.abs(ts[i] - ts[0]), at: feet[i] });
  } else {
    for (let i = 1; i < feet.length; i++) {
      segments.push({ a: feet[i - 1], b: feet[i], valueMm: Math.abs(ts[i] - ts[i - 1]), at: scale(add(feet[i - 1], feet[i]), 0.5) });
    }
  }
  let textDeg = (Math.atan2(dir[1], dir[0]) * 180) / Math.PI;
  if (textDeg > 90.5) textDeg -= 180;
  if (textDeg <= -89.5) textDeg += 180;
  return { dir, normal, points: d.points, feet, line: [add(origin, scale(dir, lo)), add(origin, scale(dir, hi))], segments, textDeg };
}

/**
 * Each extension line: from a gap off the measured point to a little past the dimension line. Both in plan
 * millimetres, so the caller turns its screen or paper sizes into them.
 */
export function extensionLines(g: DimensionGeometry, gapMm: number, pastMm: number): [Point, Point][] {
  return g.points.map((p, i) => {
    const foot = g.feet[i];
    const v = sub(foot, p);
    const l = Math.hypot(v[0], v[1]);
    if (l < 1e-6) return [foot, foot] as [Point, Point];
    const u = scale(v, 1 / l);
    return [l > gapMm ? add(p, scale(u, gapMm)) : foot, add(foot, scale(u, pastMm))] as [Point, Point];
  });
}

/**
 * A dimension as plain lines and figures in plan millimetres, for a view that can't draw at screen size (the 3D
 * view): the dimension line, the extension lines, a tick across each foot (a circle's worth of short lines for a
 * running dimension's first point), and where each figure goes with what it says.
 */
export function dimensionDrawing(d: Pick<Dimension, 'dimensionType' | 'points' | 'axis' | 'offsetMm' | 'text'>, o: { gapMm: number; pastMm: number; tickMm: number }): { lines: [Point, Point][]; figures: { at: Point; valueMm: number; text?: string }[] } | null {
  const g = dimensionGeometry(d);
  if (!g) return null;
  const lines: [Point, Point][] = [[sub(g.line[0], scale(g.dir, o.pastMm / 2)), add(g.line[1], scale(g.dir, o.pastMm / 2))]];
  for (const [a, b] of extensionLines(g, o.gapMm, o.pastMm)) if (dist(a, b) > 1e-6) lines.push([a, b]);
  const slash = scale(norm(add(g.dir, g.normal)), o.tickMm);
  g.feet.forEach((f, i) => {
    if (d.dimensionType === 'running' && i === 0) {
      // A small circle at the first point, as eight short lines.
      const r = o.tickMm * 0.6;
      for (let k = 0; k < 8; k++) {
        const a0 = (k * Math.PI) / 4, a1 = ((k + 1) * Math.PI) / 4;
        lines.push([add(f, [r * Math.cos(a0), r * Math.sin(a0)]), add(f, [r * Math.cos(a1), r * Math.sin(a1)])]);
      }
    } else lines.push([sub(f, slash), add(f, slash)]);
  });
  const single = g.segments.length === 1;
  const figures = g.segments.map((s) => ({ at: s.at, valueMm: s.valueMm, ...(single && d.text ? { text: d.text } : {}) }));
  if (d.dimensionType === 'running') figures.unshift({ at: g.feet[0], valueMm: 0 });
  return { lines, figures };
}

/** A dimension's figure as drawings show it: whole millimetres with no unit in metric, feet and inches in imperial. */
export function dimensionText(mm: number, units: Units): string {
  if (units === 'metric') return String(Math.round(mm));
  return formatLength(mm, 'imperial').replace(/^~ /, '');
}

/** What a dimension measures, for the properties and the MCP server: each figure in millimetres. */
export function dimensionValues(d: Dimension): number[] {
  return dimensionGeometry(d)?.segments.map((s) => s.valueMm) ?? [];
}

// --- Automatic dimensions --------------------------------------------------------

/** How far automatic dimensions stand off what they measure, and between one line of them and the next. */
export const AUTO_OFFSET_MM = 1500;
export const AUTO_STEP_MM = 1500;

/** The most bays a racking run's automatic dimensions chain bay by bay; longer runs get the overall length only. */
export const AUTO_MAX_BAYS = 30;

type DimInput = ElementInput & { type: 'dimension'; dimensionType: Dimension['dimensionType']; points: Point[]; offsetMm: number };

const dim = (forId: string, measures: string, name: string, dimensionType: Dimension['dimensionType'], points: Point[], offsetMm: number, axis?: 'x' | 'y'): DimInput =>
  ({ type: 'dimension', name, dimensionType, points, offsetMm, ...(axis ? { axis } : {}), forId, measures });

/**
 * Dimensions for a racking run: its bays chained along the front (the overall length only past AUTO_MAX_BAYS bays),
 * the overall length beyond that, and its depth across the left end (each row and the flue for back-to-back), all
 * on the aisle side and the left.
 */
export function runDimensions(layout: Layout, id: string): DimInput[] {
  const run = findElement(layout, id, 'racking_run');
  if (!run) return [];
  const L = runLength(run);
  const w = (x: number, y: number) => toWorld(run.position, run.rotationDeg, [x, y]);
  const out: DimInput[] = [];
  // Along the front, which faces local -y: the right of the direction of the run, so negative offsets.
  let off = -AUTO_OFFSET_MM;
  if (run.bays > 1 && run.bays <= AUTO_MAX_BAYS) {
    out.push(dim(run.id, 'bays', `${run.name ?? 'Run'} bays`, 'aligned', Array.from({ length: run.bays + 1 }, (_, b) => w(b * run.bayWidthMm, 0)), off));
    off -= AUTO_STEP_MM;
  }
  out.push(dim(run.id, 'length', `${run.name ?? 'Run'} length`, 'aligned', [w(0, 0), w(L, 0)], off));
  // Across the left end, from the front to the back: the left of that line is outside the run.
  const ys = [0, ...rackRows(run).flatMap((r) => [r.y0, r.y1])].filter((y, i, a) => a.indexOf(y) === i).sort((a, b) => a - b);
  out.push(dim(run.id, 'depth', `${run.name ?? 'Run'} depth`, 'aligned', ys.map((y) => w(0, y)), AUTO_OFFSET_MM));
  return out;
}

/**
 * Dimensions for an aisle: its clear width across the middle, between the racking faces either side when there's
 * racking within half its width again of its edges, otherwise its own edges, and its length along its centreline.
 */
export function aisleDimensions(layout: Layout, id: string): DimInput[] {
  const aisle = findElement(layout, id, 'aisle');
  if (!aisle) return [];
  const dir = norm(sub(aisle.end, aisle.start));
  const n = perp(dir);
  const mid = scale(add(aisle.start, aisle.end), 0.5);
  const reach = aisle.widthMm;
  /** The nearest racking face from the middle along a side, or the aisle's own edge. */
  const face = (side: 1 | -1): Point => {
    const ray = scale(n, side);
    let best = Infinity;
    for (const run of ofType(layout, 'racking_run')) {
      if (run.mezzanineId) continue;
      for (const [a, b] of edges(runFootprint(run))) {
        const x = lineCrossing(mid, ray, a, sub(b, a));
        if (x && x.s > 1 && x.s <= reach && x.t >= -1e-6 && x.t <= 1 + 1e-6) best = Math.min(best, x.s);
      }
    }
    return add(mid, scale(ray, Number.isFinite(best) ? best : aisle.widthMm / 2));
  };
  const a = face(-1), b = face(1);
  const len = dist(aisle.start, aisle.end);
  return [
    dim(aisle.id, 'width', `Aisle ${aisle.code} width`, 'aligned', [a, b], 0),
    // Along the centreline; to its left by a quarter of the width, so it clears the width's figure.
    dim(aisle.id, 'length', `Aisle ${aisle.code} length`, 'aligned', [aisle.start, aisle.end], len > 0 ? aisle.widthMm / 4 : 0),
  ];
}

/**
 * Dimensions for a building: its overall width and depth below and to the left of it, each edge of an outline that
 * isn't a plain rectangle, and the dock doors' centres along each face with two or more doors, running from the
 * face's start, outside the building.
 */
export function buildingDimensions(layout: Layout, id: string): DimInput[] {
  const bld = findElement(layout, id, 'building');
  if (!bld || bld.outline.length < 3) return [];
  const b = bounds(bld.outline);
  if (!b) return [];
  const out: DimInput[] = [];
  const name = bld.name ?? 'Building';
  // Door centres first, nearest the walls.
  const doors = ofType(layout, 'door').filter((d) => d.buildingId === bld.id && d.edge !== undefined);
  const faces = new Set<number>();
  for (let i = 0; i < bld.outline.length; i++) {
    const e = buildingEdge(bld, i);
    if (!e) continue;
    const on = doors.filter((d) => d.edge === i).map((d) => doorPlace(layout, d)?.center).filter((p): p is Point => !!p);
    if (on.length < 2) continue;
    on.sort((p, q) => dot(sub(p, e.a), e.dir) - dot(sub(q, e.a), e.dir));
    // Outside is against the inward normal; the left of the edge's direction is perp(dir).
    const outside = dot(perp(e.dir), e.inward) < 0 ? 1 : -1;
    // Clear of the door numbers on the plan, which stand AUTO_OFFSET_MM out.
    out.push(dim(bld.id, `doors:${i}`, `${name} doors, face ${i + 1}`, 'running', [e.a, ...on], outside * (AUTO_OFFSET_MM + AUTO_STEP_MM)));
    faces.add(i);
  }
  const rect = bld.outline.length === 4 && bld.outline.every((p) => (Math.abs(p[0] - b.min[0]) < 1 || Math.abs(p[0] - b.max[0]) < 1) && (Math.abs(p[1] - b.min[1]) < 1 || Math.abs(p[1] - b.max[1]) < 1));
  if (!rect) {
    for (let i = 0; i < bld.outline.length; i++) {
      const e = buildingEdge(bld, i);
      if (!e || e.length < 1) continue;
      const outside = dot(perp(e.dir), e.inward) < 0 ? 1 : -1;
      out.push(dim(bld.id, `edge:${i}`, `${name} edge ${i + 1}`, 'aligned', [e.a, e.b], outside * (faces.has(i) ? AUTO_OFFSET_MM + 4 * AUTO_STEP_MM : AUTO_OFFSET_MM)));
    }
  }
  // The overall sizes, beyond the rest.
  // Beyond any running dimensions of the doors, whose figures are written across their line.
  const far = AUTO_OFFSET_MM + AUTO_STEP_MM * (rect ? 1 : 2) + (faces.size ? 4 * AUTO_STEP_MM : 0);
  out.push(dim(bld.id, 'width', `${name} width`, 'linear', [b.min, [b.max[0], b.min[1]]], -far, 'x'));
  out.push(dim(bld.id, 'depth', `${name} depth`, 'linear', [b.min, [b.min[0], b.max[1]]], far, 'y'));
  return out;
}

/** Which side of a polygon's edge is outside it, as the sign of an offset to the left of the edge's direction. */
function outsideSign(poly: Point[]): 1 | -1 {
  // Anticlockwise, the inside is to the left of each edge, so outside is a negative offset.
  return signedArea(poly) > 0 ? -1 : 1;
}

const isRectangle = (poly: Point[]) => {
  const b = bounds(poly);
  return !!b && poly.length === 4 && poly.every((p) => (Math.abs(p[0] - b.min[0]) < 1 || Math.abs(p[0] - b.max[0]) < 1) && (Math.abs(p[1] - b.min[1]) < 1 || Math.abs(p[1] - b.max[1]) < 1));
};

/**
 * Dimensions for an outline such as a zone's or an area's: its overall width below it and depth to its left, and
 * when it isn't a plain rectangle, each of its edges outside it as well.
 */
export function outlineDimensions(forId: string, name: string, poly: Point[]): DimInput[] {
  const b = bounds(poly);
  if (!b || poly.length < 3) return [];
  const out: DimInput[] = [];
  const rect = isRectangle(poly);
  if (!rect) {
    const side = outsideSign(poly);
    edges(poly).forEach(([a, c], i) => {
      if (dist(a, c) >= 1) out.push(dim(forId, `edge:${i}`, `${name} edge ${i + 1}`, 'aligned', [a, c], side * AUTO_OFFSET_MM));
    });
  }
  const far = AUTO_OFFSET_MM + (rect ? 0 : AUTO_STEP_MM);
  out.push(dim(forId, 'width', `${name} width`, 'linear', [b.min, [b.max[0], b.min[1]]], -far, 'x'));
  out.push(dim(forId, 'depth', `${name} depth`, 'linear', [b.min, [b.min[0], b.max[1]]], far, 'y'));
  return out;
}

/**
 * Dimensions for something drawn as a turned rectangle from a corner (a mezzanine, a row of parking or trailer bays,
 * marshalling lanes): its cells chained along the front when there are two or more and no more than
 * AUTO_MAX_BAYS (its overall length otherwise, or for one cell), and its depth across the left end.
 */
function rowDimensions(forId: string, name: string, at: Point, rotationDeg: number, cells: number, cellWidth: number, depth: number, cellWord: string, frontKey = 'length', depthKey = 'depth'): DimInput[] {
  const w = (x: number, y: number) => toWorld(at, rotationDeg, [x, y]);
  const out: DimInput[] = [];
  const L = cells * cellWidth;
  // The front runs along local x at y = 0, the rest standing to its left: outside is a negative offset.
  if (cells > 1 && cells <= AUTO_MAX_BAYS) {
    out.push(dim(forId, cellWord, `${name} ${cellWord}`, 'aligned', Array.from({ length: cells + 1 }, (_, i) => w(i * cellWidth, 0)), -AUTO_OFFSET_MM));
  } else {
    out.push(dim(forId, frontKey, `${name} ${frontKey}`, 'aligned', [w(0, 0), w(L, 0)], -AUTO_OFFSET_MM));
  }
  // Up the left end, from the front to the back: its left is outside.
  out.push(dim(forId, depthKey, `${name} ${depthKey}`, 'aligned', [w(0, 0), w(0, depth)], AUTO_OFFSET_MM));
  return out;
}

/**
 * Dimensions for a column grid: the spacings chained along its first row and up its first column (the overall span
 * past AUTO_MAX_BAYS spacings), outside the grid.
 */
function gridDimensions(g: Extract<Element, { type: 'column_grid' }>): DimInput[] {
  const w = (x: number, y: number) => toWorld(g.origin, g.rotationDeg, [x, y]);
  const name = g.name ?? 'Columns';
  const out: DimInput[] = [];
  const along = (count: number, step: number, axis: 'x' | 'y') => {
    if (count < 2) return;
    const at = (i: number) => (axis === 'x' ? w(i * step, 0) : w(0, i * step));
    // Along x the grid stands to the left (outside is negative); up y, outside is the left (positive).
    const off = (axis === 'x' ? -1 : 1) * (AUTO_OFFSET_MM + Math.max(g.widthMm, g.depthMm) / 2);
    if (count - 1 <= AUTO_MAX_BAYS) out.push(dim(g.id, `spacing-${axis}`, `${name} spacing ${axis === 'x' ? 'across' : 'up'}`, 'aligned', Array.from({ length: count }, (_, i) => at(i)), off));
    else out.push(dim(g.id, `span-${axis}`, `${name} span ${axis === 'x' ? 'across' : 'up'}`, 'aligned', [at(0), at(count - 1)], off));
  };
  along(g.countX, g.spacingXMm, 'x');
  along(g.countY, g.spacingYMm, 'y');
  return out;
}

/**
 * Dimensions for a wall: its length along it, on its left, and when doors are in it, the wall and its openings chained
 * along its right from end to end, so each door's width and where it stands can be read off.
 */
function wallDimensions(layout: Layout, wall: Extract<Element, { type: 'wall' }>): DimInput[] {
  const L = dist(wall.start, wall.end);
  if (L < 1) return [];
  const name = wall.name ?? 'Wall';
  const out = [dim(wall.id, 'length', `${name} length`, 'aligned', [wall.start, wall.end], wall.thicknessMm / 2 + AUTO_OFFSET_MM)];
  const dir = norm(sub(wall.end, wall.start));
  // Each door's opening, clamped to the wall, and merged where two overlap.
  const spans = ofType(layout, 'door').filter((d) => d.wallId === wall.id)
    .map((d) => [Math.max(0, d.offsetMm - d.widthMm / 2), Math.min(L, d.offsetMm + d.widthMm / 2)] as [number, number])
    .filter(([a, b]) => b - a >= 1)
    .sort((p, q) => p[0] - q[0]);
  if (spans.length) {
    const ts = [0];
    for (const [a, b] of spans) {
      if (a < ts[ts.length - 1] + 1) ts[ts.length - 1] = Math.max(ts[ts.length - 1], b);
      else ts.push(a, b);
    }
    if (L - ts[ts.length - 1] >= 1) ts.push(L);
    if (ts.length > 2 || ts[0] !== 0 || ts[ts.length - 1] !== L) {
      out.push(dim(wall.id, 'openings', `${name} openings`, 'aligned', ts.map((t) => add(wall.start, scale(dir, t))), -(wall.thicknessMm / 2 + AUTO_OFFSET_MM)));
    }
  }
  return out;
}

/**
 * Dimensions along a line with a width (a conveyor, a road): each straight length along its centreline, on one side
 * clear of its edge, and its width across its start (a road's across the middle of its first length).
 */
function lineDimensions(forId: string, name: string, points: Point[], width: number, side: 1 | -1, clear: number, widthAtMiddle = false): DimInput[] {
  const out: DimInput[] = [];
  for (let i = 0; i + 1 < points.length; i++) {
    if (dist(points[i], points[i + 1]) < 1) continue;
    out.push(dim(forId, `segment:${i}`, `${name} length ${i + 1}`, 'aligned', [points[i], points[i + 1]], side * (width / 2 + clear + AUTO_OFFSET_MM)));
  }
  const first = points.findIndex((p, i) => i + 1 < points.length && dist(p, points[i + 1]) >= 1);
  if (first < 0) return out;
  const dir = norm(sub(points[first + 1], points[first]));
  const n = perp(dir);
  const at = widthAtMiddle ? scale(add(points[first], points[first + 1]), 0.5) : points[first];
  // Across, from the right edge to the left; its left is behind the start, so a positive offset stands it off the end.
  out.push(dim(forId, 'width', `${name} width`, 'aligned', [sub(at, scale(n, width / 2)), add(at, scale(n, width / 2))], widthAtMiddle ? 0 : AUTO_OFFSET_MM));
  return out;
}

/** Dimensions for a conveyor: its lengths and width, on the side away from a sorter's chutes; a spiral's diameter. */
function conveyorDimensions(c: Extract<Element, { type: 'conveyor' }>): DimInput[] {
  const name = c.name ?? (c.sorter ? 'Sorter' : 'Conveyor');
  if (c.conveyorType === 'spiral') {
    const r = (c.diameterMm ?? 2000) / 2;
    const at = c.points[0];
    if (!at) return [];
    return [dim(c.id, 'width', `${name} diameter`, 'aligned', [add(at, [-r, 0]), add(at, [r, 0])], -(r + AUTO_OFFSET_MM))];
  }
  // The sorter's side is looking the way goods travel; against the points when they travel back.
  const s = c.sorter;
  const chutes = s ? (s.destinationSide === 'both' ? 'both' : (s.destinationSide === 'left') === (c.direction !== 'reverse') ? 'left' : 'right') : 'none';
  const side: 1 | -1 = chutes === 'left' ? -1 : 1;
  return lineDimensions(c.id, name, c.points, c.widthMm, side, chutes === 'both' ? s!.chuteLengthMm : 0);
}

/** Dimensions for a piece of equipment: its width along its front and its depth across its left side, or a tank's diameter. */
function equipmentDimensions(eq: Extract<Element, { type: 'equipment' }>): DimInput[] {
  const name = eq.name ?? 'Equipment';
  if (eq.shape === 'cylinder') {
    const r = eq.widthMm / 2;
    return [dim(eq.id, 'width', `${name} diameter`, 'aligned', [add(eq.position, [-r, 0]), add(eq.position, [r, 0])], -(r + AUTO_OFFSET_MM))];
  }
  const w = (x: number, y: number) => toWorld(eq.position, eq.rotationDeg, [x, y]);
  const hx = eq.widthMm / 2, hy = eq.depthMm / 2;
  return [
    dim(eq.id, 'width', `${name} width`, 'aligned', [w(-hx, -hy), w(hx, -hy)], -AUTO_OFFSET_MM),
    dim(eq.id, 'depth', `${name} depth`, 'aligned', [w(-hx, -hy), w(-hx, hy)], AUTO_OFFSET_MM),
  ];
}

/** The element types automatic dimensions can be made for. */
export const AUTO_DIMENSION_TYPES = [
  'racking_run', 'aisle', 'building', 'mezzanine', 'zone', 'area', 'column_grid', 'wall', 'equipment', 'parking', 'trailer_bays', 'marshalling_lanes',
  'conveyor', 'road',
] as const;

/** Automatic dimensions for an element, or none for a type that doesn't have them. Each carries the element's id in forId. */
export function autoDimensions(layout: Layout, id: string): DimInput[] {
  const el = layout.elements.find((e) => e.id === id);
  if (!el) return [];
  switch (el.type) {
    case 'racking_run': return runDimensions(layout, id);
    case 'aisle': return aisleDimensions(layout, id);
    case 'building': return buildingDimensions(layout, id);
    case 'mezzanine': return rowDimensions(el.id, el.name ?? 'Mezzanine', el.position, el.rotationDeg, 1, el.widthMm, el.depthMm, 'width', 'width');
    case 'zone': return outlineDimensions(el.id, el.name, el.polygon);
    case 'area': return outlineDimensions(el.id, el.name ?? 'Area', el.polygon);
    case 'column_grid': return gridDimensions(el);
    case 'wall': return wallDimensions(layout, el);
    case 'conveyor': return conveyorDimensions(el);
    case 'road': return lineDimensions(el.id, el.name ?? 'Road', el.points, el.widthMm, 1, 0, true);
    case 'equipment': return equipmentDimensions(el);
    case 'parking': return rowDimensions(el.id, el.name ?? 'Parking', el.position, el.rotationDeg, el.count, el.bayWidthMm, el.bayDepthMm, 'bays');
    case 'trailer_bays': return rowDimensions(el.id, el.name ?? 'Trailer bays', el.position, el.rotationDeg, el.count, el.bayWidthMm, el.bayDepthMm, 'bays');
    case 'marshalling_lanes': return rowDimensions(el.id, el.name ?? 'Marshalling lanes', el.position, el.rotationDeg, el.count, el.laneWidthMm, el.laneLengthMm, 'lanes', 'width', 'length');
    default: return [];
  }
}

/**
 * What of its element an automatic dimension measures. Files from before `measures` was written say
 * it only in the dimension's name ("R01 length", "Building edge 3", "Building doors, face 2").
 */
export function dimensionMeasures(d: Pick<Dimension, 'measures' | 'name' | 'forId'>): string | undefined {
  if (d.measures) return d.measures;
  if (!d.forId || !d.name) return undefined;
  const n = d.name;
  let m = n.match(/ doors, face (\d+)$/);
  if (m) return `doors:${+m[1] - 1}`;
  m = n.match(/ edge (\d+)$/);
  if (m) return `edge:${+m[1] - 1}`;
  m = n.match(/ (bays|length|depth|width)$/);
  return m?.[1];
}

/** Dimensions made automatically for an element, which a fresh set replaces. */
export const dimensionsFor = (layout: Layout, id: string): Dimension[] =>
  ofType(layout, 'dimension').filter((d) => d.forId === id);
