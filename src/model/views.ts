/**
 * Views of the layout for a printed sheet besides the plan and a racking run's elevation: a section through the
 * building along a line, a building face or a wall seen square on (a dock face, with its doors, levellers, shelters
 * and restraints), and a detail of the plan at a larger scale. Coordinates of a section or face are millimetres across
 * it (x, from the left as you look at it) and up from the floor (z), as a run's elevation has them; their
 * dimensions use x and z for plan x and y, so the plan's dimension drawing draws them. No UI code.
 */
import { ELEVATION_DIM_OFFSET_MM, type ElevationPartKind } from './elevation';
import { dimensionGeometry } from './dimensions';
import { buildingEdge, doorPlace, findElement, ofType, wallEdge } from './geometry';
import { type Material, type Solid, bumperParts, sceneSolids } from './scene';
import type { Dimension, Door, Layout, Point, Sheet, SheetPanel } from './types';
import { add, bounds, dist, dot, norm, perp, rotate, scale, sub } from './vec2';

/** One rectangle of a section or face: from (x, z) at its bottom left, w across and h up. */
export interface ViewPart {
  /** What it is: a 3D material for a section, or a part of a face. */
  kind: Material | FacePartKind | ElevationPartKind;
  x: number;
  z: number;
  w: number;
  h: number;
  /** In a section, cut through by the section's plane (true, drawn heavier) or seen beyond it (false, drawn fainter). */
  cut?: boolean;
}

export type FacePartKind = 'opening' | 'restraint' | 'bumper';

/** A level drawn across a view as a hidden line with its name: the floor inside, seen through a dock face. */
export interface ViewLevel {
  z: number;
  x0: number;
  x1: number;
  label: string;
}

export interface DrawnView {
  /** What the parts cover: across from x0 to x1 and up from z0 to z1. */
  extent: { x0: number; x1: number; z0: number; z1: number };
  /** Far to near, so each covers what's behind it. */
  parts: ViewPart[];
  dimensions: Dimension[];
  /** Levels drawn as hidden lines across it. */
  levels?: ViewLevel[];
}

const dimension = (id: string, name: string, d: Pick<Dimension, 'dimensionType' | 'points' | 'offsetMm'>): Dimension => ({ id, type: 'dimension', name, ...d });

function extentOf(parts: ViewPart[]): DrawnView['extent'] {
  if (!parts.length) return { x0: 0, x1: 1000, z0: 0, z1: 1000 };
  return {
    x0: Math.min(...parts.map((p) => p.x)), x1: Math.max(...parts.map((p) => p.x + p.w)),
    z0: Math.min(0, ...parts.map((p) => p.z)), z1: Math.max(...parts.map((p) => p.z + p.h)),
  };
}

/** Values that differ by at least `gap`, smallest first. */
function distinct(values: number[], gap: number): number[] {
  const out: number[] = [];
  for (const v of [...values].sort((a, b) => a - b)) if (!out.length || v - out[out.length - 1] >= gap) out.push(v);
  return out;
}

// --- Sections ------------------------------------------------------------------

/** How far beyond the cut a section draws what it sees, by default. Walls are drawn however far off they are. */
export const SECTION_DEPTH_MM = 6000;

/** What a section leaves out: markings and areas on the floor, which have no height worth drawing. */
const FLAT = new Set<string>(['aisle', 'marking', 'parking', 'road', 'swept', 'area', 'logger', 'gate']);

/** A solid's outline on the plan, as a polygon, or a circle. */
function footprint(s: Solid): { poly: Point[] } | { center: Point; r: number } {
  if (s.kind === 'cylinder') return { center: s.center, r: s.radius };
  if (s.kind === 'slab') return { poly: s.polygon };
  const [hx, hy] = [s.size[0] / 2, s.size[1] / 2];
  const c: Point = [s.center[0], s.center[1]];
  return { poly: ([[-hx, -hy], [hx, -hy], [hx, hy], [-hx, hy]] as Point[]).map((p) => add(c, rotate(p, s.rotationDeg))) };
}

const zRange = (s: Solid): [number, number] => (s.kind === 'box' ? [s.center[2] - s.size[2] / 2, s.center[2] + s.size[2] / 2] : [s.z0, s.z1]);

