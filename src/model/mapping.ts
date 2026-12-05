/**
 * Temperature mapping studies: a grid of loggers for a zone, from the WHO guidance (TRS 992
 * Annex 5, Supplement 8), and the checks of a study against it. The grid is a starting point the
 * person then moves by hand; FinnDraw doesn't hold results yet.
 */
import type { Collector } from './checks';
import { doorPlace, findElement, ofType } from './geometry';
import { ID_PREFIX, newId } from './ids';
import { FIGURES, refOf, whoLoggerHeights } from './standards';
import type { Layout, LoggerPurpose, MappingLogger, MappingStudy, Point, Zone } from './types';
import { add, area, bounds, centroid, dist, pointInPolygon, scale, tidyPoint } from './vec2';

export const DEFAULT_GRID_MM = 10000;
/** Used when a zone isn't in a building and the study has no ceiling height. */
export const DEFAULT_CEILING_MM = 3600;

/** The ceiling a study maps up to: its own, else the height of the building round the zone. */
export function studyCeiling(layout: Layout, study: Pick<MappingStudy, 'ceilingHeightMm' | 'zoneId'>): number {
  if (study.ceilingHeightMm) return study.ceilingHeightMm;
  const zone = findElement(layout, study.zoneId, 'zone');
  if (!zone) return DEFAULT_CEILING_MM;
  const c = centroid(zone.polygon);
  return ofType(layout, 'building').find((b) => pointInPolygon(c, b.outline))?.heightMm ?? DEFAULT_CEILING_MM;
}

/** Grid points for a zone: cell centres of a grid no coarser than spacingMm, inside the polygon. */
export function gridPoints(polygon: Point[], spacingMm: number): Point[] {
  const b = bounds(polygon);
  if (!b || spacingMm <= 0) return [];
  const w = b.max[0] - b.min[0], h = b.max[1] - b.min[1];
  const nx = Math.max(1, Math.ceil(w / spacingMm - 1e-9)), ny = Math.max(1, Math.ceil(h / spacingMm - 1e-9));
  const out: Point[] = [];
  for (let j = 0; j < ny; j++) {
    for (let i = 0; i < nx; i++) {
      const p: Point = tidyPoint([b.min[0] + ((i + 0.5) * w) / nx, b.min[1] + ((j + 0.5) * h) / ny]);
      if (pointInPolygon(p, polygon)) out.push(p);
    }
  }
  // A narrow or odd zone can have no cell centre inside it; map its middle instead.
  if (!out.length) out.push(tidyPoint(centroid(polygon)));
  return out;
}

const pad = (n: number) => String(n).padStart(2, '0');

/** Loggers at one position, one per height, labelled L03-1 upwards. */
export function loggerColumn(prefix: string, position: Point, heights: number[], purpose: LoggerPurpose = 'grid'): MappingLogger[] {
  return heights.map((heightMm, k) => ({ id: newId(ID_PREFIX.logger), label: `${prefix}-${k + 1}`, position, heightMm, ...(purpose === 'grid' ? {} : { purpose }) }));
}

export interface PlanOptions {
  spacingMm?: number;
  ceilingHeightMm?: number;
  /** Add a position just inside each door into the zone, as WHO asks. Default true. */
  doors?: boolean;
}

/**
 * Loggers for a zone from the WHO guidance: a grid one every spacingMm (5 to 10 m), WHO heights for
 * the ceiling at each point, and a position just inside each door into the zone.
 */
export function planLoggers(layout: Layout, zone: Zone, o: PlanOptions = {}): MappingLogger[] {
  const spacing = o.spacingMm ?? DEFAULT_GRID_MM;
  const ceiling = o.ceilingHeightMm ?? studyCeiling(layout, { zoneId: zone.id });
  const heights = whoLoggerHeights(ceiling);
  const out: MappingLogger[] = [];
  gridPoints(zone.polygon, spacing).forEach((p, i) => out.push(...loggerColumn(`L${pad(i + 1)}`, p, heights)));
  if (o.doors !== false) {
    let n = 0;
    for (const d of ofType(layout, 'door')) {
      const place = doorPlace(layout, d);
      if (!place) continue;
      for (const side of [1, -1]) {
        const inside = tidyPoint(add(place.center, scale(place.edge.inward, side * 1500)));
        if (!pointInPolygon(inside, zone.polygon)) continue;
        out.push(...loggerColumn(`D${pad(++n)}`, inside, heights, 'door'));
        break;
      }
    }
  }
  return out;
}

