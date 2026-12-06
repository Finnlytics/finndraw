/**
 * Comparing two layouts, such as two saved revisions of a drawing: which elements were added or removed, and which
 * were moved, resized or otherwise changed. Elements are matched on their ids, which never change, so an element
 * that was moved is the same element in both.
 */
import { ELEMENT_LABELS } from './defaults';
import { outlines } from './geometry';
import { type Solid, sceneSolids } from './scene';
import type { Element, ElementType, Layout, Point } from './types';
import { type Units, formatLength } from './units';
import { dist } from './vec2';

export type ChangeKind = 'added' | 'removed' | 'moved' | 'resized' | 'changed';

export interface ElementChange {
  id: string;
  type: ElementType;
  /** What to call it: its name, door number or code, or its type. */
  name: string;
  /** Added or removed; or one or more of moved, resized and changed. */
  kinds: ChangeKind[];
  /** In words: how far it moved, which sizes changed and from what to what. */
  details: string[];
}

export interface LayoutComparison {
  changes: ElementChange[];
  /** Changes to the site, its name, addressing and revisions. */
  site: string[];
  counts: Record<ChangeKind, number>;
}

/** Fields that place an element: a change to only these moves it. */
const PLACE_FIELDS = new Set([
  'position', 'origin', 'start', 'end', 'points', 'outline', 'polygon', 'rotationDeg', 'offsetMm', 'edge', 'buildingId', 'wallId', 'loggers',
  'reversePoints', 'legs', 'center',
]);

/** Fields that size an element. */
const SIZE_FIELDS = new Set([
  'widthMm', 'depthMm', 'heightMm', 'bays', 'bayWidthMm', 'uprightHeightMm', 'levels', 'configuration', 'flueGapMm', 'positionsPerLevel',
  'palletsDeep', 'count', 'bayDepthMm', 'laneWidthMm', 'laneLengthMm', 'thicknessMm', 'wallThicknessMm', 'countX', 'countY', 'spacingXMm',
  'spacingYMm', 'diameterMm', 'deckHeightMm', 'endHeightMm', 'stairs', 'mmPerPx', 'mmPerUnit',
]);

/** Fields that say nothing about the design. `measures` is bookkeeping an older file gains when its dimensions follow. */
const IGNORED = new Set(['id', 'type', 'measures']);

const label = (el: Element): string => {
  const r = el as unknown as Record<string, unknown>;
  const own = (typeof r.name === 'string' && r.name) || (typeof r.doorNumber === 'string' && r.doorNumber) || (typeof r.code === 'string' && r.code);
  return own ? `${own}` : ELEMENT_LABELS[el.type] ?? el.type;
};

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** A field's name in words: bayWidthMm is "bay width". */
const words = (k: string) => k.replace(/Mm$|Kg$|Deg$/, '').replace(/([A-Z])/g, ' $1').toLowerCase().trim();

function value(k: string, v: unknown, units: Units): string {
  if (v === undefined || v === null) return 'none';
  if (typeof v === 'number' && k.endsWith('Mm')) return formatLength(v, units);
  if (typeof v === 'number' && k.endsWith('Deg')) return `${v}°`;
  if (typeof v === 'number' || typeof v === 'boolean') return String(v);
  if (typeof v === 'string') return v.replace(/_/g, ' ');
  if (Array.isArray(v)) return `${v.length}`;
  return 'changed';
}

/** One field's change in words. */
function fieldChange(k: string, a: unknown, b: unknown, units: Units): string {
  if (Array.isArray(a) && Array.isArray(b) && a.length === b.length) return `${words(k)} changed`;
  if (typeof a === 'object' && a !== null && !Array.isArray(a) && typeof b === 'object' && b !== null && !Array.isArray(b)) return `${words(k)} changed`;
  return `${words(k)} ${value(k, a, units)} to ${value(k, b, units)}`;
}

/** How far a point moved, in words: "1.2 m east and 500 mm north". */
function moveWords(d: Point, units: Units): string {
  const parts: string[] = [];
  if (Math.abs(d[0]) >= 1) parts.push(`${formatLength(Math.abs(d[0]), units)} ${d[0] > 0 ? 'east' : 'west'}`);
  if (Math.abs(d[1]) >= 1) parts.push(`${formatLength(Math.abs(d[1]), units)} ${d[1] > 0 ? 'north' : 'south'}`);
  return parts.join(' and ');
}

