/**
 * CAD drawings to trace over (cad_underlay elements): their units and scale, where they sit on the
 * plan, and turning a read DXF file into an underlay of lines, walls and columns. Reading the file
 * itself is in dxf.ts; everything here is plain geometry.
 */
import { DXF_UNITS, type DxfDrawing, type DxfPrim } from './dxf';
import type { ElementInput } from './ops';
import type { CadCircle, CadPath, CadText, CadUnderlay, Point } from './types';
import { add, cross, deg, dist, dot, len, norm, perp, rectCorners, rotate, scale, sub } from './vec2';

// --- units ----------------------------------------------------------------------

/** The units FinnDraw offers for a drawing, with millimetres per unit. */
export const CAD_UNITS: { name: string; mm: number }[] = [
  { name: 'millimetres', mm: 1 },
  { name: 'centimetres', mm: 10 },
  { name: 'decimetres', mm: 100 },
  { name: 'metres', mm: 1000 },
  { name: 'inches', mm: 25.4 },
  { name: 'feet', mm: 304.8 },
  { name: 'US survey feet', mm: 304.8006096 },
  { name: 'yards', mm: 914.4 },
];

export interface UnitsChoice {
  name: string;
  mmPerUnit: number;
  from: 'file' | 'guess';
  /** Why, in a sentence. */
  why: string;
}

/**
 * The drawing's units: from $INSUNITS when the file sets it, otherwise a guess from its size (a
 * building is metres to a few kilometres across) and $MEASUREMENT (imperial or metric).
 */
export function drawingUnits(d: DxfDrawing): UnitsChoice {
  const u = d.insUnits !== undefined ? DXF_UNITS[d.insUnits] : undefined;
  if (u) return { name: u.name, mmPerUnit: u.mm, from: 'file', why: `The file says its units are ${u.name}` };
  const b = d.bounds;
  const e = b ? Math.max(b.max[0] - b.min[0], b.max[1] - b.min[1]) : 0;
  const size = `${Math.round(e).toLocaleString('en-GB')} units across`;
  const how = d.insUnits === undefined || d.insUnits === 0 ? 'The file doesn\'t say its units' : `The file's units (code ${d.insUnits}) aren't ones FinnDraw reads`;
  if (d.measurement === 0) {
    return e > 2000
      ? { name: 'inches', mmPerUnit: 25.4, from: 'guess', why: `${how}; it's imperial and ${size}, so inches` }
      : { name: 'feet', mmPerUnit: 304.8, from: 'guess', why: `${how}; it's imperial and ${size}, so feet` };
  }
  return e >= 5000
    ? { name: 'millimetres', mmPerUnit: 1, from: 'guess', why: `${how}; it's ${size}, so millimetres (a building of ${Math.round(e / 1000)} m)` }
    : { name: 'metres', mmPerUnit: 1000, from: 'guess', why: `${how}; it's ${size}, so metres` };
}

export const unitsName = (mmPerUnit: number) => CAD_UNITS.find((u) => Math.abs(u.mm - mmPerUnit) < 1e-9 * u.mm)?.name;

// --- checking the scale --------------------------------------------------------

export interface ScaleNote {
  level: 'ok' | 'warning';
  text: string;
}

export interface ScaleCheck {
  /** Width and height of the drawing at this scale, in millimetres. */
  sizeMm: [number, number];
  notes: ScaleNote[];
  /** Millimetres per unit the dimensions suggest, when they disagree with the scale chosen. */
  suggestedMmPerUnit?: number;
}

const firstNumber = (s: string) => {
  const m = s.replace(/(\d),(\d{3})\b/g, '$1$2').match(/-?\d+(?:[.,]\d+)?/);
  return m ? Number.parseFloat(m[0].replace(',', '.')) : undefined;
};

