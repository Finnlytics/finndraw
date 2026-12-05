/**
 * A small reader for DXF, the text format CAD tools exchange drawings in. It reads what a building
 * plan needs and nothing else: the header's units, the layer table, blocks, and the entities LINE,
 * LWPOLYLINE, POLYLINE, CIRCLE, ARC, ELLIPSE, SPLINE, TEXT, MTEXT, ATTRIB, LEADER, INSERT (blocks,
 * nested, with arrays) and DIMENSION (drawn from its block, and read to check the scale). Curves
 * come out as polylines. Anything else is counted as skipped, so the import can say what it left
 * out. Binary DXF and DWG aren't read.
 *
 * It's written for FinnDraw rather than taken from a library: the entities needed are few, the
 * output is FinnDraw's own, and the npm DXF parsers are either unmaintained or bring rendering
 * code FinnDraw doesn't want. Plain TypeScript, no DOM, so the editor and the MCP server share it.
 */
import type { Point } from './types';

export interface DxfLayer {
  name: string;
  /** AutoCAD colour index, when the layer table gives one. */
  colour?: number;
  /** Switched off (a negative colour) or frozen in the drawing. */
  off: boolean;
  frozen: boolean;
}

/** One thing to draw, in the drawing's own units and coordinates. */
export type DxfPrim =
  | { kind: 'path'; layer: string; points: Point[]; closed: boolean; entity: string; group?: number }
  | { kind: 'circle'; layer: string; center: Point; radius: number; entity: string; group?: number }
  | { kind: 'text'; layer: string; at: Point; text: string; height: number; rotationDeg: number; align: 'start' | 'middle' | 'end'; entity: string; group?: number };

/** A linear or aligned dimension: the two points it measures, and what it says. */
export interface DxfDimension {
  layer: string;
  a: Point;
  b: Point;
  /** The distance between a and b the dimension measures, in drawing units (along its angle for a rotated one). */
  distance: number;
  /** The measurement CAD stored (group 42), in drawing units times any dimension scale. */
  measured?: number;
  /** The text shown, when it overrides the measurement. */
  text?: string;
}

export interface DxfDrawing {
  /** $ACADVER, such as AC1015 for AutoCAD 2000. */
  version?: string;
  /** $INSUNITS: 0 unitless, 1 inches, 2 feet, 4 millimetres, 5 centimetres, 6 metres and so on. */
  insUnits?: number;
  /** $MEASUREMENT: 0 imperial, 1 metric. */
  measurement?: number;
  layers: DxfLayer[];
  prims: DxfPrim[];
  dimensions: DxfDimension[];
  /** Entities read, by type (model space only, before blocks are expanded). */
  counts: Record<string, number>;
  /** Entities left out, by type. */
  skipped: Record<string, number>;
  bounds: { min: Point; max: Point } | null;
}

/** Millimetres per drawing unit for each $INSUNITS code FinnDraw reads. */
export const DXF_UNITS: Record<number, { name: string; mm: number }> = {
  1: { name: 'inches', mm: 25.4 },
  2: { name: 'feet', mm: 304.8 },
  4: { name: 'millimetres', mm: 1 },
  5: { name: 'centimetres', mm: 10 },
  6: { name: 'metres', mm: 1000 },
  10: { name: 'yards', mm: 914.4 },
  14: { name: 'decimetres', mm: 100 },
  21: { name: 'US survey feet', mm: 304.8006096 },
};

type Pair = [number, string];
interface Raw { type: string; pairs: Pair[]; children: Raw[] }

/** Split the file into group code and value pairs. */
function pairs(text: string): Pair[] {
  const lines = text.split(/\r\n|\r|\n/);
  const out: Pair[] = [];
  for (let i = 0; i + 1 < lines.length; i += 2) {
    const code = Number.parseInt(lines[i].trim(), 10);
    if (Number.isNaN(code)) throw new Error(`This isn't a DXF file FinnDraw can read: line ${i + 1} should be a group code`);
    out.push([code, lines[i + 1]]);
  }
  return out;
}

