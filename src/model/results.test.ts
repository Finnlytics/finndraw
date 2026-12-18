import { describe, expect, it } from 'vitest';
import {
  type Layout, type MappingStudy, type Point, addElement, checkLayout, createLayout, heatGrid, heatPoints, loggerStats, matchLogger,
  heatScale, heatSlices, meanKinetic, parseReadings, thinReadings, parseTime, removeLoggerPosition, setReadings, standardsChecks, studySummary, validateSchema, valueAt,
} from './index';

const rect = (x0: number, y0: number, x1: number, y1: number): Point[] => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
const T0 = Date.UTC(2026, 10, 2, 8, 0, 0);
const MIN = 60_000;

function chilled(): { l: Layout; st: MappingStudy } {
  const l = createLayout({ name: 'Results' });
  addElement(l, { type: 'building', id: 'b', outline: rect(0, 0, 40000, 20000), heightMm: 3500 });
  addElement(l, { type: 'zone', id: 'z', name: 'Chilled store', zoneType: 'chilled', polygon: rect(0, 0, 20000, 20000) });
  const st = addElement(l, {
    type: 'mapping_study', id: 'm', name: 'Chilled mapping', zoneId: 'z', gridSpacingMm: 10000, durationHours: 1,
    loggers: [
      { id: 'a1', label: 'L01-1', position: [5000, 5000], heightMm: 0 },
      { id: 'a2', label: 'L01-2', position: [5000, 5000], heightMm: 1200 },
      { id: 'b1', label: 'L02-1', position: [15000, 15000], heightMm: 0 },
    ],
  }) as MappingStudy;
  return { l, st };
}

const every5 = (n: number, f: (k: number) => number) => ({ times: Array.from({ length: n }, (_, k) => T0 + k * 5 * MIN), c: Array.from({ length: n }, (_, k) => f(k)) });

