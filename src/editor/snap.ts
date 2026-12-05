/*
 * Inference snapping on the plan: endpoints, midpoints, axes from the last point, tracked points,
 * parallel and perpendicular to a remembered edge, on edges, guides and their crossings.
 * Adapted to 2D from Roughcut's infer() and guides (https://github.com/Haziba/roughcut,
 * src/app/tools.ts and src/kernel/guides.ts). Copyright (c) 2026 Harry Boyes. MIT licence,
 * see THIRD_PARTY_NOTICES.md. The aisle guides and grid fallback are FinnDraw's own.
 */
import { findComponent, type ComponentLibrary } from '@/model/components';
import { RACKING_PRESETS } from '@/model/defaults';
import { cornerPoints, snapSegments } from '@/model/geometry';
import { cadSegments, cadSnapPoints } from '@/model/cad';
import { runDepth, runLength } from '@/model/racking';
import type { Layout, Point } from '@/model/types';
import { add, closestOnSegment, cross, dist, dot, len, lerp, lineCrossing, norm, perp, rotate, scale, sub } from '@/model/vec2';
import { type Inference, noteHover } from './inference';

export type SnapKind =
  | 'endpoint' | 'midpoint' | 'intersection' | 'edge' | 'guide' | 'axis' | 'parallel' | 'perp' | 'track' | 'grid' | 'free';

export interface Snap {
  p: Point;
  kind: SnapKind;
  /** 0 = x (red), 1 = y (green), for axis snaps. */
  axis?: number;
  /** Direction of a parallel or perpendicular snap. */
  dir?: Point;
  /** A tracked point the result lines up with. */
  ref?: Point;
  /** The segment snapped onto. */
  seg?: [Point, Point];
}

/** An infinite guide line through p along unit d, with a name for its tooltip. */
export interface Guide {
  p: Point;
  d: Point;
  label: string;
}

export interface SnapContext {
  layout: Layout;
  library: ComponentLibrary;
  /** Screen pixels per millimetre. */
  zoom: number;
  inf: Inference;
  /** A direction the next point is locked to (arrow keys), or null. */
  lock: Point | null;
  /** Elements to leave out, such as the ones being dragged. */
  exclude?: Set<string>;
  /** Snap to points and edges at all; off while Alt is held. */
  enabled?: boolean;
}

const SNAP_PX = 10;
const AXIS_PX = 12;
const EDGE_PX = 7;
const AXES: Point[] = [[1, 0], [0, 1]];

export const SNAP_LABEL: Record<SnapKind, string> = {
  endpoint: 'Endpoint', midpoint: 'Midpoint', intersection: 'Intersection', edge: 'On edge', guide: 'On guide',
  axis: '', parallel: 'Parallel to edge', perp: 'Perpendicular to edge', track: 'From point', grid: '', free: '',
};

/** A tidy grid step for the zoom: about eight pixels, rounded to a sensible length. */
export function gridStep(zoom: number): number {
  const want = 8 / zoom;
  for (const s of [10, 50, 100, 250, 500, 1000, 2500, 5000, 10000]) if (s >= want) return s;
  return 10000;
}

const roundTo = (p: Point, step: number): Point => [Math.round(p[0] / step) * step, Math.round(p[1] / step) * step];

/**
 * Aisle guides: lines an aisle's width in front of each racking run's front face (and behind a
 * back-to-back run's back face), so the next run snaps into place with the right aisle between.
 */
export function aisleGuides(layout: Layout, library: ComponentLibrary, exclude?: Set<string>): Guide[] {
  const out: Guide[] = [];
  for (const el of layout.elements) {
    if (el.type !== 'racking_run' || exclude?.has(el.id)) continue;
    const width = findComponent(library, el.componentId)?.aisleWidthMm ?? RACKING_PRESETS[el.rackingType].aisleWidthMm;
    const d = rotate([1, 0], el.rotationDeg);
    const at = (y: number): Point => add(el.position, rotate([0, y], el.rotationDeg));
    out.push({ p: at(-width), d, label: `Aisle ${Math.round(width)} mm` });
    out.push({ p: at(runDepth(el) + width), d, label: `Aisle ${Math.round(width)} mm` });
    // The far end of the run, to line runs up across an aisle.
    out.push({ p: at(0), d: perp(d), label: 'In line with run' });
    out.push({ p: add(el.position, rotate([runLength(el), 0], el.rotationDeg)), d: perp(d), label: 'In line with run' });
  }
  return out;
}

/** Points and segments to snap to, gathered once per layout change. */
export interface SnapTargets {
  points: { p: Point; kind: 'endpoint' | 'midpoint' | 'intersection' }[];
  segs: [Point, Point][];
  guides: Guide[];
  /** CAD drawings' line ends and lines, by grid cell, so snapping only looks near the cursor. */
  cad?: CadIndex;
}

/** A uniform grid over CAD drawings' snap targets. */
export interface CadIndex {
  cell: number;
  points: Map<string, Point[]>;
  segs: Map<string, [Point, Point][]>;
}