const num = (v: string | undefined, d = 0) => {
  const n = v === undefined ? Number.NaN : Number.parseFloat(v);
  return Number.isFinite(n) ? n : d;
};

/** The first value of a group code in an entity. */
const get = (r: Raw, code: number) => r.pairs.find((p) => p[0] === code)?.[1];
const getNum = (r: Raw, code: number, d = 0) => num(get(r, code), d);

/** Read entities from pairs[i] (a code 0) until a code 0 whose value is in `stop`. */
function readEntities(ps: Pair[], i: number, stop: string[]): { list: Raw[]; next: number } {
  const flat: Raw[] = [];
  while (i < ps.length) {
    const [code, value] = ps[i];
    if (code !== 0) { i++; continue; }
    const type = value.trim();
    if (stop.includes(type)) break;
    const raw: Raw = { type, pairs: [], children: [] };
    i++;
    while (i < ps.length && ps[i][0] !== 0) raw.pairs.push(ps[i++]);
    flat.push(raw);
  }
  // POLYLINE takes the VERTEX entities after it, and INSERT its ATTRIBs, up to SEQEND.
  const list: Raw[] = [];
  for (let k = 0; k < flat.length; k++) {
    const r = flat[k];
    if (r.type === 'SEQEND' || r.type === 'VERTEX') continue;
    if (r.type === 'POLYLINE' || (r.type === 'INSERT' && getNum(r, 66) === 1)) {
      while (k + 1 < flat.length && (flat[k + 1].type === 'VERTEX' || flat[k + 1].type === 'ATTRIB')) r.children.push(flat[++k]);
    }
    list.push(r);
  }
  return { list, next: i };
}

// --- transforms ---------------------------------------------------------------

/** An affine transform: x' = a·x + c·y + e, y' = b·x + d·y + f. */
type M = [number, number, number, number, number, number];
const I: M = [1, 0, 0, 1, 0, 0];
const mul = (m: M, n: M): M => [
  m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1],
  m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3],
  m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5],
];
const apply = (m: M, p: Point): Point => [m[0] * p[0] + m[2] * p[1] + m[4], m[1] * p[0] + m[3] * p[1] + m[5]];
const translate = (x: number, y: number): M => [1, 0, 0, 1, x, y];
const rotation = (deg: number): M => {
  const r = (deg * Math.PI) / 180, c = Math.cos(r), s = Math.sin(r);
  return [c, s, -s, c, 0, 0];
};
const scaling = (sx: number, sy: number): M => [sx, 0, 0, sy, 0, 0];
const det = (m: M) => m[0] * m[3] - m[1] * m[2];
/** How much the transform turns the x axis, in degrees. */
const angleOf = (m: M) => (Math.atan2(m[1], m[0]) * 180) / Math.PI;

/**
 * Entities in an object coordinate system with the extrusion pointing down (210-230 with z < 0)
 * are mirrored in x; that's how most CAD tools write a mirrored arc or block.
 */
const ocs = (r: Raw): M => (getNum(r, 230, 1) < 0 ? scaling(-1, 1) : I);

// --- curves ------------------------------------------------------------------------

/** Points along an arc from a0 to a1 (radians, anticlockwise), about one every 7.5 degrees. */
function arcPoints(c: Point, r: number, a0: number, a1: number): Point[] {
  let sweep = a1 - a0;
  while (sweep <= 0) sweep += Math.PI * 2;
  const n = Math.max(2, Math.ceil(sweep / (Math.PI / 24)));
  return Array.from({ length: n + 1 }, (_, k) => {
    const a = a0 + (sweep * k) / n;
    return [c[0] + r * Math.cos(a), c[1] + r * Math.sin(a)] as Point;
  });
}