/** Where a polygon crosses the line v = 0, as stretches of u inside it. */
function crossings(uv: Point[]): [number, number][] {
  const us: number[] = [];
  for (let i = 0; i < uv.length; i++) {
    const [u0, v0] = uv[i], [u1, v1] = uv[(i + 1) % uv.length];
    if ((v0 > 0) !== (v1 > 0)) us.push(u0 + ((u1 - u0) * (0 - v0)) / (v1 - v0));
  }
  us.sort((a, b) => a - b);
  const out: [number, number][] = [];
  for (let i = 0; i + 1 < us.length; i += 2) out.push([us[i], us[i + 1]]);
  return out;
}

/**
 * A section along the line from `from` to `to`, looking to its left (as the arrows on a section mark show): what the
 * plane cuts through, drawn as cut, and what's beyond it up to `depthMm` (walls however far), drawn as seen, the far
 * things first. With the cut walls' faces dimensioned along the bottom and the heights of what's cut (walls, racking,
 * decks) up the left.
 */
export function sectionView(layout: Layout, from: Point, to: Point, o: { depthMm?: number; solids?: Solid[] } = {}): DrawnView {
  const L = dist(from, to);
  const dir = norm(sub(to, from));
  const look = perp(dir);
  const depth = o.depthMm ?? SECTION_DEPTH_MM;
  const solids = o.solids ?? sceneSolids(layout, { loads: true });
  const found = new Map<string, ViewPart & { far: number }>();
  const put = (p: ViewPart, far: number) => {
    const x0 = Math.max(0, p.x), x1 = Math.min(L, p.x + p.w);
    if (x1 - x0 < 1 || p.h < 1) return;
    const part = { ...p, x: x0, w: x1 - x0, far };
    // The same rectangle seen again further back (the next pallet along a lane) is drawn once, nearest.
    const key = `${part.kind}|${part.cut ? 1 : 0}|${Math.round(part.x)}|${Math.round(part.z)}|${Math.round(part.w)}|${Math.round(part.h)}`;
    const had = found.get(key);
    if (!had || had.far > far) found.set(key, part);
  };
  for (const s of solids) {
    if (FLAT.has(s.material) || s.material.startsWith('zone_')) continue;
    const [z0, z1] = zRange(s);
    const f = footprint(s);
    if ('r' in f) {
      const u = dot(sub(f.center, from), dir), v = dot(sub(f.center, from), look);
      if (v + f.r < 0) continue;
      if (Math.abs(v) <= f.r) {
        const half = Math.sqrt(f.r * f.r - v * v);
        put({ kind: s.material, x: u - half, z: z0, w: 2 * half, h: z1 - z0, cut: true }, 0);
      } else if (v - f.r <= depth) put({ kind: s.material, x: u - f.r, z: z0, w: 2 * f.r, h: z1 - z0, cut: false }, v - f.r);
      continue;
    }
    const uv = f.poly.map((p): Point => [dot(sub(p, from), dir), dot(sub(p, from), look)]);
    const vMin = Math.min(...uv.map((q) => q[1])), vMax = Math.max(...uv.map((q) => q[1]));
    if (vMax < 0) continue;
    if (vMin <= 0) {
      for (const [a, b] of crossings(uv)) put({ kind: s.material, x: a, z: z0, w: b - a, h: z1 - z0, cut: true }, 0);
    } else if (vMin <= depth || s.material === 'wall') {
      const uMin = Math.min(...uv.map((q) => q[0])), uMax = Math.max(...uv.map((q) => q[0]));
      put({ kind: s.material, x: uMin, z: z0, w: uMax - uMin, h: z1 - z0, cut: false }, vMin);
    }
  }
  const all = [...found.values()].sort((a, b) => (a.cut ? 1 : 0) - (b.cut ? 1 : 0) || b.far - a.far);
  const parts: ViewPart[] = all.map(({ far: _f, ...p }) => p);
  const extent = extentOf(parts);

  const dims: Dimension[] = [];
  const cut = parts.filter((p) => p.cut);
  // Along the bottom: the faces of each wall cut, so the building's width and its walls read off.
  const walls = cut.filter((p) => p.kind === 'wall');
  const xs = distinct(walls.flatMap((p) => [p.x, p.x + p.w]), 1);
  if (xs.length >= 2) {
    dims.push(dimension('sec_walls', 'Walls', { dimensionType: 'aligned', points: xs.map((x): Point => [x, 0]), offsetMm: -ELEVATION_DIM_OFFSET_MM }));
  } else if (cut.length) {
    const c = extentOf(cut);
    dims.push(dimension('sec_width', 'Width', { dimensionType: 'aligned', points: [[c.x0, 0], [c.x1, 0]], offsetMm: -ELEVATION_DIM_OFFSET_MM }));
  }
  // Up the left: the heights of what's cut that people ask about: the walls, the racking and any deck.
  const tops = distinct(cut.filter((p) => p.kind === 'wall' || p.kind === 'rack_upright' || p.kind === 'mezzanine' || p.kind === 'column').map((p) => p.z + p.h), 150)
    .filter((h) => h > 0).slice(-8);
  if (tops.length) {
    dims.push(dimension('sec_heights', 'Heights', { dimensionType: 'running', points: [[extent.x0, 0], ...tops.map((h): Point => [extent.x0, h])], offsetMm: ELEVATION_DIM_OFFSET_MM }));
  }
  return { extent, parts, dimensions: dims };
}

