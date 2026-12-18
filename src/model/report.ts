/**
 * A temperature mapping study's results on a printed sheet: the summary a QA person files and an inspector reads,
 * each logger's place, figures and how its file was read (`studyReport`), the heat map the sheet's plan draws
 * (`panelHeat`), and how it all fits the view beside the plan (`resultsLayout`). Plain TypeScript; the print view
 * draws from these.
 */
import { findElement } from './geometry';
import {
  type HeatGrid, type HeatMode, type HeatPoint, formatDuration, heatGrid, heatPoints, heatScale, parseStudyTime, readIn, readInText, studyRange,
  studySummary, studyTime, studyZoneText,
} from './results';
import { PAPERS, type Rect, sheetView } from './sheet';
import { fixedOffset, offsetText } from './timezones';
import type { Layout, LoggerPurpose, MappingStudy, PaperSize, Sheet, SheetPanel, Zone } from './types';
import { formatLength, type Units } from './units';

const n1 = (v: number) => (Math.round(v * 10) / 10).toLocaleString('en-GB');
const degC = (v: number) => `${n1(v)} °C`;

/** What a results view's heat map can show, as the print dialog offers it. */
export const HEAT_MAP_LABELS: Record<NonNullable<SheetPanel['heatMap']>, string> = {
  max: 'Highest of the study', mean: 'Mean of the study', min: 'Lowest of the study', time: 'At a time', none: 'No heat map',
};

/** The study a results view is of, if the layout has it. */
export const panelStudy = (layout: Layout, panel: Pick<SheetPanel, 'studyId'>) => findElement(layout, panel.studyId, 'mapping_study');

/** A results view's heat map, as the sheet's plan draws it. */
export interface PanelHeat {
  study: MappingStudy;
  zone?: Zone;
  mode: HeatMode;
  /** For a heat map at a time: that time, in milliseconds. */
  timeMs?: number;
  height: number | 'all';
  /** The colour scale, in °C. */
  lo: number;
  hi: number;
  points: HeatPoint[];
  /** The cells over the study's zone, or none when the study has no zone. */
  grid: HeatGrid | null;
  /** What it shows, for the sheet: "Highest of the study, every height", or "At 2026-10-25 01:30 +01:00, ...". */
  text: string;
  /** What its colours run across. */
  across: string;
}

/**
 * The heat map a results view puts on the plan: the study's highest (the default), mean or lowest at each logger
 * position, or the readings at `heatAt` (the first reading when that's missing or isn't a time), at every height or
 * one, coloured across the zone's range or the readings. None when the view asks for none or the study has no readings.
 * Finer than the editor's (`maxCells`), as paper shows more than a screen.
 */
export function panelHeat(layout: Layout, panel: SheetPanel, maxCells = 120): PanelHeat | null {
  const study = panelStudy(layout, panel);
  const mode = panel.heatMap ?? 'max';
  if (!study?.results || mode === 'none') return null;
  const r = study.results;
  const timeMs = mode === 'time' ? (panel.heatAt ? parseStudyTime(r, panel.heatAt) : null) ?? studySummary(layout, study).first : undefined;
  const height = panel.heatHeight ?? 'all';
  const scale = panel.heatScale ?? 'range';
  const { lo, hi } = heatScale(layout, study, scale);
  const points = heatPoints(layout, study, mode, { timeMs, height });
  const zone = findElement(layout, study.zoneId, 'zone');
  const when = mode === 'time' && timeMs !== undefined ? `At ${studyTime(r, timeMs)}` : HEAT_MAP_LABELS[mode];
  return {
    study, zone, mode, timeMs, height, lo, hi, points,
    grid: zone && points.length ? heatGrid(zone.polygon, points, maxCells) : null,
    text: `${when}, ${height === 'all' ? 'every height' : `logger ${height} from the bottom`}`,
    across: scale === 'range' && studyRange(layout, study) ? "the zone's range" : 'the readings',
  };
}

