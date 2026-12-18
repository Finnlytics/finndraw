import { describe, expect, it } from 'vitest';
import {
  type MappingStudy, type Point, addElement, createLayout, fixedOffset, formatInZone, isoInZone, loggerStats, normaliseZone, parseReadings,
  readIn, readInText, setReadings, studyIso, studySummary, studyTime, validateSchema, valueAt, wallToInstant, zoneChoices, zoneLabel,
} from './index';

const MIN = 60_000;
const rect = (x0: number, y0: number, x1: number, y1: number): Point[] => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
const hhmm = (m: number) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;

function study() {
  const l = createLayout({ name: 'Zones' });
  l.site.timeZone = 'Europe/London';
  addElement(l, { type: 'zone', id: 'z', name: 'Chilled store', zoneType: 'chilled', polygon: rect(0, 0, 20000, 20000) });
  const st = addElement(l, {
    type: 'mapping_study', id: 'm', name: 'Chilled mapping', zoneId: 'z', gridSpacingMm: 10000,
    loggers: [{ id: 'a1', label: 'L01-1', position: [5000, 5000], heightMm: 0 }, { id: 'b1', label: 'L02-1', position: [15000, 15000], heightMm: 0 }],
  }) as MappingStudy;
  return { l, st };
}

describe('time zones', () => {
  it('reads zones and offsets, and writes them one way', () => {
    expect(fixedOffset('GMT+01:00')).toBe(60);
    expect(fixedOffset('UTC-5')).toBe(-300);
    expect(fixedOffset('+0530')).toBe(330);
    expect(fixedOffset('Z')).toBe(0);
    expect(fixedOffset('Europe/London')).toBeNull();
    expect(normaliseZone('europe/london')).toBe('Europe/London');
    expect(normaliseZone('GMT')).toBe('UTC');
    expect(normaliseZone('UTC+1')).toBe('+01:00');
    expect(normaliseZone('Mars/Olympus')).toBeNull();
    expect(zoneLabel('+01:00')).toBe('UTC+01:00 (no clock changes)');
    expect(zoneLabel('America/New_York')).toBe('America/New York');
    const choices = zoneChoices().map((c) => c.value);
    expect(choices.slice(0, 2)).toEqual(['UTC', '-12:00']);
    expect(choices).toContain('+05:30');
    expect(choices).toContain('Europe/London');
  });

  it('turns a local time into an instant, either side of a clock change', () => {
    // 25 October 2026: British Summer Time ends at 02:00 BST (01:00 UTC), so 01:30 comes twice.
    const wall = Date.UTC(2026, 9, 25, 1, 30);
    expect(wallToInstant('Europe/London', wall)).toEqual({ ms: Date.UTC(2026, 9, 25, 0, 30), repeated: true });
    expect(wallToInstant('Europe/London', wall, Date.UTC(2026, 9, 25, 0, 50))).toEqual({ ms: Date.UTC(2026, 9, 25, 1, 30), repeated: true });
    // 29 March 2026: the clocks go from 01:00 GMT to 02:00 BST, so 01:30 never happens.
    expect(wallToInstant('Europe/London', Date.UTC(2026, 2, 29, 1, 30))).toEqual({ ms: Date.UTC(2026, 2, 29, 1, 30), missing: true });
    expect(wallToInstant('Europe/London', Date.UTC(2026, 2, 29, 2, 0)).ms).toBe(Date.UTC(2026, 2, 29, 1, 0));
    expect(wallToInstant('+01:00', wall).ms).toBe(Date.UTC(2026, 9, 25, 0, 30));
  });

  it('shows instants in a zone, with the offset so the repeated hour reads both ways', () => {
    expect(formatInZone(Date.UTC(2026, 9, 25, 0, 30), 'Europe/London')).toBe('2026-10-25 01:30 +01:00');
    expect(formatInZone(Date.UTC(2026, 9, 25, 1, 30), 'Europe/London')).toBe('2026-10-25 01:30 +00:00');
    expect(formatInZone(Date.UTC(2026, 6, 1, 12), 'Asia/Kolkata')).toBe('2026-07-01 17:30 +05:30');
    expect(formatInZone(Date.UTC(2026, 6, 1, 12), '+01:00')).toBe('2026-07-01 13:00');
    expect(formatInZone(Date.UTC(2026, 6, 1, 12), undefined)).toBe('2026-07-01 12:00');
    expect(isoInZone(Date.UTC(2026, 6, 1, 12), 'Europe/London')).toBe('2026-07-01T13:00:00+01:00');
    expect(isoInZone(Date.UTC(2026, 0, 1, 12), 'Europe/London')).toBe('2026-01-01T12:00:00Z');
  });
});