/** What a section's line spans: the buildings, or a 10 m square when there are none. */
function sectionBounds(layout: Layout) {
  const pts = layout.elements.flatMap((e) => (e.type === 'building' ? e.outline : []));
  return bounds(pts.length ? pts : [[0, 0], [10000, 10000]])!;
}

/** How far a section's line runs past the buildings at each end. */
const SECTION_OVERRUN_MM = 2000;

/** The line for a section across the plan at a point: east to west looking north or south, or north to south looking east or west. */
export function sectionAcross(layout: Layout, looking: 'north' | 'south' | 'east' | 'west', at: number): { from: Point; to: Point } {
  const b = sectionBounds(layout);
  const m = SECTION_OVERRUN_MM;
  switch (looking) {
    case 'north': return { from: [b.min[0] - m, at], to: [b.max[0] + m, at] };
    case 'south': return { from: [b.max[0] + m, at], to: [b.min[0] - m, at] };
    case 'east': return { from: [at, b.max[1] + m], to: [at, b.min[1] - m] };
    default: return { from: [at, b.min[1] - m], to: [at, b.max[1] + m] };
  }
}

/**
 * The line for a section at any angle: looking towards `lookingDeg` (degrees anticlockwise from east, so 90 looks
 * north, as the 3D view's direction is given), standing `offsetMm` from the buildings' middle the way it looks
 * (negative behind it), and running past the buildings at both ends. Its ends are whole millimetres, so a line at
 * 0, 90, 180 or -90 degrees is square to the plan and sectionFacing reads it.
 */
export function sectionAt(layout: Layout, lookingDeg: number, offsetMm: number): { from: Point; to: Point } {
  const b = sectionBounds(layout);
  const c: Point = [(b.min[0] + b.max[0]) / 2, (b.min[1] + b.max[1]) / 2];
  const r = (lookingDeg * Math.PI) / 180;
  const look: Point = [Math.cos(r), Math.sin(r)];
  // Looking to the line's left, so the line runs a quarter turn clockwise of the way it looks.
  const dir: Point = [look[1], -look[0]];
  const p0 = add(c, scale(look, offsetMm));
  const us = [b.min, [b.max[0], b.min[1]] as Point, b.max, [b.min[0], b.max[1]] as Point].map((q) => dot(sub(q, p0), dir));
  const whole = (p: Point): Point => [Math.round(p[0]), Math.round(p[1])];
  return {
    from: whole(add(p0, scale(dir, Math.min(...us) - SECTION_OVERRUN_MM))),
    to: whole(add(p0, scale(dir, Math.max(...us) + SECTION_OVERRUN_MM))),
  };
}

/**
 * The angle a section looks towards (degrees anticlockwise from east, -180 to 180, to a hundredth) and how far it
 * stands from the buildings' middle the way it looks: what sectionAt takes.
 */
export function sectionAngle(layout: Layout, from: Point, to: Point): { lookingDeg: number; offsetMm: number } {
  const b = sectionBounds(layout);
  const c: Point = [(b.min[0] + b.max[0]) / 2, (b.min[1] + b.max[1]) / 2];
  const look = perp(norm(sub(to, from)));
  const deg = Math.round((Math.atan2(look[1], look[0]) * 180) / Math.PI * 100) / 100;
  return { lookingDeg: deg === -180 ? 180 : deg, offsetMm: Math.round(dot(sub(from, c), look)) };
}

