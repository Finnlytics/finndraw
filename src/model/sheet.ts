/**
 * Printable sheets: paper sizes, drawing scales, and where the drawing, title block, revisions and legend go on the
 * paper. Paper coordinates are millimetres from the top left corner, y down, as an SVG of the sheet has them. No UI
 * code: the print view draws from sheetLayout and sheetView.
 */
import { ELEMENT_LABELS, ZONE_LABELS } from './defaults';
import { outlines } from './geometry';
import { newId, ID_PREFIX } from './ids';
import type { ElementType, Layout, PaperSize, Point, Sheet, SheetPanel, TitleBlock, ZoneType } from './types';
import { type Units } from './units';
import { bounds } from './vec2';

export interface Paper {
  label: string;
  /** Portrait: the short side across. */
  widthMm: number;
  heightMm: number;
}

export const PAPERS: Record<PaperSize, Paper> = {
  A4: { label: 'A4', widthMm: 210, heightMm: 297 },
  A3: { label: 'A3', widthMm: 297, heightMm: 420 },
  A2: { label: 'A2', widthMm: 420, heightMm: 594 },
  A1: { label: 'A1', widthMm: 594, heightMm: 841 },
  A0: { label: 'A0', widthMm: 841, heightMm: 1189 },
  ANSI_A: { label: 'US letter (ANSI A)', widthMm: 215.9, heightMm: 279.4 },
  ANSI_B: { label: 'Tabloid (ANSI B)', widthMm: 279.4, heightMm: 431.8 },
  ANSI_C: { label: 'ANSI C', widthMm: 431.8, heightMm: 558.8 },
  ANSI_D: { label: 'ANSI D', widthMm: 558.8, heightMm: 863.6 },
  ANSI_E: { label: 'ANSI E', widthMm: 863.6, heightMm: 1117.6 },
};

/** The scales a sheet offers by name; 0 is fit. */
export const SHEET_SCALES = [100, 200, 500, 1000, 0] as const;

/**
 * Standard scales, for fitting: a fitted sheet takes the largest of these that fits, so it can still be measured
 * with a scale rule.
 */
export const STANDARD_SCALES = [50, 100, 200, 250, 500, 1000, 1250, 2000, 2500, 5000, 10000, 20000];

export const SHEET_MARGIN_MM = 10;
export const TITLE_BLOCK_W = 180;
export const STRIP_H = 56;
export const REVISIONS_W = 100;
export const LEGEND_COLUMN_W = 40;
export const LEGEND_ROW_H = 5;
export const LEGEND_HEAD_H = 7;
const LEGEND_MIN_W = LEGEND_COLUMN_W;
/** The company's part of the title block, to the left of the rest, when the layout has a title block of its own. */
export const COMPANY_W = 64;
/** The share of the drawing area the plan keeps when a sheet has more views beside it. */
export const PLAN_SHARE = 0.6;
/** The plan's share when one of the views is a study's results, which are mostly text and need the room. */
export const RESULTS_PLAN_SHARE = 0.5;
/** How much of the views' side each takes: a study's results twice as much as a drawing. */
export const panelWeight = (p: Pick<SheetPanel, 'kind'>) => (p.kind === 'results' ? 2 : 1);
/** The strip under each view beside the plan for its title and scale. */
export const PANEL_TITLE_H = 7;

/** Whether the layout's title block has anything of a company's own to show. */
export const hasCompanyBlock = (tb?: TitleBlock) => !!(tb && (tb.company?.trim() || tb.logo || tb.lines?.some((l) => l.trim()) || tb.fields?.length));

/** How wide the title block is: wider by the company's part when there is one. */
export const titleBlockWidth = (tb?: TitleBlock) => TITLE_BLOCK_W + (hasCompanyBlock(tb) ? COMPANY_W : 0);

/** The paper's size as it's printed: across, then down. */
export function paperSize(sheet: Pick<Sheet, 'paper' | 'orientation'>): { w: number; h: number } {
  const p = PAPERS[sheet.paper];
  const long = Math.max(p.widthMm, p.heightMm), short = Math.min(p.widthMm, p.heightMm);
  return sheet.orientation === 'landscape' ? { w: long, h: short } : { w: short, h: long };
}

export interface Rect { x: number; y: number; w: number; h: number }

export interface SheetLayout {
  paper: { w: number; h: number };
  /** The border round everything, a margin in from the edge of the paper. */
  frame: Rect;
  /** The area above the title block, for the plan and any views beside it. */
  drawing: Rect;
  /** Where the plan is drawn: all of the drawing area, or its larger part when there are more views. */
  plan: Rect;
  /** The views beside the plan (to its right on a landscape sheet, below it on a portrait one): each one's whole area and where its drawing goes, above its title. */
  panels: { rect: Rect; view: Rect }[];
  titleBlock: Rect;
  /** The company's part of the title block, at its left, when the layout has one. */
  company: Rect | null;
  revisions: Rect | null;
  legend: Rect | null;
  /** Legend entries that fit, and how many columns they take. */
  legendColumns: number;
  legendRows: number;
}