export type ReportKey = 'logger' | 'height' | 'place' | 'purpose' | 'low' | 'mean' | 'high' | 'mkt' | 'outside' | 'file' | 'readIn';

/** A column of the loggers' table: its heading, whether it's figures (set to the right), and how soon it goes when the table is too wide (lowest first; none never goes). */
export interface ReportColumn { key: ReportKey; head: string; end?: boolean; drop?: number }

export interface ReportRow {
  loggerId: string;
  cells: Record<ReportKey, string>;
  /** Its lowest below the range, its highest above it, any time outside it, or no readings at all. */
  low: boolean;
  high: boolean;
  outside: boolean;
  none: boolean;
}

export interface StudyReport {
  /** The study's figures, a label and a value each; `flag` marks one outside the range. */
  summary: { label: string; value: string; flag?: boolean }[];
  columns: ReportColumn[];
  rows: ReportRow[];
}

const PURPOSE: Record<LoggerPurpose, string> = { grid: 'Grid', door: 'Door', cooling_unit: 'Cooling unit', control_sensor: 'Control sensor', product: 'Product', other: 'Other' };

/** A zone as short as it reads clearly, for a table: Europe/London, UTC or UTC+01:00. */
const shortZone = (z: string) => {
  const off = fixedOffset(z);
  return off === null ? z.replace(/_/g, ' ') : off ? `UTC${offsetText(off)}` : 'UTC';
};

/**
 * What a sheet prints of a study's results. The summary: the study and its zone, when the readings ran (in the study's
 * time zone, with the offset at each time), the zone they're shown in and how the files were read, the range they're
 * judged against, the lowest and highest readings with the logger and when, the mean and the highest mean kinetic
 * temperature, and the time above and below the range. Then a row for every logger: its label, height and place on
 * the plan, what it's for, its lowest, mean, highest and mean kinetic temperature, its time outside the range, its
 * file (and serial number) and the zone its file's times were read in.
 */