/** The offset for sectionAt that puts a section looking towards `lookingDeg` through a point. */
export function sectionOffsetThrough(layout: Layout, lookingDeg: number, through: Point): number {
  const b = sectionBounds(layout);
  const c: Point = [(b.min[0] + b.max[0]) / 2, (b.min[1] + b.max[1]) / 2];
  const r = (lookingDeg * Math.PI) / 180;
  return Math.round(dot(sub(through, c), [Math.cos(r), Math.sin(r)]));
}

/** How close, in degrees, a dragged cut has to come to a multiple of 45 to be put square on it. */
export const SECTION_DRAG_SNAP_DEG = 3;

/**
 * The section for a cut dragged across the plan from `from` to `to`: looking to the left of the way it was dragged,
 * as a section's line always does, through the drag's first point, and running past the buildings at both ends as
 * sectionAt makes it. The angle is taken to a whole degree, and put square on a multiple of 45 within
 * SECTION_DRAG_SNAP_DEG, so a drag that's nearly along the plan gives a square section. Null for a drag under 1 mm.
 */
export function sectionDragged(layout: Layout, from: Point, to: Point): { from: Point; to: Point } | null {
  if (dist(from, to) < 1) return null;
  const look = perp(norm(sub(to, from)));
  let deg = Math.round((Math.atan2(look[1], look[0]) * 180) / Math.PI);
  const square = Math.round(deg / 45) * 45;
  if (Math.abs(deg - square) <= SECTION_DRAG_SNAP_DEG) deg = square;
  if (deg <= -180) deg += 360;
  if (deg > 180) deg -= 360;
  return sectionAt(layout, deg, sectionOffsetThrough(layout, deg, from));
}

/** Which way a section looks, when its line runs square to the plan, and where it stands. */
export function sectionFacing(from: Point, to: Point): { looking: 'north' | 'south' | 'east' | 'west'; at: number } | null {
  const d = sub(to, from);
  if (Math.abs(d[1]) < 1) return { looking: d[0] > 0 ? 'north' : 'south', at: from[1] };
  if (Math.abs(d[0]) < 1) return { looking: d[1] < 0 ? 'east' : 'west', at: from[0] };
  return null;
}

// --- Faces and walls -----------------------------------------------------------

/** A building face or wall a face elevation can show. */
export interface FaceTarget {
  buildingId?: string;
  edge?: number;
  wallId?: string;
  /** For a wall: seen from its right (front, the side its doors' shelters stand out on) or its left (back). */
  face?: 'front' | 'back';
}

/** The faces worth an elevation: each building face with a door on it, and each wall with doors in it. */
export function faceTargets(layout: Layout): { target: FaceTarget; label: string; doors: number; docks: number }[] {
  const out: { target: FaceTarget; label: string; doors: number; docks: number }[] = [];
  const doors = ofType(layout, 'door');
  for (const b of ofType(layout, 'building')) {
    for (let i = 0; i < b.outline.length; i++) {
      const on = doors.filter((d) => d.buildingId === b.id && d.edge === i && !d.wallId);
      if (!on.length) continue;
      const docks = on.filter((d) => d.doorType === 'dock').length;
      out.push({ target: { buildingId: b.id, edge: i }, label: `${b.name ?? 'Building'}, face ${i + 1}`, doors: on.length, docks });
    }
  }
  for (const w of ofType(layout, 'wall')) {
    const on = doors.filter((d) => d.wallId === w.id);
    if (on.length) out.push({ target: { wallId: w.id }, label: w.name ?? 'Wall', doors: on.length, docks: on.filter((d) => d.doorType === 'dock').length });
  }
  return out;
}

/** What a face elevation is called on a sheet. */
export function faceTitle(layout: Layout, t: FaceTarget): string {
  if (t.wallId) return `${findElement(layout, t.wallId, 'wall')?.name ?? 'Wall'}, ${t.face === 'back' ? 'back' : 'front'} elevation`;
  const b = findElement(layout, t.buildingId, 'building');
  const docks = ofType(layout, 'door').some((d) => d.buildingId === t.buildingId && d.edge === t.edge && d.doorType === 'dock');
  return `${b?.name ?? 'Building'}, ${docks ? 'dock face' : 'face'} ${(t.edge ?? 0) + 1} elevation`;
}

