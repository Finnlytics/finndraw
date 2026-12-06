/**
 * Generated 3D geometry for a layout: boxes and extruded polygons, in millimetres, with no
 * three.js in sight. The 3D view turns these into meshes; tests check them directly.
 */
import { type ComponentLibrary, findComponent } from './components';
import { rackingPreset } from './defaults';
import { STAIR_GOING_MM, buildingEdge, doorPlace, mezzanineStairs, ofType, rowCells, runBase, sorterDestinations, stripQuads, uniquePoints } from './geometry';
import { BEAM_MM, MOBILE_BASE_MM, UPRIGHT_MM, deckThickness, hasDecks, hasLanes, rackCells, rackRows, runLength } from './racking';
import { DOCK_BUMPER } from './standards';
import type { Door, Element, Layout, Point, Side, ZoneType } from './types';
import { add, cross, deg, dist, lerp, norm, rotate, scale, signedArea, sub } from './vec2';
import { sweptPath } from './swept';

/** How far a carton flow bed falls from the back to the pick face, drawn in steps. A planning value. */
const CARTON_FALL_MM = 90;
/** How far a sorter's chute falls from the sorter's bed, drawn in steps. A drawing value, not a design. */
const CHUTE_FALL_MM = 450;
/** A pick-to-light module, as Banner's PTL110 (110 by 35 by 33 mm), mounted on the front of each level. */
const PICK_LIGHT_MM: [number, number, number] = [110, 35, 33];

export type Material =
  | 'floor' | 'wall' | 'column' | 'rack_upright' | 'rack_beam' | 'rack_deck' | 'pallet' | 'load'
  | 'door_dock' | 'door_roller' | 'door_personnel' | 'leveller' | 'shelter' | 'aisle' | 'road' | 'marking'
  | 'parking' | 'gate' | 'logger' | 'door_curtain' | 'mezzanine' | 'handrail' | 'conveyor' | 'equipment' | 'area' | 'kerb' | 'swept'
  | 'bumper' | `zone_${ZoneType}`;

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

/** An upright cylinder standing on z0, up to z1. */
export interface CylinderSolid {
  kind: 'cylinder';
  elementId: string;
  material: Material;
  center: Point;
  radius: number;
  z0: number;
  z1: number;
}

export type Solid = BoxSolid | SlabSolid | CylinderSolid;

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

const DOOR_MATERIAL: Record<Door['doorType'], Material> = {
  dock: 'door_dock', roller_shutter: 'door_roller', personnel: 'door_personnel', high_speed: 'door_roller', strip_curtain: 'door_curtain', cold_room: 'door_personnel',
};

/** An opening in a run of wall: from t0 to t1 along it, from its sill up to its top. */
interface Opening { t0: number; t1: number; sill: number; top: number }

/**
 * A run of wall from along(from) to along(to), with openings cut in it. Openings are clamped to the run, and where
 * two overlap the gap is as wide and as tall as both together, so a door is never walled over by its neighbour.
 */
function wallRun(id: string, along: (t: number) => Point, from: number, to: number, thickness: number, height: number, openings: Opening[], out: Solid[]) {
  const ops = openings.map((o) => ({ ...o, t0: Math.max(o.t0, from), t1: Math.min(o.t1, to) })).filter((o) => o.t1 - o.t0 >= 1);
  const cuts = [...new Set([from, to, ...ops.flatMap((o) => [o.t0, o.t1])])].sort((a, b) => a - b);
  const piece = (t0: number, t1: number, z0: number, z1: number) => {
    const s = beamBetween(id, 'wall', along(t0), along(t1), thickness, z0, z1);
    if (s) out.push(s);
  };
  // Pieces of the same kind side by side are drawn as one.
  let run: { t0: number; t1: number; key: string; spans: [number, number][] } | null = null;
  const flush = () => {
    if (run) for (const [z0, z1] of run.spans) piece(run.t0, run.t1, z0, z1);
    run = null;
  };
  for (let i = 0; i + 1 < cuts.length; i++) {
    const t0 = cuts[i], t1 = cuts[i + 1];
    const over = ops.filter((o) => o.t0 <= t0 + 1e-6 && o.t1 >= t1 - 1e-6);
    const spans: [number, number][] = over.length
      ? [[0, Math.min(...over.map((o) => o.sill))], [Math.max(...over.map((o) => o.top)), height]]
      : [[0, height]];
    const key = JSON.stringify(spans);
    if (run && run.key === key && Math.abs(run.t1 - t0) < 1e-6) run.t1 = t1;
    else {
      flush();
      run = { t0, t1, key, spans };
    }
  }
  flush();
}

