/**
 * Reading temperature logger files for a mapping study's results. Plain text in, readings out;
 * the browser reads the file, nothing is sent anywhere.
 *
 * What it reads:
 *
 * - Any CSV (comma, semicolon or tab separated) with a time column (or a date and a time column)
 *   and one or more temperature columns: one logger per file (time, temperature), or one logger
 *   per column with the logger's label as the column heading.
 * - Onset HOBOware CSV exports: an optional "Plot Title" line, then headings such as
 *   `"#","Date Time, GMT+01:00","Temp, °C (LGR S/N: 10234567, SEN S/N: 10234567)"`, with the date
 *   and time in one column or two. The logger's serial number is taken from "LGR S/N".
 * - Exports in the same shape as Lascar EasyLog's (`Time`, `Celsius(°C)` and `Serial Number`
 *   columns) read as a plain CSV, with the serial number taken from its column.
 *
 * Temperatures in °F are turned into °C. Times come out as instants. Where the file says its zone
 * (an offset or Z on each time, `GMT+01:00` or `UTC` in the time column's heading, an IANA name
 * there, or a "Time zone" line above the headings) that's used; otherwise the times are read in the
 * zone the caller gives, the one the logger was set to, with the hour that comes twice and the hour
 * that's skipped at a clock change handled in file order (`localTimes`). Day-first and month-first
 * dates are told apart from the dates themselves where a day is over 12; otherwise the caller says
 * which (HOBOware writes month first by default, so that's its default).
 */

import { fixedOffset, localTimes, normaliseZone, offsetText } from './timezones';

export interface ParsedColumn {
  /** The column heading, or the file's title for a file with one temperature column. */
  label: string;
  serial?: string;
  /** Instants, in milliseconds since 1970 UTC, one per reading. */
  times: number[];
  /** Temperatures in °C. */
  c: number[];
}

export interface ParsedReadings {
  fileName: string;
  format: 'hobo' | 'csv';
  columns: ParsedColumn[];
  /** How day/month dates were read; null when the file has none (ISO dates). */
  dayFirst: boolean | null;
  /** True when nothing in the file showed whether dates are day first, so the caller's choice was used. */
  datesAmbiguous: boolean;
  fahrenheit: boolean;
  /** Rows that had no time or no temperature and were left out. */
  skipped: number;
  /**
   * The zone the times were read in: an IANA name, UTC or an offset such as +01:00. When the times
   * carry their own offsets, the offsets found, comma separated.
   */
  timeZone: string;
  /** Where the zone came from: the times themselves, the time column's heading (or a line above it), or the caller, as the file gives none. */
  zoneFrom: 'times' | 'heading' | 'chosen';
  /** Readings in the hour that comes twice when the clocks go back, placed in the order the file has them. */
  repeatedHour: number;
  /** Readings at times the zone skips when the clocks go forward: a sign the logger wasn't set to it. */
  missingHour: number;
}

const TIME_RE = /date|time|timestamp|zeit|heure/i;
const TEMP_RE = /temp|°\s*[cf]\b|°[cf]|celsius|fahrenheit|\bdeg\s*[cf]?\b|\((?:c|f)\)|℃|℉/i;
const FAHRENHEIT_RE = /°\s*f\b|°f|fahrenheit|\(f\)|\bdeg\s*f\b|℉/i;
const NOT_TEMP_RE = /dew|humid|%|\brh\b|batt|volt|light|lux|intensity|coupler|stopped|end of file|host connected|serial|s\/n$/i;
const INDEX_RE = /^(#|no\.?|index|record|reading|point|n)$/i;

/** Split one line of delimited text, honouring double quotes. */
export function splitLine(line: string, delim: string): string[] {
  const out: string[] = [];
  let cur = '', q = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (q) {
      if (ch === '"' && line[i + 1] === '"') { cur += '"'; i++; } else if (ch === '"') q = false;
      else cur += ch;
    } else if (ch === '"') q = true;
    else if (ch === delim) { out.push(cur.trim()); cur = ''; } else cur += ch;
  }
  out.push(cur.trim());
  return out;
}

function guessDelimiter(lines: string[]): string {
  let best = ',', score = -1;
  for (const d of [',', ';', '\t']) {
    const counts = lines.slice(0, 30).map((l) => splitLine(l, d).length).filter((n) => n > 1);
    if (!counts.length) continue;
    // The delimiter that gives the same number of columns on most lines.
    const mode = counts.sort((a, b) => counts.filter((x) => x === b).length - counts.filter((x) => x === a).length)[0];
    const s = counts.filter((n) => n === mode).length * 10 + mode;
    if (s > score) { score = s; best = d; }
  }
  return best;
}

