/**
 * Drawing tools for the plan view. Each tool turns pointer events (in plan millimetres) and typed
 * measurements into layout edits, and draws its preview into the editor's overlay. The tool
 * pattern (a hint, a measurements box label, typed values on Enter) follows Roughcut's tools.
 */
import { findComponent } from '@/model/components';
import { ZONE_LABELS, rackingPreset } from '@/model/defaults';
import {
  buildingEdge, clampDoorOffset, doorPlace, hitElement, mezzanineAt, movingTogether, nearestBuildingEdge, nearestWall, ofType, outlines, translateElement, uniquePoints,
  wallEdge,
} from '@/model/geometry';
import { addElement, buildElement, type ElementInput } from '@/model/ops';
import { faceProbe, runDepth, runFootprint, runLength } from '@/model/racking';
import type { CadUnderlay, DimensionType, Element, Layout, Point, RackingRun, Underlay } from '@/model/types';
import { dimensionDirection, dimensionGeometry, extensionLines } from '@/model/dimensions';
import { scaleUnderlay, straightenUnderlay, underlaySize } from '@/model/underlay';
import { scaleCad, straightenCad } from '@/model/cad';
import { type Leg, sweptLegs, sweptPath } from '@/model/swept';
import { parseLength } from '@/model/units';
import { add, area, bounds, centroid, deg, dist, dot, len, norm, perp, pointInPolygon, rotate, scale, signedArea, sub, tidy, tidyPoint } from '@/model/vec2';
import type { Editor } from './editor';
import { SNAP_LABEL, type Snap, type SnapKind, infer, snapColour } from './snap';

export type ToolName =
  | 'select' | 'building' | 'wall' | 'columns' | 'door' | 'zone' | 'racking' | 'aisle' | 'road' | 'gate'
  | 'parking' | 'trailer_bays' | 'marshalling' | 'mezzanine' | 'conveyor' | 'equipment' | 'area'
  | 'kerb' | 'swept_path' | 'dimension' | 'picture_scale' | 'picture_straighten';

export interface PtrEvt {
  /** Cursor on the plan, in millimetres. */
  p: Point;
  /** Cursor on screen, in pixels. */
  x: number;
  y: number;
  shift: boolean;
  alt: boolean;
}

export type LineTone = 'x' | 'y' | 'inference' | 'plain' | 'guide' | 'track' | 'preview';

export interface Overlay {
  lines: { a: Point; b: Point; tone: LineTone; dashed?: boolean }[];
  polys: { points: Point[]; closed: boolean }[];
  markers: { p: Point; kind: SnapKind | 'track' | 'close' }[];
  /** Elements not yet placed, drawn faintly. */
  ghosts: Element[];
  tip: { text: string; p: Point } | null;
  box: { a: Point; b: Point; crossing: boolean } | null;
}

export const emptyOverlay = (): Overlay => ({ lines: [], polys: [], markers: [], ghosts: [], tip: null, box: null });

/** Snap a plan point; zoom is screen pixels per millimetre where the point is (it differs in 3D). */
export function snapPoint(ed: Editor, p: Point, zoom: number, alt: boolean, from?: Point | null, exclude?: Set<string>): Snap {
  return infer(
    // A finger snaps from further away: the tolerances are in screen pixels at this zoom.
    { layout: ed.layout, library: ed.library, zoom: zoom / ed.pxScale, inf: ed.inf, lock: ed.axisLock, exclude, enabled: !ed.noSnap && !alt },
    ed.targets(exclude),
    p,
    from,
  );
}

/** Draw the snap marker, the rubber band from `from`, inference lines and the tooltip into an overlay. */
export function drawSnap(ed: Editor, o: Overlay, s: Snap, from?: Point | null, extra = '') {
  if (from) o.lines.push({ a: from, b: s.p, tone: snapColour(s) });
  for (const t of ed.inf.tracked) o.markers.push({ p: t, kind: 'track' });
  if (s.ref) o.lines.push({ a: s.ref, b: s.p, tone: s.axis === 0 ? 'x' : s.axis === 1 ? 'y' : 'track', dashed: true });
  if (s.dir && ed.inf.refEdge) o.lines.push({ a: ed.inf.refEdge.a, b: ed.inf.refEdge.b, tone: 'inference' });
  if (s.kind === 'guide' && s.seg) o.lines.push({ a: s.seg[0], b: s.seg[1], tone: 'guide', dashed: true });
  if (!['axis', 'grid', 'free', 'parallel', 'perp', 'track'].includes(s.kind)) o.markers.push({ p: s.p, kind: s.kind });
  const locked = ed.axisLock ? ' (locked)' : '';
  const label = s.ref ? 'From point' : s.kind === 'axis' ? `On ${s.axis === 0 ? 'red (x)' : 'green (y)'} axis${locked}` : SNAP_LABEL[s.kind] + (s.dir ? locked : '');
  const text = [label, extra].filter(Boolean).join(' · ');
  o.tip = text ? { text, p: s.p } : null;
}

/**
 * Moving a set of elements by dragging, with snapping: used by the select tool in the plan and by
 * the 3D view. The first move starts an undo step; end() keeps the move and cancel() undoes it.
 */
export class MoveDrag {
  /** Each element as it was: JSON, or a shallow copy for pictures and drawings, whose big data a move doesn't touch. */
  private orig: Map<string, string | Element>;
  started = false;

  constructor(private ed: Editor, readonly ids: string[], readonly grab: Point) {
    // Racking on a mezzanine moves with it, and dimensions with what they were made for.
    this.ids = movingTogether(ed.layout, ids);
    this.orig = new Map(this.ids.flatMap((id) => {
      const el = ed.element(id);
      if (!el) return [];
      return [[id, el.type === 'underlay' || el.type === 'cad_underlay' ? { ...el } : JSON.stringify(el)] as [string, string | Element]];
    }));
  }

  /** Move so the grabbed point goes to p (snapped). zoom is pixels per millimetre at p. */
  to(p: Point, zoom: number, alt: boolean): Snap {
    const ed = this.ed;
    if (!this.started) {
      ed.begin();
      this.started = true;
    }
    const s = snapPoint(ed, p, zoom, alt, this.grab, new Set(this.ids));
    const delta = sub(s.p, this.grab);
    ed.layout.elements = ed.layout.elements.map((el) => {
      const o = this.orig.get(el.id);
      return o === undefined ? el : typeof o === 'string' ? JSON.parse(o) as Element : { ...o };
    });
    for (const id of this.ids) {
      const el = ed.element(id);
      if (el) translateElement(ed.layout, el, delta);
    }
    const o = emptyOverlay();
    drawSnap(ed, o, s, this.grab, ed.fmt(len(delta)));
    ed.setMeasure(len(delta));
    ed.overlay = o;
    ed.live();
    return s;
  }

  end() {
    if (this.started) this.ed.end();
    this.ed.overlay = emptyOverlay();
    this.ed.emit();
  }

  cancel() {
    if (this.started) this.ed.abandon();
    this.ed.overlay = emptyOverlay();
    this.ed.emit();
  }
}

export abstract class Tool {
  hint = '';
  vcbLabel = 'Length';
  protected last: PtrEvt | null = null;

  constructor(protected ed: Editor) {}

