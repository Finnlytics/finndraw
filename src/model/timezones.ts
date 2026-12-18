/**
 * Time zones for logger readings: turning the local times a logger wrote into instants, and
 * showing instants in a zone. A zone is an IANA name (Europe/London), UTC, or a fixed offset such
 * as +01:00 for a logger whose clock never changes. Plain TypeScript on the platform's Intl, so it
 * works the same in the browser and in Node.
 */

const MIN = 60_000;
const DAY = 86_400_000;

/** The offset in minutes of a fixed zone (UTC, GMT, Z, +01:00, UTC+1, GMT-05:00, +0530), or null for a named zone. */
export function fixedOffset(zone: string): number | null {
  const z = zone.trim();
  if (/^(utc|gmt|z)$/i.test(z)) return 0;
  const m = z.match(/^(?:utc|gmt)?\s*([+-])\s*(\d{1,2})(?::?(\d{2}))?$/i);
  if (!m) return null;
  const h = +m[2], mi = m[3] ? +m[3] : 0;
  if (h > 14 || mi > 59) return null;
  return (m[1] === '-' ? -1 : 1) * (h * 60 + mi);
}

/** An offset in minutes as +01:00, or UTC for none. */
export function offsetText(min: number): string {
  if (!min) return 'UTC';
  const a = Math.abs(min);
  return `${min < 0 ? '-' : '+'}${String(Math.floor(a / 60)).padStart(2, '0')}:${String(a % 60).padStart(2, '0')}`;
}

const formatters = new Map<string, Intl.DateTimeFormat | null>();
function partsFormatter(zone: string): Intl.DateTimeFormat | null {
  if (!formatters.has(zone)) {
    try {
      formatters.set(zone, new Intl.DateTimeFormat('en-US', {
        timeZone: zone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
      }));
    } catch {
      formatters.set(zone, null);
    }
  }
  return formatters.get(zone)!;
}

let names: Map<string, string> | null = null;
/** IANA zone names the platform knows, by lower case. */
function knownNames(): Map<string, string> {
  if (!names) {
    const list = typeof Intl.supportedValuesOf === 'function' ? Intl.supportedValuesOf('timeZone') : [];
    names = new Map(list.map((n) => [n.toLowerCase(), n]));
  }
  return names;
}

/**
 * A zone written the way FinnDraw keeps it: UTC, an offset as +01:00, or the IANA name with its
 * usual capitals. Null when it isn't a zone.
 */
export function normaliseZone(zone: string | undefined | null): string | null {
  const z = zone?.trim();
  if (!z) return null;
  const off = fixedOffset(z);
  if (off !== null) return offsetText(off);
  const known = knownNames().get(z.toLowerCase());
  if (known) return known;
  return partsFormatter(z) ? z : null;
}

export const isTimeZone = (zone: string | undefined | null) => normaliseZone(zone) !== null;

/** The zone this browser (or the machine Node runs on) is set to. */
export function localZone(): string {
  try {
    return normaliseZone(new Intl.DateTimeFormat().resolvedOptions().timeZone) ?? 'UTC';
  } catch {
    return 'UTC';
  }
}

// Offsets change on the hour or half hour local time, which is always a whole quarter hour in UTC,
// so one lookup per quarter hour serves every reading in it.
const QUARTER = 15 * MIN;
const offsetCache = new Map<string, Map<number, number>>();

/** The zone's offset from UTC at an instant, in minutes (60 for British Summer Time). */
export function offsetAt(zone: string, ms: number): number {
  const fixed = fixedOffset(zone);
  if (fixed !== null) return fixed;
  let cache = offsetCache.get(zone);
  if (!cache) offsetCache.set(zone, (cache = new Map()));
  const key = Math.floor(ms / QUARTER);
  const hit = cache.get(key);
  if (hit !== undefined) return hit;
  const f = partsFormatter(zone);
  // A zone the platform doesn't know reads as UTC; validateLayout reports it.
  if (!f) return 0;
  const at = key * QUARTER;
  const p: Record<string, number> = {};
  for (const x of f.formatToParts(at)) if (x.type !== 'literal') p[x.type] = +x.value;
  const wall = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
  const off = Math.round((wall - at) / MIN);
  if (cache.size > 200_000) cache.clear();
  cache.set(key, off);
  return off;
}

