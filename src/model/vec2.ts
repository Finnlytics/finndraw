/*
 * 2D vector and polygon helpers for plan geometry, in millimetres.
 * The vector helpers are cut down to 2D from Roughcut (https://github.com/Haziba/roughcut),
 * src/kernel/vec.ts. Copyright (c) 2026 Harry Boyes. MIT licence, see THIRD_PARTY_NOTICES.md.
 * The polygon and transform helpers are FinnDraw's own.
 */
import type { Point } from './types';

/** Geometric tolerance in mm. Points closer than this are the same point. */
export const EPS = 1e-3;

export const add = (a: Point, b: Point): Point => [a[0] + b[0], a[1] + b[1]];
export const sub = (a: Point, b: Point): Point => [a[0] - b[0], a[1] - b[1]];
export const scale = (a: Point, s: number): Point => [a[0] * s, a[1] * s];
export const dot = (a: Point, b: Point) => a[0] * b[0] + a[1] * b[1];
export const cross = (a: Point, b: Point) => a[0] * b[1] - a[1] * b[0];
export const len = (a: Point) => Math.hypot(a[0], a[1]);
export const dist = (a: Point, b: Point) => len(sub(a, b));
export const lerp = (a: Point, b: Point, t: number): Point => add(a, scale(sub(b, a), t));
export const norm = (a: Point): Point => {
  const l = len(a);
  return l < 1e-12 ? [0, 0] : scale(a, 1 / l);
};
/** Turned a quarter anticlockwise. */
export const perp = (a: Point): Point => [-a[1], a[0]];

export const rad = (deg: number) => (deg * Math.PI) / 180;
export const deg = (r: number) => (r * 180) / Math.PI;

export function rotate(p: Point, degrees: number): Point {
  const r = rad(degrees);
  const c = Math.cos(r), s = Math.sin(r);
  return [p[0] * c - p[1] * s, p[0] * s + p[1] * c];
}

/** A local point in a frame at `origin` turned by `rotationDeg`, as a plan point. */
export const toWorld = (origin: Point, rotationDeg: number, local: Point): Point => add(origin, rotate(local, rotationDeg));
/** A plan point in a frame's local coordinates. */
export const toLocal = (origin: Point, rotationDeg: number, p: Point): Point => rotate(sub(p, origin), -rotationDeg);

/** Corners of a local rectangle [x0, y0]..[x1, y1] in a frame, anticlockwise. */
export function rectCorners(origin: Point, rotationDeg: number, x0: number, y0: number, x1: number, y1: number): Point[] {
  return ([[x0, y0], [x1, y0], [x1, y1], [x0, y1]] as Point[]).map((p) => toWorld(origin, rotationDeg, p));
}

/** Signed area: positive when the points run anticlockwise. */
export function signedArea(poly: Point[]): number {
  let a = 0;
  for (let i = 0; i < poly.length; i++) a += cross(poly[i], poly[(i + 1) % poly.length]);
  return a / 2;
}

export const area = (poly: Point[]) => Math.abs(signedArea(poly));

export function centroid(poly: Point[]): Point {
  const a = signedArea(poly);
  if (Math.abs(a) < 1e-9) {
    const s = poly.reduce((acc, p) => add(acc, p), [0, 0] as Point);
    return scale(s, 1 / Math.max(1, poly.length));
  }
  let cx = 0, cy = 0;
  for (let i = 0; i < poly.length; i++) {
    const p = poly[i], q = poly[(i + 1) % poly.length];
    const c = cross(p, q);
    cx += (p[0] + q[0]) * c;
    cy += (p[1] + q[1]) * c;
  }
  return [cx / (6 * a), cy / (6 * a)];
}

/** Even-odd point in polygon test. Points on the boundary may go either way. */
export function pointInPolygon(p: Point, poly: Point[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i], [xj, yj] = poly[j];
    if (yi > p[1] !== yj > p[1] && p[0] < ((xj - xi) * (p[1] - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/** Parameter t of p projected onto segment a→b, and the distance from the segment's line. */
export function projectOnSegment(p: Point, a: Point, b: Point): { t: number; d: number } {
  const ab = sub(b, a);
  const l2 = dot(ab, ab);
  if (l2 < 1e-12) return { t: 0, d: dist(p, a) };
  const t = dot(sub(p, a), ab) / l2;
  return { t, d: dist(p, add(a, scale(ab, t))) };
}

/** Nearest point on segment a→b to p, and its parameter. */
export function closestOnSegment(p: Point, a: Point, b: Point): { point: Point; t: number; d: number } {
  const { t } = projectOnSegment(p, a, b);
  const tc = Math.max(0, Math.min(1, t));
  const point = lerp(a, b, tc);
  return { point, t: tc, d: dist(p, point) };
}

/** Where lines p + s·d and q + t·e cross, or null if parallel. */
export function lineCrossing(p: Point, d: Point, q: Point, e: Point): { point: Point; s: number; t: number } | null {
  const den = cross(d, e);
  if (Math.abs(den) < 1e-12 * len(d) * len(e)) return null;
  const qp = sub(q, p);
  const s = cross(qp, e) / den;
  const t = cross(qp, d) / den;
  return { point: add(p, scale(d, s)), s, t };
}

/** The edges of a closed polygon as [start, end] pairs. */
export const edges = (poly: Point[]): [Point, Point][] => poly.map((p, i) => [p, poly[(i + 1) % poly.length]]);

export function bounds(points: Point[]): { min: Point; max: Point } | null {
  if (!points.length) return null;
  const min: Point = [Infinity, Infinity], max: Point = [-Infinity, -Infinity];
  for (const [x, y] of points) {
    min[0] = Math.min(min[0], x);
    min[1] = Math.min(min[1], y);
    max[0] = Math.max(max[0], x);
    max[1] = Math.max(max[1], y);
  }
  return { min, max };
}

/** Round to the nearest tenth of a millimetre, to keep files tidy. */
export const tidy = (v: number) => Math.round(v * 10) / 10;
export const tidyPoint = (p: Point): Point => [tidy(p[0]), tidy(p[1])];

/**
 * How far two convex polygons overlap: the smallest push along any edge normal that would part
 * them (separating axis test). 0 when they don't overlap or only touch.
 */
export function convexOverlap(a: Point[], b: Point[]): number {
  let best = Infinity;
  for (const poly of [a, b]) {
    for (const [p, q] of edges(poly)) {
      const n = norm(perp(sub(q, p)));
      if (n[0] === 0 && n[1] === 0) continue;
      let amin = Infinity, amax = -Infinity, bmin = Infinity, bmax = -Infinity;
      for (const v of a) { const d = dot(v, n); amin = Math.min(amin, d); amax = Math.max(amax, d); }
      for (const v of b) { const d = dot(v, n); bmin = Math.min(bmin, d); bmax = Math.max(bmax, d); }
      const o = Math.min(amax, bmax) - Math.max(amin, bmin);
      if (o <= 0) return 0;
      best = Math.min(best, o);
    }
  }
  return best === Infinity ? 0 : best;
}
