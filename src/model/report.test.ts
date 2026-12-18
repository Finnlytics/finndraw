import { describe, expect, it } from 'vitest';
import {
  type Layout, type MappingLogger, type ReportKey, type MappingStudy, type Point, type Sheet, PLAN_SHARE, RESULTS_PLAN_SHARE, addElement, createLayout, loggerStats, newSheet,
  panelHeat, parseStudyTime, resultsFitOn, resultsLayout, resultsView, setReadings, sheetLayout, studyInstant, studyReport, validateLayout, validateSchema, wrapText,
} from './index';

const rect = (x0: number, y0: number, x1: number, y1: number): Point[] => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
const MIN = 60_000;
/** 00:00 UTC on the night the UK's clocks go back: 01:00 to 02:00 local comes twice. */
const T0 = Date.UTC(2026, 9, 24, 22, 0, 0);

/**
 * A chilled store 50 by 30 m with `positions` logger positions three high, read every 5 minutes for a day across the
 * clock change, in Europe/London. One logger runs warm for 20 minutes, one cold for 10.
 */
function study(positions = 15): { l: Layout; st: MappingStudy } {
  const l = createLayout({ name: 'Report' });
  addElement(l, { type: 'building', id: 'b', outline: rect(0, 0, 60000, 40000), heightMm: 8000 });
  addElement(l, { type: 'zone', id: 'z', name: 'Chilled store', zoneType: 'chilled', polygon: rect(0, 0, 50000, 30000) });
  const loggers: MappingLogger[] = [];
  for (let p = 0; p < positions; p++) {
    const pos: Point = [5000 + (p % 5) * 10000, 5000 + Math.floor(p / 5) * 10000];
    [0, 1200, 3000].forEach((h, k) => loggers.push({ id: `l${p}-${k}`, label: `L${String(p + 1).padStart(2, '0')}-${k + 1}`, position: pos, heightMm: h, ...(p === 0 ? { purpose: 'door' as const } : {}) }));
  }
  const st = addElement(l, { type: 'mapping_study', id: 'm', name: 'Chilled mapping', zoneId: 'z', gridSpacingMm: 10000, durationHours: 24, loggers }) as MappingStudy;
  const n = 24 * 12;
  setReadings(st, loggers.map((lg, i) => ({
    loggerId: lg.id, source: `${lg.label}.csv`, serial: `2040${i}`, timeZone: i === 4 ? 'UTC' : 'Europe/London', zoneFromFile: i === 4,
    times: Array.from({ length: n }, (_, k) => T0 + k * 5 * MIN),
    c: Array.from({ length: n }, (_, k) => (i === 2 && k >= 30 && k < 34 ? 9.4 : i === 7 && k >= 100 && k < 102 ? 1.5 : 4 + (lg.heightMm / 3000) + Math.sin(k / 20) * 0.5)),
  })), { timeZone: 'Europe/London' });
  return { l, st };
}

const withResults = (l: Layout, panel: Partial<Sheet['panels'] extends (infer P)[] | undefined ? P : never> = {}, o: Partial<Sheet> = {}): Sheet => {
  const sheet = newSheet({ panels: [{ kind: 'results', studyId: 'm', ...panel }], ...o });
  l.sheets = [sheet];
  return sheet;
};