export function studyReport(layout: Layout, study: MappingStudy, units: Units): StudyReport {
  const sum = studySummary(layout, study);
  const r = study.results;
  const zone = findElement(layout, study.zoneId, 'zone');
  const range = sum.range;
  const when = (ms: number) => studyTime(r, ms);
  const len = (mm: number) => formatLength(Math.round(mm), units);
  // A place on the plan to a tenth of a metre, or a whole inch: as near as a logger is put by tape.
  const near = (mm: number) => formatLength(units === 'metric' ? Math.round(mm / 100) * 100 : Math.round(mm / 25.4) * 25.4, units);
  const summary: StudyReport['summary'] = [{ label: 'Study', value: zone ? `${study.name}, ${zone.name}` : study.name }];
  const read = readIn(r);
  const rows: ReportRow[] = sum.rows.map(({ logger, stats: s, source }) => {
    const series = r?.series.find((x) => x.loggerId === logger.id);
    const file = [source, series?.serial ? `S/N ${series.serial}` : ''].filter(Boolean).join(', ');
    const z = series?.timeZone ?? r?.timeZone;
    return {
      loggerId: logger.id,
      cells: {
        logger: logger.label, height: len(logger.heightMm), place: `${near(logger.position[0])}, ${near(logger.position[1])}`,
        purpose: PURPOSE[logger.purpose ?? 'grid'],
        low: s ? n1(s.minC) : '', mean: s ? n1(s.meanC) : '', high: s ? n1(s.maxC) : '', mkt: s ? n1(s.mktC) : '',
        outside: s && range ? (s.outsideS ? formatDuration(s.outsideS) : 'None') : '',
        file: s ? file || 'Not given' : 'No readings',
        readIn: !s ? '' : z ? `${shortZone(z)}, ${series?.zoneFromFile ? 'from the file' : 'chosen'}` : 'As written',
      },
      low: !!(s && range && s.minC < range.minC),
      high: !!(s && range && s.maxC > range.maxC),
      outside: !!(s && s.outsideS),
      none: !s,
    };
  });
  // How each file was read goes first when every logger was read the same way, as the summary says it; when they
  // differ it's the last to go.
  const differ = read.length > 1 || read.some((x) => x.fromFile);
  const columns: ReportColumn[] = [
    { key: 'logger', head: 'Logger' },
    { key: 'height', head: 'Height', end: true },
    { key: 'place', head: 'Place (x, y)' },
    { key: 'purpose', head: 'For', drop: 2 },
    { key: 'low', head: 'Low °C', end: true },
    { key: 'mean', head: 'Mean', end: true, drop: 4 },
    { key: 'high', head: 'High °C', end: true },
    { key: 'mkt', head: 'MKT', end: true, drop: 3 },
    ...(range ? [{ key: 'outside' as const, head: 'Outside', end: true }] : []),
    { key: 'file', head: 'File' },
    { key: 'readIn', head: 'Times read in', drop: differ ? 5 : 1 },
  ];
  if (!r || sum.first === undefined || sum.last === undefined) {
    summary.push({ label: 'Readings', value: 'None yet: import them on the study in the editor' });
    return { summary, columns, rows };
  }
  const have = sum.rows.filter((x) => x.stats);
  const steps = have.map((x) => x.stats!.stepS).sort((a, b) => a - b);
  const step = steps[Math.floor(steps.length / 2)];
  summary.push(
    { label: 'From', value: when(sum.first) },
    { label: 'To', value: `${when(sum.last)}, ${formatDuration((sum.last - sum.first) / 1000)}${study.durationHours ? ` of ${study.durationHours} h planned` : ''}` },
    { label: 'Times in', value: studyZoneText(r) },
    { label: 'Files read', value: read.length ? `In ${readInText(r)}` : 'As the loggers wrote them, with no time zone' },
    { label: 'Range', value: range ? `${n1(range.minC)} to ${n1(range.maxC)} °C, ${zone?.temperatureRangeC ? "the zone's own" : "FinnWMS's default for the zone's type"}` : 'Not set for the zone' },
    { label: 'Loggers', value: `${sum.withReadings} of ${sum.rows.length} with readings${step ? `, every ${formatDuration(step)}` : ''}` },
  );
  const lowest = have.reduce((a, b) => (b.stats!.minC < a.stats!.minC ? b : a));
  const highest = have.reduce((a, b) => (b.stats!.maxC > a.stats!.maxC ? b : a));
  const warmestMkt = have.reduce((a, b) => (b.stats!.mktC > a.stats!.mktC ? b : a));
  const at = (x: (typeof have)[number]) => `${x.logger.label} at ${len(x.logger.heightMm)}`;
  summary.push(
    { label: 'Lowest', value: `${degC(lowest.stats!.minC)}, ${at(lowest)}, ${when(lowest.stats!.minAt)}`, flag: !!range && lowest.stats!.minC < range.minC },
    { label: 'Highest', value: `${degC(highest.stats!.maxC)}, ${at(highest)}, ${when(highest.stats!.maxAt)}`, flag: !!range && highest.stats!.maxC > range.maxC },
    { label: 'Mean', value: `${degC(sum.meanC!)}; mean kinetic (MKT, ΔH 83.144 kJ/mol) up to ${degC(warmestMkt.stats!.mktC)}, ${warmestMkt.logger.label}` },
  );
  if (range) {
    const outside = (side: 'aboveS' | 'belowS', label: string) => {
      const out = have.filter((x) => x.stats![side] > 0);
      if (!out.length) return { label, value: 'Never' };
      const total = out.reduce((a, x) => a + x.stats![side], 0);
      const most = out.reduce((a, b) => (b.stats![side] > a.stats![side] ? b : a));
      return {
        label, flag: true,
        value: `${formatDuration(total)} in all, ${out.length} ${out.length === 1 ? 'logger' : 'loggers'}${out.length > 1 ? `; most ${most.logger.label}, ${formatDuration(most.stats![side])}` : ''}`,
      };
    };
    summary.push(outside('aboveS', `Above ${n1(range.maxC)} °C`), outside('belowS', `Below ${n1(range.minC)} °C`));
  }
  return { summary, columns, rows };
}