/** How far a dock shelter's pads stand either side of the door's centre, as the 3D view draws them. */
const shelterHalf = (d: Door) => (d.dockShelter ? Math.max(d.dockShelter.widthMm / 2 - 150, d.widthMm / 2) : d.widthMm / 2 + 300);

/**
 * A building face or a wall seen square on from outside (a wall from its front or back): the wall with its door
 * openings, each door closed, the dock shelters and seals round them, the leveller's lip at the sill and any
 * restraint, and the bumpers either side of each dock door (DOCK_BUMPER, a planning size), with the floor inside drawn
 * as a hidden line at the dock height on a building's face. The doors' centres and the wall's length run along the
 * bottom, the width over the first door of each size, and the heights that matter up the left: the sills (the dock
 * height, the floor inside), the door heads, the shelters' tops and the wall. The yard is at 0, as in the 3D view.
 * Null when the face isn't there.
 */
export function faceElevation(layout: Layout, t: FaceTarget): DrawnView | null {
  let edge: { a: Point; b: Point; inward: Point } | null = null;
  let height = 0;
  let doors: Door[] = [];
  if (t.wallId) {
    const w = findElement(layout, t.wallId, 'wall');
    if (!w) return null;
    const e = wallEdge(w);
    edge = { a: w.start, b: w.end, inward: t.face === 'back' ? scale(e.inward, -1) : e.inward };
    height = w.heightMm;
    doors = ofType(layout, 'door').filter((d) => d.wallId === w.id);
  } else {
    const b = findElement(layout, t.buildingId, 'building');
    const e = b && t.edge !== undefined ? buildingEdge(b, t.edge) : null;
    if (!b || !e) return null;
    edge = { a: e.a, b: e.b, inward: e.inward };
    height = b.heightMm;
    doors = ofType(layout, 'door').filter((d) => d.buildingId === b.id && d.edge === t.edge && !d.wallId);
  }
  // Looking in (along inward), across runs to the right: inward turned a quarter clockwise.
  const right: Point = [edge.inward[1], -edge.inward[0]];
  const xa = dot(edge.a, right), xb = dot(edge.b, right);
  const x0 = Math.min(xa, xb);
  const L = Math.abs(xb - xa);
  const across = (p: Point) => dot(p, right) - x0;

  const parts: ViewPart[] = [{ kind: 'wall', x: 0, z: 0, w: L, h: height }];
  const placed = doors.map((d) => ({ d, place: doorPlace(layout, d) })).filter((x) => x.place)
    .map(({ d, place }) => ({ d, x: across(place!.center), sill: d.sillHeightMm ?? 0 }))
    .sort((p, q) => p.x - q.x);
  for (const { d, x, sill } of placed) {
    const half = d.widthMm / 2;
    if (d.shelter || d.dockShelter) {
      // The pads either side and the head across the top, as in 3D.
      const sh = shelterHalf(d);
      const top = sill + d.heightMm + 400;
      parts.push({ kind: 'shelter', x: x - sh - 150, z: sill - 200, w: 300, h: top - (sill - 200) });
      parts.push({ kind: 'shelter', x: x + sh - 150, z: sill - 200, w: 300, h: top - (sill - 200) });
      parts.push({ kind: 'shelter', x: x - sh - 150, z: sill + d.heightMm, w: 2 * sh + 300, h: 400 });
    }
    parts.push({ kind: 'opening', x: x - half, z: sill, w: d.widthMm, h: d.heightMm });
    const leaf = d.doorType === 'dock' ? 'door_dock' : d.doorType === 'personnel' || d.doorType === 'cold_room' ? 'door_personnel' : 'door_roller';
    parts.push({ kind: leaf, x: x - half + 30, z: sill, w: d.widthMm - 60, h: d.heightMm - 30 });
    if (d.leveller) parts.push({ kind: 'leveller', x: x - d.leveller.widthMm / 2, z: sill - 80, w: d.leveller.widthMm, h: 80 });
    for (const b of bumperParts(d)) parts.push({ kind: 'bumper', ...b, x: x + b.x });
    if (d.restraint) {
      // A hook under the leveller, or a restraint or chock at the wheel on the yard: drawn as a marker, not to size.
      parts.push(d.restraint.restraintType === 'rotating_hook'
        ? { kind: 'restraint', x: x - 150, z: Math.max(0, sill - 500), w: 300, h: 300 }
        : { kind: 'restraint', x: x - half + 200, z: 0, w: 500, h: 250 });
    }
  }

  const dims: Dimension[] = [];
  const off = ELEVATION_DIM_OFFSET_MM;
  if (placed.length) dims.push(dimension('face_doors', 'Door centres', { dimensionType: 'running', points: [[0, 0], ...placed.map((p): Point => [p.x, 0])], offsetMm: -off }));
  dims.push(dimension('face_length', 'Length', { dimensionType: 'aligned', points: [[0, 0], [L, 0]], offsetMm: -off * (placed.length ? 2 : 1) }));
  // A door's width over its head (above its shelter when it has one): the first door of each size, as a face of
  // twenty doors the same width needs it written once, and twenty figures side by side would run together.
  const sizes = new Set<string>();
  placed.forEach(({ d, x, sill }, i) => {
    const size = `${d.widthMm}|${d.heightMm}|${sill}`;
    if (sizes.has(size)) return;
    sizes.add(size);
    const over = d.shelter || d.dockShelter ? 400 + off * 0.6 : off * 0.6;
    dims.push(dimension(`face_door_${i}`, `${d.doorNumber ?? 'Door'} width`, { dimensionType: 'aligned', points: [[x - d.widthMm / 2, sill + d.heightMm], [x + d.widthMm / 2, sill + d.heightMm]], offsetMm: over }));
  });
  const heights = distinct([
    ...placed.filter((p) => p.sill > 0).map((p) => p.sill),
    ...placed.map((p) => p.sill + p.d.heightMm),
    ...placed.filter((p) => p.d.shelter || p.d.dockShelter).map((p) => p.sill + p.d.heightMm + 400),
    height,
  ], 100).filter((h) => h > 0);
  dims.push(dimension('face_heights', 'Heights', { dimensionType: 'running', points: [[0, 0], ...heights.map((h): Point => [0, h])], offsetMm: off }));
  const extent = extentOf(parts);
  // The floor inside a building's face is at its dock doors' sill: the one most of them share. A wall stands on the
  // floor inside, so it has none.
  const levels: ViewLevel[] = [];
  if (!t.wallId) {
    const sills = new Map<number, number>();
    for (const p of placed) if (p.d.doorType === 'dock' && p.sill > 0) sills.set(p.sill, (sills.get(p.sill) ?? 0) + 1);
    const floor = [...sills].sort((a, b) => b[1] - a[1] || b[0] - a[0])[0]?.[0];
    if (floor) levels.push({ z: floor, x0: 0, x1: L, label: 'Floor inside' });
  }
  return { extent, parts, dimensions: dims, ...(levels.length > 0 && { levels }) };
}