  onDown(_e: PtrEvt) {}
  onMove(e: PtrEvt) { this.last = e; }
  onUp(_e: PtrEvt) {}
  onDouble(_e: PtrEvt) {}
  /** A typed measurement. Return false if it made no sense here. */
  onVcb(_text: string): boolean { return false; }
  onEnter() {}
  /** A letter key while the tool is busy; return true to keep it from switching tools. */
  onLetter(_k: string): boolean { return false; }
  busy() { return false; }
  takesVcb() { return true; }
  cancel() {
    this.ed.overlay = emptyOverlay();
    this.ed.measure = '';
    this.ed.emit();
  }
  refresh() { if (this.last) this.onMove(this.last); }

  protected snap(e: PtrEvt, from?: Point | null, exclude?: Set<string>): Snap {
    return snapPoint(this.ed, e.p, this.ed.plan.zoom, e.alt, from, exclude);
  }

  /** Draw the snap marker, the rubber band from `from`, inference lines and the tooltip. */
  protected drawSnap(o: Overlay, s: Snap, from?: Point | null, extra = '') {
    drawSnap(this.ed, o, s, from, extra);
  }

  protected show(o: Overlay) {
    this.ed.overlay = o;
    this.ed.emit();
  }

  protected parse(text: string) {
    return parseLength(text, this.ed.units);
  }

  /** Direction for a typed length: the cursor's direction from `from`, or the axis lock. */
  protected typedDir(from: Point): Point | null {
    if (this.ed.axisLock) return this.ed.axisLock;
    if (!this.last) return null;
    const s = this.snap(this.last, from);
    const d = sub(s.p, from);
    return len(d) > 1e-6 ? norm(d) : null;
  }

  /** Add an element as one undo step and select it. */
  protected place(input: ElementInput): Element {
    const el = this.ed.commit(() => addElement(this.ed.layout, input, this.ed.library));
    this.ed.select(el.id);
    return el;
  }
}

// --- Select ------------------------------------------------------------------

/** How much an element covers, so a small thing on top of a big one wins the click. */
function footprint(layout: Layout, el: Element): number {
  const a = outlines(layout, el).reduce((s, p) => s + area(p), 0);
  return el.type === 'zone' || el.type === 'building' ? a * 4 + 1e9 : a;
}

export function pickElement(ed: Editor, p: Point, tolPx = 4): Element | null {
  const tol = ed.px(tolPx);
  let best: { el: Element; a: number } | null = null;
  for (const el of ed.layout.elements) {
    if (ed.pinned(el) || !hitElement(ed.layout, el, p, tol)) continue;
    const a = footprint(ed.layout, el);
    if (!best || a < best.a) best = { el, a };
  }
  return best?.el ?? null;
}

/** The points of an element that can be dragged on their own. */
export function vertices(el: Element): { p: Point; set: (q: Point) => void }[] {
  const list = (pts: Point[]) => pts.map((p, i) => ({ p, set: (q: Point) => { pts[i] = q; } }));
  switch (el.type) {
    case 'building': return list(el.outline);
    case 'zone': return list(el.polygon);
    case 'road': return list(el.points);
    case 'area': return list(el.polygon);
    case 'conveyor': return list(el.points);
    case 'wall':
    case 'aisle': return [{ p: el.start, set: (q) => { el.start = q; } }, { p: el.end, set: (q) => { el.end = q; } }];
    // A dimension's points, and the middle of its line, which moves the line nearer or further.
    case 'dimension': {
      const g = dimensionGeometry(el);
      const mid = g && scale(add(g.line[0], g.line[1]), 0.5);
      return [...list(el.points), ...(g && mid ? [{ p: mid, set: (q: Point) => { el.offsetMm = tidy(dot(sub(q, el.points[0]), g.normal)); } }] : [])];
    }
    // A mapping study's logger positions: dragging one moves every logger at that position.
    case 'mapping_study':
      return uniquePoints(el.loggers.map((l) => l.position)).map((p) => ({
        p,
        set: (q: Point) => { el.loggers = el.loggers.map((l) => (dist(l.position, p) < 1 ? { ...l, position: q } : l)); },
      }));
    default: return [];
  }
}

class SelectTool extends Tool {
  hint = 'Click to select, Shift to add. Drag to move; drag a corner to reshape. Q turns, Delete removes, arrows nudge.';
  private drag:
    | { kind: 'move'; move: MoveDrag; x: number; y: number; started: boolean }
    | { kind: 'vertex'; id: string; index: number; orig: string; from: Point | null; started: boolean; x: number; y: number }
    | { kind: 'box'; a: Point; x: number; y: number }
    | null = null;

  takesVcb() { return false; }
  busy() { return !!this.drag; }

  private handleAt(e: PtrEvt): { id: string; index: number } | null {
    const tol = this.ed.px(7);
    for (const id of this.ed.selection) {
      const el = this.ed.element(id);
      if (!el) continue;
      const vs = vertices(el);
      const i = vs.findIndex((v) => dist(v.p, e.p) < tol);
      if (i >= 0) return { id, index: i };
    }
    return null;
  }

  onDown(e: PtrEvt) {
    // The viewer selects but moves and reshapes nothing.
    const h = this.ed.readOnly ? null : this.handleAt(e);
    if (h) {
      const el = this.ed.element(h.id)!;
      const vs = vertices(el);
      const prev = vs.length > 1 ? vs[(h.index - 1 + vs.length) % vs.length].p : null;
      this.drag = { kind: 'vertex', id: h.id, index: h.index, orig: JSON.stringify(el), from: prev, started: false, x: e.x, y: e.y };
      return;
    }
    const hit = pickElement(this.ed, e.p);
    if (hit) {
      if (e.shift) this.ed.select(hit.id, true);
      else if (!this.ed.selection.includes(hit.id)) this.ed.select(hit.id);
      const ids = this.ed.selection.slice();
      if (!ids.includes(hit.id) || this.ed.readOnly) return;
      const grab = this.snap(e, null, new Set(ids)).p;
      const movable = ids.filter((id) => !this.ed.pinned(this.ed.element(id)));
      this.drag = { kind: 'move', move: new MoveDrag(this.ed, movable, grab), x: e.x, y: e.y, started: false };
    } else {
      if (!e.shift) this.ed.select(null);
      this.drag = { kind: 'box', a: e.p, x: e.x, y: e.y };
    }
  }

  onMove(e: PtrEvt) {
    super.onMove(e);
    const d = this.drag;
    const o = emptyOverlay();
    if (!d) {
      const h = this.ed.readOnly ? null : this.handleAt(e);
      this.ed.setHover(h ? h.id : pickElement(this.ed, e.p)?.id ?? null);
      this.show(o);
      return;
    }
    const moved = Math.hypot(e.x - d.x, e.y - d.y) > 3 * this.ed.pxScale;
    if (d.kind === 'box') {
      if (moved) o.box = { a: d.a, b: e.p, crossing: e.x < d.x };
      this.show(o);
      return;
    }
    if (!d.started && !moved) return;
    if (d.kind === 'move') {
      d.started = true;
      d.move.to(e.p, this.ed.plan.zoom, e.alt);
      return;
    }
    if (!d.started) {
      this.ed.begin();
      d.started = true;
    }
    const s = this.snap(e, d.from, new Set([d.id]));
    const orig = JSON.parse(d.orig) as Element;
    this.ed.layout.elements = this.ed.layout.elements.map((el) => (el.id === d.id ? orig : el));
    // An automatic dimension whose point is dragged by hand is the person's own from then on, so
    // it no longer follows its element (dragging the middle of its line only moves the line).
    if (orig.type === 'dimension' && d.index < orig.points.length) {
      delete orig.forId;
      delete orig.measures;
    }
    vertices(orig)[d.index].set(tidyPoint(s.p));
    this.drawSnap(o, s, d.from, d.from ? this.ed.fmt(dist(d.from, s.p)) : '');
    this.ed.overlay = o;
    this.ed.live();
  }

