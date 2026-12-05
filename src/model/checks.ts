/**
 * Checks of a layout against published figures: dock door centres and heights, door widths,
 * sprinkler clearance and flue spaces, aisle widths against a truck's turning space, and racking
 * that runs into walls, columns, doors or other racking. Each problem names the figure it used,
 * where the figure came from and whether it's confirmed. Each check also says what it looked at,
 * so the editor and the MCP server can list what was checked. None of this says a layout complies
 * with anything: it says what was checked and what was flagged.
 */
import { type ComponentLibrary, findComponent } from './components';
import { rackingPreset } from './defaults';
import { buildingEdge, columnFootprints, findElement, mezzanineDeck, ofType, outlines, runBase, stripQuads } from './geometry';
import { faceProbe, hasDecks, palletFaceMm, rackRows, runDepth, runFootprint, runLength, UPRIGHT_MM } from './racking';
import {
  type CheckRef, type Figure, FIGURES, aisleNeeded, figureFor, figureNote, refOf,
} from './standards';
import type { Aisle, Building, Door, Layout, Point, RackingRun, SiteRegion } from './types';
import { add, centroid, closestOnSegment, convexOverlap, dot, edges, pointInPolygon, rotate, scale, sub } from './vec2';
import { mappingChecks } from './mapping';
import { resultsChecks } from './results';
import { yardChecks } from './yard';

export interface CheckIssue {
  level: 'error' | 'warning';
  message: string;
  elementId?: string;
  /** The check that found it. */
  check: string;
  ref?: CheckRef;
}

/** One check and what it looked at: how many things, how many flagged, and anything it couldn't check. */
export interface CheckSummary {
  id: string;
  title: string;
  checked: number;
  flagged: number;
  note: string;
  ref?: CheckRef;
}

export interface CheckResult {
  issues: CheckIssue[];
  checked: CheckSummary[];
}

const label = (el: { id: string; name?: string }) => el.name ?? el.id;
/** A count with its noun, singular for one: "1 dock door", "3 dock doors". */
export const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
export const doorLabel = (d: Door) => d.doorNumber ?? d.name ?? d.id;
const mm = (v: number) => `${Math.round(v)} mm`;

/** The region a check uses: the site's, else the region of the component the element came from. */
function regionFor(layout: Layout, library: ComponentLibrary, componentId?: string): SiteRegion | null {
  if (layout.site.region) return layout.site.region;
  const c = findComponent(library, componentId);
  const r = c?.regions.find((x) => x !== 'global');
  return (r as SiteRegion | undefined) ?? null;
}

export class Collector {
  issues: CheckIssue[] = [];
  checked: CheckSummary[] = [];
  warn(check: string, message: string, elementId?: string, f?: Figure) {
    this.issues.push({ level: 'warning', check, message: f ? `${message}. ${figureNote(f)}` : message, elementId, ref: f && refOf(f) });
  }
  summary(id: string, title: string, checked: number, note: string, f?: Figure | null) {
    const flagged = this.issues.filter((i) => i.check === id).length;
    this.checked.push({ id, title, checked, flagged, note, ref: f ? refOf(f) : undefined });
  }
}

// --- docks and doors -------------------------------------------------------------

/** Dock shelters and seals: neighbours overlapping at the door centres, and seals for edge-of-dock levellers. */
function shelterChecks(layout: Layout, c: Collector) {
  const docks = ofType(layout, 'door').filter((d) => d.doorType === 'dock');
  const set = docks.filter((d) => d.dockShelter);
  const name = (d: Door) => d.doorNumber ?? label(d);
  const groups = new Map<string, Door[]>();
  for (const d of docks) {
    const key = d.wallId ? `w:${d.wallId}` : `b:${d.buildingId}:${d.edge}`;
    groups.set(key, [...(groups.get(key) ?? []), d]);
  }
  for (const list of groups.values()) {
    list.sort((a, b) => a.offsetMm - b.offsetMm);
    for (let i = 1; i < list.length; i++) {
      const a = list[i - 1], b = list[i];
      if (!a.dockShelter || !b.dockShelter) continue;
      const centres = Math.abs(b.offsetMm - a.offsetMm);
      const need = (a.dockShelter.widthMm + b.dockShelter.widthMm) / 2;
      if (centres < need - 1) {
        c.warn('dock.shelter', `Dock doors ${name(a)} and ${name(b)}: their ${a.dockShelter.shelterType}s are ${mm(a.dockShelter.widthMm)} and ${mm(b.dockShelter.widthMm)} wide, so at ${mm(centres)} centres they overlap by ${mm(need - centres)}`, b.id);
      }
    }
  }
  const f = FIGURES.sealEdgeOfDock;
  for (const d of set) {
    const s = d.dockShelter!;
    if (d.leveller?.levellerType === 'edge' && s.shelterType === 'seal' && s.projectionMm < f.value) {
      c.warn('dock.shelter', `Dock door ${name(d)}: its seal stands ${mm(s.projectionMm)} out, too shallow for its edge-of-dock leveller`, d.id, f);
    }
  }
  c.summary('dock.shelter', 'Dock shelters and seals', set.length,
    set.length
      ? `${set.length} of ${docks.length} dock doors have a shelter or seal set: neighbours on the same wall against the door centres, and seals for edge-of-dock levellers. Doors marked only as having a shelter aren't checked`
      : docks.length ? 'No dock door has a shelter or seal chosen (pick one in the door\'s properties)' : 'No dock doors',
    set.some((d) => d.leveller?.levellerType === 'edge') ? f : null);
}