describe('a study\'s results on a sheet', () => {
  it('counts the time above and below the range apart', () => {
    const { l, st } = study(3);
    const s = loggerStats(st.results!, st.results!.series[2], { minC: 2, maxC: 8 })!;
    expect(s.aboveS).toBe(20 * 60);
    expect(s.belowS).toBe(0);
    expect(s.outsideS).toBe(s.aboveS + s.belowS);
    expect(l.elements.length).toBe(3);
  });

  it('reads a time for a study with an offset, Z, or in the study\'s zone, and keeps it with its offset', () => {
    const { st } = study(1);
    const r = st.results!;
    expect(parseStudyTime(r, '2026-10-25T01:30:00+01:00')).toBe(Date.UTC(2026, 9, 25, 0, 30));
    expect(parseStudyTime(r, '2026-10-25T01:30Z')).toBe(Date.UTC(2026, 9, 25, 1, 30));
    // No offset: in Europe/London, the first 01:30 of the two.
    expect(parseStudyTime(r, '2026-10-25 01:30')).toBe(Date.UTC(2026, 9, 25, 0, 30));
    expect(parseStudyTime(r, '25/10/2026')).toBeNull();
    expect(studyInstant(r, Date.UTC(2026, 9, 25, 1, 30))).toBe('2026-10-25T01:30:00Z');
    expect(studyInstant(r, Date.UTC(2026, 9, 25, 0, 30))).toBe('2026-10-25T01:30:00+01:00');
    expect(studyInstant({ ...r, timeZone: undefined }, Date.UTC(2026, 9, 25, 0, 30))).toBe('2026-10-25T00:30:00Z');
  });

  it('summarises the study in its zone with offsets, and lists every logger with its place and how its file was read', () => {
    const { l, st } = study();
    const rep = studyReport(l, st, 'metric');
    const v = Object.fromEntries(rep.summary.map((s) => [s.label, s.value]));
    expect(v.Study).toBe('Chilled mapping, Chilled store');
    expect(v.From).toBe('2026-10-24 23:00 +01:00');
    expect(v.To).toMatch(/^2026-10-25 21:55 \+00:00, 23 h 55 min of 24 h planned$/);
    expect(v['Times in']).toBe('Europe/London');
    expect(v['Files read']).toBe('In Europe/London, chosen, for 44 loggers; UTC from the file for 1 logger');
    expect(v.Range).toBe("2 to 8 °C, FinnWMS's default for the zone's type");
    expect(v.Loggers).toBe('45 of 45 with readings, every 5 min');
    // Its highest with the logger and when: 30 readings in (01:30, the first time round).
    expect(v.Highest).toBe('9.4 °C, L01-3 at 3 m, 2026-10-25 01:30 +01:00');
    expect(v.Lowest).toBe('1.5 °C, L03-2 at 1.2 m, 2026-10-25 06:20 +00:00');
    expect(v['Above 8 °C']).toBe('20 min in all, 1 logger');
    expect(v['Below 2 °C']).toBe('10 min in all, 1 logger');
    expect(rep.summary.find((s) => s.label === 'Highest')?.flag).toBe(true);
    expect(rep.rows).toHaveLength(45);
    expect(rep.rows[0].cells).toMatchObject({ logger: 'L01-1', height: '0 mm', place: '5 m, 5 m', purpose: 'Door', file: 'L01-1.csv, S/N 20400', readIn: 'Europe/London, chosen' });
    expect(rep.rows[4].cells.readIn).toBe('UTC, from the file');
    expect(rep.rows[2]).toMatchObject({ high: true, outside: true, low: false });
    expect(rep.rows[2].cells.outside).toBe('20 min');
    expect(rep.rows[1].cells.outside).toBe('None');
  });

  it('says so when the study has no readings yet', () => {
    const { l, st } = study(2);
    delete st.results;
    const rep = studyReport(l, st, 'metric');
    expect(rep.summary.map((s) => s.label)).toEqual(['Study', 'Readings']);
    expect(rep.rows.every((r) => r.none && r.cells.file === 'No readings')).toBe(true);
  });

  it('gives the results view twice the room of a drawing, and the plan half the sheet', () => {
    const { l } = study(1);
    const sheet = withResults(l);
    sheet.panels!.push({ kind: '3d' });
    const lay = sheetLayout(sheet, { revisions: 0, legendEntries: 0 });
    expect(lay.plan.w).toBeCloseTo(lay.drawing.w * RESULTS_PLAN_SHARE);
    expect(lay.panels[0].rect.h).toBeCloseTo(lay.panels[1].rect.h * 2);
    const plain = sheetLayout({ ...sheet, panels: [{ kind: '3d' }] }, { revisions: 0, legendEntries: 0 });
    expect(plain.plan.w).toBeCloseTo(plain.drawing.w * PLAN_SHARE);
  });

  it('fits every logger and a chart on A3, in columns side by side on a wide view', () => {
    const { l } = study();
    const land = resultsView(l, withResults(l), 0, 'metric')!;
    expect(land.layout.shown).toBe(45);
    expect(land.layout.chart).not.toBeNull();
    const port = resultsView(l, withResults(l, {}, { orientation: 'portrait' }), 0, 'metric')!;
    expect(port.layout.shown).toBe(45);
    // At its smallest text the table goes in a column of its own, with the summary and chart beside it.
    expect(port.layout.chart!.x).toBeLessThan(port.layout.tables[0].x);
    // Nothing runs off the view: every piece of the table and the chart inside it.
    const view = sheetLayout(l.sheets![0], { revisions: 0, legendEntries: 0 }).panels[0].view;
    for (const t of port.layout.tables) {
      expect(t.x + t.w).toBeLessThanOrEqual(view.x + view.w + 0.01);
      expect(t.y + port.layout.headH + (t.to - t.from) * port.layout.rowH).toBeLessThanOrEqual(view.y + view.h + 0.01);
    }
    const c = port.layout.chart!;
    expect(c.y + c.h).toBeLessThanOrEqual(view.y + view.h + 0.01);
  });

  it('shows what fits on A4, says how many more there are, and which paper fits them all', () => {
    const { l } = study();
    const sheet = withResults(l, {}, { paper: 'A4' });
    const rv = resultsView(l, sheet, 0, 'metric')!;
    expect(rv.layout.font).toBe(1.8);
    expect(rv.layout.shown + 1).toBe(rv.layout.tables.reduce((a, t) => a + t.to - t.from, 0) + 1);
    expect(rv.layout.shown).toBeGreaterThan(10);
    expect(rv.layout.shown).toBeLessThan(45);
    expect(rv.layout.chart).toBeNull();
    expect(resultsFitOn(l, sheet, 0, 'metric')).toBe('A3');
    // A small study fits A4 whole.
    const small = study(4);
    expect(resultsView(small.l, withResults(small.l, {}, { paper: 'A4' }), 0, 'metric')!.layout.shown).toBe(12);
  });

  it('drops the least needed columns from a narrow table first, and cuts the file names to fit', () => {
    const { l, st } = study();
    const rep = studyReport(l, st, 'metric');
    const keys = (w: number) => resultsLayout({ x: 0, y: 0, w, h: 400 }, rep).columns.map((c) => c.key);
    expect(keys(400)).toHaveLength(11);
    // As the view narrows: what each logger is for, then MKT, then the mean, then how its file was read.
    const order: ReportKey[] = ['purpose', 'mkt', 'mean', 'readIn'];
    for (let w = 400; w >= 60; w -= 5) {
      const gone = order.filter((k) => !keys(w).includes(k));
      expect(gone).toEqual(order.slice(0, gone.length));
    }
    expect(keys(60)).not.toContain('readIn');
    const narrow = resultsLayout({ x: 0, y: 0, w: 85, h: 400 }, rep);
    expect(narrow.columns.map((c) => c.key)).toEqual(['logger', 'height', 'place', 'low', 'high', 'outside', 'file']);
    expect(narrow.columns.reduce((a, c) => a + c.w, 0)).toBeLessThanOrEqual(85.01);
    expect(narrow.columns.find((c) => c.key === 'file')!.w).toBeLessThan(resultsLayout({ x: 0, y: 0, w: 400, h: 400 }, rep).columns.find((c) => c.key === 'file')!.w);
    // Read alike, how the files were read is the first to go.
    delete st.results!.series[4].zoneFromFile;
    st.results!.series[4].timeZone = 'Europe/London';
    const alike = studyReport(l, st, 'metric');
    const alikeOrder: ReportKey[] = ['readIn', 'purpose', 'mkt', 'mean'];
    let dropped = 0;
    for (let w = 400; w >= 60; w -= 5) {
      const kept = resultsLayout({ x: 0, y: 0, w, h: 400 }, alike).columns.map((c) => c.key);
      const gone = alikeOrder.filter((k) => !kept.includes(k));
      expect(gone).toEqual(alikeOrder.slice(0, gone.length));
      dropped = Math.max(dropped, gone.length);
    }
    expect(dropped).toBe(4);
  });

  it('leaves the chart off when asked, and when there isn\'t room', () => {
    const { l } = study(2);
    expect(resultsView(l, withResults(l), 0, 'metric')!.layout.chart).not.toBeNull();
    expect(resultsView(l, withResults(l, { chart: false }), 0, 'metric')!.layout.chart).toBeNull();
    const tight = resultsLayout({ x: 0, y: 0, w: 100, h: 40 }, studyReport(l, l.elements.find((e) => e.type === 'mapping_study') as MappingStudy, 'metric'), { chart: true });
    expect(tight.chart).toBeNull();
  });

  it('wraps a long value at spaces', () => {
    expect(wrapText('In Europe/London, chosen, for 44 loggers; UTC from the file for 1 logger', 40, 2)).toEqual(['In Europe/London, chosen, for 44', 'loggers; UTC from the file for 1', 'logger']);
    expect(wrapText('', 40, 2)).toEqual(['']);
  });

  it('puts the heat map on the plan: the highest by default, at a time, or none', () => {
    const { l } = study();
    const max = panelHeat(l, { kind: 'results', studyId: 'm' })!;
    expect(max.text).toBe('Highest of the study, every height');
    expect(max.points).toHaveLength(15);
    expect(max.points[0]).toMatchObject({ value: 9.4, outside: true });
    expect(max.grid).not.toBeNull();
    expect([max.lo, max.hi]).toEqual([2, 8]);
    const at = panelHeat(l, { kind: 'results', studyId: 'm', heatMap: 'time', heatAt: '2026-10-25T01:30:00+01:00', heatHeight: 3 })!;
    expect(at.text).toBe('At 2026-10-25 01:30 +01:00, logger 3 from the bottom');
    expect(at.points[0].value).toBe(9.4);
    expect(panelHeat(l, { kind: 'results', studyId: 'm', heatMap: 'none' })).toBeNull();
    expect(panelHeat(l, { kind: 'results', studyId: 'gone' })).toBeNull();
  });

  it('keeps a results view in a valid layout, and warns when its study has gone', () => {
    const { l } = study(1);
    withResults(l, { heatMap: 'time', heatAt: '2026-10-25T01:30:00+01:00', heatHeight: 2, heatScale: 'readings', chart: false });
    expect(validateSchema(l)).toEqual([]);
    expect(validateLayout(l).filter((i) => i.message.includes('mapping study'))).toEqual([]);
    l.sheets![0].panels![0].studyId = 'gone';
    expect(validateLayout(l).some((i) => i.message.includes("results are of a mapping study that isn't in the layout (gone)"))).toBe(true);
    l.sheets![0].panels![0].heatAt = '25 October';
    expect(validateSchema(l).length).toBeGreaterThan(0);
  });
});