  onUp(e: PtrEvt) {
    const d = this.drag;
    this.drag = null;
    if (!d) return;
    if (d.kind === 'box') {
      if (Math.hypot(e.x - d.x, e.y - d.y) > 3 * this.ed.pxScale) {
        const crossing = e.x < d.x;
        const lo: Point = [Math.min(d.a[0], e.p[0]), Math.min(d.a[1], e.p[1])];
        const hi: Point = [Math.max(d.a[0], e.p[0]), Math.max(d.a[1], e.p[1])];
        const inside = (p: Point) => p[0] >= lo[0] && p[0] <= hi[0] && p[1] >= lo[1] && p[1] <= hi[1];
        const ids = this.ed.layout.elements.filter((el) => {
          if (this.ed.pinned(el)) return false;
          const pts = outlines(this.ed.layout, el).flat();
          return pts.length && (crossing ? pts.some(inside) : pts.every(inside));
        }).map((el) => el.id);
        this.ed.select(ids, e.shift);
      }
      this.show(emptyOverlay());
      return;
    }
    if (d.kind === 'move') d.move.end();
    else if (d.started) this.ed.end();
    this.show(emptyOverlay());
  }

  cancel() {
    const d = this.drag;
    this.drag = null;
    if (d?.kind === 'move') d.move.cancel();
    else if (d && d.kind !== 'box' && d.started) this.ed.abandon();
    super.cancel();
  }
}

// --- Building and zone outlines ---------------------------------------------

class OutlineTool extends Tool {
  vcbLabel = 'Length';
  private pts: Point[] = [];
  private down: { x: number; y: number } | null = null;

  constructor(ed: Editor, private kind: 'building' | 'zone' | 'area' | 'mezzanine') {
    super(ed);
    this.hint = {
      building: 'Drag a rectangle, or click the corners of the outline. Type 72m,48m after the first corner for a rectangle.',
      zone: 'Drag a rectangle or click the corners of the zone. Pick the zone type on the left. Type 20m,10m after the first corner.',
      area: 'Drag a rectangle or click the corners of the area (charging area, ante room, office, plant). Pick the kind on the left.',
      mezzanine: 'Drag the rectangle of the deck, or type 12m,6m after the first corner. Stairs, deck height and load are in the properties.',
    }[kind];
  }

  busy() { return this.pts.length > 0; }

  private closing(s: Snap) {
    return this.pts.length >= 3 && dist(s.p, this.pts[0]) < this.ed.px(10);
  }

  onDown(e: PtrEvt) {
    const s = this.snap(e, this.pts[this.pts.length - 1]);
    if (!this.pts.length) {
      this.pts = [s.p];
      this.down = { x: e.x, y: e.y };
      return;
    }
    if (this.closing(s)) return this.finish();
    if (dist(s.p, this.pts[this.pts.length - 1]) > 1) this.pts.push(s.p);
  }

  onUp(e: PtrEvt) {
    if (this.pts.length === 1 && this.down && Math.hypot(e.x - this.down.x, e.y - this.down.y) > 6 * this.ed.pxScale) {
      const s = this.snap(e, this.pts[0]);
      this.rect(this.pts[0], s.p);
    }
    this.down = null;
  }

  onDouble() {
    if (this.pts.length >= 3) this.finish();
  }

  onEnter() {
    if (this.pts.length >= 3) this.finish();
  }

  onMove(e: PtrEvt) {
    super.onMove(e);
    const o = emptyOverlay();
    const from = this.pts[this.pts.length - 1];
    const s = this.snap(e, from);
    const dragging = this.pts.length === 1 && this.down && Math.hypot(e.x - this.down.x, e.y - this.down.y) > 6 * this.ed.pxScale;
    if (dragging) {
      const r = rectPts(this.pts[0], s.p);
      o.polys.push({ points: r, closed: true });
      this.drawSnap(o, s, null, `${this.ed.fmt(Math.abs(s.p[0] - this.pts[0][0]))} × ${this.ed.fmt(Math.abs(s.p[1] - this.pts[0][1]))}`);
    } else if (this.pts.length) {
      const close = this.closing(s);
      const end = close ? this.pts[0] : s.p;
      o.polys.push({ points: [...this.pts, end], closed: false });
      if (this.pts.length >= 2) o.lines.push({ a: end, b: this.pts[0], tone: 'preview', dashed: true });
      this.drawSnap(o, s, from, this.ed.fmt(dist(from, end)));
      if (close) {
        o.markers.push({ p: this.pts[0], kind: 'close' });
        o.tip = { text: 'Close', p: this.pts[0] };
      }
      this.ed.setMeasure(dist(from, end));
    } else {
      this.drawSnap(o, s);
    }
    this.show(o);
  }

  onVcb(text: string) {
    const parts = text.split(/[,;x]/i).map((t) => this.parse(t));
    if (parts.length === 2 && parts.every((v) => v !== null) && this.pts.length === 1) {
      // Width and depth, in the direction the cursor is from the first corner.
      const c = this.last ? this.snap(this.last, this.pts[0]).p : add(this.pts[0], [1, 1]);
      const sx = c[0] >= this.pts[0][0] ? 1 : -1, sy = c[1] >= this.pts[0][1] ? 1 : -1;
      this.rect(this.pts[0], add(this.pts[0], [sx * parts[0]!, sy * parts[1]!]));
      return true;
    }
    const v = parts.length === 1 ? parts[0] : null;
    if (v === null || !this.pts.length) return false;
    const from = this.pts[this.pts.length - 1];
    const d = this.typedDir(from);
    if (!d) return false;
    this.pts.push(tidyPoint(add(from, scale(d, v))));
    this.refresh();
    return true;
  }

  private rect(a: Point, b: Point) {
    if (Math.abs(a[0] - b[0]) < 10 || Math.abs(a[1] - b[1]) < 10) return;
    this.pts = rectPts(a, b);
    this.finish();
  }

  private finish() {
    let outline = this.pts.map(tidyPoint);
    // Keep outlines anticlockwise, so edge 0 of a rectangle drawn either way is its south side.
    if (signedArea(outline) < 0) outline = [outline[0], ...outline.slice(1).reverse()];
    this.pts = [];
    this.down = null;
    if (area(outline) < 1000) return this.cancel();
    if (this.kind === 'building') {
      this.place({ type: 'building', outline });
      this.ed.flash('Building drawn. Add dock doors with the Door tool (D).');
    } else if (this.kind === 'area') {
      this.place({ type: 'area', componentId: this.ed.options.areaComponentId, polygon: outline });
    } else if (this.kind === 'mezzanine') {
      // A mezzanine is a rectangle: the box round what was drawn.
      const b = bounds(outline)!;
      this.place({ type: 'mezzanine', componentId: this.ed.options.mezzanineComponentId, position: b.min, rotationDeg: 0, widthMm: tidy(b.max[0] - b.min[0]), depthMm: tidy(b.max[1] - b.min[1]) });
    } else {
      const zoneType = this.ed.options.zoneType;
      const n = ofType(this.ed.layout, 'zone').filter((z) => z.zoneType === zoneType).length + 1;
      this.place({ type: 'zone', name: `${ZONE_LABELS[zoneType]}${n > 1 ? ` ${n}` : ''}`, zoneType, polygon: outline });
    }
    this.cancel();
  }