function dockChecks(layout: Layout, library: ComponentLibrary, c: Collector) {
  const docks = ofType(layout, 'door').filter((d) => d.doorType === 'dock');
  const usedFigures = new Set<Figure>();
  let noRegion = 0;

  // Centres: doors next to each other on the same wall.
  const groups = new Map<string, Door[]>();
  for (const d of docks) {
    const key = d.wallId ? `w:${d.wallId}` : `b:${d.buildingId}:${d.edge}`;
    groups.set(key, [...(groups.get(key) ?? []), d]);
  }
  let pairs = 0;
  for (const list of groups.values()) {
    list.sort((a, b) => a.offsetMm - b.offsetMm);
    for (let i = 1; i < list.length; i++) {
      const a = list[i - 1], b = list[i];
      pairs++;
      const d = b.offsetMm - a.offsetMm;
      if (d < (a.widthMm + b.widthMm) / 2) {
        c.warn('dock.centres', `Dock doors ${doorLabel(a)} and ${doorLabel(b)} overlap: their centres are ${mm(d)} apart`, b.id);
        continue;
      }
      const f = figureFor('dockCentres', regionFor(layout, library, b.componentId));
      if (!f) { noRegion++; continue; }
      usedFigures.add(f);
      if (d < f.value) c.warn('dock.centres', `Dock doors ${doorLabel(a)} and ${doorLabel(b)} are ${mm(d)} apart centre to centre, under the ${f.name} of ${mm(f.value)}`, b.id, f);
    }
  }
  c.summary('dock.centres', 'Dock door centres', pairs,
    pairs ? `${count(pairs, 'pair')} of neighbouring dock doors${noRegion ? `; ${noRegion} not checked against a figure because the site has no region` : ''}` : 'No neighbouring dock doors',
    [...usedFigures][0]);

  // Dock heights.
  let heights = 0, heightsSkipped = 0;
  let hf: Figure | null = null;
  for (const d of docks) {
    const f = figureFor('dockHeight', regionFor(layout, library, d.componentId));
    if (!f) { heightsSkipped++; continue; }
    hf = f;
    heights++;
    const h = d.sillHeightMm ?? 0;
    if (h < f.value || h > f.max!) c.warn('dock.height', `Dock door ${doorLabel(d)} has a dock height of ${mm(h)}, outside the ${f.value} to ${f.max} mm range`, d.id, f);
  }
  c.summary('dock.height', 'Dock heights', heights,
    docks.length ? `${count(heights, 'dock door')}${heightsSkipped ? `; ${heightsSkipped} not checked because the site has no region (set it under Site)` : ''}` : 'No dock doors', hf);

  // Clear widths: dock doors against the region's dock door width, personnel doors against the
  // accessible clear width, and levellers wider than their door.
  let widths = 0, widthsSkipped = 0;
  let wf: Figure | null = null;
  for (const d of ofType(layout, 'door')) {
    const region = regionFor(layout, library, d.componentId);
    const f = d.doorType === 'dock' ? figureFor('dockDoorWidth', region) : d.doorType === 'personnel' ? figureFor('doorClearWidth', region) : null;
    if (d.leveller && d.leveller.widthMm > d.widthMm) {
      c.warn('door.width', `Door ${doorLabel(d)}: its ${mm(d.leveller.widthMm)} leveller is wider than the ${mm(d.widthMm)} opening`, d.id);
    }
    if (d.doorType !== 'dock' && d.doorType !== 'personnel') continue;
    if (!f) { widthsSkipped++; continue; }
    wf = wf ?? f;
    widths++;
    if (d.widthMm < f.value) c.warn('door.width', `Door ${doorLabel(d)} is ${mm(d.widthMm)} wide, under the ${f.name} of ${mm(f.value)}`, d.id, f);
  }
  c.summary('door.width', 'Door clear widths', widths,
    `${count(widths, 'dock or personnel door', 'dock and personnel doors')}${widthsSkipped ? `; ${widthsSkipped} not checked because the site has no region` : ''}. The width is the opening as drawn; take off the frame and any door leaf to get the clear width`, wf);
}

// --- sprinklers and flues --------------------------------------------------------------

/** Height of the top of the loads on a run: the top level plus the load. */
export function topOfLoad(run: RackingRun): number {
  const top = run.levels[run.levels.length - 1]?.heightMm ?? 0;
  const load = run.loadHeightMm ?? (hasDecks(run) ? 300 : 1400);
  return top + load;
}

function buildingOf(layout: Layout, p: Point): Building | undefined {
  return ofType(layout, 'building').find((b) => pointInPolygon(p, b.outline));
}

