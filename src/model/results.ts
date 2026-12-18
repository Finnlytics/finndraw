/**
 * Results of a temperature mapping study: logger readings kept on the study, the minimum, maximum,
 * mean and mean kinetic temperature of each logger, readings outside the zone's range, and the
 * values a heat map over the plan is drawn from. Plain TypeScript; the readings stay in the layout.
 */
import type { Collector } from './checks';
import { zoneSettings } from './defaults';
import { findElement } from './geometry';
import { loggerPositions } from './mapping';
import { formatInZone, isoInZone, localTimes, normaliseZone, wallToInstant, zoneLabel } from './timezones';
import type { Layout, LoggerReadings, MappingLogger, MappingResults, MappingStudy, Point, TemperatureRange } from './types';
import { bounds, dist, pointInPolygon } from './vec2';

/**
 * Readings for one logger as read from a file: times as instants in milliseconds (or as written,
 * read as if UTC, when no zone is given to `setReadings`), with the zone they were read in.
 */
export interface ReadingsInput {
  loggerId: string;
  source?: string;
  serial?: string;
  timeZone?: string;
  zoneFromFile?: boolean;
  times: number[];
  c: number[];
}

/** Lowest and highest of a long list (spreading a week of readings into Math.min can overflow the stack). */
export const minOf = (v: number[]) => v.reduce((a, b) => (b < a ? b : a), Infinity);
export const maxOf = (v: number[]) => v.reduce((a, b) => (b > a ? b : a), -Infinity);

const isoOf = (ms: number) => new Date(ms).toISOString().slice(0, 19);
const msOf = (iso: string) => Date.parse(`${iso}Z`);
const round2 = (v: number) => Math.round(v * 100) / 100;

/** A logger's readings with times in milliseconds. */
export function seriesTimes(results: MappingResults, s: LoggerReadings): number[] {
  const t0 = msOf(results.start);
  return s.t.map((t) => t0 + t * 1000);
}

/**
 * Put readings on a study, replacing any it already had for the same loggers. Readings are sorted
 * by time, times rounded to the second and temperatures to 0.01 °C. `timeZone` is the zone the
 * study shows its times in; with it the items' times are instants. Readings already on the study
 * from before FinnDraw read time zones (kept as written) are read in that zone too, so every
 * logger is on the same clock. Without it, the study keeps the zone it had, if any.
 */
export function setReadings(study: MappingStudy, items: ReadingsInput[], o: { timeZone?: string } = {}): void {
  const old = study.results;
  const zone = normaliseZone(o.timeZone) ?? old?.timeZone;
  const asWritten = !!old && !old.timeZone && !!zone;
  const keep: ReadingsInput[] = old
    ? old.series.filter((s) => !items.some((i) => i.loggerId === s.loggerId)).map((s) => {
      const t = seriesTimes(old, s);
      return {
        loggerId: s.loggerId, source: s.source, serial: s.serial, c: s.c,
        ...(asWritten ? { times: localTimes(zone!, t).times as number[], timeZone: zone } : { times: t, timeZone: s.timeZone, zoneFromFile: s.zoneFromFile }),
      };
    })
    : [];
  const all = [...keep, ...items].filter((i) => i.times.length && study.loggers.some((l) => l.id === i.loggerId));
  if (!all.length) {
    delete study.results;
    return;
  }
  const start = Math.floor(minOf(all.map((i) => minOf(i.times))) / 1000) * 1000;
  const order = (id: string) => study.loggers.findIndex((l) => l.id === id);
  study.results = {
    start: isoOf(start),
    ...(zone ? { timeZone: zone } : {}),
    series: all.sort((a, b) => order(a.loggerId) - order(b.loggerId)).map((i) => {
      const idx = i.times.map((_, k) => k).sort((a, b) => i.times[a] - i.times[b]);
      return {
        loggerId: i.loggerId,
        ...(i.source ? { source: i.source } : {}),
        ...(i.serial ? { serial: i.serial } : {}),
        ...(zone && i.timeZone ? { timeZone: i.timeZone, zoneFromFile: !!i.zoneFromFile } : {}),
        t: idx.map((k) => Math.round((i.times[k] - start) / 1000)),
        c: idx.map((k) => round2(i.c[k])),
      };
    }),
  };
}