  cancel() {
    this.pts = [];
    this.down = null;
    super.cancel();
  }
}

const rectPts = (a: Point, b: Point): Point[] => [a, [b[0], a[1]], b, [a[0], b[1]]];

// --- Walls, aisles and roads --------------------------------------------------

class LineTool extends Tool {
  private pts: Point[] = [];
  /**
   * A swept path's legs after driving forwards, once R has been pressed: reversing (points the back of the vehicle
   * backs along), then forwards again, and so on. Null until then. The last is the one being drawn.
   */
  private legs: Leg[] | null = null;
  /** Adding legs to a swept path already drawn. */
  private editing: string | null = null;
  private readonly baseHint: string;

  constructor(ed: Editor, private kind: 'wall' | 'aisle' | 'road' | 'conveyor' | 'kerb' | 'swept_path') {
    super(ed);
    this.hint = {
      wall: 'Click the start and end of each wall; it carries on from the last end. Pick the wall or cold room panel on the left. Esc to stop.',
      aisle: 'Click the start and end of the aisle centreline. The width is on the left.',
      road: 'Click along the road, then Enter or double-click to finish.',
      conveyor: 'Click along the conveyor, then Enter or double-click to finish. A spiral conveyor goes down with one click at its centre.',
      kerb: 'Click along the kerb, then Enter or double-click to finish. Click the first point again to close it into an island.',
      swept_path: 'Click along the path the front of the vehicle takes (the middle of its steering axle), driving forwards. Enter or double-click to finish, or press R where it stops to reverse. Corners are rounded to its tightest turn.',
    }[kind];
    this.baseHint = this.hint;
  }

  private static REVERSE_HINT = 'Reversing: click along where the back of the vehicle goes, ending at the outside face of a dock door or in a trailer bay, then Enter. R stops here and drives forwards again.';
  private static FORWARD_HINT = 'Forwards again: click along where the front of the vehicle goes, then Enter. R stops here and reverses again.';

  /** The leg being drawn, once R has been pressed. */
  private get leg(): Leg | null {
    return this.legs?.[this.legs.length - 1] ?? null;
  }

  /**
   * R while drawing a swept path: stop where the vehicle is and set off the other way. R on a leg with no points yet
   * takes it back off, so R twice changes nothing.
   */
  onLetter(k: string) {
    if (this.kind !== 'swept_path' || k !== 'r') return false;
    const leg = this.leg;
    if (leg && !leg.points.length) {
      if (this.editing && this.legs!.length <= this.editingFrom) return true;
      this.legs!.pop();
      if (!this.legs!.length) this.legs = null;
    } else if (this.pts.length < 2) {
      this.ed.flash('Click at least two points driving forwards first, then R where the vehicle stops');
      return true;
    } else {
      this.legs = [...(this.legs ?? []), { direction: leg?.direction === 'reverse' ? 'forward' : 'reverse', points: [] }];
    }
    this.hint = this.leg ? (this.leg.direction === 'reverse' ? LineTool.REVERSE_HINT : LineTool.FORWARD_HINT) : this.baseHint;
    this.ed.setHint(this.hint);
    this.refresh();
    return true;
  }

  /** Whether the leg being drawn reverses. */
  drawingReverse() {
    return this.leg?.direction === 'reverse';
  }

  /** How many legs the path being edited had already; R doesn't take those back off. */
  private editingFrom = 0;

  /** Add a leg to a swept path that's already drawn: reversing after forwards, forwards after reversing. */
  legFrom(el: Element) {
    if (el.type !== 'swept_path') return;
    this.pts = [...el.points];
    const had = sweptLegs(el).slice(1).map((l) => ({ direction: l.direction, points: [...l.points] }));
    const last = had[had.length - 1]?.direction ?? 'forward';
    this.legs = [...had, { direction: last === 'reverse' ? 'forward' : 'reverse', points: [] }];
    this.editingFrom = this.legs.length;
    this.editing = el.id;
    this.hint = this.leg!.direction === 'reverse' ? LineTool.REVERSE_HINT : LineTool.FORWARD_HINT;
    this.ed.setHint(this.hint);
  }

  /** The swept path's fields for its legs after the first: the first reversing leg, then the rest. */
  private legFields(legs: Leg[] | null): { reversePoints?: Point[]; legs?: Leg[] } {
    const drawn = (legs ?? []).filter((l) => l.points.length);
    if (!drawn.length) return {};
    // The first leg after driving forwards is always reversing (R reverses first).
    const [first, ...rest] = drawn;
    return { reversePoints: first.points, ...(rest.length ? { legs: rest } : {}) };
  }

  /** Where the leg being drawn starts: the back of the vehicle to reverse, the front to drive on. */
  private legStart(): Point | null {
    const leg = this.leg;
    if (!leg) return null;
    if (leg.points.length) return leg.points[leg.points.length - 1];
    const ghost = buildElement(this.ed.layout, this.input(this.pts), this.ed.library);
    if (ghost.type !== 'swept_path') return null;
    const end = sweptPath(ghost).poses.at(-1);
    return (leg.direction === 'reverse' ? end?.rear : end?.front) ?? null;
  }

  private spiral() {
    return this.kind === 'conveyor' && findComponent(this.ed.library, this.ed.options.conveyorComponentId)?.defaults.conveyorType === 'spiral';
  }

  busy() { return this.pts.length > 0; }

  /** Drawn through any number of points, finished with Enter. */
  private multi() {
    return this.kind === 'road' || this.kind === 'conveyor' || this.kind === 'kerb' || this.kind === 'swept_path';
  }

  private input(points: Point[]): ElementInput {
    const o = this.ed.options;
    if (this.kind === 'wall') return { type: 'wall', componentId: o.wallComponentId, start: points[0], end: points[1] };
    if (this.kind === 'conveyor') return { type: 'conveyor', componentId: o.conveyorComponentId, points };
    if (this.kind === 'aisle') return { type: 'aisle', start: points[0], end: points[1], widthMm: o.aisleWidthMm, truckComponentId: o.truckComponentId || undefined };
    if (this.kind === 'kerb') return { type: 'kerb', componentId: 'yard.kerb.global', points };
    if (this.kind === 'swept_path') {
      // The legs drawn so far, all but the one being drawn when it's empty.
      const back = this.legFields(this.legs);
      const own = this.editing ? this.ed.element(this.editing) : undefined;
      if (own?.type === 'swept_path') return { ...own, points, reversePoints: undefined, legs: undefined, ...back } as ElementInput;
      return { type: 'swept_path', points, vehicleComponentId: o.vehicleComponentId, ...back };
    }
    return { type: 'road', points, widthMm: o.roadWidthMm };
  }