function sprinklerChecks(layout: Layout, c: Collector) {
  const region = layout.site.region ?? 'eu';
  const sprinklered = ofType(layout, 'building').filter((b) => b.sprinklers);
  const cf = figureFor('sprinklerClearance', region)!;
  const lf = figureFor('flueLongitudinal', region)!;
  const tf = figureFor('flueTransverse', region)!;
  let runs = 0, assumed = 0, b2b = 0, transverse = 0;
  for (const run of ofType(layout, 'racking_run')) {
    const b = buildingOf(layout, centroid(runFootprint(run)));
    if (!b?.sprinklers) continue;
    runs++;
    const deflector = b.sprinklers.deflectorHeightMm ?? b.heightMm - 300;
    if (b.sprinklers.deflectorHeightMm === undefined) assumed++;
    const top = runBase(layout, run) + topOfLoad(run);
    const gap = deflector - top;
    if (gap < cf.value) {
      c.warn('sprinkler.clearance', `${label(run)}: the top of its loads at ${mm(top)} is ${mm(gap)} below the sprinkler deflectors at ${mm(deflector)}, under the ${mm(cf.value)} clearance${b.sprinklers.inRack ? ' (the building has in-rack sprinklers, which may allow it)' : '; in-rack sprinklers may be needed'}`, run.id, cf);
    }
    if (run.configuration === 'back_to_back') {
      b2b++;
      const flue = run.flueGapMm ?? rackingPreset(run.rackingType).flueGapMm;
      if (flue < lf.value) c.warn('sprinkler.flue', `${label(run)}: the flue between its rows is ${mm(flue)}, under the ${lf.name} of ${mm(lf.value)}`, run.id, lf);
    }
    // Transverse flue: the gap between loads side by side in a bay, for pallet racking with a pallet set.
    const face = palletFaceMm(run);
    if (face !== null && (run.rackingType === 'selective_pallet' || run.rackingType === 'very_narrow_aisle' || run.rackingType === 'mobile')) {
      transverse++;
      const n = Math.max(1, Math.floor(run.positionsPerLevel));
      const gap = (run.bayWidthMm - UPRIGHT_MM - n * face) / (n + 1);
      if (gap < tf.value) c.warn('sprinkler.flue', `${label(run)}: loads in a bay are about ${mm(gap)} apart, under the ${tf.name} of ${mm(tf.value)}`, run.id, tf);
    }
  }
  const pairs = separateFlues(layout, lf, c);
  const ends = endToEndFlues(layout, tf, c);
  const none = !sprinklered.length;
  c.summary('sprinkler.clearance', 'Clearance to sprinkler deflectors', runs,
    none ? 'No building is marked as sprinklered (set it on the building)'
      : `${runs} racking runs in sprinklered buildings${assumed ? `; ${assumed} with the deflectors taken as 300 mm below the building height because it isn't set` : ''}. Top of load is the top level plus the load height`,
    none ? null : cf);
  c.summary('sprinkler.flue', 'Flue spaces', b2b + transverse,
    none ? 'No building is marked as sprinklered' : `${b2b} back-to-back runs and ${pairs} pairs of separate runs standing back to back (backs within ${mm(FLUE_PAIR_MM)}) for the longitudinal flue, ${transverse} runs with a pallet set and ${ends} pairs of runs end to end (within ${mm(FLUE_PAIR_MM)}) for the transverse flue. Between runs end to end the flue is the gap plus, in each end bay, the upright and the space to the first load (none when no pallet is set)`,
    none ? null : lf);
}

/** Separate runs whose backs are closer than this are taken as standing back to back across a flue. */
export const FLUE_PAIR_MM = 1000;

/** The back edge of each row of a run on the plan, with the direction its back faces. */
export function rowBacks(run: RackingRun): { a: Point; b: Point; out: Point }[] {
  const toW = (x: number, y: number): Point => add(run.position, rotate([x, y], run.rotationDeg));
  const L = runLength(run);
  return rackRows(run).map((r) => {
    const y = r.face === 'front' ? r.y1 : r.y0;
    return { a: toW(0, y), b: toW(L, y), out: rotate([0, r.face === 'front' ? 1 : -1], run.rotationDeg) };
  });
}

/**
 * Longitudinal flues between separate runs: two rows facing away from each other with their backs
 * less than FLUE_PAIR_MM apart and overlapping along their length, in a sprinklered building.
 * Returns how many pairs it looked at.
 */
function separateFlues(layout: Layout, f: Figure, c: Collector): number {
  const runs = ofType(layout, 'racking_run').filter((r) => buildingOf(layout, centroid(runFootprint(r)))?.sprinklers);
  let pairs = 0;
  for (let i = 0; i < runs.length; i++) {
    for (let j = i + 1; j < runs.length; j++) {
      if (runBase(layout, runs[i]) !== runBase(layout, runs[j])) continue;
      let worst: number | null = null;
      for (const p of rowBacks(runs[i])) {
        for (const q of rowBacks(runs[j])) {
          if (dot(p.out, q.out) > -0.999) continue;
          const gap = dot(sub(q.a, p.a), p.out);
          if (gap < -OVERLAP_MM || gap > FLUE_PAIR_MM) continue;
          // Overlap along the rows.
          const dir = rotate([1, 0], runs[i].rotationDeg);
          const [p0, p1] = [dot(p.a, dir), dot(p.b, dir)].sort((x, y) => x - y);
          const [q0, q1] = [dot(q.a, dir), dot(q.b, dir)].sort((x, y) => x - y);
          if (Math.min(p1, q1) - Math.max(p0, q0) <= 0) continue;
          worst = worst === null ? gap : Math.min(worst, gap);
        }
      }
      if (worst === null) continue;
      pairs++;
      // Runs touching (within the overlap tolerance) leave no flue at all, so they're flagged too.
      if (worst < f.value) {
        c.warn('sprinkler.flue', `${label(runs[i])} and ${label(runs[j])} stand back to back with ${mm(Math.max(0, worst))} between them, under the ${f.name} of ${mm(f.value)}`, runs[j].id, f);
      }
    }
  }
  return pairs;
}

/** Clear space inside a run's end bay from its end to the first load: the upright and the gap to the load. */
function endSpace(run: RackingRun): number {
  const face = palletFaceMm(run);
  if (face === null) return UPRIGHT_MM;
  const n = Math.max(1, Math.floor(run.positionsPerLevel));
  // Negative when the loads are wider than the bay allows; the transverse check within a bay flags that too.
  return UPRIGHT_MM + (run.bayWidthMm - UPRIGHT_MM - n * face) / (n + 1);
}