/** A time on a study, in the zone its times are shown in (with the offset at the time), or as written for older results. */
export function studyTime(results: MappingResults | undefined, ms: number, o: { seconds?: boolean } = {}): string {
  return formatInZone(ms, results?.timeZone, o);
}

/** A time on a study as ISO 8601: with its offset when the study has a zone, without one when it's kept as written. */
export function studyIso(results: MappingResults | undefined, ms: number): string {
  return results?.timeZone ? isoInZone(ms, results.timeZone) : isoOf(ms);
}

/**
 * A time given for a study, as a person or a sheet writes it: ISO 8601 with an offset or Z is that instant; without
 * one it's a time in the study's zone (or as the loggers wrote it, for older results). Null when it isn't a time.
 */
export function parseStudyTime(results: MappingResults | undefined, text: string): number | null {
  const m = text.trim().match(/^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?)(Z|[+-]\d{2}:?\d{2})?$/i);
  if (!m) return null;
  const wall = Date.parse(`${m[1]}T${m[2]}Z`);
  if (Number.isNaN(wall)) return null;
  if (m[3]) {
    const ms = Date.parse(`${m[1]}T${m[2]}${m[3].toUpperCase() === 'Z' ? 'Z' : m[3].replace(/^([+-]\d{2})(\d{2})$/, '$1:$2')}`);
    return Number.isNaN(ms) ? null : ms;
  }
  return results?.timeZone ? wallToInstant(results.timeZone, wall).ms : wall;
}

/** A time on a study as a sheet keeps it: ISO 8601 with the offset in the study's zone, or with Z for older results kept as written. */
export function studyInstant(results: MappingResults | undefined, ms: number): string {
  return results?.timeZone ? isoInZone(ms, results.timeZone) : `${isoOf(ms)}Z`;
}

/** What a study's times are in, for a person to read. */
export function studyZoneText(results: MappingResults | undefined): string {
  return results?.timeZone ? zoneLabel(results.timeZone) : 'As the loggers wrote them (no time zone)';
}

/** How the loggers' files were read: each zone, whether the file said it or it was chosen, and how many loggers. */
export function readIn(results: MappingResults | undefined): { timeZone: string; fromFile: boolean; loggers: number }[] {
  const out: { timeZone: string; fromFile: boolean; loggers: number }[] = [];
  if (!results?.timeZone) return out;
  for (const s of results.series) {
    const z = s.timeZone ?? results.timeZone, f = !!s.zoneFromFile;
    const hit = out.find((x) => x.timeZone === z && x.fromFile === f);
    if (hit) hit.loggers++;
    else out.push({ timeZone: z, fromFile: f, loggers: 1 });
  }
  return out;
}

/** `readIn` as a line: "Europe/London, chosen, for 12 loggers; UTC+01:00 from the file for 3". */
export function readInText(results: MappingResults | undefined): string {
  return readIn(results).map((x) => `${zoneLabel(x.timeZone)}${x.fromFile ? ' from the file' : ', chosen,'} for ${x.loggers} ${x.loggers === 1 ? 'logger' : 'loggers'}`).join('; ');
}

/** Take a logger's readings off a study. */
export function removeReadings(study: MappingStudy, loggerId: string): void {
  if (!study.results) return;
  study.results.series = study.results.series.filter((s) => s.loggerId !== loggerId);
  if (!study.results.series.length) delete study.results;
}

/** The temperature range a study's readings are judged against: its zone's, or the type's default. */
export function studyRange(layout: Layout, study: MappingStudy): TemperatureRange | undefined {
  const zone = findElement(layout, study.zoneId, 'zone');
  return zone ? zoneSettings(zone).temperatureRangeC : undefined;
}