const DMY_RE = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})(?:[ ,T]+(\d{1,2}):(\d{2})(?::(\d{2})(?:[.,]\d+)?)?\s*([AaPp]\.?[Mm]\.?)?)?/;
const YMD_RE = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?:[ T]+(\d{1,2}):(\d{2})(?::(\d{2})(?:[.,]\d+)?)?\s*([AaPp]\.?[Mm]\.?)?)?/;
const TIME_ONLY_RE = /^(\d{1,2}):(\d{2})(?::(\d{2})(?:[.,]\d+)?)?\s*([AaPp]\.?[Mm]\.?)?$/;

function hour12(h: number, ampm?: string) {
  if (!ampm) return h;
  const pm = /p/i.test(ampm);
  return (h % 12) + (pm ? 12 : 0);
}

/** A written date and time, in milliseconds as if UTC, or null. */
export function parseTime(text: string, dayFirst: boolean): number | null {
  const t = text.trim();
  let m = t.match(YMD_RE);
  if (m) {
    const [, y, mo, d, h = '0', mi = '0', s = '0', ap] = m;
    return valid(+y, +mo, +d, hour12(+h, ap), +mi, +s);
  }
  m = t.match(DMY_RE);
  if (m) {
    const [, a, b, yy, h = '0', mi = '0', s = '0', ap] = m;
    const y = yy.length === 2 ? 2000 + +yy : +yy;
    const [d, mo] = dayFirst ? [+a, +b] : [+b, +a];
    return valid(y, mo, d, hour12(+h, ap), +mi, +s);
  }
  return null;
}

function valid(y: number, mo: number, d: number, h: number, mi: number, s: number): number | null {
  if (mo < 1 || mo > 12 || d < 1 || d > 31 || h > 23 || mi > 59 || s > 60) return null;
  return Date.UTC(y, mo - 1, d, h, mi, s);
}