/** Two runs in line, end to end: the gap between their ends, or null when they aren't. */
export function endGap(a: RackingRun, b: RackingRun): number | null {
  const along = rotate([1, 0], a.rotationDeg);
  if (Math.abs(dot(along, rotate([1, 0], b.rotationDeg))) < 0.999) return null;
  const local = runFootprint(b).map((p) => rotate(sub(p, a.position), -a.rotationDeg));
  const xs = local.map((p) => p[0]), ys = local.map((p) => p[1]);
  const L = runLength(a), D = runDepth(a);
  // Side by side across the run, not just touching at a corner.
  if (Math.min(D, Math.max(...ys)) - Math.max(0, Math.min(...ys)) < 100) return null;
  const x0 = Math.min(...xs), x1 = Math.max(...xs);
  if (x0 >= L - OVERLAP_MM) return x0 - L;
  if (x1 <= OVERLAP_MM) return -x1;
  return null;
}

/**
 * Transverse flues between separate runs standing end to end, in a sprinklered building. Returns
 * how many pairs it looked at.
 */
function endToEndFlues(layout: Layout, f: Figure, c: Collector): number {
  const runs = ofType(layout, 'racking_run').filter((r) => buildingOf(layout, centroid(runFootprint(r)))?.sprinklers);
  let pairs = 0;
  for (let i = 0; i < runs.length; i++) {
    for (let j = i + 1; j < runs.length; j++) {
      if (runBase(layout, runs[i]) !== runBase(layout, runs[j])) continue;
      const gap = endGap(runs[i], runs[j]);
      if (gap === null || gap > FLUE_PAIR_MM) continue;
      pairs++;
      const flue = Math.max(0, gap) + endSpace(runs[i]) + endSpace(runs[j]);
      if (flue < f.value) {
        c.warn('sprinkler.flue', `${label(runs[i])} and ${label(runs[j])} stand end to end with about ${mm(Math.max(0, flue))} between their loads, under the ${f.name} of ${mm(f.value)}`, runs[j].id, f);
      }
    }
  }
  return pairs;
}

// --- racking to walls --------------------------------------------------------------------

/** The closest two convex polygons that don't overlap come, and the points where they do. */
export function polygonGap(a: Point[], b: Point[]): { d: number; from: Point; to: Point } {
  let best = { d: Infinity, from: a[0], to: b[0] };
  for (const [P, Q, flip] of [[a, b, false], [b, a, true]] as const) {
    for (const v of P) {
      for (const [s, e] of edges(Q)) {
        const hit = closestOnSegment(v, s, e);
        if (hit.d < best.d) best = flip ? { d: hit.d, from: hit.point, to: v } : { d: hit.d, from: v, to: hit.point };
      }
    }
  }
  return best;
}

function wallChecks(layout: Layout, c: Collector) {
  const runs = ofType(layout, 'racking_run');
  const cross = FIGURES.rackWallCross, down = FIGURES.rackWallDown;
  const walls: { id: string; what: string; poly: Point[] }[] = [];
  for (const el of layout.elements) {
    if (el.type === 'building') {
      edges(el.outline).forEach(([a, b], i) => {
        const inward = buildingEdge(el, i)?.inward;
        if (inward) walls.push({ id: el.id, what: `the wall of ${label(el)}`, poly: [a, b, add(b, scale(inward, el.wallThicknessMm)), add(a, scale(inward, el.wallThicknessMm))] });
      });
    } else if (el.type === 'wall') {
      for (const q of stripQuads([el.start, el.end], el.thicknessMm)) walls.push({ id: el.id, what: label(el), poly: q });
    }
  }
  let looked = 0;
  for (const run of runs) {
    const height = run.uprightHeightMm;
    const need = { cross: (height * cross.value) / 100, down: (height * down.value) / 100 };
    const reach = Math.max(need.cross, need.down);
    const along = rotate([1, 0], run.rotationDeg);
    const fp = runFootprint(run);
    const flagged = new Set<string>();
    let near = false;
    for (const w of walls) {
      const g = polygonGap(fp, w.poly);
      if (g.d > reach + 1) continue;
      near = true;
      // Overlaps are the overlap check's. A run touching a wall overlaps it by nothing, so it's flagged here.
      if (convexOverlap(fp, w.poly) > OVERLAP_MM || flagged.has(w.what)) continue;
      // Which way the wall is: off the end of the run (down the aisle) or behind or in front of it.
      const v = sub(g.to, g.from);
      const isEnd = Math.abs(dot(v, along)) > Math.abs(dot(v, rotate([0, 1], run.rotationDeg)));
      const f = isEnd ? down : cross;
      const want = isEnd ? need.down : need.cross;
      if (g.d < want) {
        flagged.add(w.what);
        c.warn('racking.wall', `${label(run)}: its ${isEnd ? 'end' : 'side'} is ${mm(g.d)} from ${w.what}; ${f.shown} of its ${mm(height)} uprights is ${mm(want)}`, run.id, f);
      }
    }
    if (near) looked++;
  }
  c.summary('racking.wall', 'Racking clear of walls', looked,
    runs.length ? `${looked} of ${runs.length} racking runs are within reach of a building wall or wall: ${cross.shown} across the aisle and ${down.shown} at the end of a run, from the upright height. Columns have their own check` : 'No racking',
    looked ? cross : null);
}

// --- racking and aisles against columns -------------------------------------------------