/** ΔH/R for mean kinetic temperature: 83.144 kJ/mol over the gas constant, the usual default, in kelvin. */
export const MKT_DH_OVER_R = 10000;

/** Mean kinetic temperature of readings taken at equal intervals, in °C. */
export function meanKinetic(c: number[]): number {
  if (!c.length) return NaN;
  const sum = c.reduce((s, v) => s + Math.exp(-MKT_DH_OVER_R / (v + 273.15)), 0);
  return MKT_DH_OVER_R / -Math.log(sum / c.length) - 273.15;
}

export interface LoggerStats {
  loggerId: string;
  n: number;
  minC: number;
  maxC: number;
  meanC: number;
  mktC: number;
  /** When the lowest and highest readings were, in ms. */
  minAt: number;
  maxAt: number;
  first: number;
  last: number;
  /** The usual time between readings (the median), in seconds. */
  stepS: number;
  below: number;
  above: number;
  /** Time spent outside the range, counting each reading until the next, and of that the time above and below it. */
  outsideS: number;
  aboveS: number;
  belowS: number;
  /** The longest unbroken run outside the range, in seconds. */
  longestOutsideS: number;
  /** When the first reading outside the range was, in ms, if any. */
  firstOutside?: number;
}

const median = (v: number[]) => {
  if (!v.length) return 0;
  const s = [...v].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)];
};

export function loggerStats(results: MappingResults, s: LoggerReadings, range?: TemperatureRange): LoggerStats | null {
  const n = s.c.length;
  if (!n) return null;
  const ms = seriesTimes(results, s);
  const steps = s.t.slice(1).map((t, i) => t - s.t[i]);
  const stepS = median(steps) || 0;
  let minC = Infinity, maxC = -Infinity, minAt = 0, maxAt = 0, sum = 0, below = 0, above = 0, outsideS = 0, aboveS = 0, belowS = 0, run = 0, longest = 0;
  let firstOutside: number | undefined;
  for (let k = 0; k < n; k++) {
    const v = s.c[k];
    sum += v;
    if (v < minC) { minC = v; minAt = ms[k]; }
    if (v > maxC) { maxC = v; maxAt = ms[k]; }
    const dt = k < n - 1 ? Math.min(steps[k], stepS * 3 || steps[k]) : stepS;
    const out = range ? (v < range.minC ? -1 : v > range.maxC ? 1 : 0) : 0;
    if (out) {
      if (out < 0) { below++; belowS += dt; }
      else { above++; aboveS += dt; }
      outsideS += dt;
      run += dt;
      longest = Math.max(longest, run);
      firstOutside ??= ms[k];
    } else run = 0;
  }
  return {
    loggerId: s.loggerId, n, minC, maxC, meanC: sum / n, mktC: meanKinetic(s.c), minAt, maxAt, first: ms[0], last: ms[n - 1], stepS,
    below, above, outsideS, aboveS, belowS, longestOutsideS: longest, ...(firstOutside !== undefined ? { firstOutside } : {}),
  };
}

export interface StudySummary {
  range?: TemperatureRange;
  /** The zone the study's times are shown in; none for readings kept as the loggers wrote them. */
  timeZone?: string;
  rows: { logger: MappingLogger; prefix: string; stats: LoggerStats | null; source?: string }[];
  withReadings: number;
  first?: number;
  last?: number;
  minC?: number;
  maxC?: number;
  meanC?: number;
  outside: number;
}