/** Sizes of text on a results view, in millimetres, largest first: the largest at which every logger fits is used. */
export const RESULTS_FONTS = [2.2, 2, 1.8];
/** The width of a character as a share of the font's size, as the sheet reckons it. */
const CHAR_W = 0.55;
/** The least height a chart is drawn at; under it the chart is left off. */
export const RESULTS_CHART_MIN_H = 30;
const COLUMN_GAP = 5;
/** The least width of a column, so the summary's values aren't wrapped word by word. */
const MIN_COLUMN_W = 70;
/** The least width of a column of its own for the summary beside the table. */
const MIN_SIDE_W = 55;

const textW = (t: string, font: number) => t.length * CHAR_W * font;

/** Text broken into lines no wider than `w` at a font size, at spaces; a word too long for a line is left whole. */
export function wrapText(t: string, w: number, font: number): string[] {
  const out: string[] = [];
  let line = '';
  for (const word of t.split(/\s+/).filter(Boolean)) {
    const next = line ? `${line} ${word}` : word;
    if (line && textW(next, font) > w) {
      out.push(line);
      line = word;
    } else line = next;
  }
  if (line || !out.length) out.push(line);
  return out;
}

export interface ResultsLayout {
  font: number;
  /** A summary line's height, and a table row's and its heading's. */
  lineH: number;
  rowH: number;
  headH: number;
  /** The summary in the first column: each entry's label and its value broken into lines. */
  summary: { label: string; lines: string[]; flag?: boolean }[];
  labelW: number;
  /** Where the summary goes, and the heat map's colour scale under it. */
  summaryRect: Rect;
  legend: Rect | null;
  /** The table's columns that fit, each one's place from the table's left and its width. */
  columns: (ReportColumn & { x: number; w: number })[];
  /** The loggers' table, in pieces down the columns: where each piece starts and which rows it holds. */
  tables: { x: number; y: number; w: number; from: number; to: number }[];
  /** The chart, when there's room. */
  chart: Rect | null;
  /** How many loggers' rows fit, of how many; when some don't, the line after the last says so. */
  shown: number;
  total: number;
}

/**
 * How a study's results fit a view beside the plan, laid out two ways and the better one kept. Either the view is split
 * into columns as wide as the table (at least MIN_COLUMN_W), with the summary at the top of the first, the heat map's
 * scale under it, and the table down the columns, its heading at the top of each, the chart in the rest of the first
 * column when the table fits in the others, else in whatever's left under the table; or, when there's room beside
 * the table, the summary, scale and chart have a narrower column of their own at the left and the table its full height. The table loses its least needed
 * columns when it's too wide (how files were read when every one was read alike, what each logger is for, MKT, the
 * mean), and the text is made smaller, down to 1.8 mm, until every logger and the chart fit, or failing that every
 * logger; when they still don't, the rows that fit are shown and the line after them says how many more there are.
 */
export function resultsLayout(view: Rect, report: StudyReport, o: { legend?: boolean; chart?: boolean } = {}): ResultsLayout {
  // Every logger and the chart, at the largest text that takes both; else every logger.
  if (o.chart !== false) {
    for (const font of RESULTS_FONTS) {
      const l = layoutAt(view, report, font, o);
      if (l.shown === l.total && l.chart) return l;
    }
  }
  let best: ResultsLayout | null = null;
  for (const font of RESULTS_FONTS) {
    best = layoutAt(view, report, font, o);
    if (best.shown === best.total) return best;
  }
  // The smallest text still leaves some off: keep a line for saying how many.
  const l = best!;
  const last = l.tables[l.tables.length - 1];
  if (last && last.to > last.from) {
    last.to--;
    l.shown--;
  }
  return l;
}