/**
 * Where everything goes on the paper. The title block sits in the bottom right corner, in a strip along the bottom of
 * the frame; the revisions table and the legend go to its left while they fit, and in a second strip above when they
 * don't. The drawing takes the rest.
 */
export function sheetLayout(sheet: Pick<Sheet, 'paper' | 'orientation' | 'legend' | 'panels'>, o: { revisions: number; legendEntries: number; titleBlockW?: number }): SheetLayout {
  const paper = paperSize(sheet);
  const m = SHEET_MARGIN_MM;
  const frame: Rect = { x: m, y: m, w: paper.w - 2 * m, h: paper.h - 2 * m };
  const tbW = Math.min(o.titleBlockW ?? TITLE_BLOCK_W, frame.w);
  // Boxes to place, right to left after the title block: the revisions table, then the legend.
  const legendRows = Math.floor((STRIP_H - LEGEND_HEAD_H) / LEGEND_ROW_H);
  const wantLegend = sheet.legend !== false && o.legendEntries > 0;
  const legendColumnsWanted = wantLegend ? Math.ceil(o.legendEntries / legendRows) : 0;
  const strips: { used: number }[] = [{ used: tbW }];
  const bottom = frame.y + frame.h;
  const place = (w: number): { strip: number; x: number } => {
    for (let i = 0; i < 2; i++) {
      strips[i] ??= { used: 0 };
      if (frame.w - strips[i].used >= w) {
        strips[i].used += w;
        return { strip: i, x: frame.x + frame.w - strips[i].used };
      }
    }
    return { strip: 1, x: frame.x };
  };
  let revisions: Rect | null = null;
  if (o.revisions > 0) {
    const w = Math.min(REVISIONS_W, frame.w);
    const at = place(w);
    revisions = { x: at.x, y: bottom - STRIP_H * (at.strip + 1), w, h: STRIP_H };
  }
  let legend: Rect | null = null;
  let legendColumns = 0;
  if (legendColumnsWanted) {
    // Beside what's in the bottom strip when every column fits there, else in the strip above, where it has the
    // width of the sheet. Squeezing it into what's left beside a wide title block (a company's own, and the
    // revisions) left one column and most of the entries off.
    const room = (i: number) => frame.w - (strips[i]?.used ?? 0);
    const whole = legendColumnsWanted * LEGEND_COLUMN_W;
    const strip = room(0) >= whole ? 0 : room(1) >= whole || room(1) > room(0) ? 1 : 0;
    legendColumns = Math.max(1, Math.min(legendColumnsWanted, Math.floor(Math.max(room(strip), LEGEND_MIN_W) / LEGEND_COLUMN_W)));
    const w = legendColumns * LEGEND_COLUMN_W;
    strips[strip] ??= { used: 0 };
    strips[strip].used += w;
    legend = { x: frame.x + frame.w - strips[strip].used, y: bottom - STRIP_H * (strip + 1), w, h: STRIP_H };
  }
  const stripCount = strips.length;
  const drawing: Rect = { x: frame.x, y: frame.y, w: frame.w, h: frame.h - STRIP_H * stripCount };
  const views = (sheet.panels ?? []).slice(0, 3);
  const { plan, panels } = drawingAreas(drawing, views.map(panelWeight), sheet.orientation, views.some((p) => p.kind === 'results') ? RESULTS_PLAN_SHARE : PLAN_SHARE);
  const titleBlock: Rect = { x: frame.x + frame.w - tbW, y: bottom - STRIP_H, w: tbW, h: STRIP_H };
  return {
    paper,
    frame,
    drawing,
    plan,
    panels,
    titleBlock,
    company: tbW > TITLE_BLOCK_W ? { x: titleBlock.x, y: titleBlock.y, w: tbW - TITLE_BLOCK_W, h: STRIP_H } : null,
    revisions,
    legend,
    legendColumns,
    legendRows,
  };
}

/**
 * The plan and the views beside it in a drawing area: on a landscape sheet the views stand in a column to the right
 * of the plan, on a portrait one in a row below it, each with a strip under it for its title. `views` is how many,
 * or each one's weight (its share of the column or row); `share` is the plan's share of the area.
 */