describe('reading logger files', () => {
  it('reads a plain CSV of time and temperature, with ISO times', () => {
    const p = parseReadings('Time,Temperature (°C)\n2026-11-02 08:00:00,4.5\n2026-11-02T08:05:00,4.75\n2026-11-02 08:10,5\n', 'L03-2.csv');
    expect(p.format).toBe('csv');
    expect(p.columns).toHaveLength(1);
    expect(p.columns[0]).toMatchObject({ label: 'L03-2', c: [4.5, 4.75, 5] });
    expect(p.columns[0].times[1] - p.columns[0].times[0]).toBe(5 * MIN);
    expect(p.dayFirst).toBeNull();
  });

  it('reads a HOBOware export: title, serial in the heading, month-first dates with AM and PM', () => {
    const text = [
      '"Plot Title: 10234567"',
      '"#","Date Time, GMT+01:00","Temp, °C (LGR S/N: 10234567, SEN S/N: 10234567)","Coupler Attached (LGR S/N: 10234567)","End Of File (LGR S/N: 10234567)"',
      '1,11/02/26 08:00:00 AM,4.512,,',
      '2,11/02/26 08:05:00 AM,4.610,,',
      '3,11/02/26 12:05:00 PM,4.710,Logged,',
    ].join('\n');
    const p = parseReadings(text, 'hobo.csv');
    expect(p.format).toBe('hobo');
    expect(p.columns).toHaveLength(1);
    expect(p.columns[0].serial).toBe('10234567');
    expect(p.columns[0].label).toBe('10234567');
    // GMT+01:00 in the heading: 08:00 there is 07:00 UTC.
    expect(p.columns[0].times[0]).toBe(T0 - 60 * MIN);
    expect(p.columns[0].times[2]).toBe(Date.UTC(2026, 10, 2, 11, 5));
    expect(p).toMatchObject({ timeZone: '+01:00', zoneFrom: 'heading' });
    expect(p.datesAmbiguous).toBe(true);
    expect(p.dayFirst).toBe(false);
  });

  it('reads separate date and time columns', () => {
    const p = parseReadings('"#","Date","Time, GMT-08:00","Temp, °F (LGR S/N: 920980)"\n1,11/02/2026,08:00:00,41\n2,11/02/2026,08:05:00,42.8\n', 'x.csv');
    expect(p.columns[0].times[1]).toBe(T0 + 8 * 60 * MIN + 5 * MIN);
    expect(p.timeZone).toBe('-08:00');
    expect(p.fahrenheit).toBe(true);
    expect(p.columns[0].c[0]).toBeCloseTo(5, 6);
    expect(p.columns[0].c[1]).toBeCloseTo(6, 6);
  });

  it('reads an EasyLog-shaped export with its serial number column, day first', () => {
    const p = parseReadings('Chiller 3,Time,Celsius(°C),Serial Number\n1,13/11/2026 09:00:00,3.5,012345678\n2,13/11/2026 09:05:00,3.0\n', 'chiller.csv');
    expect(p.columns).toHaveLength(1);
    expect(p.columns[0]).toMatchObject({ serial: '012345678', c: [3.5, 3] });
    expect(p.columns[0].times[0]).toBe(Date.UTC(2026, 10, 13, 9, 0));
    expect(p.dayFirst).toBe(true);
    expect(p.datesAmbiguous).toBe(false);
  });

  it('reads one logger per column, semicolons and decimal commas', () => {
    const p = parseReadings('Timestamp;L01-1;L01-2;L02-1\n02/11/2026 08:00;4,5;4,9;5,1\n02/11/2026 08:05;4,6;;5,2\n', 'wide.csv', { dayFirst: true });
    expect(p.columns.map((c) => c.label)).toEqual(['L01-1', 'L01-2', 'L02-1']);
    expect(p.columns[0].c).toEqual([4.5, 4.6]);
    expect(p.columns[1].c).toEqual([4.9]);
    expect(p.columns[0].times[0]).toBe(T0);
  });

  it('reads a file with no headings', () => {
    const p = parseReadings('2026-11-02 08:00,4.5\n2026-11-02 08:05,4.6\n', 'L02-1.txt');
    expect(p.columns[0]).toMatchObject({ label: 'L02-1', c: [4.5, 4.6] });
  });

  it('parses times both ways round, and refuses nonsense', () => {
    expect(parseTime('03/04/2026 10:00', true)).toBe(Date.UTC(2026, 3, 3, 10));
    expect(parseTime('03/04/2026 10:00', false)).toBe(Date.UTC(2026, 2, 4, 10));
    expect(parseTime('12/31/26 11:59:59 PM', false)).toBe(Date.UTC(2026, 11, 31, 23, 59, 59));
    expect(parseTime('31/31/2026', true)).toBeNull();
    expect(parseTime('hello', true)).toBeNull();
  });

  it('matches files and columns to loggers by label', () => {
    const ls = [{ id: 'a', label: 'L03-2' }, { id: 'b', label: 'L03-1' }, { id: 'c', label: 'D01-1' }];
    expect(matchLogger(ls, 'L03-2.csv')).toBe('a');
    expect(matchLogger(ls, 'chiller l3_2 2026-11-02.csv')).toBe('a');
    expect(matchLogger(ls, 'D01 1')).toBe('c');
    expect(matchLogger(ls, 'L03-22.csv')).toBeUndefined();
    expect(matchLogger(ls, 'readings.csv')).toBeUndefined();
  });
});