  onDown(e: PtrEvt) {
    const leg = this.leg;
    if (leg) {
      const from = this.legStart();
      const p = tidyPoint(this.snap(e, from ?? undefined).p);
      if (!from || dist(from, p) >= 1) leg.points.push(p);
      this.refresh();
      return;
    }
    const from = this.pts[this.pts.length - 1];
    const s = this.snap(e, from);
    this.addPoint(tidyPoint(s.p));
  }

  private addPoint(p: Point) {
    if (this.spiral()) {
      this.place(this.input([p]));
      return;
    }
    const from = this.pts[this.pts.length - 1];
    if (from && dist(from, p) < 1) return;
    // A kerb closes into an island on its first point.
    if (this.kind === 'kerb' && this.pts.length >= 3 && dist(this.pts[0], p) < this.ed.px(8)) {
      this.place({ ...this.input(this.pts), closed: true });
      this.pts = [];
      this.cancel();
      return;
    }
    this.pts.push(p);
    if (this.kind === 'wall' && this.pts.length === 2) {
      this.place(this.input(this.pts));
      this.pts = [p];
    } else if (this.kind === 'aisle' && this.pts.length === 2) {
      this.place(this.input(this.pts));
      this.pts = [];
    }
    this.refresh();
  }

  onDouble() { this.onEnter(); }

  onEnter() {
    if (this.editing) {
      if (this.legs?.some((l) => l.points.length)) this.ed.update(this.editing, { reversePoints: undefined, legs: undefined, ...this.legFields(this.legs) });
      const id = this.editing;
      this.cancel();
      this.ed.setTool('select');
      this.ed.select(id);
      return;
    }
    if (this.multi() && this.pts.length >= 2) this.place(this.input(this.pts));
    this.pts = [];
    this.cancel();
  }

  onMove(e: PtrEvt) {
    super.onMove(e);
    const o = emptyOverlay();
    const from = this.pts[this.pts.length - 1];
    const s = this.snap(e, from);
    if (this.spiral()) {
      o.ghosts.push(buildElement(this.ed.layout, this.input([s.p]), this.ed.library));
      this.drawSnap(o, s);
    } else if (this.leg) {
      const leg = this.leg;
      const start = this.legStart();
      const rs = this.snap(e, start ?? undefined);
      const ghost = buildElement(this.ed.layout, this.input(this.pts), this.ed.library);
      const legs = this.legs!.map((l) => (l === leg ? { ...l, points: [...l.points, rs.p] } : l));
      o.ghosts.push({ ...ghost, reversePoints: undefined, legs: undefined, ...this.legFields(legs) } as Element);
      const what = leg.direction === 'reverse' ? 'Reversing' : 'Forwards';
      if (start) this.ed.setMeasure(dist(start, rs.p));
      this.drawSnap(o, rs, start ?? undefined, start ? `${what} · ${this.ed.fmt(dist(start, rs.p))}` : what);
    } else if (from) {
      const pts = [...this.pts, s.p];
      o.ghosts.push(buildElement(this.ed.layout, this.input(this.multi() ? pts : [from, s.p]), this.ed.library));
      this.ed.setMeasure(dist(from, s.p));
      this.drawSnap(o, s, from, this.ed.fmt(dist(from, s.p)));
    } else {
      this.drawSnap(o, s);
    }
    this.show(o);
  }

  onVcb(text: string) {
    const v = this.parse(text);
    const leg = this.leg;
    if (leg) {
      const from = this.legStart();
      const d = from && this.typedDir(from);
      if (v === null || !from || !d) return false;
      leg.points.push(tidyPoint(add(from, scale(d, v))));
      this.refresh();
      return true;
    }
    const from = this.pts[this.pts.length - 1];
    if (v === null || !from) return false;
    const d = this.typedDir(from);
    if (!d) return false;
    this.addPoint(tidyPoint(add(from, scale(d, v))));
    return true;
  }

  cancel() {
    this.pts = [];
    this.legs = null;
    this.editing = null;
    this.editingFrom = 0;
    this.hint = this.baseHint;
    if (this.ed.toolName === this.kind) this.ed.hint = this.hint;
    super.cancel();
  }
}

/** Start drawing another leg of a swept path that's already drawn: reversing after forwards, forwards after reversing. */
export function startReverse(ed: Editor, id: string) {
  const el = ed.element(id);
  if (el?.type !== 'swept_path') return;
  ed.setTool('swept_path');
  const tool = ed.tool as LineTool;
  tool.legFrom(el);
  ed.flash(tool.drawingReverse() ? 'Click along where the back of the vehicle backs to, then Enter' : 'Click along where the front of the vehicle goes, then Enter');
}

// --- Doors ---------------------------------------------------------------------

class DoorTool extends Tool {
  hint = 'Move along a building wall or an inside wall and click to place the door. Pick the door type on the left. Type an offset from the wall corner to place it exactly.';
  vcbLabel = 'Offset';
  private at: { buildingId?: string; edge?: number; wallId?: string; offset: number } | null = null;

  private input(at: { buildingId?: string; edge?: number; wallId?: string; offset: number }): ElementInput {
    const where = at.wallId ? { wallId: at.wallId } : { buildingId: at.buildingId, edge: at.edge };
    return { type: 'door', componentId: this.ed.options.doorComponentId, ...where, offsetMm: at.offset };
  }

  private spacing(): number | null {
    const comp = findComponent(this.ed.library, this.ed.options.doorComponentId);
    return comp?.clearances?.find((c) => c.name.startsWith('door centres'))?.valueMm ?? (comp?.defaults.doorType === 'dock' ? 4000 : null);
  }

  onMove(e: PtrEvt) {
    super.onMove(e);
    const o = emptyOverlay();
    const reach = Math.max(1500, this.ed.px(25));
    const nb = nearestBuildingEdge(this.ed.layout, e.p, reach);
    const nw = nearestWall(this.ed.layout, e.p, reach);
    this.at = null;
    const onWall = nw && (!nb || nw.d < nb.d);
    const near = onWall ? { edge: wallEdge(nw!.wall), offset: nw!.offset } : nb ? { edge: buildingEdge(nb.building, nb.edge)!, offset: nb.offset } : null;
    if (near) {
      const comp = findComponent(this.ed.library, this.ed.options.doorComponentId);
      const width = (comp?.defaults.widthMm as number) ?? 3000;
      let offset = Math.round(near.offset / 100) * 100;
      let label = '';
      // Snap to the usual door centres from the doors already on this wall.
      const sp = this.spacing();
      const tol = this.ed.px(12);
      if (sp) {
        for (const d of ofType(this.ed.layout, 'door')) {
          const same = onWall ? d.wallId === nw!.wall.id : !d.wallId && d.buildingId === nb!.building.id && d.edge === nb!.edge;
          if (!same) continue;
          for (const cand of [d.offsetMm - sp, d.offsetMm + sp]) {
            if (Math.abs(cand - near.offset) < tol) {
              offset = cand;
              label = `${this.ed.fmt(sp)} centres`;
            }
          }
        }
      }
      offset = clampDoorOffset(near.edge.length, width, offset);
      this.at = onWall ? { wallId: nw!.wall.id, offset } : { buildingId: nb!.building.id, edge: nb!.edge, offset };
      const ghost = buildElement(this.ed.layout, this.input(this.at), this.ed.library);
      o.ghosts.push(ghost);
      const p = doorPlace(this.ed.layout, ghost as Extract<Element, { type: 'door' }>);
      if (p) o.tip = { text: [`${this.ed.fmt(offset)} from ${onWall ? 'the wall start' : 'corner'}`, label].filter(Boolean).join(' · '), p: p.center };
      this.ed.setMeasure(offset);
    } else {
      o.tip = { text: 'Move onto a building wall or an inside wall', p: e.p };
    }
    this.show(o);
  }