export function drawingAreas(drawing: Rect, views: number | number[], orientation: Sheet['orientation'], share = PLAN_SHARE): { plan: Rect; panels: { rect: Rect; view: Rect }[] } {
  const weights = typeof views === 'number' ? Array.from({ length: views }, () => 1) : views;
  if (!weights.length) return { plan: drawing, panels: [] };
  const total = weights.reduce((a, b) => a + b, 0);
  const panels: { rect: Rect; view: Rect }[] = [];
  const titled = (r: Rect) => ({ rect: r, view: { x: r.x + 3, y: r.y + 3, w: r.w - 6, h: r.h - PANEL_TITLE_H - 3 } });
  let at = 0;
  if (orientation === 'landscape') {
    const pw = drawing.w * share;
    const cw = drawing.w - pw;
    for (const w of weights) {
      const ch = (drawing.h * w) / total;
      panels.push(titled({ x: drawing.x + pw, y: drawing.y + at, w: cw, h: ch }));
      at += ch;
    }
    return { plan: { ...drawing, w: pw }, panels };
  }
  const ph = drawing.h * share;
  const rh = drawing.h - ph;
  for (const w of weights) {
    const rw = (drawing.w * w) / total;
    panels.push(titled({ x: drawing.x + at, y: drawing.y + ph, w: rw, h: rh }));
    at += rw;
  }
  return { plan: { ...drawing, h: ph }, panels };
}

/** What a sheet draws: every element whose type isn't hidden. Pictures and CAD drawings are never printed. */
export function sheetElements(layout: Layout, sheet: Pick<Sheet, 'hiddenTypes'>) {
  const hidden = new Set<string>([...(sheet.hiddenTypes ?? []), 'underlay', 'cad_underlay']);
  return layout.elements.filter((e) => !hidden.has(e.type));
}

/** The extent of what a sheet draws, on the plan. */
export function sheetExtent(layout: Layout, sheet: Pick<Sheet, 'hiddenTypes'>): { min: Point; max: Point } | null {
  const pts = sheetElements(layout, sheet).flatMap((e) => outlines(layout, e).flat());
  if (layout.site.boundary && !(sheet.hiddenTypes ?? []).length) pts.push(...layout.site.boundary);
  return bounds(pts);
}

/** The largest standard scale (the smallest denominator) at which a plan extent fits a drawing area. */
export function sheetFitScale(extent: { min: Point; max: Point } | null, area: { w: number; h: number }, pad = 1.04): number {
  if (!extent) return 100;
  const need = Math.max(((extent.max[0] - extent.min[0]) * pad) / area.w, ((extent.max[1] - extent.min[1]) * pad) / area.h);
  return STANDARD_SCALES.find((s) => s >= need) ?? Math.ceil(need / 1000) * 1000;
}

export interface SheetView {
  layout: SheetLayout;
  /** The scale used: the sheet's own, or the fitted one. */
  scale: number;
  fitted: boolean;
  /** The plan point at the middle of the drawing area. */
  center: Point;
  /** Whether everything drawn fits at that scale. */
  fits: boolean;
  /** At a fixed scale that doesn't fit, the smallest paper it would fit, same orientation. */
  fitsOn?: PaperSize;
}

/** The legend's entries for what's drawn: one per element type, and one per zone type. */
export function legendEntries(layout: Layout, sheet: Pick<Sheet, 'hiddenTypes'>): { key: string; label: string; type: ElementType; zoneType?: ZoneType }[] {
  const els = sheetElements(layout, sheet);
  const out: { key: string; label: string; type: ElementType; zoneType?: ZoneType }[] = [];
  const seen = new Set<string>();
  const order: ElementType[] = ['building', 'wall', 'column', 'column_grid', 'door', 'zone', 'area', 'racking_run', 'aisle', 'mezzanine', 'conveyor', 'equipment',
    'road', 'gate', 'parking', 'trailer_bays', 'marshalling_lanes', 'kerb', 'swept_path', 'mapping_study', 'dimension'];
  for (const t of order) {
    for (const e of els) {
      if (e.type !== t) continue;
      const key = e.type === 'zone' ? `zone:${e.zoneType}` : t === 'column_grid' ? 'column' : t;
      if (seen.has(key)) continue;
      seen.add(key);
      if (e.type === 'zone') out.push({ key, label: `${ZONE_LABELS[e.zoneType]} zone`, type: 'zone', zoneType: e.zoneType });
      else out.push({ key, label: t === 'column_grid' ? ELEMENT_LABELS.column : t === 'mapping_study' ? 'Mapping logger' : ELEMENT_LABELS[t], type: t });
    }
  }
  return out;
}

