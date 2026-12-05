/**
 * Checks of a layout against published figures: dock door centres and heights, door widths,
 * sprinkler clearance and flue spaces, aisle widths against a truck's turning space, and racking
 * that runs into walls, columns, doors or other racking. Each problem names the figure it used,
 * where the figure came from and whether it's confirmed. Each check also says what it looked at,
 * so the editor and the MCP server can list what was checked. None of this says a layout complies
 * with anything: it says what was checked and what was flagged.
 */
import { type ComponentLibrary, findComponent } from './components';
import { RACKING_PRESETS } from './defaults';
import { buildingEdge, ofType, outlines, stripQuads } from './geometry';
import { faceProbe, palletFaceMm, rackRows, runFootprint, UPRIGHT_MM } from './racking';
import {
  type CheckRef, type Figure, FIGURES, aisleNeeded, figureFor, figureNote, refOf,
} from './standards';
import type { Aisle, Building, Door, Layout, Point, RackingRun, SiteRegion } from './types';
import { add, centroid, convexOverlap, edges, pointInPolygon, scale } from './vec2';
import { mappingChecks } from './mapping';
import { resultsChecks } from './results';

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
    pairs ? `${pairs} pairs of neighbouring dock doors${noRegion ? `; ${noRegion} not checked against a figure because the site has no region` : ''}` : 'No neighbouring dock doors',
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
    docks.length ? `${heights} dock doors${heightsSkipped ? `; ${heightsSkipped} not checked because the site has no region (set it under Site)` : ''}` : 'No dock doors', hf);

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
    `${widths} dock and personnel doors${widthsSkipped ? `; ${widthsSkipped} not checked because the site has no region` : ''}. The width is the opening as drawn; take off the frame and any door leaf to get the clear width`, wf);
}

// --- sprinklers and flues --------------------------------------------------------------

/** Height of the top of the loads on a run: the top level plus the load. */
export function topOfLoad(run: RackingRun): number {
  const top = run.levels[run.levels.length - 1]?.heightMm ?? 0;
  const load = run.loadHeightMm ?? (run.rackingType === 'shelving' ? 300 : 1400);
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
    const gap = deflector - topOfLoad(run);
    if (gap < cf.value) {
      c.warn('sprinkler.clearance', `${label(run)}: the top of its loads at ${mm(topOfLoad(run))} is ${mm(gap)} below the sprinkler deflectors at ${mm(deflector)}, under the ${mm(cf.value)} clearance${b.sprinklers.inRack ? ' (the building has in-rack sprinklers, which may allow it)' : '; in-rack sprinklers may be needed'}`, run.id, cf);
    }
    if (run.configuration === 'back_to_back') {
      b2b++;
      const flue = run.flueGapMm ?? RACKING_PRESETS[run.rackingType].flueGapMm;
      if (flue < lf.value) c.warn('sprinkler.flue', `${label(run)}: the flue between its rows is ${mm(flue)}, under the ${lf.name} of ${mm(lf.value)}`, run.id, lf);
    }
    // Transverse flue: the gap between loads side by side in a bay, for pallet racking with a pallet set.
    const face = palletFaceMm(run);
    if (face !== null && (run.rackingType === 'selective_pallet' || run.rackingType === 'very_narrow_aisle')) {
      transverse++;
      const n = Math.max(1, Math.floor(run.positionsPerLevel));
      const gap = (run.bayWidthMm - UPRIGHT_MM - n * face) / (n + 1);
      if (gap < tf.value) c.warn('sprinkler.flue', `${label(run)}: loads in a bay are about ${mm(gap)} apart, under the ${tf.name} of ${mm(tf.value)}`, run.id, tf);
    }
  }
  const none = !sprinklered.length;
  c.summary('sprinkler.clearance', 'Clearance to sprinkler deflectors', runs,
    none ? 'No building is marked as sprinklered (set it on the building)'
      : `${runs} racking runs in sprinklered buildings${assumed ? `; ${assumed} with the deflectors taken as 300 mm below the building height because it isn't set` : ''}. Top of load is the top level plus the load height`,
    none ? null : cf);
  c.summary('sprinkler.flue', 'Flue spaces', b2b + transverse,
    none ? 'No building is marked as sprinklered' : `${b2b} back-to-back runs for the longitudinal flue, ${transverse} runs with a pallet set for the transverse flue. Flues between separate runs aren't checked`,
    none ? null : lf);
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
        const top = run.levels[run.levels.length - 1]?.heightMm ?? 0;
        if (top > t.maxLiftMm) c.warn('aisle.lift', `${label(run)}: its top level at ${mm(top)} is above the ${mm(t.maxLiftMm)} lift height of ${tname} in aisle ${a.code}`, run.id);
      }
    }
  }
  c.summary('aisle.width', 'Aisle widths for the truck', withTruck.length,
    aisles.length ? `${withTruck.length} of ${aisles.length} aisles have a truck set; the rest weren't checked. Ast is the right-angle stacking aisle; a truck that turns into a cross aisle needs its own check` : 'No aisles',
    withTruck.length ? FIGURES.aisleFormula : null);
  c.summary('aisle.lift', 'Lift height for the top level', lift, lift ? `${lift} runs facing an aisle with a truck that has a lift height` : 'No aisle has a truck with a lift height');
}