export interface LocalInstant {
  ms: number;
  /** The time came twice (the hour repeated when the clocks go back). */
  repeated?: boolean;
  /** The time never happened (the hour skipped when the clocks go forward). */
  missing?: boolean;
}

/**
 * The instant a local date and time stands for in a zone. `wall` is the date and time written as
 * if it were UTC. A time in the hour that comes twice takes the first one after `after` (the
 * reading before it), or the first of the two; a time in the hour that's skipped is read with the
 * offset from before the change, as a clock that hadn't changed yet would mean it.
 */
export function wallToInstant(zone: string, wall: number, after?: number): LocalInstant {
  const fixed = fixedOffset(zone);
  if (fixed !== null) return { ms: wall - fixed * MIN };
  const before = offsetAt(zone, wall - DAY), later = offsetAt(zone, wall + DAY);
  const candidates = [...new Set([before, later])].map((o) => wall - o * MIN).filter((ms) => wall - offsetAt(zone, ms) * MIN === ms).sort((a, b) => a - b);
  if (!candidates.length) return { ms: wall - before * MIN, missing: true };
  if (candidates.length === 1) return { ms: candidates[0] };
  const next = after === undefined ? candidates[0] : candidates.find((ms) => ms > after) ?? candidates[candidates.length - 1];
  return { ms: next, repeated: true };
}

/**
 * Local times in file order turned into instants: in the hour that comes twice, each time takes the
 * first instant after the reading before it, so readings that run on through the change stay in order.
 */
export function localTimes(zone: string, walls: (number | null)[]): { times: (number | null)[]; repeated: number; missing: number } {
  let prev: number | undefined, repeated = 0, missing = 0;
  const times = walls.map((w) => {
    if (w === null) return null;
    const r = wallToInstant(zone, w, prev);
    if (r.repeated) repeated++;
    if (r.missing) missing++;
    prev = r.ms;
    return r.ms;
  });
  return { times, repeated, missing };
}

/**
 * An instant as `2026-10-25 01:30` in a zone, with the offset at that moment after it when `zone`
 * changes with the seasons (`01:30 +01:00`, then `01:30 +00:00` on the night the clocks go back).
 * Offsets rather than names such as BST, as browsers name zones differently. With no zone, readings
 * kept as the loggers wrote them, it's shown as written.
 */
export function formatInZone(ms: number, zone: string | undefined, o: { seconds?: boolean; offset?: boolean } = {}): string {
  const off = zone ? offsetAt(zone, ms) : 0;
  const text = new Date(ms + off * MIN).toISOString().slice(0, o.seconds ? 19 : 16).replace('T', ' ');
  const show = o.offset ?? (zone !== undefined && fixedOffset(zone) === null);
  return zone && show ? `${text} ${off ? offsetText(off) : '+00:00'}` : text;
}

/** An instant as ISO 8601 with the zone's offset at that moment, `2026-10-25T01:30:00+01:00`. */
export function isoInZone(ms: number, zone: string): string {
  const off = offsetAt(zone, ms);
  return `${new Date(ms + off * MIN).toISOString().slice(0, 19)}${off ? offsetText(off) : 'Z'}`;
}

/** How a zone reads to a person: `Europe/London`, `UTC`, or `UTC+01:00 (no clock changes)`. */
export function zoneLabel(zone: string): string {
  const off = fixedOffset(zone);
  if (off === null) return zone.replace(/_/g, ' ');
  return off ? `UTC${offsetText(off)} (no clock changes)` : 'UTC';
}

/** Fixed offsets offered for loggers whose clocks never change: whole hours, and the halves and quarters in use. */
const OFFSETS = [
  ...Array.from({ length: 27 }, (_, k) => (k - 12) * 60),
  -570, -210, 210, 270, 330, 345, 390, 525, 570, 630, 765,
].filter((m) => m !== 0).sort((a, b) => a - b);

/** Every zone to choose from: UTC, the fixed offsets, then the named zones. */
export function zoneChoices(): { value: string; label: string }[] {
  return [
    { value: 'UTC', label: 'UTC' },
    ...OFFSETS.map((m) => ({ value: offsetText(m), label: zoneLabel(offsetText(m)) })),
    ...[...knownNames().values()].map((n) => ({ value: n, label: zoneLabel(n) })),
  ];
}