/** The unit a dimension's figure reads in, when its points are realMm apart. */
function readsAs(v: number, realMm: number): string | null {
  for (const u of [{ n: 'millimetres', mm: 1 }, { n: 'metres', mm: 1000 }, { n: 'centimetres', mm: 10 }, { n: 'inches', mm: 25.4 }, { n: 'feet', mm: 304.8 }]) {
    if (Math.abs(v * u.mm - realMm) <= realMm * 0.02 + 1) return u.n;
  }
  return null;
}

const mmText = (v: number) => (v >= 10000 ? `${(Math.round(v / 100) / 10).toLocaleString('en-GB')} m` : `${Math.round(v).toLocaleString('en-GB')} mm`);

/**
 * Check a scale against the drawing: is it a plausible size for a site, and do its dimensions
 * (where they show a figure) read as a length at this scale?
 */
export function checkScale(d: DxfDrawing, mmPerUnit: number): ScaleCheck {
  const b = d.bounds;
  const sizeMm: [number, number] = b ? [(b.max[0] - b.min[0]) * mmPerUnit, (b.max[1] - b.min[1]) * mmPerUnit] : [0, 0];
  const notes: ScaleNote[] = [];
  const big = Math.max(...sizeMm);
  if (!b) notes.push({ level: 'warning', text: 'There\'s nothing in the drawing to place' });
  else if (big < 2000) notes.push({ level: 'warning', text: `At this scale the drawing is only ${mmText(big)} across, small for a building: check the units` });
  else if (big > 5_000_000) notes.push({ level: 'warning', text: `At this scale the drawing is ${mmText(big)} across, big for a site: check the units, or for something far from the rest of the drawing` });
  else notes.push({ level: 'ok', text: `At this scale the drawing is ${mmText(sizeMm[0])} by ${mmText(sizeMm[1])}` });

  const read: { v: number; realMm: number; unit: string | null; distance: number }[] = [];
  for (const dim of d.dimensions) {
    const v = dim.text !== undefined ? firstNumber(dim.text) : dim.measured;
    if (v === undefined || !(v > 0)) continue;
    const realMm = dim.distance * mmPerUnit;
    read.push({ v, realMm, unit: readsAs(v, realMm), distance: dim.distance });
  }
  let suggestedMmPerUnit: number | undefined;
  if (read.length) {
    const byUnit = new Map<string, number>();
    for (const r of read) if (r.unit) byUnit.set(r.unit, (byUnit.get(r.unit) ?? 0) + 1);
    const agree = [...byUnit.values()].reduce((s, n) => s + n, 0);
    const units = [...byUnit.entries()].sort((p, q) => q[1] - p[1]).map(([u]) => u);
    const off = read.filter((r) => !r.unit);
    if (agree) notes.push({ level: off.length ? 'warning' : 'ok', text: `${agree} of ${read.length} dimensions match the drawing at this scale (they read in ${units.join(' or ')})` });
    if (off.length) {
      const ex = off[0];
      // What the scale would be if the figures were millimetres.
      const ratios = off.map((r) => r.v / r.distance).sort((p, q) => p - q);
      const mid = ratios[Math.floor(ratios.length / 2)];
      const named = CAD_UNITS.find((u) => Math.abs(u.mm - mid) <= u.mm * 0.02);
      if (!agree && named) suggestedMmPerUnit = named.mm;
      notes.push({
        level: 'warning',
        text: `${off.length} of ${read.length} dimensions don't match at this scale: one reads ${ex.v.toLocaleString('en-GB')} where its points are ${mmText(ex.realMm)} apart${named && !agree ? `. Read as millimetres, they say the drawing is in ${named.name}` : ''}`,
      });
    }
  } else if (d.dimensions.length) {
    notes.push({ level: 'ok', text: `${d.dimensions.length} dimensions, none with a figure to check against` });
  } else {
    notes.push({ level: 'ok', text: 'No dimensions to check the scale against: check it with a known length (Set the scale) once it\'s placed' });
  }
  return { sizeMm, notes, suggestedMmPerUnit };
}

// --- layers -----------------------------------------------------------------------

export type LayerUse = 'lines' | 'walls' | 'columns' | 'skip';