describe('mapping study results', () => {
  it('keeps readings compactly on the study, valid against the schema', () => {
    const { l, st } = chilled();
    setReadings(st, [{ loggerId: 'a1', source: 'a1.csv', ...every5(13, () => 5) }]);
    expect(st.results!.start).toBe('2026-11-02T08:00:00');
    expect(st.results!.series[0].t.slice(0, 3)).toEqual([0, 300, 600]);
    expect(validateSchema(l)).toEqual([]);
    // Later readings for another logger, and a replacement for the first.
    setReadings(st, [{ loggerId: 'b1', ...every5(3, () => 6) }, { loggerId: 'a1', ...every5(2, () => 4.123) }]);
    expect(st.results!.series.map((s) => s.loggerId)).toEqual(['a1', 'b1']);
    expect(st.results!.series[0].c).toEqual([4.12, 4.12]);
    expect(checkLayout(l).issues.filter((i) => i.level === 'error')).toEqual([]);
  });

  it('works out minimum, maximum, mean, mean kinetic temperature and time out of range', () => {
    const { l, st } = chilled();
    // 4 °C for half an hour, then 9 °C for 15 minutes, then back.
    setReadings(st, [{ loggerId: 'a1', ...every5(13, (k) => (k >= 6 && k < 9 ? 9 : 4)) }]);
    const s = loggerStats(st.results!, st.results!.series[0], { minC: 2, maxC: 8 })!;
    expect(s).toMatchObject({ n: 13, minC: 4, maxC: 9, above: 3, below: 0, stepS: 300, outsideS: 900, longestOutsideS: 900 });
    expect(s.meanC).toBeCloseTo((10 * 4 + 3 * 9) / 13, 6);
    expect(s.firstOutside).toBe(T0 + 30 * MIN);
    expect(s.mktC).toBeGreaterThan(s.meanC);
    expect(meanKinetic([5, 5])).toBeCloseTo(5, 6);
    const sum = studySummary(l, st);
    expect(sum.range).toEqual({ minC: 2, maxC: 8 });
    expect(sum.withReadings).toBe(1);
    expect(sum.rows).toHaveLength(3);
  });

  it('flags readings outside the zone range, loggers without readings, and short studies', () => {
    const { l, st } = chilled();
    setReadings(st, [
      { loggerId: 'a1', ...every5(13, (k) => (k === 6 ? 8.6 : 4)) },
      { loggerId: 'a2', ...every5(13, () => 5) },
      { loggerId: 'b1', ...every5(7, () => 1.5) },
    ]);
    const r = standardsChecks(l);
    const msgs = r.issues.filter((i) => i.check === 'mapping.results').map((i) => i.message);
    expect(msgs.some((m) => m.includes('L01-1') && m.includes('1 above 8 °C') && m.includes('8.6 °C'))).toBe(true);
    expect(msgs.some((m) => m.includes('L02-1') && m.includes('below 2 °C'))).toBe(true);
    expect(msgs.some((m) => m.includes('L01-2'))).toBe(false);
    expect(r.checked.find((c) => c.id === 'mapping.results')).toMatchObject({ checked: 3 });
    st.durationHours = 72;
    expect(standardsChecks(l).issues.some((i) => i.message.includes('cover 1 hours of the 72 planned'))).toBe(true);
    st.results!.series.pop();
    expect(standardsChecks(l).issues.some((i) => i.message.includes('1 of 3 loggers have no readings'))).toBe(true);
  });

  it('says when there are no results to check', () => {
    const { l } = chilled();
    expect(standardsChecks(l).checked.find((c) => c.id === 'mapping.results')).toMatchObject({ checked: 0, flagged: 0 });
  });

  it('interpolates a value at a time, but not across a gap', () => {
    const { st } = chilled();
    setReadings(st, [{ loggerId: 'a1', times: [T0, T0 + 5 * MIN, T0 + 10 * MIN, T0 + 120 * MIN], c: [4, 6, 8, 2] }]);
    const s = st.results!.series[0];
    expect(valueAt(st.results!, s, T0 + 2.5 * MIN)).toBeCloseTo(5, 6);
    expect(valueAt(st.results!, s, T0 + 10 * MIN)).toBe(8);
    expect(valueAt(st.results!, s, T0 + 60 * MIN)).toBeUndefined();
    expect(valueAt(st.results!, s, T0 - MIN)).toBeUndefined();
  });

  it('gives heat map values per position and fills the zone between them', () => {
    const { l, st } = chilled();
    setReadings(st, [
      { loggerId: 'a1', ...every5(3, (k) => 3 + k) },
      { loggerId: 'a2', ...every5(3, () => 9) },
      { loggerId: 'b1', ...every5(3, () => 5) },
    ]);
    const warmest = heatPoints(l, st, 'max');
    expect(warmest.map((p) => [p.prefix, p.value, p.outside])).toEqual([['L01', 9, true], ['L02', 5, false]]);
    const floor = heatPoints(l, st, 'max', { height: 1 });
    expect(floor[0].value).toBe(5);
    const atTime = heatPoints(l, st, 'time', { timeMs: T0 + 5 * MIN, height: 1 });
    expect(atTime[0].value).toBe(4);
    const g = heatGrid(rect(0, 0, 20000, 20000), floor, 10)!;
    expect(g.nx).toBe(10);
    const v = g.values.filter((x) => !Number.isNaN(x));
    expect(Math.max(...v)).toBeCloseTo(5, 9);
    expect(Math.min(...v)).toBeCloseTo(5, 9);
    const between = heatGrid(rect(0, 0, 20000, 20000), warmest, 10)!.values.filter((x) => !Number.isNaN(x));
    expect(Math.max(...between)).toBeLessThanOrEqual(9 + 1e-9);
    expect(Math.min(...between)).toBeGreaterThanOrEqual(5 - 1e-9);
  });

  it('drops readings for loggers taken out of the study', () => {
    const { st } = chilled();
    setReadings(st, [{ loggerId: 'b1', ...every5(3, () => 5) }, { loggerId: 'a1', ...every5(3, () => 5) }]);
    removeLoggerPosition(st, [15000, 15000]);
    expect(st.results!.series.map((s) => s.loggerId)).toEqual(['a1']);
    removeLoggerPosition(st, [5000, 5000]);
    expect(st.results).toBeUndefined();
  });
});