describe('reading logger files in a time zone', () => {
  it('reads a local-time file across the autumn change in order: the repeated hour twice, an hour apart', () => {
    // Every 10 minutes from 00:30 BST to 02:30 GMT, as a logger on UK time writes it: 01:00 to 01:50 twice.
    const local = [30, 40, 50, ...[0, 1].flatMap(() => [60, 70, 80, 90, 100, 110]), 120, 130, 140, 150];
    // Too warm for half an hour in the second 01:00 to 01:20 (after the clocks went back).
    const text = ['Time,Temperature (°C)', ...local.map((m, k) => `2026-10-25 ${hhmm(m)}:00,${k >= 9 && k <= 11 ? 9.5 : 5}`)].join('\n');
    const p = parseReadings(text, 'L01-1.csv', { timeZone: 'Europe/London' });
    expect(p).toMatchObject({ timeZone: 'Europe/London', zoneFrom: 'chosen', repeatedHour: 12, missingHour: 0 });
    const t = p.columns[0].times;
    expect(t[0]).toBe(Date.UTC(2026, 9, 24, 23, 30));
    expect(t[t.length - 1]).toBe(Date.UTC(2026, 9, 25, 2, 30));
    expect(t.slice(1).map((x, k) => x - t[k])).toEqual(Array(t.length - 1).fill(10 * MIN));

    // On the study, the half hour outside the range counts as half an hour, and the study is three hours long.
    const { l, st } = study();
    setReadings(st, [{ loggerId: 'a1', times: t, c: p.columns[0].c, timeZone: p.timeZone }], { timeZone: 'Europe/London' });
    const s = loggerStats(st.results!, st.results!.series[0], { minC: 2, maxC: 8 })!;
    expect(s).toMatchObject({ n: 19, stepS: 600, above: 3, outsideS: 1800, longestOutsideS: 1800 });
    expect((s.last - s.first) / MIN).toBe(180);
    expect(studyTime(st.results, s.firstOutside!)).toBe('2026-10-25 01:00 +00:00');
    expect(studyTime(st.results, Date.UTC(2026, 9, 25, 0, 0))).toBe('2026-10-25 01:00 +01:00');
    expect(studyIso(st.results, s.firstOutside!)).toBe('2026-10-25T01:00:00Z');
    expect(studySummary(l, st).timeZone).toBe('Europe/London');
    expect(validateSchema(l)).toEqual([]);

    // Read as written with no zone, the same file overlaps itself and loses the hour.
    const naive = parseReadings(text, 'L01-1.csv');
    expect(naive.timeZone).toBe('UTC');
    expect(naive.columns[0].times[9] - naive.columns[0].times[8]).toBe(-50 * MIN);
  });

  it('reads a local-time file across the spring change: no gap where the hour was skipped', () => {
    // Every 10 minutes from 00:00 GMT to 03:00 BST: the logger never writes 01:00 to 01:50.
    const local = [0, 10, 20, 30, 40, 50, 120, 130, 140, 150, 160, 170, 180];
    const text = ['Date;Time;Temp °C', ...local.map((m) => `29/03/2026;${hhmm(m)};4,5`)].join('\n');
    const p = parseReadings(text, 'L01-1.csv', { timeZone: 'Europe/London' });
    expect(p).toMatchObject({ zoneFrom: 'chosen', repeatedHour: 0, missingHour: 0 });
    const t = p.columns[0].times;
    expect(t.slice(1).map((x, k) => x - t[k])).toEqual(Array(t.length - 1).fill(10 * MIN));
    expect(t[t.length - 1] - t[0]).toBe(120 * MIN);

    const { st } = study();
    setReadings(st, [{ loggerId: 'a1', times: t, c: p.columns[0].c }], { timeZone: 'Europe/London' });
    // A reading just before the change and just after are one interval apart, so the heat map can show 00:55 GMT.
    expect(valueAt(st.results!, st.results!.series[0], Date.UTC(2026, 2, 29, 0, 55))).toBe(4.5);
    expect(loggerStats(st.results!, st.results!.series[0])!.stepS).toBe(600);
  });

  it('counts times in the skipped hour, a sign the logger was set to another zone', () => {
    const text = ['Time,Temp', ...[50, 60, 70, 80].map((m) => `2026-03-29 ${hhmm(m)},5`)].join('\n');
    const p = parseReadings(text, 'L01-1.csv', { timeZone: 'Europe/London' });
    expect(p.missingHour).toBe(3);
    // Set to a fixed UTC+00:00 instead, they're simply ten minutes apart.
    const q = parseReadings(text, 'L01-1.csv', { timeZone: 'UTC' });
    expect(q.missingHour).toBe(0);
    expect(q.columns[0].times[1] - q.columns[0].times[0]).toBe(10 * MIN);
  });

  it('takes the zone from each time when the file writes one, before any heading or choice', () => {
    const text = 'Timestamp,Temperature\n2026-10-25T01:30:00+01:00,5\n2026-10-25T01:30:00+00:00,6\n2026-10-25 01:40:00Z,7\n';
    const p = parseReadings(text, 'L01-1.csv', { timeZone: 'America/Chicago' });
    expect(p).toMatchObject({ zoneFrom: 'times', timeZone: '+01:00, UTC' });
    expect(p.columns[0].times).toEqual([Date.UTC(2026, 9, 25, 0, 30), Date.UTC(2026, 9, 25, 1, 30), Date.UTC(2026, 9, 25, 1, 40)]);
    // Separate date and time columns, the offset on the time.
    const q = parseReadings('Date,Time,Temp\n2026-07-01,09:00 +02:00,5\n', 'x.csv');
    expect(q.columns[0].times[0]).toBe(Date.UTC(2026, 6, 1, 7));
  });

  it('takes the zone from the heading or a time zone line above the headings', () => {
    const p = parseReadings('Time (UTC),Temperature\n2026-07-01 09:00,5\n', 'a.csv', { timeZone: 'Europe/London' });
    expect(p).toMatchObject({ zoneFrom: 'heading', timeZone: 'UTC' });
    expect(p.columns[0].times[0]).toBe(Date.UTC(2026, 6, 1, 9));
    const q = parseReadings('Logger,L02-1\nTime zone: Europe/Berlin\nTime,Temperature\n2026-07-01 09:00,5\n', 'b.csv');
    expect(q).toMatchObject({ zoneFrom: 'heading', timeZone: 'Europe/Berlin' });
    expect(q.columns[0].times[0]).toBe(Date.UTC(2026, 6, 1, 7));
    const r = parseReadings('Time (America/New_York),Temp\n2026-07-01 09:00,5\n', 'c.csv');
    expect(r.columns[0].times[0]).toBe(Date.UTC(2026, 6, 1, 13));
  });

  it('lines up loggers set to different zones on one clock, and says how each was read', () => {
    const hobo = '"Plot Title: 1"\n"#","Date Time, GMT+00:00","Temp, °C (LGR S/N: 1)"\n1,07/01/26 08:00:00 AM,4\n2,07/01/26 08:05:00 AM,4.2\n';
    const easy = 'Chiller,Time,Celsius(°C),Serial Number\n1,01/07/2026 09:00:00,5,2\n2,01/07/2026 09:05:00,5.2\n';
    const a = parseReadings(hobo, 'L01-1.csv', { timeZone: 'Europe/London' });
    const b = parseReadings(easy, 'L02-1.csv', { timeZone: 'Europe/London' });
    expect(a.zoneFrom).toBe('heading');
    expect(b.zoneFrom).toBe('chosen');
    expect(a.columns[0].times).toEqual(b.columns[0].times);

    const { l, st } = study();
    setReadings(st, [
      { loggerId: 'a1', times: a.columns[0].times, c: a.columns[0].c, timeZone: a.timeZone, zoneFromFile: true },
      { loggerId: 'b1', times: b.columns[0].times, c: b.columns[0].c, timeZone: b.timeZone, zoneFromFile: false },
    ], { timeZone: 'Europe/London' });
    expect(st.results).toMatchObject({ start: '2026-07-01T08:00:00', timeZone: 'Europe/London' });
    expect(st.results!.series.map((s) => s.t)).toEqual([[0, 300], [0, 300]]);
    expect(readIn(st.results)).toEqual([{ timeZone: 'UTC', fromFile: true, loggers: 1 }, { timeZone: 'Europe/London', fromFile: false, loggers: 1 }]);
    expect(readInText(st.results)).toBe('UTC from the file for 1 logger; Europe/London, chosen, for 1 logger');
    expect(studyTime(st.results, studySummary(l, st).first!)).toBe('2026-07-01 09:00 +01:00');
    expect(validateSchema(l)).toEqual([]);
  });

  it('reads readings kept before time zones in the zone chosen at the next import', () => {
    const { st } = study();
    // Kept as written: 09:00 on a summer's day, with no zone.
    setReadings(st, [{ loggerId: 'a1', times: [Date.UTC(2026, 6, 1, 9)], c: [5] }]);
    expect(st.results!.timeZone).toBeUndefined();
    expect(studyTime(st.results, Date.UTC(2026, 6, 1, 9))).toBe('2026-07-01 09:00');
    setReadings(st, [{ loggerId: 'b1', times: [Date.UTC(2026, 6, 1, 8)], c: [6], timeZone: 'Europe/London' }], { timeZone: 'Europe/London' });
    // 09:00 BST is 08:00 UTC: both loggers now read at the same moment.
    expect(st.results).toMatchObject({ start: '2026-07-01T08:00:00', timeZone: 'Europe/London' });
    expect(st.results!.series.map((s) => [s.loggerId, s.t[0], s.timeZone])).toEqual([['a1', 0, 'Europe/London'], ['b1', 0, 'Europe/London']]);
  });
});