/** What a layer is probably for, from its name: walls, columns, or lines to trace over. */
export function suggestLayerUse(name: string, off = false): LayerUse {
  if (off || /^defpoints$/i.test(name)) return 'skip';
  if (/column|\bcols?\b|pillar|stanchion|st[üu]tze|poteau|pilar/i.test(name)) return 'columns';
  if (/wall|wand|\bmurs?\b|muro/i.test(name) && !/curtain|paper|finish|hatch|patt|fill/i.test(name)) return 'walls';
  return 'lines';
}

// --- the underlay -----------------------------------------------------------------

/** Decimals that keep a drawing's coordinates to the millimetre: none for mm, two for inches, three for feet and metres. */
const decimalsFor = (mmPerUnit: number) => Math.max(0, Math.min(6, Math.ceil(Math.log10(mmPerUnit) - 1e-9)));

/** The most texts kept from a drawing; big drawings have tens of thousands of labels. */
export const MAX_CAD_TEXTS = 5000;

export interface CadImportOptions {
  fileName?: string;
  mmPerUnit: number;
  unitsName: string;
  unitsFrom: 'file' | 'guess' | 'person';
  /** What each layer becomes; layers not named are lines. */
  layerUse?: Record<string, LayerUse>;
  /** Where the drawing's bottom left corner goes on the plan. */
  position: Point;
  wallHeightMm?: number;
  columnHeightMm?: number;
  /** Default thickness for walls drawn with a single line. */
  wallThicknessMm?: number;
  name?: string;
}

export interface CadImport {
  underlay: ElementInput | null;
  walls: ElementInput[];
  columns: ElementInput[];
  /** What was made, for telling the person. */
  report: string[];
}