describe('heat map slices and charts', () => {
  it('gives one slice per logger height for 3D, at the loggers\' height, or every height together for the plan', () => {
    const { l, st } = chilled();
    setReadings(st, [
      { loggerId: 'a1', ...every5(13, () => 3) },
      { loggerId: 'a2', ...every5(13, () => 7) },
      { loggerId: 'b1', ...every5(13, () => 5) },
    ]);
    const plan = heatSlices(l, st, { mode: 'max', height: 'all', scale: 'range' });
    expect(plan.slices.map((x) => x.level)).toEqual(['all']);
    expect(plan).toMatchObject({ lo: 2, hi: 8 });
    const threeD = heatSlices(l, st, { mode: 'max', height: 'all', scale: 'range' }, true);
    expect(threeD.slices.map((x) => [x.level, x.heightMm, x.points.length])).toEqual([[1, 0, 2], [2, 1200, 1]]);
    expect(threeD.slices[0].grid?.nx).toBeGreaterThan(10);
    const one = heatSlices(l, st, { mode: 'mean', height: 2, scale: 'readings' }, true);
    expect(one.slices).toHaveLength(1);
    expect(heatScale(l, st, 'readings')).toEqual({ lo: 3, hi: 7 });
  });

  it('thins long readings for a chart, keeping each bucket\'s lowest and highest in time order', () => {
    const t = Array.from({ length: 2016 }, (_, k) => k * 300);
    const c = t.map((_, k) => (k === 1000 ? 12 : k === 1500 ? -1 : 5));
    const thin = thinReadings(t, c, 100);
    expect(thin.t.length).toBeLessThanOrEqual(200);
    expect(Math.max(...thin.c)).toBe(12);
    expect(Math.min(...thin.c)).toBe(-1);
    expect(thin.t.every((x, i) => i === 0 || x > thin.t[i - 1])).toBe(true);
    expect(thinReadings([0, 1], [1, 2], 100)).toEqual({ t: [0, 1], c: [1, 2] });
  });
});