/**
 * How an element's outline changed: not at all, moved as it is (by how much), turned without changing size, or
 * reshaped.
 */
function outlineChange(before: Layout, a: Element, after: Layout, b: Element): { kind: 'same' | 'moved' | 'turned' | 'reshaped'; delta?: Point } {
  const pa = outlines(before, a).flat(), pb = outlines(after, b).flat();
  if (pa.length !== pb.length) return { kind: 'reshaped' };
  if (!pa.length) return { kind: 'same' };
  if (pa.every((p, i) => dist(p, pb[i]) < 1)) return { kind: 'same' };
  const d: Point = [pb[0][0] - pa[0][0], pb[0][1] - pa[0][1]];
  if (pa.every((p, i) => Math.abs(pb[i][0] - p[0] - d[0]) < 1 && Math.abs(pb[i][1] - p[1] - d[1]) < 1)) return { kind: 'moved', delta: d };
  // The same shape turned: each point the same distance from the first.
  if (pa.every((p, i) => Math.abs(dist(p, pa[0]) - dist(pb[i], pb[0])) < 1)) return { kind: 'turned' };
  return { kind: 'reshaped' };
}

/** What changed from `before` to `after`. */
export function compareLayouts(before: Layout, after: Layout, units: Units = 'metric'): LayoutComparison {
  const was = new Map(before.elements.map((e) => [e.id, e]));
  const now = new Map(after.elements.map((e) => [e.id, e]));
  const changes: ElementChange[] = [];

  for (const el of before.elements) {
    if (!now.has(el.id)) changes.push({ id: el.id, type: el.type, name: label(el), kinds: ['removed'], details: [] });
  }
  for (const el of after.elements) {
    if (!was.has(el.id)) changes.push({ id: el.id, type: el.type, name: label(el), kinds: ['added'], details: [] });
  }
  for (const b of after.elements) {
    const a = was.get(b.id);
    if (!a) continue;
    const ra = a as unknown as Record<string, unknown>, rb = b as unknown as Record<string, unknown>;
    const keys = [...new Set([...Object.keys(ra), ...Object.keys(rb)])].filter((k) => !IGNORED.has(k) && !same(ra[k], rb[k]));
    if (!keys.length) continue;
    const kinds = new Set<ChangeKind>();
    const details: string[] = [];
    if (a.type !== b.type) {
      kinds.add('changed');
      details.push(`now a ${ELEMENT_LABELS[b.type] ?? b.type}`);
    }
    const placed = keys.filter((k) => PLACE_FIELDS.has(k));
    const sized = keys.filter((k) => SIZE_FIELDS.has(k));
    const other = keys.filter((k) => !PLACE_FIELDS.has(k) && !SIZE_FIELDS.has(k));
    if (placed.length && a.type === b.type) {
      const o = outlineChange(before, a, after, b);
      if (o.kind === 'moved') {
        kinds.add('moved');
        if (!sized.length) details.push(`moved ${moveWords(o.delta!, units)}`);
        else details.push('moved');
      } else if (o.kind === 'turned') {
        kinds.add('moved');
        const ta = ra.rotationDeg, tb = rb.rotationDeg;
        details.push(typeof ta === 'number' && typeof tb === 'number' ? `turned from ${ta}° to ${tb}°` : 'turned');
      } else if (o.kind === 'reshaped') {
        kinds.add('resized');
        details.push(placed.some((k) => k === 'outline' || k === 'polygon' || k === 'points') ? 'reshaped' : 'moved and resized');
      } else {
        // Its own placing fields changed, but not where it is (a door's building renamed, say).
        kinds.add('changed');
        details.push(...placed.map((k) => fieldChange(k, ra[k], rb[k], units)));
      }
    }
    if (sized.length) {
      kinds.add('resized');
      details.push(...sized.map((k) => fieldChange(k, ra[k], rb[k], units)));
    }
    if (other.length) {
      kinds.add('changed');
      details.push(...other.map((k) => fieldChange(k, ra[k], rb[k], units)));
    }
    changes.push({ id: b.id, type: b.type, name: label(b), kinds: [...kinds], details });
  }

  const site: string[] = [];
  if (before.name !== after.name) site.push(`name ${before.name} to ${after.name}`);
  for (const k of [...new Set([...Object.keys(before.site), ...Object.keys(after.site)])]) {
    const a = (before.site as unknown as Record<string, unknown>)[k], b = (after.site as unknown as Record<string, unknown>)[k];
    if (!same(a, b)) site.push(`site ${fieldChange(k, a, b, units)}`);
  }
  if (before.addressing.pattern !== after.addressing.pattern) site.push(`bin address pattern ${before.addressing.pattern} to ${after.addressing.pattern}`);
  const revs = (l: Layout) => (l.revisions ?? []).map((r) => r.number);
  const newRevs = revs(after).filter((n) => !revs(before).includes(n));
  if (newRevs.length) site.push(`revision${newRevs.length > 1 ? 's' : ''} ${newRevs.join(', ')} added`);

  const counts: Record<ChangeKind, number> = { added: 0, removed: 0, moved: 0, resized: 0, changed: 0 };
  for (const c of changes) for (const k of c.kinds) counts[k]++;
  const rank: Record<ChangeKind, number> = { removed: 0, added: 1, moved: 2, resized: 3, changed: 4 };
  changes.sort((x, y) => rank[x.kinds[0]] - rank[y.kinds[0]] || x.type.localeCompare(y.type) || x.name.localeCompare(y.name));
  return { changes, site, counts };
}