/** Every logger in the study with its stats (or none), and the figures for the whole study. */
export function studySummary(layout: Layout, study: MappingStudy): StudySummary {
  const range = studyRange(layout, study);
  const r = study.results;
  const rows: StudySummary['rows'] = [];
  for (const g of loggerPositions(study)) {
    for (const l of g.loggers) {
      const s = r?.series.find((x) => x.loggerId === l.id);
      rows.push({ logger: l, prefix: g.prefix, stats: r && s ? loggerStats(r, s, range) : null, source: s?.source });
    }
  }
  const have = rows.map((x) => x.stats).filter((x): x is LoggerStats => !!x);
  const total = have.reduce((s, x) => s + x.n, 0);
  return {
    range,
    ...(r?.timeZone ? { timeZone: r.timeZone } : {}),
    rows,
    withReadings: have.length,
    first: have.length ? Math.min(...have.map((x) => x.first)) : undefined,
    last: have.length ? Math.max(...have.map((x) => x.last)) : undefined,
    minC: have.length ? Math.min(...have.map((x) => x.minC)) : undefined,
    maxC: have.length ? Math.max(...have.map((x) => x.maxC)) : undefined,
    meanC: total ? have.reduce((s, x) => s + x.meanC * x.n, 0) / total : undefined,
    outside: have.reduce((s, x) => s + x.below + x.above, 0),
  };
}

/**
 * A logger's temperature at a time, between the readings either side. Undefined outside its
 * readings or across a gap of more than three usual intervals.
 */
export function valueAt(results: MappingResults, s: LoggerReadings, ms: number): number | undefined {
  const t = (ms - msOf(results.start)) / 1000;
  const n = s.t.length;
  if (!n || t < s.t[0] || t > s.t[n - 1]) return undefined;
  let lo = 0, hi = n - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (s.t[mid] <= t) lo = mid;
    else hi = mid;
  }
  if (s.t[lo] === t || lo === hi) return s.c[lo];
  const gap = s.t[hi] - s.t[lo];
  const step = median(s.t.slice(1, 200).map((x, i) => x - s.t[i])) || gap;
  if (gap > step * 3) return undefined;
  return s.c[lo] + ((s.c[hi] - s.c[lo]) * (t - s.t[lo])) / gap;
}

export type HeatMode = 'max' | 'mean' | 'min' | 'time';

export interface HeatPoint {
  position: Point;
  prefix: string;
  value: number;
  /** The logger the value came from (for a single height, or the warmest or coldest). */
  loggerId: string;
  outside: boolean;
}

/**
 * The value at each logger position for a heat map: at a time, or the study's highest, mean or
 * lowest. `height` picks the nth logger from the bottom at each position (1 is the lowest); 'all'
 * takes the warmest for highest, the coldest for lowest, and the mean otherwise.
 */
export function heatPoints(layout: Layout, study: MappingStudy, mode: HeatMode, o: { timeMs?: number; height?: number | 'all' } = {}): HeatPoint[] {
  const r = study.results;
  if (!r) return [];
  const range = studyRange(layout, study);
  const out: HeatPoint[] = [];
  for (const g of loggerPositions(study)) {
    const pick = o.height === undefined || o.height === 'all' ? g.loggers : g.loggers.slice(o.height - 1, o.height);
    const vals: { id: string; v: number }[] = [];
    for (const l of pick) {
      const s = r.series.find((x) => x.loggerId === l.id);
      if (!s || !s.c.length) continue;
      let v: number | undefined;
      if (mode === 'time') v = o.timeMs === undefined ? undefined : valueAt(r, s, o.timeMs);
      else if (mode === 'max') v = maxOf(s.c);
      else if (mode === 'min') v = minOf(s.c);
      else v = s.c.reduce((a, b) => a + b, 0) / s.c.length;
      if (v !== undefined) vals.push({ id: l.id, v });
    }
    if (!vals.length) continue;
    const best = mode === 'max' ? vals.reduce((a, b) => (b.v > a.v ? b : a))
      : mode === 'min' ? vals.reduce((a, b) => (b.v < a.v ? b : a))
        : { id: vals[0].id, v: vals.reduce((s, x) => s + x.v, 0) / vals.length };
    const outside = !!range && vals.some((x) => x.v < range.minC || x.v > range.maxC);
    out.push({ position: g.position, prefix: g.prefix, value: best.v, loggerId: best.id, outside });
  }
  return out;
}