// An offset or zone written after a time: Z, +01:00, +0100, UTC, GMT-5, UTC+01:00.
const STAMP_ZONE_RE = /\d{1,2}:\d{2}(?::\d{2}(?:[.,]\d+)?)?\s*(?:[AaPp]\.?[Mm]\.?)?\s*(Z|(?:UTC|GMT)?\s*[+-]\d{1,2}(?::?\d{2})?|UTC|GMT)\s*$/i;
// A zone in a heading: GMT+01:00, UTC, (UTC-5), or an IANA name such as Europe/London.
const HEADING_OFFSET_RE = /\b(?:UTC|GMT)\s*(?:[+-]\s*\d{1,2}(?::?\d{2})?)?(?![A-Za-z])/i;
const HEADING_NAME_RE = /\b([A-Z][A-Za-z]+(?:\/[A-Za-z_+-]+){1,2})\b/;
const ZONE_LINE_RE = /^"?\s*(?:time\s*zone|timezone|tz)\s*[:=,;\t]\s*"?([^"]+?)"?\s*$/i;

/** The offset in minutes written at the end of a date and time (Z, +01:00, GMT-5), or null when there's none. */
export function stampOffset(text: string): number | null {
  const m = text.trim().match(STAMP_ZONE_RE);
  return m ? fixedOffset(m[1].replace(/\s+/g, '')) : null;
}

/** A zone named in a heading or a line of text, normalised, or null. */
export function zoneInText(text: string): string | null {
  const off = text.match(HEADING_OFFSET_RE);
  if (off) return normaliseZone(off[0].replace(/\s+/g, ''));
  const name = text.match(HEADING_NAME_RE);
  return name ? normaliseZone(name[1]) : null;
}

/** Milliseconds into the day from a time on its own ("10:38:31 AM"), or null. */
function parseClock(text: string): number | null {
  const m = text.trim().match(TIME_ONLY_RE);
  if (!m) return null;
  const [, h, mi, s = '0', ap] = m;
  return ((hour12(+h, ap) * 60 + +mi) * 60 + +s) * 1000;
}

function parseNumber(text: string): number | null {
  let t = text.trim().replace(/\s/g, '');
  if (!t) return null;
  if (/^-?\d+,\d+$/.test(t)) t = t.replace(',', '.');
  const v = Number(t);
  return Number.isFinite(v) ? v : null;
}

/** Whether day/month dates in some strings show their order: true day first, false month first, null can't tell. */
function dateOrder(samples: string[]): boolean | null {
  let dayFirst: boolean | null = null;
  for (const s of samples) {
    const m = s.trim().match(DMY_RE);
    if (!m) continue;
    if (+m[1] > 12) return true;
    if (+m[2] > 12) dayFirst = false;
  }
  return dayFirst;
}

/**
 * Read a logger file. `dayFirst` is used only when the dates don't show their order, and `timeZone`
 * (the zone the logger was set to; UTC when not given) only when the file doesn't say its zone.
 */
export function parseReadings(text: string, fileName: string, o: { dayFirst?: boolean; timeZone?: string } = {}): ParsedReadings {
  const lines = text.replace(/^\uFEFF/, '').split(/\r\n|\n|\r/).filter((l) => l.trim());
  const delim = guessDelimiter(lines);
  const rows = lines.map((l) => splitLine(l, delim));
  const hobo = /^"?plot title/i.test(lines[0] ?? '') || lines.slice(0, 5).some((l) => /LGR S\/N/i.test(l));
  const title = /^"?plot title:\s*(.*?)"?$/i.exec(lines[0] ?? '')?.[1]?.trim();

  // The heading row: the first with a time heading and something else, followed by a row whose
  // time parses. Without one, the file is time and temperature with no headings.
  let head = -1;
  for (let i = 0; i < Math.min(rows.length - 1, 40); i++) {
    const r = rows[i];
    if (r.length < 2 || !r.some((c) => TIME_RE.test(c) && !/^\d/.test(c))) continue;
    head = i;
    break;
  }
  const header = head >= 0 ? rows[head] : [];
  const body = rows.slice(head + 1);
  const width = Math.max(header.length, ...body.slice(0, 20).map((r) => r.length));
  const heading = (i: number) => header[i] ?? '';

  // Time columns: a date and time together, or a date column and a time column.
  let dateCol = -1, timeCol = -1;
  if (head >= 0) {
    dateCol = header.findIndex((h) => /date|timestamp/i.test(h));
    timeCol = header.findIndex((h, i) => i !== dateCol && /time|zeit|heure/i.test(h) && !/date|timestamp/i.test(h));
    if (dateCol < 0) { dateCol = timeCol; timeCol = -1; }
    // A "Time" column that holds the date too (EasyLog) needs no second column.
    if (timeCol >= 0 && body.slice(0, 5).some((r) => parseTime(r[timeCol] ?? '', true) !== null)) { dateCol = timeCol; timeCol = -1; }
    if (timeCol >= 0 && body.slice(0, 5).some((r) => parseTime(r[dateCol] ?? '', true) !== null && parseClock(r[dateCol]?.split(/[ T]/)[1] ?? '') !== null)) timeCol = -1;
  } else {
    dateCol = 0;
  }

  // Temperature columns.
  const others = [...Array(width).keys()].filter((i) => i !== dateCol && i !== timeCol);
  const numeric = (i: number) => {
    const vals = body.slice(0, 50).map((r) => r[i] ?? '').filter((v) => v.trim());
    return vals.length > 0 && vals.filter((v) => parseNumber(v) !== null).length >= vals.length * 0.8;
  };
  const isIndex = (i: number) => {
    if (INDEX_RE.test(heading(i))) return true;
    const vals = body.slice(0, 10).map((r) => parseNumber(r[i] ?? ''));
    return head >= 0 && !TEMP_RE.test(heading(i)) && vals.length > 2 && vals.every((v, k) => v !== null && Number.isInteger(v) && (k === 0 || v === vals[k - 1]! + 1));
  };
  let temps = others.filter((i) => TEMP_RE.test(heading(i)) && !NOT_TEMP_RE.test(heading(i)));
  if (!temps.length) temps = others.filter((i) => !NOT_TEMP_RE.test(heading(i)) && !isIndex(i) && numeric(i));

  const serialCol = header.findIndex((h) => /serial/i.test(h));
  const fileSerial = serialCol >= 0 ? body.find((r) => r[serialCol]?.trim())?.[serialCol]?.trim() : undefined;

  const samples = body.slice(0, 2000).map((r) => r[dateCol] ?? '');
  const order = dateOrder(samples);
  const anyDmy = samples.some((s) => DMY_RE.test(s.trim()) && !YMD_RE.test(s.trim()));
  const fallback = o.dayFirst ?? !hobo;
  const dayFirst = order ?? fallback;

  // Times as written, and any offset written with each.
  const offsets: (number | null)[] = [];
  const walls: (number | null)[] = body.map((r) => {
    const d = r[dateCol] ?? '';
    let t = parseTime(d, dayFirst);
    let off = stampOffset(d);
    if (t !== null && timeCol >= 0) {
      const clock = parseClock((r[timeCol] ?? '').replace(STAMP_ZONE_RE, (all, z: string) => all.slice(0, all.length - z.length)).trim());
      if (clock !== null) t += clock;
      off ??= stampOffset(r[timeCol] ?? '');
    }
    offsets.push(off);
    return t;
  });

  // The zone: offsets on the times, then a zone in the time headings or a line above them, then the caller's.
  const zoneLine = lines.slice(0, Math.max(0, head)).map((l) => l.match(ZONE_LINE_RE)?.[1]).find(Boolean);
  const headingZone = [heading(dateCol), timeCol >= 0 ? heading(timeCol) : ''].map(zoneInText).find(Boolean) ?? (zoneLine ? normaliseZone(zoneLine) ?? zoneInText(zoneLine) : null);
  const stamped = offsets.filter((x): x is number => x !== null);
  const zoneFrom: ParsedReadings['zoneFrom'] = stamped.length ? 'times' : headingZone ? 'heading' : 'chosen';
  const zone = headingZone ?? normaliseZone(o.timeZone) ?? 'UTC';
  const local = localTimes(zone, walls.map((w, k) => (w !== null && offsets[k] === null ? w : null)));
  const times = walls.map((w, k) => (w === null ? null : offsets[k] !== null ? w - offsets[k]! * 60_000 : local.times[k]));
  const timeZone = zoneFrom === 'times' ? [...new Set(stamped)].map(offsetText).join(', ') : zone;

  let skipped = 0;

  let fahrenheit = false;
  const columns: ParsedColumn[] = temps.map((i) => {
    const f = FAHRENHEIT_RE.test(heading(i));
    fahrenheit ||= f;
    const out: ParsedColumn = { label: cleanLabel(heading(i)) || title || fileName.replace(/\.[a-z0-9]+$/i, ''), times: [], c: [] };
    const sn = /LGR S\/N:\s*([^,)\s]+)/i.exec(heading(i))?.[1] ?? fileSerial;
    if (sn) out.serial = sn;
    // One temperature in the file: its heading just says "Temperature", so name it after the file.
    if (temps.length === 1 && (!heading(i) || TEMP_RE.test(heading(i)))) out.label = title ?? out.serial ?? fileName.replace(/\.[a-z0-9]+$/i, '');
    body.forEach((r, k) => {
      const t = times[k];
      const v = parseNumber(r[i] ?? '');
      if (t === null || v === null) { skipped++; return; }
      out.times.push(t);
      out.c.push(f ? ((v - 32) * 5) / 9 : v);
    });
    return out;
  }).filter((c) => c.times.length);

  return {
    fileName,
    format: hobo ? 'hobo' : 'csv',
    columns,
    dayFirst: anyDmy ? dayFirst : null,
    datesAmbiguous: anyDmy && order === null,
    fahrenheit,
    skipped: temps.length ? Math.round(skipped / temps.length) : body.length,
    timeZone,
    zoneFrom,
    repeatedHour: local.repeated,
    missingHour: local.missing,
  };
}

/** A heading without its units and serial numbers: "Temp, °C (LGR S/N: 1)" gives "Temp". */
function cleanLabel(h: string): string {
  return h.replace(/\(.*?\)/g, '').replace(/,?\s*°\s*[CF]\b/gi, '').replace(/[,;]\s*$/, '').trim();
}

/**
 * The logger a file or column is for, from its label in the text (a column heading, a file name,
 * a logger's name). "L03-2", "L3_2" and "l03 2" all find L03-2. Returns the logger's id when exactly
 * one logger matches.
 */
export function matchLogger(loggers: { id: string; label: string }[], ...texts: (string | undefined)[]): string | undefined {
  const hay = texts.filter(Boolean).join(' | ');
  const hits = loggers.filter((l) => {
    const m = l.label.match(/^([A-Za-z]+)0*(\d+)-(\d+)$/);
    const re = m
      ? new RegExp(`(^|[^A-Za-z0-9])${m[1]}0*${m[2]}[-_ .]${m[3]}(?![0-9])`, 'i')
      : new RegExp(`(^|[^A-Za-z0-9])${l.label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![A-Za-z0-9])`, 'i');
    return re.test(hay);
  });
  return hits.length === 1 ? hits[0].id : undefined;
}