/** Make the elements for a drawing: an underlay of the lines, and walls and columns from the layers marked so. */
export function cadImport(d: DxfDrawing, o: CadImportOptions): CadImport {
  const use = (layer: string) => o.layerUse?.[layer] ?? suggestLayerUse(layer, d.layers.find((l) => l.name === layer)?.off);
  const origin = d.bounds?.min ?? [0, 0];
  const dp = decimalsFor(o.mmPerUnit);
  const f = 10 ** dp;
  const r = (v: number) => Math.round(v * f) / f;
  // A size that rounds to nothing keeps the smallest step instead, as the schema wants it above 0.
  const size = (v: number) => Math.max(r(v), 1 / f);
  const used = new Set(d.prims.map((p) => p.layer));
  const kept = d.layers.filter((l) => used.has(l.name) && use(l.name) !== 'skip').map((l) => l.name);
  const index = new Map(kept.map((n, i) => [n, i]));
  const paths: CadPath[] = [], circles: CadCircle[] = [], texts: CadText[] = [];
  let textsDropped = 0;
  for (const p of d.prims) {
    const li = index.get(p.layer);
    if (li === undefined) continue;
    if (p.kind === 'path') {
      const pts: number[] = [];
      for (const q of p.points) {
        const x = r(q[0] - origin[0]), y = r(q[1] - origin[1]);
        if (pts.length && pts[pts.length - 2] === x && pts[pts.length - 1] === y) continue;
        pts.push(x, y);
      }
      if (pts.length >= 4) paths.push({ layer: li, ...(p.closed ? { closed: true } : {}), points: pts });
    } else if (p.kind === 'circle') {
      circles.push({ layer: li, center: [r(p.center[0] - origin[0]), r(p.center[1] - origin[1])], radius: size(p.radius) });
    } else if (texts.length < MAX_CAD_TEXTS) {
      texts.push({
        layer: li, at: [r(p.at[0] - origin[0]), r(p.at[1] - origin[1])], text: p.text, height: size(p.height),
        ...(Math.abs(p.rotationDeg) > 1e-6 ? { rotationDeg: Math.round(p.rotationDeg * 1000) / 1000 } : {}),
        ...(p.align !== 'start' ? { align: p.align } : {}),
      });
    } else textsDropped++;
  }

  const report: string[] = [];
  const toPlan = (q: Point): Point => add(o.position, scale(sub(q, origin), o.mmPerUnit));
  const underlay: ElementInput | null = paths.length || circles.length || texts.length ? {
    type: 'cad_underlay',
    name: o.name ?? o.fileName?.replace(/\.dxf$/i, '') ?? 'Drawing',
    source: { ...(o.fileName ? { fileName: o.fileName } : {}), units: o.unitsName, unitsFrom: o.unitsFrom, origin: [r(origin[0]), r(origin[1])] },
    position: o.position,
    rotationDeg: 0,
    mmPerUnit: o.mmPerUnit,
    layers: kept.map((name) => ({ name })),
    paths,
    ...(circles.length ? { circles } : {}),
    ...(texts.length ? { texts } : {}),
  } : null;
  if (underlay) report.push(`${paths.length.toLocaleString('en-GB')} lines${circles.length ? `, ${circles.length} circles` : ''}${texts.length ? ` and ${texts.length.toLocaleString('en-GB')} texts` : ''} on ${kept.length} ${kept.length === 1 ? 'layer' : 'layers'} to trace over`);
  if (textsDropped) report.push(`${textsDropped.toLocaleString('en-GB')} texts left out (FinnDraw keeps the first ${MAX_CAD_TEXTS.toLocaleString('en-GB')})`);

  const wallPrims = d.prims.filter((p) => use(p.layer) === 'walls');
  const walls = wallsFrom(wallPrims, toPlan, o.wallThicknessMm ?? 200).map((w) => ({
    type: 'wall' as const, start: w.start, end: w.end, thicknessMm: w.thicknessMm, heightMm: o.wallHeightMm ?? 6000, wallType: 'partition',
  }));
  const n = (k: number, one: string, many = `${one}s`) => `${k} ${k === 1 ? one : many}`;
  if (wallPrims.length) report.push(`${n(walls.length, 'wall')} from ${n(new Set(wallPrims.map((p) => p.layer)).size, 'wall layer')}`);
  const colPrims = d.prims.filter((p) => use(p.layer) === 'columns');
  const columns = columnsFrom(colPrims, toPlan, o.mmPerUnit).map((c) => ({
    type: 'column' as const, position: c.position, widthMm: c.widthMm, depthMm: c.depthMm, heightMm: o.columnHeightMm ?? 10000,
    ...(c.rotationDeg ? { rotationDeg: c.rotationDeg } : {}),
  }));
  if (colPrims.length) report.push(`${n(columns.length, 'column')} from ${n(new Set(colPrims.map((p) => p.layer)).size, 'column layer')}`);
  return { underlay, walls, columns, report };
}

const tidy = (v: number) => Math.round(v);
const tidyP = (p: Point): Point => [tidy(p[0]), tidy(p[1])];

/** Shortest line taken as part of a wall, and the thickest and thinnest wall paired from two lines. */
const WALL_MIN_MM = 300, WALL_MIN_THICK = 50, WALL_MAX_THICK = 700;

/**
 * Walls from lines on a wall layer. A wall drawn with two lines (its two faces) becomes one wall
 * along the middle, as thick as the gap; a long line on its own becomes a wall of the default
 * thickness. Short lines (wall ends, door jambs) are left out.
 */
