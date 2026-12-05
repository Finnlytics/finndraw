/**
 * Generated 3D geometry for a layout: boxes and extruded polygons, in millimetres, with no
 * three.js in sight. The 3D view turns these into meshes; tests check them directly.
 */
import { RACKING_PRESETS } from './defaults';
import { doorPlace, ofType, rowCells, stripQuads, uniquePoints } from './geometry';
import { BEAM_MM, UPRIGHT_MM, deckThickness, rackCells, rackRows, runLength } from './racking';
import type { Door, Element, Layout, Point, ZoneType } from './types';
import { add, deg, dist, edges, lerp, rotate, scale, sub } from './vec2';

export type Material =
  | 'floor' | 'wall' | 'column' | 'rack_upright' | 'rack_beam' | 'rack_deck' | 'pallet' | 'load'
  | 'door_dock' | 'door_roller' | 'door_personnel' | 'leveller' | 'shelter' | 'aisle' | 'road' | 'marking'
  | 'parking' | 'gate' | 'logger' | `zone_${ZoneType}`;

/** A box centred on `center` (plan x, y and height z), turned about z by rotationDeg. */
export interface BoxSolid {
  kind: 'box';
  elementId: string;
  material: Material;
  center: [number, number, number];
  size: [number, number, number];
  rotationDeg: number;
}

/** A plan polygon extruded from z0 to z1. */
export interface SlabSolid {
  kind: 'slab';
  elementId: string;
  material: Material;
  polygon: Point[];
  z0: number;
  z1: number;
}

export type Solid = BoxSolid | SlabSolid;

export interface SceneOptions {
  /** Draw pallets and loads in the racking. */
  loads?: boolean;
}

const box = (elementId: string, material: Material, c: Point, z0: number, size: [number, number, number], rotationDeg: number): BoxSolid => ({
  kind: 'box', elementId, material, center: [c[0], c[1], z0 + size[2] / 2], size, rotationDeg,
});

/** A box from plan point a to b, of thickness t, from z0 up to z1. */
function beamBetween(elementId: string, material: Material, a: Point, b: Point, t: number, z0: number, z1: number): BoxSolid | null {
  const l = dist(a, b);
  if (l < 1 || z1 - z0 < 1) return null;
  const d = sub(b, a);
  return box(elementId, material, lerp(a, b, 0.5), z0, [l, t, z1 - z0], deg(Math.atan2(d[1], d[0])));
}

const DOOR_MATERIAL: Record<Door['doorType'], Material> = { dock: 'door_dock', roller_shutter: 'door_roller', personnel: 'door_personnel' };

function buildingSolids(layout: Layout, el: Extract<Element, { type: 'building' }>, out: Solid[]) {
  out.push({ kind: 'slab', elementId: el.id, material: 'floor', polygon: el.outline, z0: -150, z1: 0 });
  const doors = ofType(layout, 'door').filter((d) => d.buildingId === el.id);
  edges(el.outline).forEach(([a, b], i) => {
    const place = (d: Door) => doorPlace(layout, d);
    const onEdge = doors.filter((d) => d.edge === i).map((d) => ({ d, p: place(d)! })).filter((x) => x.p)
      .sort((x, y) => x.d.offsetMm - y.d.offsetMm);
    const t = el.wallThicknessMm;
    const inward = onEdge[0]?.p.edge.inward ?? (() => {
      const dir = scale(sub(b, a), 1 / Math.max(dist(a, b), 1e-9));
      return [-dir[1], dir[0]] as Point;
    })();
    // Wall centreline sits half a thickness inside the outline.
    const shift = (p: Point) => add(p, scale(inward, t / 2));
    let from = a;
    const wall = (p: Point, q: Point, z0: number, z1: number) => {
      const s = beamBetween(el.id, 'wall', shift(p), shift(q), t, z0, z1);
      if (s) out.push(s);
    };
    for (const { d, p } of onEdge) {
      wall(from, p.a, 0, el.heightMm);
      const sill = d.sillHeightMm ?? 0;
      wall(p.a, p.b, 0, sill);
      wall(p.a, p.b, sill + d.heightMm, el.heightMm);
      from = p.b;
    }
    wall(from, b, 0, el.heightMm);
  });
}