// --- racking that runs into things ---------------------------------------------------------

const OVERLAP_MM = 5;

/** Plan shapes racking mustn't overlap, each named. */
function obstacles(layout: Layout): { id: string; what: string; poly: Point[] }[] {
  const out: { id: string; what: string; poly: Point[] }[] = [];
  for (const el of layout.elements) {
    switch (el.type) {
      case 'building':
        edges(el.outline).forEach(([a, b], i) => {
          // The wall band, inside the outline.
          const inward = buildingEdge(el, i)?.inward;
          if (inward) out.push({ id: el.id, what: `the wall of ${label(el)}`, poly: [a, b, add(b, scale(inward, el.wallThicknessMm)), add(a, scale(inward, el.wallThicknessMm))] });
        });
        break;
      case 'wall':
        for (const q of stripQuads([el.start, el.end], el.thicknessMm)) out.push({ id: el.id, what: label(el), poly: q });
        break;
      case 'column':
      case 'column_grid':
        for (const q of columnSquares(el)) out.push({ id: el.id, what: `a column of ${label(el)}`, poly: q });
        break;
      case 'door':
        for (const q of outlines(layout, el)) out.push({ id: el.id, what: `door ${doorLabel(el)}`, poly: q });
        break;
      case 'conveyor':
        // Spirals are round: their outline is a polygon with many sides, still convex.
        for (const q of outlines(layout, el)) out.push({ id: el.id, what: label(el), poly: q });
        break;
      case 'equipment':
        for (const q of outlines(layout, el)) out.push({ id: el.id, what: label(el), poly: q });
        break;
      default:
        break;
    }
  }
  return out;
}

function columnSquares(el: Extract<Layout['elements'][number], { type: 'column' | 'column_grid' }>): Point[][] {
  const sq = (c: Point, rot: number): Point[] => {
    const hw = el.widthMm / 2, hd = el.depthMm / 2;
    const r = (rot * Math.PI) / 180, co = Math.cos(r), si = Math.sin(r);
    return ([[-hw, -hd], [hw, -hd], [hw, hd], [-hw, hd]] as Point[]).map(([x, y]) => [c[0] + x * co - y * si, c[1] + x * si + y * co] as Point);
  };
  if (el.type === 'column') return [sq(el.position, 0)];
  const out: Point[][] = [];
  const r = (el.rotationDeg * Math.PI) / 180, co = Math.cos(r), si = Math.sin(r);
  for (let i = 0; i < el.countX; i++) {
    for (let j = 0; j < el.countY; j++) {
      const x = i * el.spacingXMm, y = j * el.spacingYMm;
      out.push(sq([el.origin[0] + x * co - y * si, el.origin[1] + x * si + y * co], el.rotationDeg));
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
    const rows = rackRows(run).map((r) => {
      const toW = (x: number, y: number): Point => {
        const rr = (run.rotationDeg * Math.PI) / 180;
        return [run.position[0] + x * Math.cos(rr) - y * Math.sin(rr), run.position[1] + x * Math.sin(rr) + y * Math.cos(rr)];
      };
      const L = run.bays * run.bayWidthMm;
      return [toW(0, r.y0), toW(L, r.y0), toW(L, r.y1), toW(0, r.y1)];
    });
    const hit = new Set<string>();
    for (const o of obs) {
      if (hit.has(o.what)) continue;
      if (rows.some((r) => convexOverlap(r, o.poly) > OVERLAP_MM)) {
        hit.add(o.what);
        c.warn('racking.overlap', `${label(run)} runs into ${o.what}`, run.id);
      }
    }
    for (let j = i + 1; j < runs.length; j++) {
      if (convexOverlap(runFootprint(run), runFootprint(runs[j])) > OVERLAP_MM) {
        c.warn('racking.overlap', `${label(run)} overlaps ${label(runs[j])}`, run.id);
      }
    }
  }
  c.summary('racking.overlap', 'Racking clear of walls, columns, doors and other racking', runs.length,
    runs.length ? `${runs.length} racking runs against the building walls, walls, columns, doors, other runs, conveyors and equipment, as drawn on the plan. Clearances round them aren't checked` : 'No racking');
}

/** Run every standards check. */
export function standardsChecks(layout: Layout, library: ComponentLibrary = []): CheckResult {
  const c = new Collector();
  dockChecks(layout, library, c);
  sprinklerChecks(layout, c);
  aisleChecks(layout, c);
  overlapChecks(layout, c);
  mappingChecks(layout, c);
  resultsChecks(layout, c);
  return { issues: c.issues, checked: c.checked };
}