/** Every column on the plan, as a square, with what to call it. */
function columnList(layout: Layout): { id: string; what: string; poly: Point[] }[] {
  const out: { id: string; what: string; poly: Point[] }[] = [];
  for (const el of layout.elements) {
    if (el.type !== 'column' && el.type !== 'column_grid') continue;
    for (const q of columnFootprints(el)) out.push({ id: el.id, what: `a column of ${label(el)}`, poly: q });
  }
  return out;
}

/** Each row of a run on the plan, so the flue between back-to-back rows isn't counted as racking. */
function rowOutlines(run: RackingRun): Point[][] {
  const rr = (run.rotationDeg * Math.PI) / 180;
  const toW = (x: number, y: number): Point => [run.position[0] + x * Math.cos(rr) - y * Math.sin(rr), run.position[1] + x * Math.sin(rr) + y * Math.cos(rr)];
  const L = run.bays * run.bayWidthMm;
  return rackRows(run).map((r) => [toW(0, r.y0), toW(L, r.y0), toW(L, r.y1), toW(0, r.y1)]);
}

function columnClearanceChecks(layout: Layout, c: Collector) {
  const runs = ofType(layout, 'racking_run');
  const cols = columnList(layout);
  const cross = FIGURES.rackWallCross, down = FIGURES.rackWallDown;
  let looked = 0;
  for (const run of runs) {
    const need = { cross: (run.uprightHeightMm * cross.value) / 100, down: (run.uprightHeightMm * down.value) / 100 };
    const reach = Math.max(need.cross, need.down);
    const along = rotate([1, 0], run.rotationDeg);
    // Row by row, so a column standing in the flue of a back-to-back run is measured to each row beside it.
    const rows = rowOutlines(run);
    let near = false, worst: { d: number; isEnd: boolean; what: string } | null = null;
    for (const col of cols) for (const fp of rows) {
      const g = polygonGap(fp, col.poly);
      if (g.d > reach + 1) continue;
      near = true;
      // Overlaps are the overlap check's. A run touching a column overlaps it by nothing, so it's flagged here.
      if (convexOverlap(fp, col.poly) > OVERLAP_MM) continue;
      const v = sub(g.to, g.from);
      const isEnd = Math.abs(dot(v, along)) > Math.abs(dot(v, rotate([0, 1], run.rotationDeg)));
      const want = isEnd ? need.down : need.cross;
      if (g.d < want && (!worst || g.d < worst.d)) worst = { d: g.d, isEnd, what: col.what };
    }
    if (near) looked++;
    if (worst) {
      const f = worst.isEnd ? down : cross;
      c.warn('racking.column', `${label(run)}: its ${worst.isEnd ? 'end' : 'side'} is ${mm(worst.d)} from ${worst.what}; ${f.shown} of its ${mm(run.uprightHeightMm)} uprights is ${mm(worst.isEnd ? need.down : need.cross)}`, run.id, f);
    }
  }
  c.summary('racking.column', 'Racking clear of columns', looked,
    runs.length ? `${looked} of ${runs.length} racking runs are within reach of a column: ${cross.shown} across the aisle and ${down.shown} at the end of a run, from the upright height. The closest column to each run is reported` : 'No racking',
    looked ? cross : null);

  // Columns standing in aisles narrow them.
  const aisles = ofType(layout, 'aisle');
  let inAisles = 0;
  for (const a of aisles) {
    const len0 = Math.hypot(a.end[0] - a.start[0], a.end[1] - a.start[1]);
    if (len0 < 1) continue;
    const dir: Point = [(a.end[0] - a.start[0]) / len0, (a.end[1] - a.start[1]) / len0];
    const across: Point = [-dir[1], dir[0]];
    const half = a.widthMm / 2;
    let clear = a.widthMm, what: string | null = null;
    for (const col of cols) {
      const u = col.poly.map((p) => dot(sub(p, a.start), across)), t = col.poly.map((p) => dot(sub(p, a.start), dir));
      const u0 = Math.min(...u), u1 = Math.max(...u);
      if (Math.max(...t) <= 0 || Math.min(...t) >= len0 || u1 <= -half || u0 >= half) continue;
      // The wider of the two ways past it.
      const left = Math.max(0, half - u1), right = Math.max(0, u0 + half);
      const past = Math.max(left, right);
      if (past < clear) { clear = past; what = col.what; }
    }
    if (!what) continue;
    inAisles++;
    const need = a.truck ? aisleNeeded(a.truck, aisleLoad(layout, a)) : null;
    const tname = a.truck ? a.truck.name ?? a.truck.id : null;
    c.warn('aisle.column', `Aisle ${a.code}: ${what} stands in it, leaving ${mm(clear)} of its ${mm(a.widthMm)}${need && tname ? `; ${tname} needs ${mm(need.widthMm)}` : ''}`, a.id, need ? FIGURES.aisleFormula : undefined);
  }
  c.summary('aisle.column', 'Columns in aisles', aisles.length,
    aisles.length ? `${count(aisles.length, 'aisle')} against ${count(cols.length, 'column')}: a column standing in an aisle, with the width left beside it${inAisles ? '' : '. None found'}` : 'No aisles');
}

// --- racking on mezzanines -------------------------------------------------------------

/** Weight of the loads a run carries when full, in kg: every position at its load weight. */
export function runLoadKg(run: RackingRun): number {
  const preset = rackingPreset(run.rackingType);
  const rows = run.configuration === 'back_to_back' ? 2 : 1;
  const deep = Math.max(1, run.palletsDeep ?? preset.palletsDeep);
  return rows * run.bays * run.levels.length * Math.max(1, Math.floor(run.positionsPerLevel)) * deep * (run.loadWeightKg ?? preset.maxWeightKg);
}