function doorSolids(layout: Layout, d: Door, out: Solid[]) {
  const p = doorPlace(layout, d);
  if (!p) return;
  const t = p.building.wallThicknessMm;
  const sill = d.sillHeightMm ?? 0;
  // The door leaf, set a little into the opening, rolled up to show it's a door.
  const inset = (q: Point) => add(q, scale(p.edge.inward, t * 0.6));
  const leaf = beamBetween(d.id, DOOR_MATERIAL[d.doorType], inset(p.a), inset(p.b), 60, sill + d.heightMm * 0.55, sill + d.heightMm);
  if (leaf) out.push(leaf);
  if (d.leveller) {
    const l = d.leveller;
    const half = scale(p.edge.dir, l.widthMm / 2);
    const c0 = add(p.center, scale(p.edge.inward, t));
    const c1 = add(c0, scale(p.edge.inward, l.lengthMm));
    out.push({ kind: 'slab', elementId: d.id, material: 'leveller', polygon: [sub(c0, half), add(c0, half), add(c1, half), sub(c1, half)], z0: -20, z1: 15 });
  }
  if (d.shelter) {
    const out0 = sub(p.a, scale(p.edge.dir, 300)), out1 = add(p.b, scale(p.edge.dir, 300));
    const proj = scale(p.edge.inward, -600);
    for (const [q, w] of [[out0, 300], [out1, 300]] as [Point, number][]) {
      const s = beamBetween(d.id, 'shelter', q, add(q, proj), w, sill - 200, sill + d.heightMm + 400);
      if (s) out.push(s);
    }
    const hood = beamBetween(d.id, 'shelter', add(out0, scale(proj, 0.5)), add(out1, scale(proj, 0.5)), 600, sill + d.heightMm, sill + d.heightMm + 400);
    if (hood) out.push(hood);
  }
}

function rackSolids(run: Extract<Element, { type: 'racking_run' }>, out: Solid[], o: SceneOptions) {
  const L = runLength(run);
  const toW = (x: number, y: number) => add(run.position, rotate([x, y], run.rotationDeg));
  const shelving = run.rackingType === 'shelving';
  const top = run.uprightHeightMm;
  const deck = deckThickness(run);
  for (const row of rackRows(run)) {
    // Upright frames at each bay boundary, a post at the front and back of the row.
    for (let k = 0; k <= run.bays; k++) {
      const x = Math.min(Math.max(k * run.bayWidthMm, UPRIGHT_MM / 2), L - UPRIGHT_MM / 2);
      for (const y of [row.y0 + 40, row.y1 - 40]) {
        out.push(box(run.id, 'rack_upright', toW(x, y), 0, [UPRIGHT_MM, 80, top], run.rotationDeg));
      }
    }
    for (const lvl of run.levels) {
      if (lvl.heightMm <= 0) continue;
      for (let b = 0; b < run.bays; b++) {
        const cx = (b + 0.5) * run.bayWidthMm;
        const w = run.bayWidthMm - UPRIGHT_MM;
        if (shelving) {
          out.push(box(run.id, 'rack_deck', toW(cx, (row.y0 + row.y1) / 2), lvl.heightMm - deck, [w, row.y1 - row.y0, deck], run.rotationDeg));
        } else {
          for (const y of [row.y0 + 30, row.y1 - 30]) {
            out.push(box(run.id, 'rack_beam', toW(cx, y), lvl.heightMm - BEAM_MM, [w, 50, BEAM_MM], run.rotationDeg));
          }
        }
      }
    }
  }
  if (o.loads === false) return;
  const preset = RACKING_PRESETS[run.rackingType];
  const loadH = run.loadHeightMm ?? (shelving ? 300 : 1400);
  const deep = Math.max(1, run.palletsDeep ?? preset.palletsDeep);
  for (const c of rackCells(run)) {
    const h = Math.min(loadH, c.size[2] - 80);
    if (h < 100) continue;
    if (shelving) {
      out.push(box(run.id, 'load', c.center, c.z, [c.size[0] * 0.8, c.size[1] * 0.8, Math.min(h, 350)], run.rotationDeg));
      continue;
    }
    // Pallets in a lane line up front to back, filling the depth.
    const each = c.size[1] / deep;
    for (let k = 0; k < deep; k++) {
      const localOff = -c.size[1] / 2 + (k + 0.5) * each;
      const center = add(c.center, rotate([0, localOff], run.rotationDeg));
      const pw = Math.min(c.size[0] - 80, 1250), pd = Math.min(each - 60, 1250);
      out.push(box(run.id, 'pallet', center, c.z, [pw, pd, 144], run.rotationDeg));
      out.push(box(run.id, 'load', center, c.z + 144, [pw - 40, pd - 40, h - 144], run.rotationDeg));
    }
  }
}