/** One change as the plan shows it: the element's outline now, and where it was before, in one colour for the change. */
export interface ComparisonMark {
  id: string;
  /** Removed, added, resized (or reshaped), moved (or turned), or otherwise changed: the first that applies. */
  kind: ChangeKind;
  /** Its outlines in the later layout; none when it was removed. */
  now: Point[][];
  /** Its outlines in the earlier layout, when it was removed, moved or resized. */
  was: Point[][];
}

const MARK_ORDER: ChangeKind[] = ['removed', 'added', 'resized', 'moved', 'changed'];

/** What to draw on the plan for a comparison: each changed element where it is now and where it was. */
export function comparisonMarks(before: Layout, after: Layout, c: LayoutComparison): ComparisonMark[] {
  const was = new Map(before.elements.map((e) => [e.id, e]));
  const now = new Map(after.elements.map((e) => [e.id, e]));
  return c.changes.map((ch) => {
    const kind = MARK_ORDER.find((k) => ch.kinds.includes(k))!;
    const a = was.get(ch.id), b = now.get(ch.id);
    return {
      id: ch.id,
      kind,
      now: b ? outlines(after, b) : [],
      was: a && kind !== 'added' && kind !== 'changed' ? outlines(before, a) : [],
    };
  });
}

/** A comparison as the 3D view shows it: the colour of each changed element, and where things were before. */
export interface ComparisonScene {
  /** Each changed element in the later layout, by id, with the change it's coloured for. */
  kinds: Map<string, ChangeKind>;
  /** The earlier layout's solids for what was removed, moved or resized, to draw see-through where they were. */
  ghosts: (Solid & { change: ChangeKind })[];
}

export function comparisonScene(before: Layout, after: Layout, c: LayoutComparison): ComparisonScene {
  const marks = comparisonMarks(before, after, c);
  const kinds = new Map(marks.filter((m) => m.kind !== 'removed').map((m) => [m.id, m.kind]));
  const was = new Map(marks.filter((m) => m.was.length).map((m) => [m.id, m.kind]));
  const ghosts = was.size
    ? sceneSolids(before, { loads: false }).filter((s) => was.has(s.elementId)).map((s) => ({ ...s, change: was.get(s.elementId)! }))
    : [];
  return { kinds, ghosts };
}

/** The comparison as a few lines of plain text, for the MCP server and a copy to paste. */
export function comparisonText(c: LayoutComparison): string {
  const lines: string[] = [];
  const n = c.counts;
  lines.push(`${n.added} added, ${n.removed} removed, ${n.moved} moved, ${n.resized} resized, ${n.changed} otherwise changed.`);
  for (const s of c.site) lines.push(`Site: ${s}`);
  for (const ch of c.changes) {
    const type = ELEMENT_LABELS[ch.type] ?? ch.type;
    const what = ch.name === type ? type : `${type} ${ch.name}`;
    lines.push(`${ch.kinds.join(', ')}: ${what}${ch.details.length ? `: ${ch.details.join('; ')}` : ''}`);
  }
  return lines.join('\n');
}