export interface HeatGrid {
  x0: number;
  y0: number;
  cellMm: number;
  nx: number;
  ny: number;
  /** Row by row from y0 upwards; NaN for cells outside the polygon. */
  values: number[];
}

/**
 * Temperatures across a polygon from the values at logger positions, by inverse distance
 * weighting (power 2) on a grid of at most `maxCells` across. Cells whose centre is outside the
 * polygon are NaN.
 */
export function heatGrid(polygon: Point[], points: { position: Point; value: number }[], maxCells = 72): HeatGrid | null {
  const b = bounds(polygon);
  if (!b || !points.length) return null;
  const w = b.max[0] - b.min[0], h = b.max[1] - b.min[1];
  const cellMm = Math.max(w, h) / maxCells;
  if (!(cellMm > 0)) return null;
  const nx = Math.max(1, Math.ceil(w / cellMm)), ny = Math.max(1, Math.ceil(h / cellMm));
  const values: number[] = [];
  for (let j = 0; j < ny; j++) {
    for (let i = 0; i < nx; i++) {
      const c: Point = [b.min[0] + (i + 0.5) * cellMm, b.min[1] + (j + 0.5) * cellMm];
      if (!pointInPolygon(c, polygon)) { values.push(NaN); continue; }
      let num = 0, den = 0, exact: number | undefined;
      for (const p of points) {
        const d = dist(c, p.position);
        if (d < 1) { exact = p.value; break; }
        const wgt = 1 / (d * d);
        num += wgt * p.value;
        den += wgt;
      }
      values.push(exact ?? num / den);
    }
  }
  return { x0: b.min[0], y0: b.min[1], cellMm, nx, ny, values };
}

/** What a heat map shows: the study, what value, when, at which height, coloured across what. */
export interface HeatOptions {
  mode: HeatMode;
  timeMs?: number;
  height: number | 'all';
  scale: 'range' | 'readings';
}

/** One horizontal slice of a heat map: the grid at one logger height. */
export interface HeatSlice {
  /** The nth logger from the bottom, or every height together. */
  level: number | 'all';
  /** The mean height of the loggers in the slice, for drawing it in 3D. */
  heightMm: number;
  points: HeatPoint[];
  grid: HeatGrid | null;
}

/** The colour scale of a heat map, in °C: the zone's range, or the readings' own. */
export function heatScale(layout: Layout, study: MappingStudy, scale: 'range' | 'readings'): { lo: number; hi: number } {
  const range = studyRange(layout, study);
  const sum = studySummary(layout, study);
  const lo = scale === 'range' && range ? range.minC : sum.minC ?? 0;
  const hi = scale === 'range' && range ? range.maxC : sum.maxC ?? 1;
  return { lo, hi: hi > lo ? hi : lo + 1 };
}

/**
 * A heat map's slices over the study's zone. For every height, one slice per logger level (for
 * the 3D view, where each sits at its own height); the plan draws `level: 'all'` instead.
 */
export function heatSlices(layout: Layout, study: MappingStudy, o: HeatOptions, perLevel = false): { lo: number; hi: number; slices: HeatSlice[] } {
  const zone = findElement(layout, study.zoneId, 'zone');
  const { lo, hi } = heatScale(layout, study, o.scale);
  const groups = loggerPositions(study);
  const levels = Math.max(0, ...groups.map((g) => g.loggers.length));
  const wanted: (number | 'all')[] = o.height !== 'all' ? [o.height] : perLevel ? Array.from({ length: levels }, (_, k) => k + 1) : ['all'];
  const slices = wanted.map((level) => {
    const points = heatPoints(layout, study, o.mode, { timeMs: o.timeMs, height: level });
    const hs = groups.flatMap((g) => (level === 'all' ? g.loggers : g.loggers.slice(level - 1, level)).map((l) => l.heightMm));
    const heightMm = level === 'all' ? 0 : hs.reduce((a, b) => a + b, 0) / Math.max(1, hs.length);
    return { level, heightMm, points, grid: zone ? heatGrid(zone.polygon, points) : null };
  });
  return { lo, hi, slices: slices.filter((x) => x.points.length) };
}