function layoutAt(view: Rect, report: StudyReport, font: number, o: { legend?: boolean; chart?: boolean }): ResultsLayout {
  const lineH = font * 1.5, rowH = font * 1.45, headH = rowH * 1.3, pad = font * 1.2, gap = font;
  // Each column as wide as its widest cell, then the least needed ones dropped until the table fits across.
  let cols = report.columns.map((c) => ({ ...c, x: 0, w: Math.max(textW(c.head, font), ...report.rows.map((r) => textW(r.cells[c.key], font))) + pad }));
  const wide = () => cols.reduce((a, c) => a + c.w, 0);
  for (const drop of [...new Set(report.columns.map((c) => c.drop).filter((d): d is number => d !== undefined))].sort((a, b) => a - b)) {
    if (wide() <= view.w) break;
    cols = cols.filter((c) => c.drop !== drop);
  }
  // Still too wide: the file names are cut to fit (the sheet cuts each with an ellipsis).
  const file = cols.find((c) => c.key === 'file');
  if (file && wide() > view.w) file.w = Math.max(textW('xxxxxxxx', font), file.w - (wide() - view.w));
  let x = 0;
  for (const c of cols) { c.x = x; x += c.w; }
  const tableW = wide();
  const labelW = Math.max(...report.summary.map((s) => textW(s.label, font))) + font;
  const total = report.rows.length;
  const bottom = view.y + view.h;
  const wantChart = o.chart !== false;
  const chartH = (h: number, w: number) => Math.min(h, w * 0.6);

  /** The summary, wrapped to a width, and where the table can start under it and its heat map scale. */
  const head = (w: number) => {
    const summary = report.summary.map((s) => ({ label: s.label, lines: wrapText(s.value, w - labelW, font), ...(s.flag ? { flag: true } : {}) }));
    const summaryH = summary.reduce((a, s) => a + s.lines.length, 0) * lineH;
    const legendH = 2 * lineH + 3;
    const legend: Rect | null = o.legend ? { x: view.x, y: view.y + summaryH + gap, w: Math.min(w, 90), h: legendH } : null;
    return { summary, summaryRect: { x: view.x, y: view.y, w, h: summaryH }, legend, top: view.y + summaryH + (legend ? legendH + gap : 0) + gap };
  };
  /** The rows down the slots given: the pieces, how many fit and how much of each slot is used. */
  const flow = (slots: { x: number; y: number; w: number; h: number }[]) => {
    const tables: ResultsLayout['tables'] = [];
    const used = slots.map(() => 0);
    let i = 0;
    slots.forEach((s, k) => {
      if (i >= total) return;
      const fit = Math.floor((s.h - headH) / rowH);
      if (fit <= 0) return;
      const to = Math.min(total, i + fit);
      tables.push({ x: s.x, y: s.y, w: s.w, from: i, to });
      used[k] = headH + (to - i) * rowH;
      i = to;
    });
    return { tables, used, shown: i };
  };
  const base = { font, lineH, rowH, headH, labelW, columns: cols, total };
  const candidates: ResultsLayout[] = [];

  // Columns of one width, at least as wide as the table: the summary atop the first, the table down them all, or
  // down the others with the chart under the summary when it fits there.
  {
    const n = Math.max(1, Math.floor((view.w + COLUMN_GAP) / (Math.max(tableW, Math.min(view.w, MIN_COLUMN_W)) + COLUMN_GAP)));
    const cw = (view.w - COLUMN_GAP * (n - 1)) / n;
    const h = head(cw);
    const slots = Array.from({ length: n }, (_, k) => {
      const y = k ? view.y : h.top;
      return { x: view.x + k * (cw + COLUMN_GAP), y, w: cw, h: bottom - y };
    });
    const beside = wantChart && n > 1 && slots[0].h >= RESULTS_CHART_MIN_H ? flow(slots.slice(1)) : null;
    if (beside && beside.shown === total) {
      candidates.push({ ...base, ...h, tables: beside.tables, chart: { x: slots[0].x, y: slots[0].y, w: cw, h: chartH(slots[0].h, cw) }, shown: total });
    } else {
      const f = flow(slots);
      let chart: Rect | null = null;
      if (wantChart && f.shown === total) {
        // What's left under the table, or a column it didn't need.
        for (let k = 0; k < slots.length && !chart; k++) {
          const left = slots[k].h - f.used[k] - (f.used[k] ? gap * 2 : 0);
          if (left >= RESULTS_CHART_MIN_H) chart = { x: slots[k].x, y: slots[k].y + slots[k].h - left, w: cw, h: chartH(left, cw) };
        }
      }
      candidates.push({ ...base, ...h, tables: f.tables, chart, shown: f.shown });
    }
  }

  // A narrower column at the left for the summary, its scale and the chart, with the table at its full height beside
  // it, when there's room for one beside the table.
  const n = Math.floor((view.w - MIN_SIDE_W) / (tableW + COLUMN_GAP));
  if (n >= 1) {
    const sw = view.w - n * (tableW + COLUMN_GAP);
    const h = head(sw);
    const f = flow(Array.from({ length: n }, (_, k) => ({ x: view.x + sw + COLUMN_GAP + k * (tableW + COLUMN_GAP), y: view.y, w: tableW, h: view.h })));
    const left = bottom - h.top;
    const chart = wantChart && left >= RESULTS_CHART_MIN_H ? { x: view.x, y: h.top + gap, w: sw, h: chartH(left - gap, sw) } : null;
    candidates.push({ ...base, ...h, tables: f.tables, chart, shown: f.shown });
  }

  // Every logger and the chart first, then every logger, then the most.
  const score = (l: ResultsLayout) => (l.shown === total ? (l.chart ? 2 : 1) * total * 10 : l.shown);
  return candidates.reduce((a, b) => (score(b) > score(a) ? b : a));
}