  onDown() {
    if (this.at) this.place(this.input(this.at));
    this.refresh();
  }

  onVcb(text: string) {
    const v = this.parse(text);
    if (v === null || !this.at) return false;
    this.place(this.input({ ...this.at, offset: v }));
    return true;
  }
}

// --- Racking runs and rows of bays --------------------------------------------

type RowKind = 'racking' | 'parking' | 'trailer_bays' | 'marshalling';

class RunTool extends Tool {
  vcbLabel = 'Length or bays';
  private start: Point | null = null;

  constructor(ed: Editor, private kind: RowKind) {
    super(ed);
    const unit = kind === 'racking' ? 'bays' : kind === 'marshalling' ? 'lanes' : 'bays';
    this.hint = `Click the start, move along the run and click the end; it fills whole ${unit}. Tab turns it to face the other way. Type a length, or 12b for 12 ${unit}.`;
  }

  busy() { return !!this.start; }

  private comp() {
    const o = this.ed.options;
    const id = { racking: o.rackingComponentId, parking: o.parkingComponentId, trailer_bays: o.trailerComponentId, marshalling: 'yard.marshalling-lanes.global' }[this.kind];
    return findComponent(this.ed.library, id);
  }

  private unit(): number {
    const d = this.comp()?.defaults ?? {};
    if (this.kind === 'racking') return (d.bayWidthMm as number) ?? rackingPreset((d.rackingType as string | undefined) ?? 'selective_pallet').bayWidthMm;
    if (this.kind === 'marshalling') return (d.laneWidthMm as number) ?? 1400;
    return (d.bayWidthMm as number) ?? 2400;
  }

  private input(start: Point, dir: Point, count: number): ElementInput {
    const unit = this.unit();
    const flip = this.ed.options.flip;
    const rot = deg(Math.atan2(dir[1], dir[0]));
    const position = flip ? tidyPoint(add(start, scale(dir, count * unit))) : tidyPoint(start);
    const rotationDeg = Math.round((flip ? rot + 180 : rot) * 100) / 100;
    const norm180 = ((rotationDeg + 540) % 360) - 180;
    const comp = this.comp();
    const type = this.kind === 'racking' ? 'racking_run' : this.kind === 'marshalling' ? 'marshalling_lanes' : this.kind;
    const counts = this.kind === 'racking' ? { bays: count } : { count };
    return { type, componentId: comp?.id, position, rotationDeg: norm180, ...counts } as ElementInput;
  }

  private dirTo(p: Point): { dir: Point; length: number } | null {
    if (!this.start) return null;
    const d = sub(p, this.start);
    const l = len(d);
    return l > 1 ? { dir: norm(d), length: l } : null;
  }

  onMove(e: PtrEvt) {
    super.onMove(e);
    const o = emptyOverlay();
    const s = this.snap(e, this.start);
    const unit = this.unit();
    if (!this.start) {
      o.ghosts.push(buildElement(this.ed.layout, this.input(s.p, this.ed.options.flip ? [-1, 0] : [1, 0], 1), this.ed.library));
      this.drawSnap(o, s);
    } else {
      const dl = this.dirTo(s.p);
      if (dl) {
        const count = Math.max(1, Math.floor(dl.length / unit + 1e-6));
        o.ghosts.push(buildElement(this.ed.layout, this.input(this.start, dl.dir, count), this.ed.library));
        const what = this.kind === 'marshalling' ? 'lanes' : 'bays';
        this.drawSnap(o, s, this.start, `${count} ${what}, ${this.ed.fmt(count * unit)}`);
        this.ed.setMeasure(`${count} ${what}`);
      } else {
        this.drawSnap(o, s, this.start);
      }
    }
    this.show(o);
  }

  onDown(e: PtrEvt) {
    const s = this.snap(e, this.start);
    if (!this.start) {
      this.start = s.p;
      return;
    }
    const dl = this.dirTo(s.p);
    if (!dl) return;
    this.finish(dl.dir, Math.max(1, Math.floor(dl.length / this.unit() + 1e-6)));
  }

  onVcb(text: string) {
    if (!this.start) return false;
    const m = text.trim().match(/^(?:x\s*(\d+)|(\d+)\s*b)$/i);
    const d = this.typedDir(this.start) ?? [1, 0];
    if (m) {
      this.finish(d, Math.max(1, +(m[1] ?? m[2])));
      return true;
    }
    const v = this.parse(text);
    if (v === null || v <= 0) return false;
    this.finish(d, Math.max(1, Math.floor(v / this.unit() + 1e-6)));
    return true;
  }

  private finish(dir: Point, count: number) {
    const input = this.input(this.start!, dir, count);
    this.start = null;
    if (this.kind === 'racking') {
      const ed = this.ed;
      // A run drawn on a mezzanine's deck stands on it.
      const deck = mezzanineAt(ed.layout, centroid(runFootprint(buildElement(ed.layout, input, ed.library) as RackingRun)));
      if (deck) input.mezzanineId = deck.id;
      const run = ed.commit(() => {
        const r = addElement(ed.layout, input, ed.library) as RackingRun;
        if (ed.options.makeAisles) linkAisles(ed, r);
        return r;
      });
      ed.select(run.id);
    } else {
      this.place(input);
    }
    this.cancel();
  }

  cancel() {
    this.start = null;
    super.cancel();
  }
}

/** Link a new run to the aisles in front of (and behind) it, drawing them when there aren't any. */
function linkAisles(ed: Editor, run: RackingRun) {
  const width = findComponent(ed.library, run.componentId)?.aisleWidthMm ?? rackingPreset(run.rackingType).aisleWidthMm;
  const faces: ('front' | 'back')[] = run.configuration === 'back_to_back' ? ['front', 'back'] : ['front'];
  for (const face of faces) {
    const probe = faceProbe(run, face);
    const found = ofType(ed.layout, 'aisle').find((a) => outlines(ed.layout, a).some((poly) => pointInPolygon(probe, poly)));
    let id = found?.id;
    if (!id) {
      const y = face === 'front' ? -width / 2 : runDepth(run) + width / 2;
      const at = (x: number): Point => tidyPoint(add(run.position, rotate([x, y], run.rotationDeg)));
      id = addElement(ed.layout, { type: 'aisle', start: at(0), end: at(runLength(run)), widthMm: width, truckComponentId: ed.options.truckComponentId || undefined }, ed.library).id;
    }
    if (face === 'front') run.aisleId = id;
    else run.backAisleId = id;
  }
}

// --- Gates and column grids ------------------------------------------------------