/** Points along a polyline segment with a bulge (tan of a quarter of the arc's angle), not including p1. */
function bulgePoints(p0: Point, p1: Point, bulge: number): Point[] {
  if (Math.abs(bulge) < 1e-9) return [];
  const theta = 4 * Math.atan(bulge);
  const chord = Math.hypot(p1[0] - p0[0], p1[1] - p0[1]);
  if (chord < 1e-12) return [];
  const r = chord / (2 * Math.sin(Math.abs(theta) / 2));
  const mid: Point = [(p0[0] + p1[0]) / 2, (p0[1] + p1[1]) / 2];
  // The centre is off the chord's middle, to the left for a positive (anticlockwise) bulge.
  const h = Math.sqrt(Math.max(0, r * r - (chord / 2) ** 2)) * (Math.abs(theta) > Math.PI ? -1 : 1);
  const n: Point = [-(p1[1] - p0[1]) / chord, (p1[0] - p0[0]) / chord];
  const s = Math.sign(bulge);
  const c: Point = [mid[0] + n[0] * h * s, mid[1] + n[1] * h * s];
  const a0 = Math.atan2(p0[1] - c[1], p0[0] - c[0]);
  const steps = Math.max(2, Math.ceil(Math.abs(theta) / (Math.PI / 24)));
  const out: Point[] = [];
  for (let k = 1; k < steps; k++) {
    const a = a0 + (theta * k) / steps;
    out.push([c[0] + r * Math.cos(a), c[1] + r * Math.sin(a)]);
  }
  return out;
}

/** A B-spline (or NURBS, with weights) by de Boor's algorithm, sampled evenly over its knots. */
export function splinePoints(control: Point[], knots: number[], degree: number, weights?: number[]): Point[] {
  const n = control.length;
  if (n < 2) return control;
  const p = Math.min(degree, n - 1);
  const k = knots.length === n + p + 1 ? knots : [...Array(p + 1).fill(0), ...Array.from({ length: n - p - 1 }, (_, i) => i + 1), ...Array(p + 1).fill(n - p)];
  const w = weights && weights.length === n ? weights : control.map(() => 1);
  const t0 = k[p], t1 = k[n];
  const samples = Math.min(400, Math.max(8, n * 8));
  const out: Point[] = [];
  for (let s = 0; s <= samples; s++) {
    const t = Math.min(t0 + ((t1 - t0) * s) / samples, t1 - 1e-12 * Math.max(1, Math.abs(t1)));
    let span = p;
    while (span < n - 1 && t >= k[span + 1]) span++;
    const d = Array.from({ length: p + 1 }, (_, j) => {
      const c = control[span - p + j], wj = w[span - p + j];
      return [c[0] * wj, c[1] * wj, wj];
    });
    for (let r = 1; r <= p; r++) {
      for (let j = p; j >= r; j--) {
        const i = span - p + j;
        const den = k[i + p - r + 1] - k[i];
        const a = den === 0 ? 0 : (t - k[i]) / den;
        d[j] = [(1 - a) * d[j - 1][0] + a * d[j][0], (1 - a) * d[j - 1][1] + a * d[j][1], (1 - a) * d[j - 1][2] + a * d[j][2]];
      }
    }
    out.push([d[p][0] / d[p][2], d[p][1] / d[p][2]]);
  }
  return out;
}

// --- text --------------------------------------------------------------------------