function mezzanineChecks(layout: Layout, c: Collector) {
  const on = ofType(layout, 'racking_run').filter((r) => r.mezzanineId);
  let rated = 0;
  for (const run of on) {
    const m = findElement(layout, run.mezzanineId, 'mezzanine');
    if (!m) continue;
    const deck = mezzanineDeck(m);
    const fp = runFootprint(run);
    const off = fp.some((p) => !pointInPolygon(p, deck) && Math.min(...edges(deck).map(([s, e]) => closestOnSegment(p, s, e).d)) > OVERLAP_MM);
    if (off) c.warn('mezzanine.load', `${label(run)} stands on ${label(m)} but runs off the edge of its deck`, run.id);
    const footprintM2 = (runLength(run) * runDepth(run)) / 1e6;
    const kgPerM2 = runLoadKg(run) / footprintM2;
    if (m.loadKgPerM2 === undefined) {
      c.warn('mezzanine.load', `${label(run)} stands on ${label(m)}, which has no load rating, so its load can't be checked`, run.id);
    } else {
      rated++;
      if (kgPerM2 > m.loadKgPerM2) {
        c.warn('mezzanine.load', `${label(run)} on ${label(m)}: full, it puts about ${Math.round(kgPerM2).toLocaleString('en-GB')} kg/m² on its footprint (${Math.round(runLoadKg(run)).toLocaleString('en-GB')} kg over ${Math.round(footprintM2 * 10) / 10} m²), over the deck's ${m.loadKgPerM2.toLocaleString('en-GB')} kg/m² rating`, run.id);
      }
    }
    const b = buildingOf(layout, centroid(fp));
    const top = m.deckHeightMm + run.uprightHeightMm;
    if (b && top > b.heightMm) c.warn('mezzanine.load', `${label(run)} on ${label(m)}: its uprights reach ${mm(top)}, above the ${mm(b.heightMm)} building`, run.id);
  }
  // Racking on the floor under a deck must stay below it.
  for (const run of ofType(layout, 'racking_run').filter((r) => !r.mezzanineId)) {
    for (const m of ofType(layout, 'mezzanine')) {
      const under = m.deckHeightMm - (m.deckThicknessMm ?? 150);
      if (convexOverlap(runFootprint(run), mezzanineDeck(m)) > OVERLAP_MM && run.uprightHeightMm > under) {
        c.warn('mezzanine.load', `${label(run)} is under ${label(m)} but its ${mm(run.uprightHeightMm)} uprights go above the ${mm(under)} underside of the deck. Set it to stand on the mezzanine if it's meant to be on top`, run.id);
      }
    }
  }
  c.summary('mezzanine.load', 'Racking on mezzanines', on.length,
    on.length
      ? `${on.length} racking runs on mezzanines, ${rated} on decks with a load rating. The load is every position full at the run's load weight, spread over the run's footprint and set against the deck's uniformly distributed rating; the point loads under the uprights' base plates need the structural engineer`
      : 'No racking stands on a mezzanine');
}

// --- aisles and trucks -------------------------------------------------------------------

/** Racking runs that open onto an aisle, with the face that does. */
export function runsFacing(layout: Layout, aisle: Aisle): { run: RackingRun; face: 'front' | 'back' }[] {
  const out: { run: RackingRun; face: 'front' | 'back' }[] = [];
  const polys = outlines(layout, aisle);
  for (const run of ofType(layout, 'racking_run')) {
    for (const face of ['front', 'back'] as const) {
      if (face === 'back' && run.configuration !== 'back_to_back') continue;
      const linked = face === 'front' ? run.aisleId : run.backAisleId;
      if (linked === aisle.id || (!linked && polys.some((p) => pointInPolygon(faceProbe(run, face), p)))) out.push({ run, face });
    }
  }
  return out;
}

/** The load a truck lifts in an aisle: the pallet of the racking facing it, fork length along the pallet's depth. */
export function aisleLoad(layout: Layout, aisle: Aisle) {
  const runs = runsFacing(layout, aisle);
  let best: { lengthMm: number; widthMm: number; from: string } | null = null;
  for (const { run } of runs) {
    const face = palletFaceMm(run);
    if (face === null || !run.pallet) continue;
    const other = Math.max(run.pallet.lengthMm, run.pallet.widthMm) === face ? Math.min(run.pallet.lengthMm, run.pallet.widthMm) : Math.max(run.pallet.lengthMm, run.pallet.widthMm);
    if (!best || other > best.lengthMm) best = { lengthMm: other, widthMm: face, from: run.pallet.name ?? run.pallet.id };
  }
  return best ?? { lengthMm: 1200, widthMm: 800, from: 'a 1200 x 800 pallet carried lengthways (no pallet set on the racking)' };
}