class PlaceTool extends Tool {
  takesVcb() { return false; }
  constructor(ed: Editor, private kind: 'gate' | 'equipment') {
    super(ed);
    this.hint = kind === 'gate'
      ? 'Click to place a gate. Tab turns it a quarter. Q turns it after placing.'
      : 'Click to place the equipment by its centre. Pick it on the left. Tab turns it a quarter; Q turns it after placing.';
  }
  private input(p: Point): ElementInput {
    const rotationDeg = this.ed.options.flip ? 90 : 0;
    if (this.kind === 'gate') return { type: 'gate', componentId: 'yard.gate.global', position: tidyPoint(p), rotationDeg };
    return { type: 'equipment', componentId: this.ed.options.equipmentComponentId, position: tidyPoint(p), rotationDeg };
  }
  onMove(e: PtrEvt) {
    super.onMove(e);
    const o = emptyOverlay();
    const s = this.snap(e);
    o.ghosts.push(buildElement(this.ed.layout, this.input(s.p), this.ed.library));
    this.drawSnap(o, s);
    this.show(o);
  }
  onDown(e: PtrEvt) {
    this.place(this.input(this.snap(e).p));
  }
}

class ColumnsTool extends Tool {
  hint = 'Click one corner of the column grid and then the opposite corner. Type 12m,18m to set the spacing.';
  vcbLabel = 'Spacing';
  private start: Point | null = null;
  private spacing: Point = [12000, 18000];

  busy() { return !!this.start; }

  private input(a: Point, b: Point): ElementInput {
    const [sx, sy] = this.spacing;
    const countX = Math.floor(Math.abs(b[0] - a[0]) / sx + 1e-6) + 1;
    const countY = Math.floor(Math.abs(b[1] - a[1]) / sy + 1e-6) + 1;
    const origin: Point = [b[0] < a[0] ? a[0] - (countX - 1) * sx : a[0], b[1] < a[1] ? a[1] - (countY - 1) * sy : a[1]];
    return { type: 'column_grid', componentId: 'structure.column-grid.global', origin: tidyPoint(origin), countX, countY, spacingXMm: sx, spacingYMm: sy };
  }

  onMove(e: PtrEvt) {
    super.onMove(e);
    const o = emptyOverlay();
    const s = this.snap(e, this.start);
    o.ghosts.push(buildElement(this.ed.layout, this.input(this.start ?? s.p, s.p), this.ed.library));
    this.drawSnap(o, s, this.start);
    this.show(o);
  }

  onDown(e: PtrEvt) {
    const s = this.snap(e, this.start);
    if (!this.start) {
      this.start = s.p;
      return;
    }
    this.place(this.input(this.start, s.p));
    this.start = null;
    this.cancel();
  }

  onVcb(text: string) {
    const parts = text.split(/[,;x]/i).map((t) => this.parse(t));
    if (parts.length !== 2 || parts.some((v) => !v || v <= 0)) return false;
    this.spacing = [parts[0]!, parts[1]!];
    this.ed.flash(`Column spacing ${this.ed.fmt(this.spacing[0])} by ${this.ed.fmt(this.spacing[1])}`);
    this.refresh();
    return true;
  }

  cancel() {
    this.start = null;
    super.cancel();
  }
}

// --- Dimensions ------------------------------------------------------------------

const DIMENSION_HINTS: Record<DimensionType, string> = {
  aligned: 'Click the two points to measure between (they snap to corners and edges), then click where the dimension line goes. Type a distance for the offset.',
  linear: 'Click the two points to measure between, then move above or below them to measure across, or to the side to measure up, and click where the line goes.',
  running: 'Click the first point, then each point to measure to from it, then Enter or double-click and click where the line goes.',
};

class DimensionTool extends Tool {
  vcbLabel = 'Offset';
  private pts: Point[] = [];
  /** The points are in; the next click places the dimension line. */
  private placing = false;

  constructor(ed: Editor) {
    super(ed);
    this.hint = DIMENSION_HINTS[ed.options.dimensionType];
  }

  busy() { return this.pts.length > 0; }

  private get kind(): DimensionType { return this.ed.options.dimensionType; }

  /** The dimension with its line through the cursor: the axis for a linear one from where the cursor is. */
  private input(cursor: Point, offset?: number): ElementInput & { points: Point[]; offsetMm: number; dimensionType: DimensionType; axis?: 'x' | 'y' } {
    const pts = this.pts;
    let axis: 'x' | 'y' | undefined;
    if (this.kind === 'linear') {
      const mid = scale(add(pts[0], pts[pts.length - 1]), 0.5);
      axis = Math.abs(cursor[1] - mid[1]) >= Math.abs(cursor[0] - mid[0]) ? 'x' : 'y';
      // Points one above the other measure nothing across the plan (and side by side nothing up it): measure the
      // way they do differ, wherever the line is put.
      const k = axis === 'x' ? 0 : 1;
      const span = Math.max(...pts.map((p) => p[k])) - Math.min(...pts.map((p) => p[k]));
      if (span < 1) axis = axis === 'x' ? 'y' : 'x';
    }
    const dir = dimensionDirection({ dimensionType: this.kind, points: pts, axis });
    const side = dot(sub(cursor, pts[0]), perp(dir));
    const offsetMm = Math.round(offset === undefined ? side : Math.sign(side || 1) * Math.abs(offset));
    return { type: 'dimension', dimensionType: this.kind, points: [...pts], offsetMm, ...(axis ? { axis } : {}) };
  }

  /** The dimension being placed, drawn as preview lines with its figures in the tip. */
  private preview(o: Overlay, d: { points: Point[]; offsetMm: number; dimensionType: DimensionType; axis?: 'x' | 'y' }) {
    const g = dimensionGeometry(d);
    if (!g) return;
    o.lines.push({ a: g.line[0], b: g.line[1], tone: 'preview' });
    for (const [a, b] of extensionLines(g, this.ed.px(3), this.ed.px(6))) o.lines.push({ a, b, tone: 'preview', dashed: true });
    o.tip = { text: g.segments.map((x) => this.ed.fmt(x.valueMm)).join(', '), p: g.line[1] };
  }

  onMove(e: PtrEvt) {
    super.onMove(e);
    const o = emptyOverlay();
    if (this.placing) {
      const d = this.input(e.p);
      this.ed.setMeasure(Math.abs(d.offsetMm));
      this.preview(o, d);
      this.show(o);
      return;
    }
    const from = this.pts[this.pts.length - 1];
    const s = this.snap(e, from);
    if (from) {
      if (this.pts.length >= 1 && this.kind !== 'running') this.ed.setMeasure(dist(this.pts[0], s.p));
      for (const p of this.pts) o.markers.push({ p, kind: 'endpoint' });
    }
    this.drawSnap(o, s, from, from ? this.ed.fmt(dist(this.pts[0], s.p)) : '');
    this.show(o);
  }

  onDown(e: PtrEvt) {
    if (this.placing) {
      this.finish(this.input(e.p));
      return;
    }
    const p = tidyPoint(this.snap(e, this.pts[this.pts.length - 1]).p);
    const last = this.pts[this.pts.length - 1];
    if (last && dist(last, p) < 1) return;
    this.pts.push(p);
    if (this.kind !== 'running' && this.pts.length === 2) this.startPlacing();
    this.refresh();
  }