/** Positions in a study, with the loggers at each, in label order. */
export function loggerPositions(study: MappingStudy): { position: Point; prefix: string; loggers: MappingLogger[] }[] {
  const out: { position: Point; prefix: string; loggers: MappingLogger[] }[] = [];
  for (const l of study.loggers) {
    const at = out.find((g) => dist(g.position, l.position) < 1);
    if (at) at.loggers.push(l);
    else out.push({ position: l.position, prefix: l.label.split('-')[0], loggers: [l] });
  }
  for (const g of out) g.loggers.sort((a, b) => a.heightMm - b.heightMm);
  return out;
}

/** The farthest any point of a polygon is from the nearest of some positions, sampled on a fine grid. */
export function farthestFrom(polygon: Point[], positions: Point[]): { d: number; at: Point } {
  const b = bounds(polygon);
  if (!b || !positions.length) return { d: Infinity, at: [0, 0] };
  const step = Math.max(250, Math.sqrt(area(polygon) / 6000));
  let best = { d: 0, at: b.min };
  const consider = (p: Point) => {
    if (!pointInPolygon(p, polygon)) return;
    let d = Infinity;
    for (const q of positions) d = Math.min(d, dist(p, q));
    if (d > best.d) best = { d, at: p };
  };
  for (let y = b.min[1] + step / 2; y < b.max[1]; y += step) for (let x = b.min[0] + step / 2; x < b.max[0]; x += step) consider([x, y]);
  // Corners matter most, so try them too (nudged inside).
  const c = centroid(polygon);
  for (const v of polygon) consider(add(v, scale([c[0] - v[0], c[1] - v[1]], 0.002)));
  return best;
}

const m = (v: number) => `${(Math.round(v / 100) / 10).toLocaleString('en-GB')} m`;

/** Checks of each mapping study against the WHO guidance. */
export function mappingChecks(layout: Layout, c: Collector) {
  const studies = ofType(layout, 'mapping_study');
  const gf = FIGURES.whoGrid, hf = FIGURES.whoHeights;
  // On a square grid of side s a point is at most s/√2 from a logger.
  const reach = gf.max / Math.SQRT2;
  let loggers = 0, positions = 0;
  for (const s of studies) {
    const name = s.name;
    loggers += s.loggers.length;
    const zone = findElement(layout, s.zoneId, 'zone');
    const groups = loggerPositions(s);
    positions += groups.length;
    if (!zone) {
      c.warn('mapping.grid', `${name} isn't tied to a zone, so its grid can't be checked`, s.id);
      continue;
    }
    const outside = groups.filter((g) => !pointInPolygon(g.position, zone.polygon));
    if (outside.length) c.warn('mapping.grid', `${name}: ${outside.map((g) => g.prefix).slice(0, 6).join(', ')} ${outside.length === 1 ? 'is' : 'are'} outside ${zone.name}`, s.id);
    const far = farthestFrom(zone.polygon, groups.map((g) => g.position));
    if (far.d > reach + 1) {
      c.warn('mapping.grid', `${name}: part of ${zone.name} near (${m(far.at[0])}, ${m(far.at[1])}) is ${m(far.d)} from the nearest logger; a grid one every 10 m leaves no point more than ${m(reach)} from one (WHO allows 20 to 30 m in very large stores, with a reason)`, s.id, gf);
    }
    const ceiling = studyCeiling(layout, s);
    for (const g of groups) {
      if (g.loggers.every((l) => l.purpose && l.purpose !== 'grid')) continue;
      const hs = g.loggers.map((l) => l.heightMm);
      const missing: string[] = [];
      if (ceiling <= 3600) {
        const near = (t: number) => hs.some((h) => Math.abs(h - t) <= 300);
        if (!hs.some((h) => h <= 300)) missing.push('at floor level');
        if (!near(1200)) missing.push('at 1.2 m');
        const top = Math.min(3000, ceiling - 300);
        if (top > 1500 && !near(top)) missing.push(`at ${m(top)}`);
      } else {
        if (!hs.some((h) => h <= 600)) missing.push('at the bottom (0.6 m or lower)');
        if (!hs.some((h) => h >= ceiling - 1200)) missing.push(`at the top (within 1.2 m of the ${m(ceiling)} ceiling)`);
        const gaps = hs.slice(1).map((h, i) => h - hs[i]);
        if (gaps.some((x) => x > 2000)) missing.push('in the middle (a gap over 2 m between loggers)');
      }
      if (missing.length) c.warn('mapping.heights', `${name}: position ${g.prefix} has no logger ${missing.join(', ')}`, s.id, hf);
    }
  }
  const cold = ofType(layout, 'zone').filter((z) => ['chilled', 'frozen'].includes(z.zoneType) || z.temperatureRangeC);
  const unmapped = cold.filter((z) => !studies.some((s) => s.zoneId === z.id));
  const note = studies.length
    ? `${loggers} loggers at ${positions} positions in ${studies.length} ${studies.length === 1 ? 'study' : 'studies'}. Coverage and heights are FinnDraw's reading of the WHO guidance`
    : 'No mapping studies';
  const extra = unmapped.length ? `. ${unmapped.length} temperature controlled ${unmapped.length === 1 ? 'zone has' : 'zones have'} no study (${unmapped.slice(0, 4).map((z) => z.name).join(', ')})` : '';
  c.checked.push({ id: 'mapping.grid', title: 'Temperature mapping logger grid', checked: positions, flagged: c.issues.filter((i) => i.check === 'mapping.grid').length, note: note + extra, ref: studies.length ? refOf(gf) : undefined });
  c.checked.push({ id: 'mapping.heights', title: 'Temperature mapping logger heights', checked: positions, flagged: c.issues.filter((i) => i.check === 'mapping.heights').length, note: studies.length ? `Heights at each grid position against WHO: floor, 1.2 m and 3.0 m up to a 3.6 m ceiling, a vertical array above` : 'No mapping studies', ref: studies.length ? refOf(hf) : undefined });
}