// --- Details --------------------------------------------------------------------

/** Scales a detail is drawn at, larger than a plan's. */
export const DETAIL_SCALES = [5, 10, 20, 25, 50, 100, 200];

/** How wide a detail's area on the plan is by default. */
export const DETAIL_WIDTH_MM = 8000;

/** How a detail is drawn: in a rectangle the shape of its view, or in a circle. A panel without a shape is a rectangle. */
export type DetailShape = NonNullable<SheetPanel['shape']>;

/** Where a detail sits on the plan, at what scale, and the area it shows: the whole view, and for a circle its radius. */
export interface DetailWindow {
  center: Point;
  scale: number;
  /** The plan area the view covers, in plan millimetres. */
  w: number;
  h: number;
  shape: DetailShape;
  /** For a circle: its radius on the plan, in millimetres. */
  r?: number;
}

/**
 * Where a detail sits on the plan and at what scale in a view `viewW` by `viewH` millimetres of paper: its own scale,
 * or the largest of DETAIL_SCALES at which its width fits, and the plan area it then shows. A rectangle's width is
 * the view's width; a circle's is its diameter, as wide as the view is wide or high, whichever is less.
 */
export function detailWindow(panel: Pick<SheetPanel, 'center' | 'widthMm' | 'scale' | 'shape'>, viewW: number, viewH: number): DetailWindow {
  const want = Math.max(100, panel.widthMm ?? DETAIL_WIDTH_MM);
  const shape: DetailShape = panel.shape === 'circle' ? 'circle' : 'rectangle';
  const across = shape === 'circle' ? Math.min(viewW, viewH) : viewW;
  const scale = panel.scale && panel.scale > 0 ? panel.scale : DETAIL_SCALES.find((s) => s * across >= want) ?? Math.ceil(want / across / 100) * 100;
  return { center: panel.center ?? [0, 0], scale, w: viewW * scale, h: viewH * scale, shape, ...(shape === 'circle' && { r: (across * scale) / 2 }) };
}