export function wallsFrom(prims: DxfPrim[], toPlan: (p: Point) => Point, singleThickness: number): { start: Point; end: Point; thicknessMm: number }[] {
  const segs: { a: Point; b: Point; u: Point; n: Point; l: number; used: boolean }[] = [];
  for (const p of prims) {
    if (p.kind !== 'path') continue;
    const pts = p.points.map(toPlan);
    if (p.closed) pts.push(pts[0]);
    for (let i = 0; i + 1 < pts.length; i++) {
      const a = pts[i], b = pts[i + 1], l = dist(a, b);
      if (l < WALL_MIN_MM) continue;
      const u = norm(sub(b, a));
      segs.push({ a, b, u, n: perp(u), l, used: false });
    }
  }
  const pairs: { i: number; j: number; d: number; s: number; t0: number; t1: number }[] = [];
  const sin1 = Math.sin((1 * Math.PI) / 180);
  for (let i = 0; i < segs.length; i++) {
    for (let j = i + 1; j < segs.length; j++) {
      const A = segs[i], B = segs[j];
      if (Math.abs(cross(A.u, B.u)) > sin1) continue;
      const s = dot(sub(B.a, A.a), A.n);
      const d = Math.abs(s);
      if (d < WALL_MIN_THICK || d > WALL_MAX_THICK) continue;
      const tb0 = dot(sub(B.a, A.a), A.u), tb1 = dot(sub(B.b, A.a), A.u);
      const o0 = Math.max(0, Math.min(tb0, tb1)), o1 = Math.min(A.l, Math.max(tb0, tb1));
      if (o1 - o0 < Math.max(WALL_MIN_MM, 0.5 * Math.min(A.l, B.l))) continue;
      // The wall runs the full length of both faces, so the outer face's corners are covered.
      pairs.push({ i, j, d, s, t0: Math.min(0, tb0, tb1), t1: Math.max(A.l, tb0, tb1) });
    }
  }
  pairs.sort((p, q) => p.d - q.d);
  const out: { start: Point; end: Point; thicknessMm: number }[] = [];
  for (const p of pairs) {
    const A = segs[p.i], B = segs[p.j];
    if (A.used || B.used) continue;
    A.used = B.used = true;
    const mid = scale(A.n, p.s / 2);
    out.push({ start: tidyP(add(add(A.a, scale(A.u, p.t0)), mid)), end: tidyP(add(add(A.a, scale(A.u, p.t1)), mid)), thicknessMm: tidy(p.d) });
  }
  for (const s of segs) {
    if (s.used || s.l < 1000) continue;
    out.push({ start: tidyP(s.a), end: tidyP(s.b), thicknessMm: singleThickness });
  }
  return out;
}

/** Columns this size or smaller across are taken as columns; anything bigger is left as lines. */
const COLUMN_MIN_MM = 100, COLUMN_MAX_MM = 2000;

/** Turns under this are taken as square to the plan (a drawing's rounding, not a turned column). */
const SQUARE_DEG = 0.5;

/**
 * The smallest rectangle round some points: its middle, its size along its own x and y, and how
 * far it's turned (degrees, over -45 up to 45). Points in a line, or fewer than three, give a
 * rectangle square to the plan.
 */
export function minRect(pts: Point[]): { center: Point; widthMm: number; depthMm: number; rotationDeg: number } {
  const hull = convexHull(pts);
  const box = (deg0: number) => {
    const r = (-deg0 * Math.PI) / 180, co = Math.cos(r), si = Math.sin(r);
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const [x, y] of pts) {
      const u = x * co - y * si, v = x * si + y * co;
      x0 = Math.min(x0, u); x1 = Math.max(x1, u); y0 = Math.min(y0, v); y1 = Math.max(y1, v);
    }
    return { deg0, w: x1 - x0, h: y1 - y0, mid: rotate([(x0 + x1) / 2, (y0 + y1) / 2], deg0) };
  };
  let best = box(0);
  if (hull.length >= 3) {
    for (let i = 0; i < hull.length; i++) {
      const e = sub(hull[(i + 1) % hull.length], hull[i]);
      if (len(e) < 1e-9) continue;
      let a = (Math.atan2(e[1], e[0]) * 180) / Math.PI;
      a = ((a % 90) + 90) % 90;
      if (a > 45) a -= 90;
      const b = box(a);
      if (b.w * b.h < best.w * best.h - 1e-6) best = b;
    }
  }
  if (Math.abs(best.deg0) < SQUARE_DEG) best = box(0);
  return { center: best.mid, widthMm: best.w, depthMm: best.h, rotationDeg: Math.round(best.deg0 * 100) / 100 };
}