const doorOpening = (d: Door): Opening => {
  const sill = d.sillHeightMm ?? 0;
  return { t0: d.offsetMm - d.widthMm / 2, t1: d.offsetMm + d.widthMm / 2, sill, top: sill + d.heightMm };
};

function buildingSolids(layout: Layout, el: Extract<Element, { type: 'building' }>, out: Solid[]) {
  out.push({ kind: 'slab', elementId: el.id, material: 'floor', polygon: el.outline, z0: -150, z1: 0 });
  const doors = ofType(layout, 'door').filter((d) => d.buildingId === el.id && !d.wallId);
  const n = el.outline.length;
  const ccw = signedArea(el.outline) >= 0;
  const t = el.wallThicknessMm;
  const dirOf = (i: number) => norm(sub(el.outline[(i + 1) % n], el.outline[i]));
  // A corner that turns back into the building leaves a square open on its inside, so each wall meeting there
  // runs on by the wall's thickness.
  const reflex = (v: number) => {
    const turn = cross(dirOf((v - 1 + n) % n), dirOf(v));
    return ccw ? turn < -1e-9 : turn > 1e-9;
  };
  for (let i = 0; i < n; i++) {
    const e = buildingEdge(el, i);
    if (!e || e.length < 1) continue;
    // The wall's centreline sits half a thickness inside the outline.
    const along = (s: number) => add(add(e.a, scale(e.dir, s)), scale(e.inward, t / 2));
    const openings = doors.filter((d) => d.edge === i).map(doorOpening);
    wallRun(el.id, along, reflex(i) ? -t : 0, e.length + (reflex((i + 1) % n) ? t : 0), t, el.heightMm, openings, out);
  }
}

/** Whether a door has bumpers: as it says, or by default a dock door with a sill above the yard. */
export const hasBumpers = (d: Door) => d.bumpers ?? (d.doorType === 'dock' && (d.sillHeightMm ?? 0) > 0);

/**
 * A door's two bumpers, as a face sees them (and the 3D view, a dock face and the bill of materials all use them): either side of the leveller (or of a 2 m wide space where there's no
 * leveller, as narrow as the door allows), their tops at the sill. Across from the door's centre.
 */
export function bumperParts(d: Door): { x: number; z: number; w: number; h: number }[] {
  const sill = d.sillHeightMm ?? 0;
  if (!hasBumpers(d) || sill <= 0) return [];
  const b = DOCK_BUMPER;
  const inner = (d.leveller?.widthMm ?? Math.min(2000, Math.max(0, d.widthMm - 2 * b.widthMm))) / 2 + b.gapMm;
  const z = Math.max(0, sill - b.heightMm), h = sill - z;
  return [{ x: -inner - b.widthMm, z, w: b.widthMm, h }, { x: inner, z, w: b.widthMm, h }];
}