/**
 * What a drag on a detail's mark takes hold of: `move` anywhere inside it; `edge` a circle's edge, or a rectangle's
 * edge nearest where the drag starts; `side` a rectangle's left or right edge and `end` its top or bottom; `corner` a
 * rectangle's corner.
 */
export type DetailGrip = 'move' | 'edge' | 'side' | 'end' | 'corner';

/**
 * A detail dragged on the sheet's plan, from `from` to `to` in plan millimetres, in a view `viewW` by `viewH`
 * millimetres of paper. `move` moves its centre by the drag, to a whole millimetre, whatever its shape. The other grips
 * resize it about its centre: the edge taken follows the drag (wherever on the edge it was taken), and the detail
 * takes the standard scale whose size is nearest that, from 1:5 up, past 1:200 in hundreds as Fit does. A circle goes
 * by its diameter. A rectangle keeps its view's shape, so a side sets its width, an end its height (and so its width),
 * and a corner whichever of the two is larger, as drawing it corner to corner does. The scale is then left at Fit with
 * `widthMm` the width (or diameter) at that scale, so the dialog's fields read what's drawn.
 */
export function detailDragged(panel: SheetPanel, viewW: number, viewH: number, grip: DetailGrip, from: Point, to: Point): SheetPanel {
  const w = detailWindow(panel, viewW, viewH);
  if (grip === 'move') {
    const c = add(w.center, sub(to, from));
    return { ...panel, center: [Math.round(c[0]), Math.round(c[1])] };
  }
  if (w.shape === 'circle' && w.r !== undefined) {
    return atNearestScale(panel, Math.min(viewW, viewH), 2 * (dist(to, w.center) - (dist(from, w.center) - w.r)));
  }
  // How far from the centre the edge was taken, and where the drag takes it, across and up.
  const off = (p: Point, k: 0 | 1) => Math.abs(p[k] - w.center[k]);
  const side = grip === 'edge' ? (off(from, 0) / w.w >= off(from, 1) / w.h ? 'side' : 'end') : grip;
  const wide = 2 * (off(to, 0) - (off(from, 0) - w.w / 2));
  const high = (2 * (off(to, 1) - (off(from, 1) - w.h / 2)) * viewW) / viewH;
  return atNearestScale(panel, viewW, side === 'side' ? wide : side === 'end' ? high : Math.max(wide, high));
}

/**
 * A detail drawn on the sheet's plan by a drag from `from` to `to`, in plan millimetres, in a view `viewW` by `viewH`
 * millimetres of paper. A circle is drawn from its centre out: the drag's start is its centre and its end on the edge.
 * A rectangle is drawn corner to corner, centred between them and wide enough to take both the drag's width and its
 * height (the view's own shape sets the other side). Either takes the standard scale whose size is nearest the one
 * drawn, as resizing by the edge does, with the scale left at Fit. Under `clickMm` of plan it was a click, and the
 * detail only moves its centre there, keeping its size.
 */
export function detailDrawn(panel: SheetPanel, viewW: number, viewH: number, from: Point, to: Point, clickMm = 0): SheetPanel {
  const circle = panel.shape === 'circle';
  if (dist(from, to) <= clickMm) return { ...panel, center: [Math.round(to[0]), Math.round(to[1])] };
  const c = circle ? from : scale(add(from, to), 0.5);
  const placed: SheetPanel = { ...panel, center: [Math.round(c[0]), Math.round(c[1])] };
  if (circle) return atNearestScale(placed, Math.min(viewW, viewH), 2 * dist(from, to));
  return atNearestScale(placed, viewW, Math.max(Math.abs(to[0] - from[0]), (Math.abs(to[1] - from[1]) * viewW) / viewH));
}

/**
 * A detail at the standard scale whose width `across` millimetres of paper is nearest `want` millimetres of plan, from
 * 1:5 up, past 1:200 in hundreds as Fit does, with the scale left at Fit and `widthMm` what that scale shows across.
 */