  private startPlacing() {
    this.placing = true;
    this.hint = 'Click where the dimension line goes, or type its distance from the points.';
    this.ed.setHint(this.hint);
  }

  onEnter() {
    if (this.placing && this.last) this.finish(this.input(this.last.p));
    else if (this.pts.length >= 2) {
      this.startPlacing();
      this.refresh();
    }
  }

  onDouble() {
    if (!this.placing && this.pts.length >= 2) {
      this.startPlacing();
      this.refresh();
    }
  }

  onVcb(text: string) {
    const v = this.parse(text);
    if (v === null || !this.pts.length) return false;
    if (this.placing) {
      if (!this.last) return false;
      this.finish(this.input(this.last.p, v));
      return true;
    }
    const from = this.pts[this.pts.length - 1];
    const d = this.typedDir(from);
    if (!d) return false;
    this.pts.push(tidyPoint(add(from, scale(d, v))));
    if (this.kind !== 'running' && this.pts.length === 2) this.startPlacing();
    this.refresh();
    return true;
  }

  private finish(input: ElementInput & { points: Point[]; offsetMm: number; dimensionType: DimensionType; axis?: 'x' | 'y' }) {
    // A dimension that measures nothing isn't placed.
    if (!dimensionGeometry(input)?.segments.some((s) => s.valueMm >= 1)) {
      this.ed.flash('That measures nothing: pick two points apart');
      return;
    }
    this.place(input);
    this.cancel();
  }

  cancel() {
    this.pts = [];
    this.placing = false;
    this.hint = DIMENSION_HINTS[this.kind];
    if (this.ed.toolName === 'dimension') this.ed.hint = this.hint;
    super.cancel();
  }
}

// --- Pictures to trace over -------------------------------------------------------

/**
 * Setting a picture's scale (click two points a known distance apart, type the real distance) or
 * straightening it (click two points along a line that should run along an axis).
 */
class PictureTool extends Tool {
  vcbLabel = 'Real distance';
  private a: Point | null = null;
  private b: Point | null = null;

  constructor(ed: Editor, private mode: 'scale' | 'straighten') {
    super(ed);
    this.hint = this.baseHint();
  }

  private baseHint() {
    return this.mode === 'scale'
      ? 'Click two points on the picture or drawing a known distance apart (the ends of a wall, a dimension line), then type the real distance and press Enter.'
      : 'Click two points along a line in the picture or drawing that should run straight across or up the plan, such as a long wall.';
  }

  private target(): Underlay | CadUnderlay | undefined {
    const pick = (el: Element | undefined): el is Underlay | CadUnderlay => el?.type === 'underlay' || el?.type === 'cad_underlay';
    const sel = this.ed.selection.map((id) => this.ed.element(id)).find(pick);
    return sel ?? this.ed.layout.elements.filter(pick).find((u) => !u.hidden);
  }

  busy() { return !!this.a; }
  takesVcb() { return this.mode === 'scale' && !!this.b; }

  onMove(e: PtrEvt) {
    super.onMove(e);
    const o = emptyOverlay();
    const end = this.b ?? e.p;
    if (this.a) {
      o.lines.push({ a: this.a, b: end, tone: 'preview' });
      o.markers.push({ p: this.a, kind: 'endpoint' });
      if (this.b) o.markers.push({ p: this.b, kind: 'endpoint' });
      o.tip = { text: this.b ? 'Type the real distance' : `${this.ed.fmt(dist(this.a, end))} on the plan now`, p: end };
      this.ed.setMeasure(dist(this.a, end));
    }
    this.show(o);
  }

  onDown(e: PtrEvt) {
    const u = this.target();
    if (!u) {
      this.ed.flash('Add a picture or drawing first (File, then Trace over a picture or DXF)');
      return;
    }
    if (!this.a || this.b) {
      this.a = e.p;
      this.b = null;
      this.ed.setHint(this.mode === 'scale' ? 'Now click the second point.' : 'Now click a second point along the same line.');
      return;
    }
    if (dist(this.a, e.p) * this.ed.plan.zoom < 4) return;
    if (this.mode === 'straighten') {
      const change = u.type === 'underlay' ? straightenUnderlay(u, this.a, e.p) : straightenCad(u, this.a, e.p);
      if (change) this.ed.update(u.id, change);
      this.ed.flash(`Turned the ${u.type === 'underlay' ? 'picture' : 'drawing'} to ${Math.round(change?.rotationDeg ?? u.rotationDeg)}°`);
      this.done();
      return;
    }
    this.b = e.p;
    this.ed.setHint(`Type the real distance between the two points (now ${this.ed.fmt(dist(this.a, this.b))}) and press Enter.`);
    this.onMove(e);
  }

  onVcb(text: string) {
    const u = this.target();
    const v = this.parse(text);
    if (!u || !this.a || !this.b || v === null || v <= 0) return false;
    if (u.type === 'cad_underlay') {
      const change = scaleCad(u, this.a, this.b, v);
      if (!change) return false;
      this.ed.update(u.id, { ...change, source: { ...u.source, unitsFrom: 'person', units: `${Math.round(change.mmPerUnit * 1e4) / 1e4} mm per unit` } });
      this.ed.flash(`Scale set: one drawing unit is ${Math.round(change.mmPerUnit * 1e4) / 1e4} mm. Drag it into place, then lock it.`);
      this.done();
      return true;
    }
    const change = scaleUnderlay(u, this.a, this.b, v);
    if (!change) return false;
    this.ed.update(u.id, change);
    this.ed.flash(`Scale set: the picture is ${this.ed.fmt(underlaySize({ ...u, ...change })[0])} across. Drag it into place, then lock it.`);
    this.done();
    return true;
  }

  private done() {
    this.a = null;
    this.b = null;
    this.ed.setTool('select');
  }

  cancel() {
    this.a = null;
    this.b = null;
    this.hint = this.baseHint();
    super.cancel();
  }
}

export function makeTool(name: ToolName, ed: Editor): Tool {
  switch (name) {
    case 'picture_scale': return new PictureTool(ed, 'scale');
    case 'picture_straighten': return new PictureTool(ed, 'straighten');
    case 'select': return new SelectTool(ed);
    case 'building': return new OutlineTool(ed, 'building');
    case 'zone': return new OutlineTool(ed, 'zone');
    case 'wall': return new LineTool(ed, 'wall');
    case 'aisle': return new LineTool(ed, 'aisle');
    case 'road': return new LineTool(ed, 'road');
    case 'door': return new DoorTool(ed);
    case 'racking': return new RunTool(ed, 'racking');
    case 'parking': return new RunTool(ed, 'parking');
    case 'trailer_bays': return new RunTool(ed, 'trailer_bays');
    case 'marshalling': return new RunTool(ed, 'marshalling');
    case 'gate': return new PlaceTool(ed, 'gate');
    case 'equipment': return new PlaceTool(ed, 'equipment');
    case 'area': return new OutlineTool(ed, 'area');
    case 'mezzanine': return new OutlineTool(ed, 'mezzanine');
    case 'conveyor': return new LineTool(ed, 'conveyor');
    case 'columns': return new ColumnsTool(ed);
    case 'kerb': return new LineTool(ed, 'kerb');
    case 'swept_path': return new LineTool(ed, 'swept_path');
    case 'dimension': return new DimensionTool(ed);
  }
}