/** A results view on a sheet as it will be drawn: the study, what's printed of it, its heat map and how it's laid out. */
export interface ResultsView {
  study: MappingStudy;
  report: StudyReport;
  heat: PanelHeat | null;
  layout: ResultsLayout;
}

/** The results view at `i` on a sheet, laid out in its place; none when it isn't one or its study has gone. */
export function resultsView(layout: Layout, sheet: Sheet, i: number, units: Units, view?: Rect): ResultsView | null {
  const panel = sheet.panels?.[i];
  if (panel?.kind !== 'results') return null;
  const study = panelStudy(layout, panel);
  const area = view ?? sheetView(layout, sheet).layout.panels[i]?.view;
  if (!study || !area) return null;
  const report = studyReport(layout, study, units);
  const heat = panelHeat(layout, panel);
  return { study, report, heat, layout: resultsLayout(area, report, { legend: !!heat, chart: panel.chart !== false && !!study.results }) };
}

/** The smallest paper, in the same orientation and the sheet's own series (A or ANSI), on which every logger of the results view at `i` fits. */
export function resultsFitOn(layout: Layout, sheet: Sheet, i: number, units: Units): PaperSize | undefined {
  const order: PaperSize[] = sheet.paper.startsWith('ANSI') ? ['ANSI_A', 'ANSI_B', 'ANSI_C', 'ANSI_D', 'ANSI_E'] : ['A4', 'A3', 'A2', 'A1', 'A0'];
  const own = PAPERS[sheet.paper];
  return order.filter((p) => PAPERS[p].widthMm >= own.widthMm).find((p) => {
    const v = resultsView(layout, { ...sheet, paper: p }, i, units);
    return !!v && v.layout.shown === v.layout.total;
  });
}