function atNearestScale(panel: SheetPanel, across: number, want: number): SheetPanel {
  want = Math.max(1, want);
  const largest = DETAIL_SCALES[DETAIL_SCALES.length - 1];
  const s = want > across * largest
    ? Math.ceil(want / across / 100) * 100
    : DETAIL_SCALES.reduce((best, d) => (Math.abs(Math.log((d * across) / want)) < Math.abs(Math.log((best * across) / want)) ? d : best));
  // Rounded down, so Fit picks this scale again rather than the next one up.
  const next: SheetPanel = { ...panel, widthMm: Math.max(100, Math.floor(across * s)) };
  delete next.scale;
  return next;
}

/**
 * Whether a point on the plan is inside a detail, at least `marginMm` of paper in from its edge: for a circle, a
 * label or a dimension's figure is drawn only when it is, so the circle never cuts one in half. A rectangle shows
 * everything its view covers, as before.
 */
export function insideDetail(w: DetailWindow, p: Point, marginMm = 0): boolean {
  if (w.shape !== 'circle' || w.r === undefined) return true;
  return dist(p, w.center) <= w.r - marginMm * w.scale;
}

/** How far in from a circle's edge a figure or label has to be, in millimetres of paper: about a line of text. */
export const DETAIL_TEXT_MARGIN_MM = 3;

/**
 * The dimensions a detail draws. In a circle, only those whose whole dimension line, and so every figure on it, sits
 * inside it: one that runs out of the circle would measure something the detail doesn't show. Extension lines reaching
 * outside are cut at the circle with everything else. In a rectangle, all of them.
 */
export function detailDimensions(w: DetailWindow, dims: Dimension[]): Dimension[] {
  if (w.shape !== 'circle') return dims;
  return dims.filter((d) => {
    const g = dimensionGeometry(d);
    return !!g && g.line.every((p) => insideDetail(w, p, DETAIL_TEXT_MARGIN_MM));
  });
}

/**
 * Where a circular detail's number tag goes on the plan, in paper millimetres from the circle's centre on the paper
 * (y down): out from the circle at 45 degrees, up and right unless that leaves the plan's area `room`, then up and
 * left, down and right or down and left, whichever first stays inside. `rPaper` is the circle's radius on the paper,
 * `tag` the tag's radius and `leader` the length of the line from the circle to the tag. `from` is where the leader
 * leaves the circle and `at` the tag's centre.
 */
export function detailTagPlace(c: Point, rPaper: number, tag: number, leader: number, room: { x: number; y: number; w: number; h: number }): { from: Point; at: Point } {
  const diagonals: Point[] = [[1, -1], [-1, -1], [1, 1], [-1, 1]].map(([x, y]) => [x * Math.SQRT1_2, y * Math.SQRT1_2]);
  const place = (d: Point) => ({ from: add(c, scale(d, rPaper)), at: add(c, scale(d, rPaper + leader + tag)) });
  const fits = (q: Point) => q[0] - tag >= room.x && q[0] + tag <= room.x + room.w && q[1] - tag >= room.y && q[1] + tag <= room.y + room.h;
  for (const d of diagonals) {
    const p = place(d);
    if (fits(p.at)) return p;
  }
  return place(diagonals[0]);
}

// --- On the sheet -----------------------------------------------------------------

/** The letter or number each section and detail on a sheet is marked with: A, B and C for sections, 1, 2 and 3 for details. */
export function panelMarks(sheet: Pick<Sheet, 'panels'>): (string | null)[] {
  let s = 0, d = 0;
  return (sheet.panels ?? []).map((p) => {
    if (p.kind === 'section') return p.label || String.fromCharCode(65 + s++);
    if (p.kind === 'detail') return p.label || String(++d);
    return null;
  });
}

/** What a view beside the plan is called on a sheet, when the panel doesn't name it. */
export function panelTitle(layout: Layout, panel: SheetPanel, mark: string | null): string {
  if (panel.title) return panel.title;
  switch (panel.kind) {
    case 'section': return `Section ${mark ?? 'A'}-${mark ?? 'A'}`;
    case 'detail': return `Detail ${mark ?? '1'}`;
    case 'face': return faceTitle(layout, panel);
    case '3d': return '3D view';
    case 'results': {
      const st = layout.elements.find((e) => e.id === panel.studyId && e.type === 'mapping_study');
      return st?.type === 'mapping_study' ? `Mapping results: ${st.name}` : 'Mapping results';
    }
    default: return 'Elevation';
  }
}