function aisleChecks(layout: Layout, c: Collector) {
  const aisles = ofType(layout, 'aisle');
  const withTruck = aisles.filter((a) => a.truck);
  let lift = 0;
  for (const a of withTruck) {
    const t = a.truck!;
    const load = aisleLoad(layout, a);
    const need = aisleNeeded(t, load);
    const f = FIGURES.aisleFormula;
    const tname = t.name ?? t.id;
    if (!need) {
      c.warn('aisle.width', `Aisle ${a.code}: ${tname} is a very narrow aisle truck with no working aisle in its profile, so its width can't be checked`, a.id);
    } else if (a.widthMm < need.widthMm) {
      c.warn('aisle.width', `Aisle ${a.code} is ${mm(a.widthMm)} wide; ${tname} with ${load.from} needs ${mm(need.widthMm)} by ${need.formula}. The truck figures come from its profile, so put in the ones from your truck's data sheet`, a.id, f);
    }
    if (t.maxLiftMm) {
      for (const { run } of runsFacing(layout, a)) {
        lift++;
        const top = runBase(layout, run) + (run.levels[run.levels.length - 1]?.heightMm ?? 0);
        if (top > t.maxLiftMm) c.warn('aisle.lift', `${label(run)}: its top level at ${mm(top)} is above the ${mm(t.maxLiftMm)} lift height of ${tname} in aisle ${a.code}`, run.id);
      }
    }
  }
  c.summary('aisle.width', 'Aisle widths for the truck', withTruck.length,
    aisles.length ? `${withTruck.length} of ${aisles.length} aisles have a truck set; the rest weren't checked. Ast is the right-angle stacking aisle; a truck that turns into a cross aisle needs its own check` : 'No aisles',
    withTruck.length ? FIGURES.aisleFormula : null);
  c.summary('aisle.lift', 'Lift height for the top level', lift, lift ? `${count(lift, 'run')} facing an aisle with a truck that has a lift height` : 'No aisle has a truck with a lift height');
}

// --- racking that runs into things ---------------------------------------------------------

const OVERLAP_MM = 5;

/** Plan shapes racking mustn't overlap, each named, with how high they reach. */
function obstacles(layout: Layout): { id: string; what: string; poly: Point[]; top: number }[] {
  const out: { id: string; what: string; poly: Point[]; top: number }[] = [];
  for (const el of layout.elements) {
    switch (el.type) {
      case 'building':
        edges(el.outline).forEach(([a, b], i) => {
          // The wall band, inside the outline.
          const inward = buildingEdge(el, i)?.inward;
          if (inward) out.push({ id: el.id, what: `the wall of ${label(el)}`, poly: [a, b, add(b, scale(inward, el.wallThicknessMm)), add(a, scale(inward, el.wallThicknessMm))], top: el.heightMm });
        });
        break;
      case 'wall':
        for (const q of stripQuads([el.start, el.end], el.thicknessMm)) out.push({ id: el.id, what: label(el), poly: q, top: el.heightMm });
        break;
      case 'column':
      case 'column_grid':
        for (const q of columnFootprints(el)) out.push({ id: el.id, what: `a column of ${label(el)}`, poly: q, top: el.heightMm });
        break;
      case 'door':
        for (const q of outlines(layout, el)) out.push({ id: el.id, what: `door ${doorLabel(el)}`, poly: q, top: (el.sillHeightMm ?? 0) + el.heightMm });
        break;
      case 'conveyor':
        // Spirals are round: their outline is a polygon with many sides, still convex.
        for (const q of outlines(layout, el)) out.push({ id: el.id, what: label(el), poly: q, top: Math.max(el.heightMm, el.endHeightMm ?? 0) + 300 });
        break;
      case 'equipment':
        for (const q of outlines(layout, el)) out.push({ id: el.id, what: label(el), poly: q, top: el.heightMm });
        break;
      default:
        break;
    }
  }
  return out;
}


function overlapChecks(layout: Layout, c: Collector) {
  const runs = ofType(layout, 'racking_run');
  const obs = obstacles(layout);
  for (let i = 0; i < runs.length; i++) {
    const run = runs[i];
    // Each row on its own, so the flue between back-to-back rows isn't counted as racking.
    const rows = rowOutlines(run);
    const hit = new Set<string>();
    // A run on a deck only meets what reaches up past the deck.
    const base = runBase(layout, run);
    for (const o of obs) {
      if (hit.has(o.what) || o.top <= base) continue;
      if (rows.some((r) => convexOverlap(r, o.poly) > OVERLAP_MM)) {
        hit.add(o.what);
        c.warn('racking.overlap', `${label(run)} runs into ${o.what}`, run.id);
      }
    }
    for (let j = i + 1; j < runs.length; j++) {
      // A run on a deck and one on the floor below are checked against the deck instead.
      if ((run.mezzanineId ?? '') !== (runs[j].mezzanineId ?? '')) continue;
      if (convexOverlap(runFootprint(run), runFootprint(runs[j])) > OVERLAP_MM) {
        c.warn('racking.overlap', `${label(run)} overlaps ${label(runs[j])}`, run.id);
      }
    }
  }
  c.summary('racking.overlap', 'Racking clear of walls, columns, doors and other racking', runs.length,
    runs.length ? `${count(runs.length, 'racking run')} against the building walls, walls, columns, doors, other runs, conveyors and equipment, as drawn on the plan. Clearances round them aren't checked` : 'No racking');
}

/** Run every standards check. */
export function standardsChecks(layout: Layout, library: ComponentLibrary = []): CheckResult {
  const c = new Collector();
  dockChecks(layout, library, c);
  shelterChecks(layout, c);
  sprinklerChecks(layout, c);
  aisleChecks(layout, c);
  overlapChecks(layout, c);
  wallChecks(layout, c);
  columnClearanceChecks(layout, c);
  mezzanineChecks(layout, c);
  mappingChecks(layout, c);
  resultsChecks(layout, c);
  yardChecks(layout, library, c);
  return { issues: c.issues, checked: c.checked };
}

/** A check, what it looks at, and the figures it uses. For describing the checks to people and agents. */
export interface CheckInfo {
  id: string;
  title: string;
  /** What it looks at and when it runs. */
  looksAt: string;
  figures: CheckRef[];
}