function doorSolids(layout: Layout, d: Door, out: Solid[]) {
  const p = doorPlace(layout, d);
  if (!p) return;
  const t = p.thicknessMm;
  const sill = d.sillHeightMm ?? 0;
  // The door leaf, set a little into the opening, rolled up to show it's a door.
  const inset = (q: Point) => add(q, scale(p.edge.inward, t * 0.6));
  // A strip curtain hangs the full height; other doors are drawn rolled or swung part open.
  const from = d.doorType === 'strip_curtain' ? sill : sill + d.heightMm * 0.55;
  const leaf = beamBetween(d.id, DOOR_MATERIAL[d.doorType], inset(p.a), inset(p.b), d.doorType === 'strip_curtain' ? 20 : 60, from, sill + d.heightMm);
  if (leaf) out.push(leaf);
  if (d.leveller) {
    const l = d.leveller;
    const half = scale(p.edge.dir, l.widthMm / 2);
    const c0 = add(p.center, scale(p.edge.inward, t));
    const c1 = add(c0, scale(p.edge.inward, l.lengthMm));
    out.push({ kind: 'slab', elementId: d.id, material: 'leveller', polygon: [sub(c0, half), add(c0, half), add(c1, half), sub(c1, half)], z0: -20, z1: 15 });
  }
  if (d.shelter || d.dockShelter) {
    // The shelter's width and projection when it's known; otherwise 300 mm each side and 600 out.
    const half = d.dockShelter ? Math.max(d.dockShelter.widthMm / 2 - 150, d.widthMm / 2) : d.widthMm / 2 + 300;
    const out0 = sub(p.center, scale(p.edge.dir, half)), out1 = add(p.center, scale(p.edge.dir, half));
    const proj = scale(p.edge.inward, -(d.dockShelter?.projectionMm ?? 600));
    for (const [q, w] of [[out0, 300], [out1, 300]] as [Point, number][]) {
      const s = beamBetween(d.id, 'shelter', q, add(q, proj), w, sill - 200, sill + d.heightMm + 400);
      if (s) out.push(s);
    }
    const hood = beamBetween(d.id, 'shelter', add(out0, scale(proj, 0.5)), add(out1, scale(proj, 0.5)), 600, sill + d.heightMm, sill + d.heightMm + 400);
    if (hood) out.push(hood);
  }
  // The bumpers on the wall's outside face, standing out from it by their projection. Across runs as a face
  // elevation sees it (inward turned a quarter clockwise), so the two views put each bumper in the same place.
  const right: Point = [p.edge.inward[1], -p.edge.inward[0]];
  const outward = scale(p.edge.inward, -DOCK_BUMPER.projectionMm);
  for (const b of bumperParts(d)) {
    const q0 = add(p.center, scale(right, b.x)), q1 = add(p.center, scale(right, b.x + b.w));
    const mid = scale(outward, 0.5);
    const s = beamBetween(d.id, 'bumper', add(q0, mid), add(q1, mid), DOCK_BUMPER.projectionMm, b.z, b.z + b.h);
    if (s) out.push(s);
  }
}

/** A wall element, with openings where doors are in it. */
function wallSolids(layout: Layout, el: Extract<Element, { type: 'wall' }>, out: Solid[]) {
  const L = dist(el.start, el.end);
  if (L < 1) return;
  const dir = sub(el.end, el.start);
  const openings = ofType(layout, 'door').filter((d) => d.wallId === el.id).map(doorOpening);
  wallRun(el.id, (t) => add(el.start, scale(dir, t / L)), 0, L, el.thicknessMm, el.heightMm, openings, out);
}

function mezzanineSolids(m: Extract<Element, { type: 'mezzanine' }>, out: Solid[]) {
  const toW = (x: number, y: number) => add(m.position, rotate([x, y], m.rotationDeg));
  const t = m.deckThicknessMm ?? 150;
  out.push(box(m.id, 'mezzanine', toW(m.widthMm / 2, m.depthMm / 2), m.deckHeightMm - t, [m.widthMm, m.depthMm, t], m.rotationDeg));
  // Columns on a grid at the column spacing, at least at the corners.
  const sp = m.columnSpacingMm ?? 4000;
  const nx = Math.max(1, Math.ceil(m.widthMm / sp)), ny = Math.max(1, Math.ceil(m.depthMm / sp));
  for (let i = 0; i <= nx; i++) {
    for (let j = 0; j <= ny; j++) {
      const x = Math.min(Math.max((i * m.widthMm) / nx, 75), m.widthMm - 75), y = Math.min(Math.max((j * m.depthMm) / ny, 75), m.depthMm - 75);
      out.push(box(m.id, 'column', toW(x, y), 0, [150, 150, m.deckHeightMm - t], m.rotationDeg));
    }
  }
  // Handrails round the edge, with gaps where the stairs arrive.
  const stairs = m.stairs ?? [];
  const sides: [Side, Point, Point, number][] = [
    ['front', [0, 0], [m.widthMm, 0], m.widthMm], ['right', [m.widthMm, 0], [m.widthMm, m.depthMm], m.depthMm],
    ['back', [0, m.depthMm], [m.widthMm, m.depthMm], m.widthMm], ['left', [0, 0], [0, m.depthMm], m.depthMm],
  ];
  for (const [side, a, b, len] of sides) {
    const gaps = stairs.filter((st) => st.side === side).map((st) => [st.offsetMm, st.offsetMm + st.widthMm]).sort((p, q) => p[0] - q[0]);
    let from = 0;
    const rail = (t0: number, t1: number) => {
      if (t1 - t0 < 50) return;
      const p = lerp(a, b, t0 / len), q = lerp(a, b, t1 / len);
      const s = beamBetween(m.id, 'handrail', toW(p[0], p[1]), toW(q[0], q[1]), 50, m.deckHeightMm + 1000, m.deckHeightMm + 1100);
      if (s) out.push(s);
    };
    for (const [g0, g1] of gaps) { rail(from, g0); from = Math.max(from, g1); }
    rail(from, len);
  }
  for (const st of mezzanineStairs(m)) {
    const rise = m.deckHeightMm / st.steps;
    for (let k = 0; k < st.steps; k++) {
      const c = add(st.foot, scale(st.up, (k + 0.5) * STAIR_GOING_MM));
      const across = st.side === 'front' || st.side === 'back';
      out.push(box(m.id, 'mezzanine', c, k * rise, across ? [st.widthMm, STAIR_GOING_MM, rise] : [STAIR_GOING_MM, st.widthMm, rise], m.rotationDeg));
    }
  }
}