/** Plain text from DXF text: %%c, %%d and %%p symbols, \U+ escapes, and MTEXT formatting removed. */
export function dxfText(raw: string, mtext = false): string {
  let s = raw.replace(/\\U\+([0-9a-fA-F]{4})/g, (_, h) => String.fromCharCode(Number.parseInt(h, 16)));
  s = s.replace(/%%[cC]/g, 'Ø').replace(/%%[dD]/g, '°').replace(/%%[pP]/g, '±').replace(/%%[uUoOkK]/g, '').replace(/%%%/g, '%');
  if (mtext) {
    s = s.replace(/\\[Pp]/g, '\n').replace(/\\~/g, ' ')
      .replace(/\\S([^;]*?)[#^/]([^;]*);/g, '$1/$2')
      .replace(/\\[ACcFfHhQqTtWw][^;]*;/g, '').replace(/\\[LlOoKk]/g, '')
      .replace(/\\([\\{}])/g, '$1').replace(/(^|[^\\]){/g, '$1').replace(/(^|[^\\])}/g, '$1');
  }
  return s.trim();
}

// --- reading --------------------------------------------------------------------

interface Block { name: string; base: Point; layer: string; entities: Raw[] }

const MAX_DEPTH = 8;

export function readDxf(text: string): DxfDrawing {
  if (text.startsWith('AutoCAD Binary DXF')) throw new Error('This is a binary DXF file. Save it from your CAD tool as an ASCII (text) DXF and try again.');
  if (/^AC10\d\d/.test(text)) throw new Error('This looks like a DWG file. DWG is closed, so FinnDraw can\'t read it: export a DXF from your CAD tool instead.');
  const ps = pairs(text);
  const out: DxfDrawing = { layers: [], prims: [], dimensions: [], counts: {}, skipped: {}, bounds: null };
  const blocks = new Map<string, Block>();
  let entities: Raw[] = [];
  let sawSection = false;

  let i = 0;
  while (i < ps.length) {
    const [code, value] = ps[i];
    if (code === 0 && value.trim() === 'SECTION') {
      sawSection = true;
      const name = ps[i + 1]?.[1].trim();
      i += 2;
      if (name === 'HEADER') {
        let v = '';
        while (i < ps.length && !(ps[i][0] === 0 && ps[i][1].trim() === 'ENDSEC')) {
          const [c, val] = ps[i];
          if (c === 9) v = val.trim();
          else if (v === '$INSUNITS' && c === 70) out.insUnits = num(val);
          else if (v === '$MEASUREMENT' && c === 70) out.measurement = num(val);
          else if (v === '$ACADVER' && c === 1) out.version = val.trim();
          i++;
        }
      } else if (name === 'TABLES') {
        const { list, next } = readEntities(ps, i, ['ENDSEC']);
        for (const r of list) {
          if (r.type !== 'LAYER') continue;
          const colour = get(r, 62);
          const flags = getNum(r, 70);
          out.layers.push({ name: (get(r, 2) ?? '0').trim(), colour: colour === undefined ? undefined : Math.abs(num(colour)), off: num(colour) < 0, frozen: (flags & 1) === 1 });
        }
        i = next;
      } else if (name === 'BLOCKS') {
        while (i < ps.length && !(ps[i][0] === 0 && ps[i][1].trim() === 'ENDSEC')) {
          if (ps[i][0] === 0 && ps[i][1].trim() === 'BLOCK') {
            const head: Raw = { type: 'BLOCK', pairs: [], children: [] };
            i++;
            while (i < ps.length && ps[i][0] !== 0) head.pairs.push(ps[i++]);
            const { list, next } = readEntities(ps, i, ['ENDBLK']);
            i = next + 1;
            while (i < ps.length && ps[i][0] !== 0) i++;
            const bname = (get(head, 2) ?? get(head, 3) ?? '').trim();
            blocks.set(bname, { name: bname, base: [getNum(head, 10), getNum(head, 20)], layer: (get(head, 8) ?? '0').trim(), entities: list });
          } else i++;
        }
      } else if (name === 'ENTITIES') {
        const { list, next } = readEntities(ps, i, ['ENDSEC']);
        entities = list;
        i = next;
      } else {
        while (i < ps.length && !(ps[i][0] === 0 && ps[i][1].trim() === 'ENDSEC')) i++;
      }
      continue;
    }
    i++;
  }
  if (!sawSection) throw new Error('This isn\'t a DXF file: there are no sections in it');

  let group = 0;
  const known = new Set(out.layers.map((l) => l.name));
  const prim = (p: DxfPrim) => {
    if (!known.has(p.layer)) {
      known.add(p.layer);
      out.layers.push({ name: p.layer, off: false, frozen: false });
    }
    out.prims.push(p);
  };

  const emit = (r: Raw, m: M, inherited: string | null, depth: number, grp: number | undefined) => {
    let layer = (get(r, 8) ?? '0').trim();
    if (layer === '0' && inherited) layer = inherited;
    const g = grp;
    const pathOf = (pts: Point[], closed: boolean) => {
      if (pts.length >= 2) prim({ kind: 'path', layer, points: pts.map((p) => apply(m, p)), closed, entity: r.type, group: g });
    };
    switch (r.type) {
      case 'LINE':
        pathOf([[getNum(r, 10), getNum(r, 20)], [getNum(r, 11), getNum(r, 21)]], false);
        return true;
      case 'LWPOLYLINE': {
        const mo = mul(m, ocs(r));
        const verts: { p: Point; bulge: number }[] = [];
        for (const [c, v] of r.pairs) {
          if (c === 10) verts.push({ p: [num(v), 0], bulge: 0 });
          else if (c === 20 && verts.length) verts[verts.length - 1].p[1] = num(v);
          else if (c === 42 && verts.length) verts[verts.length - 1].bulge = num(v);
        }
        const closed = (getNum(r, 70) & 1) === 1;
        const pts = polyWithBulges(verts, closed);
        if (pts.length >= 2) prim({ kind: 'path', layer, points: pts.map((p) => apply(mo, p)), closed, entity: r.type, group: g });
        return true;
      }
      case 'POLYLINE': {
        const flags = getNum(r, 70);
        if (flags & (16 | 64)) return false; // meshes
        const mo = flags & 8 ? m : mul(m, ocs(r));
        const verts = r.children
          .filter((v) => v.type === 'VERTEX' && !(getNum(v, 70) & (16 | 128)))
          .map((v) => ({ p: [getNum(v, 10), getNum(v, 20)] as Point, bulge: getNum(v, 42) }));
        const closed = (flags & 1) === 1;
        const pts = polyWithBulges(verts, closed);
        if (pts.length >= 2) prim({ kind: 'path', layer, points: pts.map((p) => apply(mo, p)), closed, entity: r.type, group: g });
        return true;
      }
      case 'LEADER': {
        const pts: Point[] = [];
        for (const [c, v] of r.pairs) {
          if (c === 10) pts.push([num(v), 0]);
          else if (c === 20 && pts.length) pts[pts.length - 1][1] = num(v);
        }
        pathOf(pts, false);
        return true;
      }
      case 'CIRCLE':
      case 'ARC': {
        const mo = mul(m, ocs(r));
        const c: Point = [getNum(r, 10), getNum(r, 20)];
        const rad = getNum(r, 40);
        if (!(rad > 0)) return false;
        const sx = Math.hypot(mo[0], mo[1]), sy = Math.hypot(mo[2], mo[3]);
        if (r.type === 'CIRCLE' && Math.abs(sx - sy) < 1e-9 * Math.max(sx, 1)) {
          prim({ kind: 'circle', layer, center: apply(mo, c), radius: rad * sx, entity: r.type, group: g });
          return true;
        }
        const a0 = r.type === 'ARC' ? (getNum(r, 50) * Math.PI) / 180 : 0;
        const a1 = r.type === 'ARC' ? (getNum(r, 51) * Math.PI) / 180 : Math.PI * 2;
        const pts = arcPoints(c, rad, a0, a1 - (r.type === 'CIRCLE' ? 1e-9 : 0));
        prim({ kind: 'path', layer, points: pts.map((p) => apply(mo, p)), closed: r.type === 'CIRCLE', entity: r.type, group: g });
        return true;
      }
      case 'ELLIPSE': {
        const c: Point = [getNum(r, 10), getNum(r, 20)];
        const major: Point = [getNum(r, 11), getNum(r, 21)];
        const ratio = getNum(r, 40, 1);
        const t0 = getNum(r, 41, 0);
        let t1 = getNum(r, 42, Math.PI * 2);
        while (t1 <= t0) t1 += Math.PI * 2;
        // The minor axis is the extrusion crossed with the major: turned the other way when the
        // ellipse is seen from below (extrusion z of -1, as in a mirrored block).
        const side = getNum(r, 230, 1) < 0 ? -1 : 1;
        const minor: Point = [-major[1] * ratio * side, major[0] * ratio * side];
        const n = Math.max(8, Math.ceil((t1 - t0) / (Math.PI / 24)));
        const pts = Array.from({ length: n + 1 }, (_, k) => {
          const t = t0 + ((t1 - t0) * k) / n;
          return [c[0] + major[0] * Math.cos(t) + minor[0] * Math.sin(t), c[1] + major[1] * Math.cos(t) + minor[1] * Math.sin(t)] as Point;
        });
        pathOf(pts, Math.abs(t1 - t0 - Math.PI * 2) < 1e-6);
        return true;
      }
      case 'SPLINE': {
        const ctrl: Point[] = [], fit: Point[] = [], knots: number[] = [], weights: number[] = [];
        for (const [c, v] of r.pairs) {
          if (c === 10) ctrl.push([num(v), 0]);
          else if (c === 20 && ctrl.length) ctrl[ctrl.length - 1][1] = num(v);
          else if (c === 11) fit.push([num(v), 0]);
          else if (c === 21 && fit.length) fit[fit.length - 1][1] = num(v);
          else if (c === 40) knots.push(num(v));
          else if (c === 41) weights.push(num(v));
        }
        const closed = (getNum(r, 70) & 1) === 1;
        const pts = ctrl.length >= 2 ? splinePoints(ctrl, knots, getNum(r, 71, 3), weights.length ? weights : undefined) : fit;
        pathOf(pts, closed);
        return true;
      }
      case 'TEXT':
      case 'ATTRIB':
      case 'MTEXT': {
        const mt = r.type === 'MTEXT';
        const value = mt ? [...r.pairs.filter((p) => p[0] === 3).map((p) => p[1]), get(r, 1) ?? ''].join('') : get(r, 1) ?? '';
        const t = dxfText(value, mt);
        if (!t) return false;
        if (r.type === 'ATTRIB' && getNum(r, 70) & 1) return false; // invisible attribute
        const h72 = getNum(r, 72), v73 = getNum(r, r.type === 'ATTRIB' ? 74 : 73);
        const useSecond = !mt && (h72 !== 0 || v73 !== 0) && get(r, 11) !== undefined;
        const mo = mt ? m : mul(m, ocs(r));
        const at: Point = useSecond ? [getNum(r, 11), getNum(r, 21)] : [getNum(r, 10), getNum(r, 20)];
        let rot = mt
          ? (get(r, 11) !== undefined ? (Math.atan2(getNum(r, 21), getNum(r, 11)) * 180) / Math.PI : (getNum(r, 50) * 180) / Math.PI)
          : getNum(r, 50);
        rot += angleOf(mo);
        const height = getNum(r, 40, 1) * Math.sqrt(Math.abs(det(mo)));
        const attach = getNum(r, 71, 1);
        const align = mt ? (['start', 'middle', 'end'] as const)[(attach - 1) % 3] ?? 'start' : h72 === 1 || h72 === 4 ? 'middle' : h72 === 2 ? 'end' : 'start';
        const lines = t.split('\n');
        const base = apply(mo, at);
        const down = rotation(rot);
        // MTEXT hangs from its insertion point when attached at the top; other lines go down from the first.
        const first = mt && attach <= 3 ? -height : 0;
        lines.forEach((line, k) => {
          if (!line.trim()) return;
          const off = apply(down, [0, first - k * height * 1.6]);
          prim({ kind: 'text', layer, at: [base[0] + off[0], base[1] + off[1]], text: line.trim(), height, rotationDeg: rot, align, entity: r.type, group: g });
        });
        return true;
      }
      case 'INSERT': {
        const block = blocks.get((get(r, 2) ?? '').trim());
        if (!block || depth >= MAX_DEPTH) return false;
        const cols = Math.max(1, getNum(r, 70, 1)), rows = Math.max(1, getNum(r, 71, 1));
        const dx = getNum(r, 44), dy = getNum(r, 45);
        const sx = getNum(r, 41, 1), sy = getNum(r, 42, 1), rot = getNum(r, 50);
        const at = mul(m, ocs(r));
        for (let ci = 0; ci < cols; ci++) {
          for (let ri = 0; ri < rows; ri++) {
            const local = mul(rotation(rot), translate(ci * dx, ri * dy));
            const t = mul(mul(mul(mul(at, translate(getNum(r, 10), getNum(r, 20))), local), scaling(sx, sy)), translate(-block.base[0], -block.base[1]));
            const gi = g ?? ++group;
            for (const e of block.entities) emit(e, t, layer, depth + 1, gi);
          }
        }
        for (const a of r.children) if (a.type === 'ATTRIB') emit(a, m, layer, depth + 1, g ?? group);
        return true;
      }
      case 'DIMENSION': {
        // Its picture is an anonymous block, already in place.
        const block = blocks.get((get(r, 2) ?? '').trim());
        if (block && depth < MAX_DEPTH) for (const e of block.entities) emit(e, m, layer, depth + 1, g);
        const kind = getNum(r, 70) & 7;
        if (kind === 0 || kind === 1) {
          const a = apply(m, [getNum(r, 13), getNum(r, 23)]), b = apply(m, [getNum(r, 14), getNum(r, 24)]);
          let distance = Math.hypot(b[0] - a[0], b[1] - a[1]);
          if (kind === 0) {
            const ang = ((getNum(r, 50) + angleOf(m)) * Math.PI) / 180;
            distance = Math.abs((b[0] - a[0]) * Math.cos(ang) + (b[1] - a[1]) * Math.sin(ang));
          }
          const text = get(r, 1)?.trim();
          if (distance > 0) out.dimensions.push({ layer, a, b, distance, measured: get(r, 42) !== undefined ? getNum(r, 42) : undefined, text: text && !text.includes('<>') ? dxfText(text, true) : undefined });
        }
        return true;
      }
      default:
        return false;
    }
  };

  for (const r of entities) {
    if (getNum(r, 67) === 1) continue; // paper space (AutoCAD writes the flag padded, "     1")
    out.counts[r.type] = (out.counts[r.type] ?? 0) + 1;
    if (!emit(r, I, null, 0, undefined)) out.skipped[r.type] = (out.skipped[r.type] ?? 0) + 1;
  }
  out.bounds = primBounds(out.prims);
  return out;
}

function polyWithBulges(verts: { p: Point; bulge: number }[], closed: boolean): Point[] {
  const pts: Point[] = [];
  for (let k = 0; k < verts.length; k++) {
    pts.push(verts[k].p);
    const nxt = verts[k + 1] ?? (closed ? verts[0] : undefined);
    if (nxt && verts[k].bulge) pts.push(...bulgePoints(verts[k].p, nxt.p, verts[k].bulge));
  }
  return pts;
}

export function primBounds(prims: DxfPrim[]): { min: Point; max: Point } | null {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  const take = (p: Point, r = 0) => {
    if (p[0] - r < x0) x0 = p[0] - r;
    if (p[1] - r < y0) y0 = p[1] - r;
    if (p[0] + r > x1) x1 = p[0] + r;
    if (p[1] + r > y1) y1 = p[1] + r;
  };
  for (const p of prims) {
    if (p.kind === 'path') for (const q of p.points) take(q);
    else if (p.kind === 'circle') take(p.center, p.radius);
    else take(p.at);
  }
  return x0 === Infinity ? null : { min: [x0, y0], max: [x1, y1] };
}