/** A new study for a zone, with WHO loggers, as an element input for addElement. */
export function mappingStudyInput(layout: Layout, zone: Zone, o: PlanOptions & { name?: string } = {}) {
  const ceiling = o.ceilingHeightMm;
  const cold = zone.zoneType === 'chilled' || zone.zoneType === 'frozen';
  return {
    type: 'mapping_study' as const,
    name: o.name ?? `${zone.name} mapping`,
    zoneId: zone.id,
    gridSpacingMm: o.spacingMm ?? DEFAULT_GRID_MM,
    ...(ceiling ? { ceilingHeightMm: ceiling } : {}),
    // WHO: at least seven days for ambient stores, 24 to 72 hours for cold rooms.
    durationHours: cold ? 72 : 168,
    loggers: planLoggers(layout, zone, o),
  };
}

const samePlace = (a: Point, b: Point) => dist(a, b) < 1;

/** The loggers at one position, relabelled by height and keeping the ids of heights that stay. */
export function setPositionHeights(study: MappingStudy, position: Point, heights: number[]): void {
  const here = study.loggers.filter((l) => samePlace(l.position, position));
  const first = here[0];
  if (!first) return;
  const prefix = first.label.split('-')[0];
  const purpose = first.purpose;
  const sorted = [...new Set(heights.map((h) => Math.round(h)))].sort((a, b) => a - b);
  const kept = sorted.map((h, k) => {
    const old = here.find((l) => l.heightMm === h);
    return { id: old?.id ?? newId(ID_PREFIX.logger), label: `${prefix}-${k + 1}`, position: first.position, heightMm: h, ...(purpose ? { purpose } : {}) };
  });
  const at = study.loggers.indexOf(first);
  const rest = study.loggers.filter((l) => !samePlace(l.position, position));
  rest.splice(Math.min(at, rest.length), 0, ...kept);
  study.loggers = rest;
  pruneResults(study);
}

/** Add a position with loggers at the given heights, named with the next free number (L07, D02...). */
export function addLoggerPosition(study: MappingStudy, position: Point, heights: number[], purpose: LoggerPurpose = 'grid'): string {
  const letter = purpose === 'door' ? 'D' : purpose === 'grid' ? 'L' : 'X';
  const used = new Set(study.loggers.map((l) => l.label.split('-')[0]));
  let n = 1;
  while (used.has(`${letter}${pad(n)}`)) n++;
  const prefix = `${letter}${pad(n)}`;
  study.loggers.push(...loggerColumn(prefix, tidyPoint(position), heights, purpose));
  return prefix;
}

export function removeLoggerPosition(study: MappingStudy, position: Point): void {
  study.loggers = study.loggers.filter((l) => !samePlace(l.position, position));
  pruneResults(study);
}

/** Drop readings for loggers no longer in the study. */
export function pruneResults(study: MappingStudy): void {
  if (!study.results) return;
  const ids = new Set(study.loggers.map((l) => l.id));
  study.results.series = study.results.series.filter((s) => ids.has(s.loggerId));
  if (!study.results.series.length) delete study.results;
}

export function setPositionPurpose(study: MappingStudy, position: Point, purpose: LoggerPurpose): void {
  study.loggers = study.loggers.map((l) => {
    if (!samePlace(l.position, position)) return l;
    const { purpose: _p, ...rest } = l;
    return purpose === 'grid' ? rest : { ...rest, purpose };
  });
}