/** Andrew's monotone chain. */
function convexHull(points: Point[]): Point[] {
  const p = [...points].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  if (p.length < 3) return p;
  const half = (list: Point[]) => {
    const h: Point[] = [];
    for (const q of list) {
      while (h.length >= 2 && cross(sub(h[h.length - 1], h[h.length - 2]), sub(q, h[h.length - 2])) <= 0) h.pop();
      h.push(q);
    }
    h.pop();
    return h;
  };
  return [...half(p), ...half([...p].reverse())];
}

/**
 * Columns from shapes on a column layer: each block inserted there (a column symbol), each closed
 * outline and each circle of a column's size becomes a column the size of its outline, turned as
 * it's drawn (the smallest rectangle round it).
 */
export function columnsFrom(prims: DxfPrim[], toPlan: (p: Point) => Point, mmPerUnit: number): { position: Point; widthMm: number; depthMm: number; rotationDeg?: number }[] {
  const groups = new Map<string, Point[]>();
  let k = 0;
  for (const p of prims) {
    let pts: Point[];
    if (p.kind === 'circle') {
      const c = toPlan(p.center), r = p.radius * mmPerUnit;
      pts = [[c[0] - r, c[1] - r], [c[0] + r, c[1] + r]];
    } else if (p.kind === 'path') {
      if (p.group === undefined && !p.closed) continue;
      pts = p.points.map(toPlan);
    } else continue;
    const key = p.group !== undefined ? `g${p.group}` : `p${k++}`;
    groups.set(key, [...(groups.get(key) ?? []), ...pts]);
  }
  const out: { position: Point; widthMm: number; depthMm: number; rotationDeg?: number }[] = [];
  for (const pts of groups.values()) {
    const r = minRect(pts);
    if (Math.max(r.widthMm, r.depthMm) > COLUMN_MAX_MM || Math.min(r.widthMm, r.depthMm) < COLUMN_MIN_MM) continue;
    const c = tidyP(r.center);
    // The same column drawn twice (an outline and a hatch boundary, say) counts once.
    if (out.some((o) => dist(o.position, c) < 50)) continue;
    out.push({ position: c, widthMm: tidy(r.widthMm), depthMm: tidy(r.depthMm), ...(r.rotationDeg ? { rotationDeg: r.rotationDeg } : {}) });
  }
  return out;
}

// --- placing and scaling -------------------------------------------------------

const extentCache = new WeakMap<CadPath[], { min: Point; max: Point }>();

/** The drawing's extent in its own units, from its origin. */
export function cadExtent(u: CadUnderlay): { min: Point; max: Point } {
  const hit = extentCache.get(u.paths);
  if (hit && !u.circles?.length && !u.texts?.length) return hit;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  const take = (x: number, y: number, rr = 0) => {
    x0 = Math.min(x0, x - rr); y0 = Math.min(y0, y - rr); x1 = Math.max(x1, x + rr); y1 = Math.max(y1, y + rr);
  };
  for (const p of u.paths) for (let i = 0; i + 1 < p.points.length; i += 2) take(p.points[i], p.points[i + 1]);
  for (const c of u.circles ?? []) take(c.center[0], c.center[1], c.radius);
  for (const t of u.texts ?? []) take(t.at[0], t.at[1]);
  const e = x0 === Infinity ? { min: [0, 0] as Point, max: [0, 0] as Point } : { min: [x0, y0] as Point, max: [x1, y1] as Point };
  extentCache.set(u.paths, e);
  return e;
}

/** A point of the drawing (in its units, from its origin) on the plan. */
export const cadToPlan = (u: CadUnderlay, p: Point): Point => add(u.position, rotate(scale(p, u.mmPerUnit), u.rotationDeg));

/** The drawing's bounding box on the plan, anticlockwise from its bottom left. */
export function cadCorners(u: CadUnderlay): Point[] {
  const e = cadExtent(u);
  return rectCorners(u.position, u.rotationDeg, e.min[0] * u.mmPerUnit, e.min[1] * u.mmPerUnit, e.max[0] * u.mmPerUnit, e.max[1] * u.mmPerUnit);
}