function conveyorSolids(c: Extract<Element, { type: 'conveyor' }>, out: Solid[]) {
  const bed = 150;
  if (c.conveyorType === 'spiral') {
    const centre = c.points[0];
    if (!centre) return;
    const r = (c.diameterMm ?? 2000) / 2;
    const bottom = c.heightMm, top = c.endHeightMm ?? bottom + 3000;
    out.push({ kind: 'cylinder', elementId: c.id, material: 'equipment', center: centre, radius: Math.min(200, r / 4), z0: 0, z1: top + 300 });
    // The helix as short straight pieces, rising about 1.2 m a turn.
    const turns = Math.max(1, (top - bottom) / 1200);
    const n = Math.ceil(turns * 24);
    const mid = r - c.widthMm / 2;
    for (let i = 0; i < n; i++) {
      const a0 = (2 * Math.PI * turns * i) / n, a1 = (2 * Math.PI * turns * (i + 1)) / n;
      const p: Point = [centre[0] + mid * Math.cos(a0), centre[1] + mid * Math.sin(a0)];
      const q: Point = [centre[0] + mid * Math.cos(a1), centre[1] + mid * Math.sin(a1)];
      const z = bottom + ((top - bottom) * (i + 0.5)) / n;
      const s = beamBetween(c.id, 'conveyor', p, q, c.widthMm, z - bed, z);
      if (s) out.push(s);
    }
    return;
  }
  const total = c.points.slice(1).reduce((acc, p, i) => acc + dist(c.points[i], p), 0) || 1;
  const z0 = c.heightMm, z1 = c.endHeightMm ?? c.heightMm;
  let run = 0;
  for (let i = 0; i + 1 < c.points.length; i++) {
    const a = c.points[i], b = c.points[i + 1];
    const L = dist(a, b);
    // Inclines are drawn as short level pieces stepping up.
    const pieces = z0 === z1 ? 1 : Math.max(1, Math.ceil(L / 1000));
    for (let k = 0; k < pieces; k++) {
      const p = lerp(a, b, k / pieces), q = lerp(a, b, (k + 1) / pieces);
      const z = z0 + ((z1 - z0) * (run + ((k + 0.5) * L) / pieces)) / total;
      const s = beamBetween(c.id, 'conveyor', p, q, c.widthMm, z - bed, z);
      if (s) out.push(s);
    }
    // Legs about every 1.5 m.
    const legs = Math.max(1, Math.floor(L / 1500));
    for (let k = 0; k <= legs; k++) {
      const p = lerp(a, b, k / legs);
      const z = z0 + ((z1 - z0) * (run + (k * L) / legs)) / total;
      out.push(box(c.id, 'column', p, 0, [60, c.widthMm, Math.max(z - bed, 1)], deg(Math.atan2(b[1] - a[1], b[0] - a[0]))));
    }
    run += L;
  }
  // A sorter's chutes and spurs: falling away from the bed in three steps, about CHUTE_FALL_MM in all.
  for (const d of sorterDestinations(c)) {
    const len = c.sorter!.chuteLengthMm, w = c.sorter!.chuteWidthMm;
    const top = z0 + ((z1 - z0) * Math.min(d.alongMm, total)) / total - 60;
    for (let k = 0; k < 3; k++) {
      const centre = add(d.base, scale(d.out, ((k + 0.5) * len) / 3));
      const z = Math.max(top - ((k + 1) * CHUTE_FALL_MM) / 3, 0);
      out.push(box(c.id, 'conveyor', centre, z, [w, len / 3, 40], deg(Math.atan2(d.out[1], d.out[0])) - 90));
    }
  }
}