/** Where the plan sits on a sheet and at what scale, with whether it fits. */
export function sheetView(layout: Layout, sheet: Sheet): SheetView {
  const legend = legendEntries(layout, sheet).length;
  const titleBlockW = titleBlockWidth(layout.titleBlock);
  const lay = sheetLayout(sheet, { revisions: Math.min(layout.revisions?.length ?? 0, 1), legendEntries: legend, titleBlockW });
  const extent = sheetExtent(layout, sheet);
  const fitted = !sheet.scale;
  const scale = fitted ? sheetFitScale(extent, lay.plan) : sheet.scale;
  const mid: Point = extent ? [(extent.min[0] + extent.max[0]) / 2, (extent.min[1] + extent.max[1]) / 2] : [0, 0];
  const center = sheet.center ?? mid;
  const fits = !extent || (
    Math.abs(extent.min[0] - center[0]) <= (lay.plan.w * scale) / 2 + 1 && Math.abs(extent.max[0] - center[0]) <= (lay.plan.w * scale) / 2 + 1
    && Math.abs(extent.min[1] - center[1]) <= (lay.plan.h * scale) / 2 + 1 && Math.abs(extent.max[1] - center[1]) <= (lay.plan.h * scale) / 2 + 1);
  let fitsOn: PaperSize | undefined;
  if (!fits && extent) {
    const order: PaperSize[] = sheet.paper.startsWith('ANSI') ? ['ANSI_A', 'ANSI_B', 'ANSI_C', 'ANSI_D', 'ANSI_E'] : ['A4', 'A3', 'A2', 'A1', 'A0'];
    fitsOn = order.find((p) => {
      const l = sheetLayout({ ...sheet, paper: p }, { revisions: Math.min(layout.revisions?.length ?? 0, 1), legendEntries: legend, titleBlockW });
      return (extent.max[0] - extent.min[0]) <= l.plan.w * scale && (extent.max[1] - extent.min[1]) <= l.plan.h * scale;
    });
  }
  return { layout: lay, scale, fitted, center, fits, fitsOn };
}

/** A scale bar's length on the plan for a sheet's scale: the longest round length up to `maxPaperMm` on paper. */
export function scaleBarLength(scale: number, units: Units, maxPaperMm = 50): { planMm: number; label: string; divisions: number } {
  const FT = 304.8;
  const steps = units === 'metric'
    ? [1, 2, 5, 10, 20, 25, 50, 100, 200, 250, 500, 1000].map((m) => ({ mm: m * 1000, label: `${m} m` }))
    : [5, 10, 20, 25, 50, 100, 200, 250, 500, 1000, 2000].map((f) => ({ mm: f * FT, label: `${f} ft` }));
  const best = [...steps].reverse().find((s) => s.mm / scale <= maxPaperMm) ?? steps[0];
  const n = Math.round(best.mm / (units === 'metric' ? 1000 : FT));
  const divisions = n % 5 === 0 ? 5 : n % 4 === 0 ? 4 : n % 2 === 0 ? 2 : 1;
  return { planMm: best.mm, label: best.label, divisions };
}

/** Element types a sheet can leave out, in groups, with presets for the usual sheets. */
export const SHEET_GROUPS: { label: string; types: ElementType[] }[] = [
  { label: 'Structure', types: ['building', 'wall', 'column', 'column_grid', 'door'] },
  { label: 'Zones and areas', types: ['zone', 'area'] },
  { label: 'Storage', types: ['racking_run', 'aisle', 'mezzanine'] },
  { label: 'Handling', types: ['conveyor', 'equipment'] },
  { label: 'Yard', types: ['road', 'gate', 'parking', 'trailer_bays', 'marshalling_lanes', 'kerb', 'swept_path'] },
  { label: 'Studies and dimensions', types: ['mapping_study', 'dimension'] },
];

const ALL_TYPES = SHEET_GROUPS.flatMap((g) => g.types);
const showOnly = (keep: ElementType[]) => ALL_TYPES.filter((t) => !keep.includes(t));

export const SHEET_PRESETS: { id: string; label: string; title: string; hiddenTypes: ElementType[] }[] = [
  { id: 'all', label: 'Everything', title: 'General arrangement', hiddenTypes: [] },
  { id: 'racking', label: 'Racking only', title: 'Racking layout', hiddenTypes: showOnly(['building', 'wall', 'column', 'column_grid', 'door', 'racking_run', 'aisle', 'mezzanine', 'dimension']) },
  { id: 'yard', label: 'Yard only', title: 'Yard layout', hiddenTypes: showOnly(['building', 'door', 'road', 'gate', 'parking', 'trailer_bays', 'marshalling_lanes', 'kerb', 'swept_path', 'dimension']) },
  { id: 'zones', label: 'Zones', title: 'Zone plan', hiddenTypes: showOnly(['building', 'wall', 'column', 'column_grid', 'door', 'zone', 'area', 'aisle']) },
];

/** A new sheet with sensible defaults: A3 landscape, fitted, in colour, everything shown. */
export function newSheet(o: Partial<Sheet> = {}): Sheet {
  return { id: newId(ID_PREFIX.sheet), title: 'General arrangement', paper: 'A3', orientation: 'landscape', scale: 0, colour: true, ...o };
}

/** A scale as drawings write it: 1:200. */
export const scaleText = (scale: number) => `1:${scale.toLocaleString('en-GB')}`;