const refs = (...keys: (keyof typeof FIGURES)[]) => keys.map((k) => refOf(FIGURES[k]));

/** Every check standardsChecks runs, in order. */
export const CHECKS: CheckInfo[] = [
  { id: 'dock.centres', title: 'Dock door centres', looksAt: 'Neighbouring dock doors on the same wall: overlapping doors always, centres against the regional minimum when the site (or the door\'s component) has a region', figures: refs('dockCentresNa', 'dockCentresEu') },
  { id: 'dock.height', title: 'Dock heights', looksAt: 'Each dock door\'s sill height against the regional range', figures: refs('dockHeightNa', 'dockHeightEu') },
  { id: 'door.width', title: 'Door clear widths', looksAt: 'Dock and personnel doors against the regional minimum width, and levellers wider than their door', figures: refs('dockDoorWidthNa', 'dockDoorWidthEu', 'doorClearWidthNa', 'doorClearWidthUk', 'doorClearWidthEu') },
  { id: 'dock.shelter', title: 'Dock shelters and seals', looksAt: 'Dock doors with a shelter or seal set: neighbouring shelters on the same wall overlapping at the door centres, and seals too shallow for an edge-of-dock leveller', figures: refs('sealEdgeOfDock') },
  { id: 'sprinkler.clearance', title: 'Clearance to sprinkler deflectors', looksAt: 'In buildings marked as sprinklered: the top of each run\'s loads (deck height, top level and load height) against the deflectors (300 mm below the building height when not set)', figures: refs('sprinklerClearanceNa', 'sprinklerClearanceEu') },
  { id: 'sprinkler.flue', title: 'Flue spaces', looksAt: 'In sprinklered buildings: the flue between the rows of back-to-back runs and between separate runs standing back to back within 1 m, the gap between loads side by side in a bay, and between the loads of runs standing end to end within 1 m', figures: refs('flueLongitudinalNa', 'flueLongitudinalEu', 'flueTransverseNa', 'flueTransverseEu') },
  { id: 'aisle.width', title: 'Aisle widths for the truck', looksAt: 'Aisles with a truck profile: the width against the right-angle stacking aisle for the truck and the pallet of the racking facing the aisle', figures: refs('aisleFormula') },
  { id: 'aisle.lift', title: 'Lift height for the top level', looksAt: 'The top level of each run facing an aisle with a truck, against the truck\'s lift height', figures: [] },
  { id: 'racking.overlap', title: 'Racking clear of walls, columns, doors and other racking', looksAt: 'Each row of racking against building walls, walls, columns, doors, conveyors, equipment and other runs on the same floor, as drawn', figures: [] },
  { id: 'racking.wall', title: 'Racking clear of walls', looksAt: 'The gap from each run to building walls and walls: a percentage of the upright height across the aisle and at the end of a run', figures: refs('rackWallCross', 'rackWallDown') },
  { id: 'racking.column', title: 'Racking clear of columns', looksAt: 'The gap from each run to the nearest columns: a percentage of the upright height across the aisle and at the end of a run, as for walls', figures: refs('rackWallCross', 'rackWallDown') },
  { id: 'aisle.column', title: 'Columns in aisles', looksAt: 'Columns standing in an aisle, with the width left beside them, against the truck\'s aisle when the aisle has one', figures: refs('aisleFormula') },
  { id: 'mezzanine.load', title: 'Racking on mezzanines', looksAt: 'Runs standing on a mezzanine: inside the deck, full load over the footprint against the deck\'s rating, uprights below the building; floor runs reaching into a deck above', figures: [] },
  { id: 'mapping.grid', title: 'Temperature mapping logger grid', looksAt: 'Each mapping study\'s logger positions: inside its zone, and no point of the zone further from a logger than a 10 m grid allows; temperature controlled zones without a study', figures: refs('whoGrid') },
  { id: 'mapping.heights', title: 'Temperature mapping logger heights', looksAt: 'The heights at each grid position against the WHO heights for the ceiling', figures: refs('whoHeights') },
  { id: 'mapping.results', title: 'Temperature mapping results', looksAt: 'Studies with readings: readings outside the zone\'s temperature range, loggers with no readings, readings shorter than the planned study', figures: [] },
  { id: 'yard.swept', title: 'Swept paths', looksAt: 'Each swept path, driven with its corners rounded to the vehicle\'s tightest turn, forwards and on any reversing leg: where the vehicle\'s body hits a building, wall, column, kerb, parking or trailer bay (not the bay it starts or ends in), gate post or equipment; turns tighter than the vehicle can make; a trailer past 90° to its tractor; reversing, steering tighter than the vehicle can and a swing at the start. Reversing is worked out approximately', figures: [] },
  { id: 'yard.dock', title: 'Reversing onto dock doors', looksAt: 'Each swept path with a reversing leg: the dock door it backs onto, how square the trailer arrives against what the leveller\'s lip allows, how far off centre against the leveller\'s width, how far out it stops, and sight or blind side for the region\'s cabs', figures: refs('dockLip') },
  { id: 'yard.apron', title: 'Apron in front of dock doors', looksAt: 'The clear depth straight out from each dock door, across its width, to the nearest obstacle or the site boundary, against the design vehicle\'s length plus room to manoeuvre', figures: refs('apronNa', 'apronEu') },
  { id: 'yard.bays', title: 'Trailer bays for the vehicle', looksAt: 'Trailer bays and HGV parking: the bay length against the trailer (or the whole vehicle for bays with tractors) and the regional bay width', figures: refs('bayWidthNa', 'bayWidthEu', 'bayLengthNa', 'bayLengthEu') },
];