const CAD_CELL_MM = 5000;
const cellKey = (i: number, j: number) => `${i},${j}`;

function cadIndex(): CadIndex {
  return { cell: CAD_CELL_MM, points: new Map(), segs: new Map() };
}

function indexPoint(ix: CadIndex, p: Point) {
  const k = cellKey(Math.floor(p[0] / ix.cell), Math.floor(p[1] / ix.cell));
  const list = ix.points.get(k);
  if (list) list.push(p);
  else ix.points.set(k, [p]);
}

function indexSeg(ix: CadIndex, s: [Point, Point]) {
  const i0 = Math.floor(Math.min(s[0][0], s[1][0]) / ix.cell), i1 = Math.floor(Math.max(s[0][0], s[1][0]) / ix.cell);
  const j0 = Math.floor(Math.min(s[0][1], s[1][1]) / ix.cell), j1 = Math.floor(Math.max(s[0][1], s[1][1]) / ix.cell);
  // A very long line goes in every cell its box covers, up to a limit; longer ones are rare in plans.
  if ((i1 - i0 + 1) * (j1 - j0 + 1) > 400) return;
  for (let i = i0; i <= i1; i++) {
    for (let j = j0; j <= j1; j++) {
      const k = cellKey(i, j);
      const list = ix.segs.get(k);
      if (list) list.push(s);
      else ix.segs.set(k, [s]);
    }
  }
}

/** The CAD targets in the cells within r of p. */
function nearCad(ix: CadIndex | undefined, p: Point, r: number): { points: Point[]; segs: [Point, Point][] } {
  const out = { points: [] as Point[], segs: [] as [Point, Point][] };
  if (!ix) return out;
  const i0 = Math.floor((p[0] - r) / ix.cell), i1 = Math.floor((p[0] + r) / ix.cell);
  const j0 = Math.floor((p[1] - r) / ix.cell), j1 = Math.floor((p[1] + r) / ix.cell);
  if ((i1 - i0 + 1) * (j1 - j0 + 1) > 2500) return out;
  const seen = new Set<[Point, Point]>();
  for (let i = i0; i <= i1; i++) {
    for (let j = j0; j <= j1; j++) {
      const k = cellKey(i, j);
      for (const q of ix.points.get(k) ?? []) out.points.push(q);
      for (const sg of ix.segs.get(k) ?? []) if (!seen.has(sg)) { seen.add(sg); out.segs.push(sg); }
    }
  }
  return out;
}

export function snapTargets(layout: Layout, library: ComponentLibrary, exclude?: Set<string>): SnapTargets {
  const points: SnapTargets['points'] = [];
  const segs: [Point, Point][] = [];
  let cad: CadIndex | undefined;
  for (const el of layout.elements) {
    if (exclude?.has(el.id)) continue;
    // A CAD drawing's line ends and lines, to trace over it. Not its midpoints: there are too many.
    if (el.type === 'cad_underlay') {
      cad = cad ?? cadIndex();
      for (const p of cadSnapPoints(el)) indexPoint(cad, p);
      for (const sg of cadSegments(el)) indexSeg(cad, sg);
      continue;
    }
    // Racking bays and zone outlines give a lot of points; corners are plenty.
    for (const p of cornerPoints(layout, el)) points.push({ p, kind: 'endpoint' });
    for (const s of snapSegments(layout, el)) {
      segs.push(s);
      points.push({ p: lerp(s[0], s[1], 0.5), kind: 'midpoint' });
    }
  }
  const guides = aisleGuides(layout, library, exclude);
  // Where guides cross each other, and cross building walls.
  const walls = layout.elements.flatMap((e) => (e.type === 'building' && !exclude?.has(e.id) ? snapSegments(layout, e) : []));
  for (let i = 0; i < guides.length; i++) {
    for (let j = i + 1; j < guides.length; j++) {
      const x = lineCrossing(guides[i].p, guides[i].d, guides[j].p, guides[j].d);
      if (x && Math.abs(x.s) < 1e6) points.push({ p: x.point, kind: 'intersection' });
    }
    for (const [a, b] of walls) {
      const x = lineCrossing(guides[i].p, guides[i].d, a, sub(b, a));
      if (x && x.t >= 0 && x.t <= 1) points.push({ p: x.point, kind: 'intersection' });
    }
  }
  return { points, segs, guides, cad };
}