function markingsBetween(elementId: string, origin: Point, rot: number, count: number, w: number, d: number, out: Solid[]) {
  for (let i = 0; i <= count; i++) {
    const a = add(origin, rotate([i * w, 0], rot)), b = add(origin, rotate([i * w, d], rot));
    const s = beamBetween(elementId, 'marking', a, b, 100, 0, 12);
    if (s) out.push(s);
  }
}

/** Every solid in the layout. */
export function sceneSolids(layout: Layout, o: SceneOptions = {}): Solid[] {
  const out: Solid[] = [];
  for (const el of layout.elements) {
    switch (el.type) {
      case 'building': buildingSolids(layout, el, out); break;
      case 'door': doorSolids(layout, el, out); break;
      case 'wall': {
        const s = beamBetween(el.id, 'wall', el.start, el.end, el.thicknessMm, 0, el.heightMm);
        if (s) out.push(s);
        break;
      }
      case 'column': out.push(box(el.id, 'column', el.position, 0, [el.widthMm, el.depthMm, el.heightMm], 0)); break;
      case 'column_grid':
        for (let i = 0; i < el.countX; i++) {
          for (let j = 0; j < el.countY; j++) {
            const c = add(el.origin, rotate([i * el.spacingXMm, j * el.spacingYMm], el.rotationDeg));
            out.push(box(el.id, 'column', c, 0, [el.widthMm, el.depthMm, el.heightMm], el.rotationDeg));
          }
        }
        break;
      case 'zone': out.push({ kind: 'slab', elementId: el.id, material: `zone_${el.zoneType}`, polygon: el.polygon, z0: 2, z1: 10 }); break;
      case 'racking_run': rackSolids(el, out, o); break;
      case 'aisle':
        for (const q of stripQuads([el.start, el.end], el.widthMm)) out.push({ kind: 'slab', elementId: el.id, material: 'aisle', polygon: q, z0: 10, z1: 14 });
        break;
      case 'road':
        for (const q of stripQuads(el.points, el.widthMm)) out.push({ kind: 'slab', elementId: el.id, material: 'road', polygon: q, z0: -30, z1: 0 });
        break;
      case 'parking':
      case 'trailer_bays': {
        const cells = rowCells(el.position, el.rotationDeg, el.count, el.bayWidthMm, el.bayDepthMm);
        for (const c of cells) out.push({ kind: 'slab', elementId: el.id, material: 'parking', polygon: c, z0: -20, z1: 2 });
        markingsBetween(el.id, el.position, el.rotationDeg, el.count, el.bayWidthMm, el.bayDepthMm, out);
        break;
      }
      case 'marshalling_lanes':
        markingsBetween(el.id, el.position, el.rotationDeg, el.count, el.laneWidthMm, el.laneLengthMm, out);
        break;
      case 'mapping_study':
        for (const l of el.loggers) out.push(box(el.id, 'logger', l.position, l.heightMm, [180, 180, 120], 0));
        for (const p of uniquePoints(el.loggers.map((l) => l.position))) {
          const top = Math.max(...el.loggers.filter((l) => dist(l.position, p) < 1).map((l) => l.heightMm));
          if (top > 0) out.push(box(el.id, 'logger', p, 0, [25, 25, top], 0));
        }
        break;
      case 'gate': {
        const a = el.position, b = add(el.position, rotate([el.widthMm, 0], el.rotationDeg));
        out.push(box(el.id, 'gate', a, 0, [300, 300, 1500], el.rotationDeg));
        out.push(box(el.id, 'gate', b, 0, [300, 300, 1500], el.rotationDeg));
        const arm = beamBetween(el.id, 'gate', a, b, 120, 1000, 1120);
        if (arm) out.push(arm);
        if (el.gatehouse) out.push(box(el.id, 'wall', add(a, rotate([-2500, 2000], el.rotationDeg)), 0, [3000, 3000, 2800], el.rotationDeg));
        break;
      }
    }
  }
  return out;
}