/**
 * Readings thinned for a chart about `buckets` wide: the lowest and highest of each bucket, in
 * time order, so short spikes still show. Times in seconds, as the series has them.
 */
export function thinReadings(t: number[], c: number[], buckets = 240): { t: number[]; c: number[] } {
  const n = t.length;
  if (n <= buckets * 2) return { t: t.slice(), c: c.slice() };
  const out = { t: [] as number[], c: [] as number[] };
  const t0 = t[0], span = t[n - 1] - t0 || 1;
  let i = 0;
  for (let b = 0; b < buckets && i < n; b++) {
    const end = t0 + (span * (b + 1)) / buckets;
    let lo = i, hi = i;
    const start = i;
    while (i < n && (t[i] <= end || b === buckets - 1)) {
      if (c[i] < c[lo]) lo = i;
      if (c[i] > c[hi]) hi = i;
      i++;
    }
    if (i === start) continue;
    for (const k of lo === hi ? [lo] : lo < hi ? [lo, hi] : [hi, lo]) { out.t.push(t[k]); out.c.push(c[k]); }
  }
  return out;
}

/** A duration in seconds as hours and minutes. */
export function formatDuration(s: number): string {
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60), r = m % 60;
  return r ? `${h} h ${r} min` : `${h} h`;
}

const degC = (v: number) => `${round1(v)} °C`;
const round1 = (v: number) => (Math.round(v * 10) / 10).toLocaleString('en-GB');

/**
 * Checks of mapping study results: readings outside the zone's range, loggers without readings and
 * readings that don't cover the planned length of the study.
 */
export function resultsChecks(layout: Layout, c: Collector) {
  const studies = layout.elements.filter((e): e is MappingStudy => e.type === 'mapping_study');
  let loggers = 0, withResults = 0;
  for (const st of studies) {
    if (!st.results) continue;
    withResults++;
    const sum = studySummary(layout, st);
    const zone = findElement(layout, st.zoneId, 'zone');
    const r = sum.range;
    for (const row of sum.rows) {
      const s = row.stats;
      if (!s) continue;
      loggers++;
      if (r && s.below + s.above) {
        const parts = [s.above ? `${s.above} above ${degC(r.maxC)} (highest ${degC(s.maxC)})` : '', s.below ? `${s.below} below ${degC(r.minC)} (lowest ${degC(s.minC)})` : ''].filter(Boolean);
        c.warn('mapping.results', `${st.name}: ${row.logger.label} at ${round1(row.logger.heightMm / 1000)} m had ${parts.join(' and ')}, outside the ${round1(r.minC)} to ${round1(r.maxC)} °C range of ${zone?.name ?? 'its zone'} for ${formatDuration(s.outsideS)} in all (longest ${formatDuration(s.longestOutsideS)}). WHO allows up to 30 minutes outside after a door opening`, st.id);
      }
    }
    const missing = sum.rows.length - sum.withReadings;
    if (missing) c.warn('mapping.results', `${st.name}: ${missing} of ${sum.rows.length} loggers have no readings`, st.id);
    if (st.durationHours && sum.first !== undefined && sum.last !== undefined) {
      const hours = (sum.last - sum.first) / 3600000;
      if (hours < st.durationHours * 0.98) c.warn('mapping.results', `${st.name}: the readings cover ${round1(hours)} hours of the ${st.durationHours} planned`, st.id);
    }
  }
  c.checked.push({
    id: 'mapping.results',
    title: 'Temperature mapping results',
    checked: loggers,
    flagged: c.issues.filter((i) => i.check === 'mapping.results').length,
    note: withResults
      ? `${loggers} loggers with readings in ${withResults} ${withResults === 1 ? 'study' : 'studies'}, against each zone's temperature range (FinnWMS's default for the zone type where the zone doesn't set one)`
      : 'No study has readings yet (import them on the study)',
  });
}