/** Work out where the cursor means: points first, then axis and inference lines, then edges, guides and the grid. */
export function infer(ctx: SnapContext, targets: SnapTargets, cursor: Point, from?: Point | null): Snap {
  const tol = (px: number) => px / ctx.zoom;
  const enabled = ctx.enabled !== false;

  let point: Snap | null = null;
  let best = tol(SNAP_PX);
  const near = enabled ? nearCad(targets.cad, cursor, tol(SNAP_PX + 2)) : { points: [], segs: [] };
  if (enabled) {
    for (const c of targets.points) {
      const d = dist(c.p, cursor) - (c.kind === 'endpoint' ? tol(2) : 0);
      if (d < best) {
        best = d;
        point = { p: c.p, kind: c.kind };
      }
    }
    for (const p of near.points) {
      const d = dist(p, cursor) - tol(2);
      if (d < best) {
        best = d;
        point = { p, kind: 'endpoint' };
      }
    }
  }
  let edge: { seg: [Point, Point]; point: Point } | null = null;
  if (enabled) {
    let eb = tol(EDGE_PX);
    for (const s of [...targets.segs, ...near.segs]) {
      const h = closestOnSegment(cursor, s[0], s[1]);
      if (h.d < eb) {
        eb = h.d;
        edge = { seg: s, point: h.point };
      }
    }
  }
  noteHover(ctx.inf, point ? { point: point.p } : edge ? { a: edge.seg[0], b: edge.seg[1] } : null);

  /** Point on the line from `from` along d that lines up with a tracked point. */
  const lineUp = (d: Point) => {
    for (const t of ctx.inf.tracked) {
      const p = add(from!, scale(d, dot(sub(t, from!), d)));
      if (dist(p, from!) > 1 && dist(p, t) > 1 && dist(p, cursor) < tol(SNAP_PX)) return { p, ref: t };
    }
    return null;
  };
  const along = (o: Point, d: Point) => add(o, scale(d, dot(sub(cursor, o), d)));

  if (from && ctx.lock) {
    const lock = ctx.lock;
    const lu = point ? null : lineUp(lock);
    const p = lu?.p ?? along(from, lock);
    const pp = point ? add(from, scale(lock, dot(sub(point.p, from), lock))) : p;
    const axis = AXES.findIndex((a) => Math.abs(dot(a, lock)) > 0.9999);
    return axis >= 0 ? { p: pp, kind: 'axis', axis, ref: lu?.ref } : { p: pp, kind: 'parallel', dir: lock, ref: lu?.ref };
  }
  if (point) return point;

  if (from && enabled) {
    let hit: Snap | null = null, ab = tol(AXIS_PX);
    AXES.forEach((a, i) => {
      const p = along(from, a);
      const d = dist(p, cursor);
      if (d < ab && dist(p, from) > 1) {
        ab = d;
        hit = { p, kind: 'axis', axis: i };
      }
    });
    const h = hit as Snap | null;
    if (h) {
      const lu = lineUp(AXES[h.axis!]);
      return lu ? { ...h, ...lu } : h;
    }
  }

  if (enabled) {
    // Lined up with a tracked point along an axis.
    let track: Snap | null = null, tb = tol(AXIS_PX);
    for (const t of ctx.inf.tracked) {
      AXES.forEach((a, i) => {
        const p = along(t, a);
        const d = dist(p, cursor);
        if (d < tb) {
          tb = d;
          track = { p, kind: 'track', axis: i, ref: t };
        }
      });
    }
    if (track) return track;

    if (from && ctx.inf.refEdge) {
      const rd = norm(sub(ctx.inf.refEdge.b, ctx.inf.refEdge.a));
      const axial = AXES.some((a) => Math.abs(dot(a, rd)) > 0.9999);
      if (!axial && len(rd) > 0.5) {
        let pb = tol(AXIS_PX), res: Snap | null = null;
        for (const [dir, kind] of [[rd, 'parallel'], [perp(rd), 'perp']] as [Point, SnapKind][]) {
          const p = along(from, dir);
          const d = dist(p, cursor);
          if (d < pb && dist(p, from) > 1) {
            pb = d;
            res = { p, kind, dir };
          }
        }
        if (res) return res;
      }
    }

    if (edge) return { p: edge.point, kind: 'edge', seg: edge.seg };

    let gb = tol(EDGE_PX), guide: Snap | null = null;
    for (const g of targets.guides) {
      const p = along(g.p, g.d);
      const d = dist(p, cursor);
      if (d < gb) {
        gb = d;
        guide = { p, kind: 'guide', seg: [sub(p, scale(g.d, 1e5)), add(p, scale(g.d, 1e5))] };
      }
    }
    if (guide) return guide;
  }

  // Free point: on the grid, so files stay tidy.
  return { p: roundTo(cursor, gridStep(ctx.zoom) >= 100 ? 100 : 10), kind: 'grid' };
}

/** Which way a snap went from `from`, for colouring the rubber band. */
export function snapColour(s: Snap): 'x' | 'y' | 'inference' | 'plain' {
  if (s.kind === 'axis' || (s.kind === 'track' && s.ref)) return s.axis === 0 ? 'x' : s.axis === 1 ? 'y' : 'plain';
  if (s.dir) return 'inference';
  return 'plain';
}

/** True when b is to the left of the line from a along d. */
export const leftOf = (a: Point, d: Point, b: Point) => cross(d, sub(b, a)) > 0;