function rackSolids(run: Extract<Element, { type: 'racking_run' }>, out: Solid[], o: SceneOptions) {
  const L = runLength(run);
  const toW = (x: number, y: number) => add(run.position, rotate([x, y], run.rotationDeg));
  const decks = hasDecks(run), lanes = hasLanes(run), carton = run.rackingType === 'carton_flow';
  const mobile = run.rackingType === 'mobile';
  const top = run.uprightHeightMm;
  const deck = deckThickness(run);
  const per = Math.max(1, Math.floor(run.positionsPerLevel));
  const w = run.bayWidthMm - UPRIGHT_MM;
  // Mobile racking stands on a base the length of the run; the uprights stand on the base.
  const foot = mobile ? Math.min(MOBILE_BASE_MM, Math.max(0, run.levels[0]?.heightMm ?? MOBILE_BASE_MM)) : 0;
  for (const row of rackRows(run)) {
    const d = row.y1 - row.y0;
    if (mobile && foot > 0) out.push(box(run.id, 'rack_beam', toW(L / 2, (row.y0 + row.y1) / 2), 0, [L, d, foot], run.rotationDeg));
    // Upright frames at each bay boundary: a post at the front and back of the row, and for deep lanes, posts
    // between them about every 2.5 m, as drive-in and shuttle frames have.
    const posts = lanes ? Math.max(1, Math.ceil(d / 2500)) : 1;
    for (let k = 0; k <= run.bays; k++) {
      const x = Math.min(Math.max(k * run.bayWidthMm, UPRIGHT_MM / 2), L - UPRIGHT_MM / 2);
      for (let j = 0; j <= posts; j++) {
        const y = row.y0 + 40 + ((d - 80) * j) / posts;
        out.push(box(run.id, 'rack_upright', toW(x, y), foot, [UPRIGHT_MM, 80, top - foot], run.rotationDeg));
      }
    }
    for (const lvl of run.levels) {
      if (lvl.heightMm <= foot) continue;
      for (let b = 0; b < run.bays; b++) {
        const cx = (b + 0.5) * run.bayWidthMm;
        if (carton) {
          // Roller beds fall towards the pick face: three steps, the front lowest, and a lane guide between lanes.
          for (let s = 0; s < 3; s++) {
            const y = row.face === 'front' ? row.y0 + ((s + 0.5) * d) / 3 : row.y1 - ((s + 0.5) * d) / 3;
            out.push(box(run.id, 'rack_deck', toW(cx, y), lvl.heightMm - deck + s * CARTON_FALL_MM / 3, [w, d / 3, deck], run.rotationDeg));
          }
          for (let p = 1; p < per; p++) {
            const x = b * run.bayWidthMm + UPRIGHT_MM / 2 + (p * w) / per;
            out.push(box(run.id, 'rack_beam', toW(x, (row.y0 + row.y1) / 2), lvl.heightMm, [20, d, 40], run.rotationDeg));
          }
        } else if (decks) {
          out.push(box(run.id, 'rack_deck', toW(cx, (row.y0 + row.y1) / 2), lvl.heightMm - deck, [w, d, deck], run.rotationDeg));
        } else if (lanes) {
          // A rail each side of every lane, the length of the lane, with the pallets standing across them.
          for (let p = 0; p < per; p++) {
            for (const edge of [p, p + 1]) {
              const x = b * run.bayWidthMm + UPRIGHT_MM / 2 + (edge * w) / per + (edge === p ? 60 : -60);
              out.push(box(run.id, 'rack_beam', toW(x, (row.y0 + row.y1) / 2), lvl.heightMm - BEAM_MM, [80, d, BEAM_MM], run.rotationDeg));
            }
          }
        } else {
          for (const y of [row.y0 + 30, row.y1 - 30]) {
            out.push(box(run.id, 'rack_beam', toW(cx, y), lvl.heightMm - BEAM_MM, [w, 50, BEAM_MM], run.rotationDeg));
          }
        }
      }
    }
    if (lanes) {
      // Tie beams across the top, front and back; drive-in lanes are closed at the back with a beam at each level.
      for (const y of [row.y0 + 30, row.y1 - 30]) {
        out.push(box(run.id, 'rack_beam', toW(L / 2, y), top - BEAM_MM, [L, 50, BEAM_MM], run.rotationDeg));
      }
      if (run.rackingType === 'drive_in') {
        const back = row.face === 'front' ? row.y1 - 30 : row.y0 + 30;
        for (const lvl of run.levels) {
          if (lvl.heightMm > 0) out.push(box(run.id, 'rack_beam', toW(L / 2, back), lvl.heightMm - BEAM_MM, [L, 50, BEAM_MM], run.rotationDeg));
        }
      }
    }
    // The shuttle, parked at the mouth of the first lane on the lowest railed level.
    if (run.rackingType === 'pallet_shuttle') {
      const lvl = run.levels.find((l) => l.heightMm > 0);
      if (lvl) {
        const y = row.face === 'front' ? row.y0 + 700 : row.y1 - 700;
        out.push(box(run.id, 'equipment', toW(UPRIGHT_MM / 2 + w / per / 2, y), lvl.heightMm - BEAM_MM - 60, [Math.min(1000, w / per - 200), 1200, 180], run.rotationDeg));
      }
    }
  }
  // Pick-to-light modules: one on the front of each lit level, in the middle of each position.
  if (run.pickToLight) {
    const lit = new Set(run.pickToLight.levels ?? run.levels.map((_, i) => i + 1));
    for (const c of rackCells(run)) {
      if (!lit.has(c.level)) continue;
      const face = c.face === 'front' ? -1 : 1;
      const at = add(c.center, rotate([0, face * (c.size[1] / 2 + PICK_LIGHT_MM[1] / 2)], run.rotationDeg));
      const z = Math.max(c.z - (decks ? deck : BEAM_MM) / 2 - PICK_LIGHT_MM[2] / 2, 0);
      out.push(box(run.id, 'equipment', at, z, PICK_LIGHT_MM, run.rotationDeg));
    }
  }
  if (o.loads === false) return;
  const preset = rackingPreset(run.rackingType);
  const loadH = run.loadHeightMm ?? (decks ? 300 : 1400);
  // Cartons and shelf loads are drawn no taller than 350 mm unless the run says how tall its loads are.
  const deckLoad = (h: number) => (run.loadHeightMm === undefined ? Math.min(h, 350) : h);
  const deep = Math.max(1, run.palletsDeep ?? preset.palletsDeep);
  for (const c of rackCells(run)) {
    const h = Math.min(loadH, c.size[2] - 80);
    if (h < 100) continue;
    if (carton) {
      // Cartons queue down the lane, nose to tail.
      const each = c.size[1] / deep;
      for (let k = 0; k < deep; k++) {
        const localOff = -c.size[1] / 2 + (k + 0.5) * each;
        const center = add(c.center, rotate([0, c.face === 'front' ? localOff : -localOff], run.rotationDeg));
        out.push(box(run.id, 'load', center, c.z + (k * CARTON_FALL_MM) / deep, [c.size[0] * 0.85, each * 0.9, deckLoad(h)], run.rotationDeg));
      }
      continue;
    }
    if (decks) {
      out.push(box(run.id, 'load', c.center, c.z, [c.size[0] * 0.8, c.size[1] * 0.8, deckLoad(h)], run.rotationDeg));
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

function lift(s: Solid, dz: number) {
  if (s.kind === 'box') s.center = [s.center[0], s.center[1], s.center[2] + dz];
  else { s.z0 += dz; s.z1 += dz; }
}

/** Every solid in the layout. */
export function sceneSolids(layout: Layout, o: SceneOptions = {}): Solid[] {
  const out: Solid[] = [];
  for (const el of layout.elements) {
    switch (el.type) {
      case 'building': buildingSolids(layout, el, out); break;
      case 'door': doorSolids(layout, el, out); break;
      case 'wall': wallSolids(layout, el, out); break;
      case 'mezzanine': mezzanineSolids(el, out); break;
      case 'conveyor': conveyorSolids(el, out); break;
      case 'equipment':
        if (el.shape === 'cylinder') out.push({ kind: 'cylinder', elementId: el.id, material: 'equipment', center: el.position, radius: el.widthMm / 2, z0: 0, z1: el.heightMm });
        else out.push(box(el.id, 'equipment', el.position, 0, [el.widthMm, el.depthMm, el.heightMm], el.rotationDeg));
        break;
      case 'area': out.push({ kind: 'slab', elementId: el.id, material: 'area', polygon: el.polygon, z0: 2, z1: 8 }); break;
      case 'column': out.push(box(el.id, 'column', el.position, 0, [el.widthMm, el.depthMm, el.heightMm], el.rotationDeg ?? 0)); break;
      case 'column_grid':
        for (let i = 0; i < el.countX; i++) {
          for (let j = 0; j < el.countY; j++) {
            const c = add(el.origin, rotate([i * el.spacingXMm, j * el.spacingYMm], el.rotationDeg));
            out.push(box(el.id, 'column', c, 0, [el.widthMm, el.depthMm, el.heightMm], el.rotationDeg));
          }
        }
        break;
      case 'zone': out.push({ kind: 'slab', elementId: el.id, material: `zone_${el.zoneType}`, polygon: el.polygon, z0: 2, z1: 10 }); break;
      case 'racking_run': {
        // A run on a mezzanine stands on its deck.
        const from = out.length;
        rackSolids(el, out, o);
        const base = runBase(layout, el);
        if (base) for (const s of out.slice(from)) lift(s, base);
        break;
      }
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
      case 'kerb': {
        const polys = el.closed && el.points.length > 2 ? [el.points] : stripQuads(el.points, el.widthMm);
        for (const q of polys) out.push({ kind: 'slab', elementId: el.id, material: 'kerb', polygon: q, z0: 0, z1: el.heightMm });
        break;
      }
      case 'swept_path': {
        // The vehicle where the path ends: the tractor (or rigid vehicle) and its trailer.
        const r = sweptPath(el);
        const last = r.poses[r.poses.length - 1];
        if (!last) break;
        out.push({ kind: 'slab', elementId: el.id, material: 'swept', polygon: last.tractor, z0: 300, z1: 3200 });
        if (last.trailer) out.push({ kind: 'slab', elementId: el.id, material: 'swept', polygon: last.trailer, z0: 1100, z1: 4000 });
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

/**
 * An element drawn with its component's glTF model instead of generated geometry: the model is
 * stretched to `size` (width along the element's x, depth, height), stood on the floor at
 * `center` and turned by rotationDeg. The 3D view falls back to the generated solids until the
 * model loads, or if it can't.
 */
export interface ModelPlacement {
  elementId: string;
  componentId: string;
  /** The model as the component names it: a path beside the component file, or an https URL. */
  gltf: string;
  center: Point;
  size: [number, number, number];
  rotationDeg: number;
}

/** Elements whose component names a glTF model, and where to put it. Equipment only for now. */
export function sceneModels(layout: Layout, library: ComponentLibrary): ModelPlacement[] {
  const out: ModelPlacement[] = [];
  for (const el of layout.elements) {
    if (el.type !== 'equipment' || !el.componentId) continue;
    const c = findComponent(library, el.componentId);
    if (!c?.model) continue;
    out.push({ elementId: el.id, componentId: c.id, gltf: c.model.gltf, center: el.position, size: [el.widthMm, el.depthMm, el.heightMm], rotationDeg: el.rotationDeg });
  }
  return out;
}