/** Scale a drawing so plan points a and b end up realMm apart, keeping a where it is. */
export function scaleCad(u: CadUnderlay, a: Point, b: Point, realMm: number): Pick<CadUnderlay, 'mmPerUnit' | 'position'> | null {
  const now = dist(a, b);
  if (now < 1e-6 || !(realMm > 0)) return null;
  const k = realMm / now;
  return { mmPerUnit: u.mmPerUnit * k, position: add(a, scale(sub(u.position, a), k)) };
}

/** Turn a drawing by degrees about a plan point (its middle by default). */
export function turnCad(u: CadUnderlay, degrees: number, about?: Point): Pick<CadUnderlay, 'rotationDeg' | 'position'> {
  const e = cadExtent(u);
  const c = about ?? cadToPlan(u, [(e.min[0] + e.max[0]) / 2, (e.min[1] + e.max[1]) / 2]);
  const rr = ((((u.rotationDeg + degrees) % 360) + 540) % 360) - 180;
  return { rotationDeg: Math.round(rr * 1000) / 1000, position: add(c, rotate(sub(u.position, c), degrees)) };
}

/** The turn that lines the line from a to b up with the nearest plan axis, keeping a still. */
export function straightenCad(u: CadUnderlay, a: Point, b: Point): Pick<CadUnderlay, 'rotationDeg' | 'position'> | null {
  if (dist(a, b) < 1e-6) return null;
  const angle = deg(Math.atan2(b[1] - a[1], b[0] - a[0]));
  return turnCad(u, Math.round(angle / 90) * 90 - angle, a);
}

/** Most line pieces offered for snapping from one drawing, so a huge drawing doesn't slow the pointer. */
export const MAX_CAD_SNAP_SEGMENTS = 250000;

/** The drawing's line pieces on the plan, for snapping, on layers that are showing. */
export function cadSegments(u: CadUnderlay): [Point, Point][] {
  const out: [Point, Point][] = [];
  if (u.hidden) return out;
  for (const p of u.paths) {
    if (u.layers[p.layer]?.hidden) continue;
    const pts = p.points;
    const n = pts.length / 2;
    for (let i = 0; i + 1 < n + (p.closed ? 1 : 0) && out.length < MAX_CAD_SNAP_SEGMENTS; i++) {
      const j = (i + 1) % n;
      out.push([cadToPlan(u, [pts[i * 2], pts[i * 2 + 1]]), cadToPlan(u, [pts[j * 2], pts[j * 2 + 1]])]);
    }
  }
  return out;
}

/** Ends of the drawing's lines and the middles of its circles, for snapping. */
export function cadSnapPoints(u: CadUnderlay): Point[] {
  const out: Point[] = [];
  if (u.hidden) return out;
  for (const p of u.paths) {
    if (u.layers[p.layer]?.hidden || out.length > MAX_CAD_SNAP_SEGMENTS) continue;
    const pts = p.points;
    out.push(cadToPlan(u, [pts[0], pts[1]]));
    if (!p.closed) out.push(cadToPlan(u, [pts[pts.length - 2], pts[pts.length - 1]]));
    else for (let i = 2; i + 1 < pts.length; i += 2) out.push(cadToPlan(u, [pts[i], pts[i + 1]]));
    // Corners of open polylines too, where they turn.
    if (!p.closed && pts.length > 4) {
      for (let i = 2; i + 3 < pts.length; i += 2) {
        const a: Point = [pts[i] - pts[i - 2], pts[i + 1] - pts[i - 1]], b: Point = [pts[i + 2] - pts[i], pts[i + 3] - pts[i + 1]];
        if (len(a) && len(b) && Math.abs(cross(norm(a), norm(b))) > 0.5) out.push(cadToPlan(u, [pts[i], pts[i + 1]]));
      }
    }
  }
  for (const c of u.circles ?? []) if (!u.layers[c.layer]?.hidden) out.push(cadToPlan(u, c.center));
  return out;
}
