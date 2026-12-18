import { memo, useEffect, useId, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Circle, Crosshair, ImagePlus, Plus, Printer, Save, Spline, Trash, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Label } from '@/components/ui/label';
import { cn } from '@/lib/utils';
import { ELEMENT_LABELS } from '@/model/defaults';
import { ofType, outlines } from '@/model/geometry';
import { bounds } from '@/model/vec2';
import { ELEVATION_DIM_OFFSET_MM, elevationTitle, runElevation } from '@/model/elevation';
import {
  DETAIL_SCALES, DETAIL_TEXT_MARGIN_MM, DETAIL_WIDTH_MM, type DetailGrip, type DetailWindow, type DrawnView, SECTION_DEPTH_MM, detailDimensions, detailDragged, detailDrawn, detailTagPlace, detailWindow, faceElevation, insideDetail, faceTargets, panelMarks, panelTitle, sectionAcross,
  sectionAngle, sectionAt, sectionDragged, sectionFacing, sectionOffsetThrough, sectionView,
} from '@/model/views';
import type { Point } from '@/model/types';
import {
  LEGEND_COLUMN_W, LEGEND_HEAD_H, LEGEND_ROW_H, PAPERS, SHEET_GROUPS, SHEET_PRESETS, SHEET_SCALES, type Rect, legendEntries, newSheet, scaleBarLength, scaleText,
  sheetElements, sheetFitScale, sheetView,
} from '@/model/sheet';
import { PAPER_SIZES, type ElementType, type Layout, type Revision, type Sheet, type SheetPanel, type TitleBlock, type ZoneType } from '@/model/types';
import { readPicture } from '@/editor/picture';
import { HEAT_MAP_LABELS, type PanelHeat, panelHeat, resultsFitOn, resultsView } from '@/model/report';
import { parseStudyTime, studyInstant, studySummary, studyTime } from '@/model/results';
import { loggerPositions } from '@/model/mapping';
import type { ComponentLibrary } from '@/model/components';
import type { Units } from '@/model/units';
import { DimensionMarks } from './Dimensions';
import { SheetHeatCells, SheetHeatValues, SheetResultsView } from './SheetResults';
import { LengthField, NumberField, Row, SelectField, TextField } from './Fields';
import { ElementShape, Labels, ORDER, ZONE_CLASS } from './PlanView';
import { useEditor } from './useEditor';

/** Drawing units inside the sheet's drawing area: a quarter of a millimetre, so plan labels sized in pixels come out 2.5 to 3 mm. */
const UNIT = 0.25;

/** A small sample of how each kind of element is drawn, for the legend. Written out so Tailwind finds the classes. */
function Swatch({ type, zoneType, x, y }: { type: ElementType; zoneType?: ZoneType; x: number; y: number }) {
  const w = 7, h = 3.4;
  const box = (cls: string, dash?: string) => <rect x={x} y={y} width={w} height={h} className={cls} strokeWidth={0.25} strokeDasharray={dash} />;
  if (type === 'zone' && zoneType) return box(cn(ZONE_CLASS[zoneType].fill, ZONE_CLASS[zoneType].stroke), '1 0.6');
  switch (type) {
    case 'building': return <g>{box('fill-floor/30 stroke-wall')}<rect x={x} y={y} width={w} height={0.8} className="fill-wall" /></g>;
    case 'wall': return <rect x={x} y={y + 1.2} width={w} height={1} className="fill-wall" />;
    case 'column': case 'column_grid': return <rect x={x + 2.5} y={y + 0.2} width={3} height={3} className="fill-column" />;
    case 'door': return <rect x={x} y={y + 1} width={w} height={1.4} className="fill-door-dock" />;
    case 'area': return box('fill-area/15 stroke-area', '0.6 0.8');
    case 'racking_run': return <g>{box('fill-rack-upright/20 stroke-rack-upright')}<line x1={x} y1={y + h} x2={x + w} y2={y + h} className="stroke-rack-beam" strokeWidth={0.6} /></g>;
    case 'aisle': return box('fill-aisle/10 stroke-aisle/60', '0.8 1');
    case 'mezzanine': return box('fill-mezzanine/20 stroke-mezzanine');
    case 'conveyor': return box('fill-conveyor/30 stroke-conveyor');
    case 'equipment': return box('fill-equipment/40 stroke-equipment');
    case 'road': return <rect x={x} y={y} width={w} height={h} className="fill-road" />;
    case 'gate': return <line x1={x} y1={y + h / 2} x2={x + w} y2={y + h / 2} className="stroke-gate" strokeWidth={0.8} />;
    case 'parking': case 'trailer_bays': return box('fill-parking/40 stroke-marking/80');
    case 'marshalling_lanes': return box('fill-zone-staging/10 stroke-marking/80', '1 0.8');
    case 'kerb': return <line x1={x} y1={y + h / 2} x2={x + w} y2={y + h / 2} className="stroke-kerb" strokeWidth={0.8} />;
    case 'swept_path': return box('fill-swept/15 stroke-swept');
    case 'mapping_study': return <circle cx={x + w / 2} cy={y + h / 2} r={1.2} className="fill-logger" />;
    case 'dimension': return (
      <g className="stroke-dimension" strokeWidth={0.25}>
        <line x1={x} y1={y + h / 2} x2={x + w} y2={y + h / 2} />
        <line x1={x - 0.6} y1={y + h / 2 + 0.6} x2={x + 0.6} y2={y + h / 2 - 0.6} strokeWidth={0.4} />
        <line x1={x + w - 0.6} y1={y + h / 2 + 0.6} x2={x + w + 0.6} y2={y + h / 2 - 0.6} strokeWidth={0.4} />
      </g>
    );
    default: return box('fill-equipment/20 stroke-equipment/50');
  }
}

/** The date written as drawings write it: 5 Dec 2026. */
const longDate = (iso?: string) => {
  if (!iso) return '';
  const d = new Date(`${iso}T12:00:00`);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
};

/**
 * A sheet of the plan as SVG in paper millimetres: the plan at its scale, then the legend, revisions and title block
 * along the bottom. Always drawn on white (light theme tokens), in colour or in greys.
 */
export function SheetSvg({ layout, sheet, units, today, className, print, pictures, onCut, onDetail, drawDetail, selected, onSelect }: {
  layout: Layout; sheet: Sheet; units: Units; today: string; className?: string; print?: boolean;
  /** Pictures of the 3D view for the sheet's 3D panels, by their index. */
  pictures?: (string | null)[];
  /** Given, a drag across the plan draws a section's cut, from where it starts to where it ends, in plan millimetres. */
  onCut?: (from: Point, to: Point) => void;
  /** Given, and with no cut being dragged, a detail's mark on the plan can be dragged: the panel at `i` as dragged. */
  onDetail?: (i: number, panel: SheetPanel) => void;
  /** With onDetail, the detail at this index is drawn again by a drag across the plan, instead of the details being dragged. */
  drawDetail?: number;
  /** The detail picked on the preview, drawn in the selection colour, and what's told when one is picked. */
  selected?: number | null;
  onSelect?: (i: number) => void;
}) {
  const v = sheetView(layout, sheet);
  const L = v.layout;
  const d = L.plan;
  const shown = sheetElements(layout, sheet);
  const sorted = shown.filter((e) => e.type !== 'dimension').sort((a, b) => ORDER[a.type] - ORDER[b.type]);
  const labelled = { ...layout, elements: shown };
  const cam = { cx: v.center[0], cy: v.center[1], z: 1 / v.scale / UNIT, w: d.w / UNIT, h: d.h / UNIT };
  const revs = layout.revisions ?? [];
  const latest = revs[revs.length - 1];
  const legend = legendEntries(layout, sheet);
  const marks = panelMarks(sheet);
  // The heat maps the sheet's study results put on the plan, one a study.
  const heats = (sheet.panels ?? []).slice(0, L.panels.length).map((p) => (p.kind === 'results' ? panelHeat(layout, p) : null))
    .filter((h, i, all): h is PanelHeat => !!h && all.findIndex((x) => x?.study.id === h.study.id) === i);
  // The title block's own part, right of the company's when there is one.
  const own = layout.titleBlock;
  const tb = L.company ? { ...L.titleBlock, x: L.titleBlock.x + L.company.w, w: L.titleBlock.w - L.company.w } : L.titleBlock;
  const bar = scaleBarLength(v.scale, units, Math.min(50, tb.w / 3 - 6));
  const barMm = bar.planMm / v.scale;
  const north = layout.site.northDeg ?? 0;
  const text = (x: number, y: number, s: string, size: number, cls = 'fill-foreground', anchor: 'start' | 'middle' | 'end' = 'start', weight?: number) => (
    <text x={x} y={y} fontSize={size} textAnchor={anchor} className={cn(cls, 'font-sans')} fontWeight={weight}>{s}</text>
  );
  // Title block: a left part of fields and a right part with the north arrow and scale bar.
  const leftW = tb.w - 56;
  const rows = [14, 12, 10, 10];
  const rowY = rows.map((_, i) => tb.y + rows.slice(0, i).reduce((a, b) => a + b, 0));
  const cell = (x: number, y: number, w: number, label: string, value: string, size = 3) => (
    <g>
      {text(x + 1.5, y + 3, label, 1.8, 'fill-muted-foreground')}
      <text x={x + 1.5} y={y + 3 + size + 1.2} fontSize={size} className="fill-foreground font-sans" fontWeight={500}>
        <tspan>{value.length * size * 0.55 > w - 3 ? `${value.slice(0, Math.max(3, Math.floor((w - 3) / (size * 0.55)) - 1))}…` : value}</tspan>
      </text>
    </g>
  );
  const line = (x1: number, y1: number, x2: number, y2: number, w = 0.25) => <line x1={x1} y1={y1} x2={x2} y2={y2} className="stroke-foreground" strokeWidth={w} />;
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox={`0 0 ${L.paper.w} ${L.paper.h}`}
      width={print ? `${L.paper.w}mm` : undefined}
      height={print ? `${L.paper.h}mm` : undefined}
      data-theme="light"
      data-print={sheet.colour ? undefined : 'mono'}
      className={className}
      role="img"
      aria-label={`${sheet.title}, ${PAPERS[sheet.paper].label} sheet at ${scaleText(v.scale)}`}
    >
      <rect x={0} y={0} width={L.paper.w} height={L.paper.h} className="fill-background" />
      {/* The plan, clipped to its area, with the marks for the sections and details beside it. */}
      <svg x={d.x} y={d.y} width={d.w} height={d.h} viewBox={`0 0 ${cam.w} ${cam.h}`} overflow="hidden">
        <PlanContent layout={layout} sorted={sorted} labelled={labelled} cam={cam} units={units} boundary={!(sheet.hiddenTypes ?? []).length} heats={heats} />
        <SheetMarks sheet={sheet} cam={cam} scale={v.scale} views={L.panels.map((a) => a.view)} />
        {onCut && <CutDrag cam={cam} onCut={onCut} />}
        {onDetail && !onCut && drawDetail === undefined && (
          <DetailDrag sheet={sheet} cam={cam} scale={v.scale} views={L.panels.map((a) => a.view)} onDetail={onDetail} selected={selected} onSelect={onSelect} />
        )}
        {onDetail && !onCut && drawDetail !== undefined && sheet.panels?.[drawDetail]?.kind === 'detail' && L.panels[drawDetail] && (
          <DetailDraw panel={sheet.panels[drawDetail]} view={L.panels[drawDetail].view} cam={cam} scale={v.scale} onDraw={(p) => onDetail(drawDetail, p)} />
        )}
      </svg>
      <rect x={L.frame.x} y={L.frame.y} width={L.frame.w} height={L.frame.h} className="fill-none stroke-foreground" strokeWidth={0.5} />
      {line(L.frame.x, L.drawing.y + L.drawing.h, L.frame.x + L.frame.w, L.drawing.y + L.drawing.h, 0.5)}

      {/* Views beside the plan */}
      {(sheet.panels ?? []).slice(0, L.panels.length).map((p, i) => (
        <SheetPanelView key={i} layout={layout} sheet={sheet} panel={p} index={i} heats={heats} mark={marks[i]} area={L.panels[i]} units={units} picture={pictures?.[i] ?? null} />
      ))}

      {/* Legend */}
      {L.legend && (
        <g>
          <rect x={L.legend.x} y={L.legend.y} width={L.legend.w} height={L.legend.h} className="fill-none stroke-foreground" strokeWidth={0.25} />
          {text(L.legend.x + 2, L.legend.y + 4.5, 'Legend', 2.6, 'fill-foreground', 'start', 600)}
          {legend.slice(0, L.legendColumns * L.legendRows).map((e, i) => {
            const col = Math.floor(i / L.legendRows), row = i % L.legendRows;
            const x = L.legend!.x + 2 + col * LEGEND_COLUMN_W, y = L.legend!.y + LEGEND_HEAD_H + row * LEGEND_ROW_H;
            return (
              <g key={e.key}>
                <Swatch type={e.type} zoneType={e.zoneType} x={x} y={y} />
                {text(x + 9, y + 2.9, e.label, 2.2)}
              </g>
            );
          })}
          {legend.length > L.legendColumns * L.legendRows && text(L.legend.x + L.legend.w - 2, L.legend.y + 4.5, `and ${legend.length - L.legendColumns * L.legendRows} more`, 2, 'fill-muted-foreground', 'end')}
        </g>
      )}

      {/* Revisions, latest first */}
      {L.revisions && (
        <g>
          <rect x={L.revisions.x} y={L.revisions.y} width={L.revisions.w} height={L.revisions.h} className="fill-none stroke-foreground" strokeWidth={0.25} />
          {text(L.revisions.x + 2, L.revisions.y + 4.5, 'Revisions', 2.6, 'fill-foreground', 'start', 600)}
          {[['Rev', 2], ['Date', 11], ['By', 31], ['Description', 41]].map(([t, dx]) => <g key={t}>{text(L.revisions!.x + (dx as number), L.revisions!.y + 9, t as string, 1.8, 'fill-muted-foreground')}</g>)}
          {[...revs].reverse().slice(0, 7).map((r, i) => {
            const y = L.revisions!.y + 14 + i * 5.8;
            const desc = r.description.length > 34 ? `${r.description.slice(0, 33)}…` : r.description;
            return (
              <g key={`${r.number}${i}`}>
                {text(L.revisions!.x + 2, y, r.number, 2.4, 'fill-foreground', 'start', 600)}
                {text(L.revisions!.x + 11, y, longDate(r.date), 2.2)}
                {text(L.revisions!.x + 31, y, (r.by ?? '').length > 7 ? `${(r.by ?? '').slice(0, 6)}…` : r.by ?? '', 2.2)}
                {text(L.revisions!.x + 41, y, desc, 2.2)}
              </g>
            );
          })}
        </g>
      )}

      {/* Title block */}
      <g>
        <rect x={tb.x} y={tb.y} width={tb.w} height={tb.h} className="fill-none stroke-foreground" strokeWidth={0.5} />
        {line(tb.x + leftW, tb.y, tb.x + leftW, tb.y + tb.h)}
        {rowY.slice(1).map((y, i) => <g key={i}>{line(tb.x, y, tb.x + leftW, y)}</g>)}
        {line(tb.x, rowY[3] + rows[3], tb.x + leftW, rowY[3] + rows[3])}
        {cell(tb.x, rowY[0], leftW, 'Site', layout.site.name || layout.name, 4.6)}
        {cell(tb.x, rowY[1], leftW, 'Drawing', sheet.title || 'Plan', 3.6)}
        {line(tb.x + leftW * 0.42, rowY[2], tb.x + leftW * 0.42, rowY[3] + rows[3])}
        {line(tb.x + leftW * 0.66, rowY[2], tb.x + leftW * 0.66, rowY[3] + rows[3])}
        {cell(tb.x, rowY[2], leftW * 0.42, 'Drawing number', sheet.drawingNumber ?? '', 2.8)}
        {cell(tb.x + leftW * 0.42, rowY[2], leftW * 0.24, 'Revision', latest?.number ?? '', 2.8)}
        {cell(tb.x + leftW * 0.66, rowY[2], leftW * 0.34, 'Date', longDate(latest?.date ?? today), 2.8)}
        {cell(tb.x, rowY[3], leftW * 0.42, 'Drawn by', sheet.drawnBy ?? latest?.by ?? '', 2.8)}
        {cell(tb.x + leftW * 0.42, rowY[3], leftW * 0.24, 'Scale', `${scaleText(v.scale)}`, 2.8)}
        {cell(tb.x + leftW * 0.66, rowY[3], leftW * 0.34, 'Sheet', `${PAPERS[sheet.paper].label.replace(/ \(.*\)$/, '')} ${sheet.orientation}`, 2.8)}
        {text(tb.x + 1.5, tb.y + tb.h - 3.4, own?.note?.trim() || (units === 'metric' ? 'Dimensions in millimetres. Check dimensions on site.' : 'Dimensions in feet and inches. Check dimensions on site.'), 1.9, 'fill-muted-foreground')}
        {text(tb.x + 1.5, tb.y + tb.h - 1.2, 'Drawn with FinnDraw', 1.7, 'fill-muted-foreground')}
        {L.company && <CompanyBlock tb={own ?? {}} r={L.company} />}
        {/* North arrow */}
        <g transform={`translate(${tb.x + leftW + 28} ${tb.y + 16}) rotate(${-north})`}>
          <circle r={8} className="fill-none stroke-foreground" strokeWidth={0.25} />
          <path d="M0 -8.5 L3 4 L0 2 L-3 4 Z" className="fill-foreground" />
          <text y={-10} fontSize={3} textAnchor="middle" className="fill-foreground font-sans" fontWeight={600}>N</text>
        </g>
        {/* Scale bar */}
        <g transform={`translate(${tb.x + leftW + 28 - barMm / 2} ${tb.y + 38})`}>
          {Array.from({ length: bar.divisions }, (_, i) => (
            <rect key={i} x={(i * barMm) / bar.divisions} y={0} width={barMm / bar.divisions} height={1.6} className={i % 2 ? 'fill-background stroke-foreground' : 'fill-foreground stroke-foreground'} strokeWidth={0.2} />
          ))}
          {text(0, 4.6, '0', 2, 'fill-foreground', 'middle')}
          {text(barMm, 4.6, bar.label, 2, 'fill-foreground', 'middle')}
          {text(barMm / 2, 9, `${scaleText(v.scale)} at ${PAPERS[sheet.paper].label.replace(/ \(.*\)$/, '')}`, 2, 'fill-muted-foreground', 'middle')}
        </g>
      </g>
    </svg>
  );
}

/** Text cut to fit a width on the sheet, at a size in millimetres. */
const fit = (t: string, w: number, size: number) => (t.length * size * 0.55 > w ? `${t.slice(0, Math.max(3, Math.floor(w / (size * 0.55)) - 1))}…` : t);

/** The company's part of the title block: its logo, name, address lines and fields of its own. */
function CompanyBlock({ tb, r }: { tb: TitleBlock; r: Rect }) {
  const logoH = tb.logo ? 16 : 0;
  const lines = (tb.lines ?? []).filter((l) => l.trim()).slice(0, 4);
  const fields = (tb.fields ?? []).slice(0, 4);
  const nameY = r.y + 2 + logoH + (tb.logo ? 4 : 3.5);
  return (
    <g>
      <line x1={r.x + r.w} y1={r.y} x2={r.x + r.w} y2={r.y + r.h} className="stroke-foreground" strokeWidth={0.5} />
      {tb.logo && <image href={tb.logo.dataUrl} x={r.x + 2} y={r.y + 2} width={r.w - 4} height={logoH} preserveAspectRatio="xMinYMid meet" />}
      {tb.company && <text x={r.x + 2} y={nameY} fontSize={3.2} fontWeight={600} className="fill-foreground font-sans">{fit(tb.company, r.w - 4, 3.2)}</text>}
      {lines.map((l, i) => <text key={i} x={r.x + 2} y={nameY + 3.6 + i * 2.8} fontSize={2} className="fill-muted-foreground font-sans">{fit(l, r.w - 4, 2)}</text>)}
      {fields.map((f, i) => {
        const fy = r.y + r.h - (fields.length - i) * 4.2 + 1.2;
        return (
          <g key={i}>
            <line x1={r.x} y1={fy - 3} x2={r.x + r.w} y2={fy - 3} className="stroke-foreground" strokeWidth={0.25} />
            <text x={r.x + 2} y={fy} fontSize={1.8} className="fill-muted-foreground font-sans">{fit(f.label, 22, 1.8)}</text>
            <text x={r.x + 24} y={fy} fontSize={2.4} fontWeight={500} className="fill-foreground font-sans">{fit(f.value, r.w - 26, 2.4)}</text>
          </g>
        );
      })}
    </g>
  );
}

/**
 * The plan's own drawing, under a camera in a quarter of a millimetre a unit: the sheet's plan and its details. In a
 * circular detail (`detail`), only the labels and dimensions whose text sits inside the circle.
 */
function PlanContent({ layout, sorted, labelled, cam, units, boundary, detail, heats }: {
  layout: Layout; sorted: Layout['elements']; labelled: Layout; cam: { cx: number; cy: number; z: number; w: number; h: number }; units: Units; boundary?: boolean;
  detail?: DetailWindow;
  /** Study results' heat maps over their zones, with each position's figure. */
  heats?: PanelHeat[];
}) {
  const dims = ofType(labelled, 'dimension');
  const keep = detail ? (p: Point) => insideDetail(detail, p, DETAIL_TEXT_MARGIN_MM) : undefined;
  return (
    <>
      <g transform={`matrix(${cam.z} 0 0 ${-cam.z} ${cam.w / 2 - cam.cx * cam.z} ${cam.h / 2 + cam.cy * cam.z})`}>
        {boundary && layout.site.boundary && (
          <polygon points={layout.site.boundary.map((q) => q.join(',')).join(' ')} className="fill-none stroke-muted-foreground/50" strokeWidth={1} strokeDasharray="8 6" vectorEffect="non-scaling-stroke" />
        )}
        {sorted.map((el) => <ElementShape key={el.id} layout={layout} el={el} state="normal" />)}
        {heats?.map((h) => <SheetHeatCells key={h.study.id} heat={h} />)}
      </g>
      <Labels layout={labelled} cam={cam} keep={keep} heatStudy={heats?.[0]?.study.id} />
      {heats?.map((h) => <SheetHeatValues key={h.study.id} heat={h} cam={cam} keep={keep} />)}
      <DimensionMarks dims={detail ? detailDimensions(detail, dims) : dims} cam={cam} units={units} size={10} />
    </>
  );
}

/**
 * Each section's cut on the plan, with its letter and arrows the way it looks, and each detail's area with its number,
 * as drawings mark them. In the plan's own units, a quarter of a millimetre on the paper.
 */
function SheetMarks({ sheet, cam, scale, views }: { sheet: Sheet; cam: { cx: number; cy: number; z: number; w: number; h: number }; scale: number; views: Rect[] }) {
  const marks = panelMarks(sheet);
  const at = (p: Point): Point => [cam.w / 2 + (p[0] - cam.cx) * cam.z, cam.h / 2 - (p[1] - cam.cy) * cam.z];
  const mm = 1 / UNIT;
  return (
    <g className="pointer-events-none">
      {(sheet.panels ?? []).slice(0, views.length).map((p, i) => {
        const mark = marks[i] ?? '';
        if (p.kind === 'section' && p.from && p.to) {
          const a = at(p.from), b = at(p.to);
          const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
          if (len < 1) return null;
          const dir: Point = [(b[0] - a[0]) / len, (b[1] - a[1]) / len];
          // On paper y is down, so the left of the line on the plan is (dir.y, -dir.x) here.
          const look: Point = [dir[1], -dir[0]];
          const end = (q: Point, sign: 1 | -1) => {
            const tip: Point = [q[0] + look[0] * 6 * mm, q[1] + look[1] * 6 * mm];
            const back: Point = [q[0] - sign * dir[0] * 6 * mm, q[1] - sign * dir[1] * 6 * mm];
            const label: Point = [q[0] + sign * dir[0] * 4 * mm, q[1] + sign * dir[1] * 4 * mm];
            return (
              <g>
                <line x1={q[0]} y1={q[1]} x2={back[0]} y2={back[1]} className="stroke-foreground" strokeWidth={0.7 * mm} />
                <line x1={q[0]} y1={q[1]} x2={tip[0]} y2={tip[1]} className="stroke-foreground" strokeWidth={0.3 * mm} />
                <path d={`M${tip[0]} ${tip[1]} L${tip[0] - look[0] * 2 * mm + dir[0] * mm} ${tip[1] - look[1] * 2 * mm + dir[1] * mm} L${tip[0] - look[0] * 2 * mm - dir[0] * mm} ${tip[1] - look[1] * 2 * mm - dir[1] * mm} Z`} className="fill-foreground" />
                <text x={label[0]} y={label[1] + 1.2 * mm} fontSize={3.4 * mm} textAnchor="middle" fontWeight={700} className="fill-foreground font-sans">{mark}</text>
              </g>
            );
          };
          return (
            <g key={i}>
              <line x1={a[0]} y1={a[1]} x2={b[0]} y2={b[1]} className="stroke-foreground" strokeWidth={0.25 * mm} strokeDasharray={`${6 * mm} ${1.5 * mm} ${mm} ${1.5 * mm}`} />
              {end(a, -1)}
              {end(b, 1)}
            </g>
          );
        }
        if (p.kind === 'detail' && p.center) {
          const w = detailWindow(p, views[i].w, views[i].h);
          const c = at(w.center);
          if (w.shape === 'circle') return <CircleMark key={i} c={c} r={(w.r! / scale) * mm} mark={mark} sheetNumber={sheet.drawingNumber?.trim()} room={{ x: 0, y: 0, w: cam.w, h: cam.h }} />;
          const rw = (w.w / scale) * mm, rh = (w.h / scale) * mm;
          return (
            <g key={i}>
              <rect x={c[0] - rw / 2} y={c[1] - rh / 2} width={rw} height={rh} className="fill-none stroke-foreground" strokeWidth={0.3 * mm} strokeDasharray={`${2 * mm} ${1 * mm}`} />
              <circle cx={c[0] - rw / 2} cy={c[1] - rh / 2} r={2.6 * mm} className="fill-background stroke-foreground" strokeWidth={0.3 * mm} />
              <text x={c[0] - rw / 2} y={c[1] - rh / 2 + 1.1 * mm} fontSize={3 * mm} textAnchor="middle" fontWeight={700} className="fill-foreground font-sans">{mark}</text>
            </g>
          );
        }
        return null;
      })}
    </g>
  );
}

/**
 * A circular detail's mark on the plan, in the plan's own units (a quarter of a millimetre on the paper): a dashed
 * circle round the area it enlarges, and a leader out from it at 45 degrees to a tag with the detail's number. When the
 * sheet has a drawing number the tag is split across, the number above and the sheet below, as drawings do it.
 */
function CircleMark({ c, r, mark, sheetNumber, room }: { c: Point; r: number; mark: string; sheetNumber?: string; room: Rect }) {
  const mm = 1 / UNIT;
  const split = !!sheetNumber;
  const tag = (split ? 3.6 : 2.6) * mm;
  const { from, at } = detailTagPlace(c, r, tag, 3 * mm, room);
  const lead = Math.hypot(at[0] - from[0], at[1] - from[1]) || 1;
  const to: Point = [at[0] - ((at[0] - from[0]) / lead) * tag, at[1] - ((at[1] - from[1]) / lead) * tag];
  // The sheet's number, smaller as it gets longer, to fit across the lower half of the tag.
  const sheetSize = Math.min(1.8 * mm, (1.5 * tag) / Math.max(1, (sheetNumber ?? '').length * 0.6));
  return (
    <g>
      <circle cx={c[0]} cy={c[1]} r={r} className="fill-none stroke-foreground" strokeWidth={0.3 * mm} strokeDasharray={`${2 * mm} ${1 * mm}`} />
      <line x1={from[0]} y1={from[1]} x2={to[0]} y2={to[1]} className="stroke-foreground" strokeWidth={0.25 * mm} />
      <circle cx={at[0]} cy={at[1]} r={tag} className="fill-background stroke-foreground" strokeWidth={0.3 * mm} />
      {split ? (
        <>
          <line x1={at[0] - tag} y1={at[1]} x2={at[0] + tag} y2={at[1]} className="stroke-foreground" strokeWidth={0.25 * mm} />
          <text x={at[0]} y={at[1] - 0.7 * mm} fontSize={2.6 * mm} textAnchor="middle" fontWeight={700} className="fill-foreground font-sans">{mark}</text>
          <text x={at[0]} y={at[1] + 0.6 * mm + sheetSize * 0.75} fontSize={sheetSize} textAnchor="middle" className="fill-foreground font-sans">{sheetNumber}</text>
        </>
      ) : (
        <text x={at[0]} y={at[1] + 1.1 * mm} fontSize={3 * mm} textAnchor="middle" fontWeight={700} className="fill-foreground font-sans">{mark}</text>
      )}
    </g>
  );
}

/**
 * Dragging a section's cut across the sheet's plan: a dashed line from where the drag starts, with an arrow to the
 * side the section will look (its left), and the cut handed on in plan millimetres when the drag ends. Only the
 * preview changes during the drag; the section is worked out once, at the end. Escape (in the dialog) stops it.
 */
function CutDrag({ cam, onCut }: { cam: { cx: number; cy: number; z: number; w: number; h: number }; onCut: (from: Point, to: Point) => void }) {
  const [drag, setDrag] = useState<{ a: Point; b: Point } | null>(null);
  const mm = 1 / UNIT;
  /** A pointer's place in the plan's drawing units, through the drawing's own transform. */
  const local = (e: React.PointerEvent<SVGRectElement>): Point | null => {
    const m = e.currentTarget.getScreenCTM();
    if (!m) return null;
    const q = new DOMPoint(e.clientX, e.clientY).matrixTransform(m.inverse());
    return [q.x, q.y];
  };
  const toPlan = (p: Point): Point => [Math.round(cam.cx + (p[0] - cam.w / 2) / cam.z), Math.round(cam.cy - (p[1] - cam.h / 2) / cam.z)];
  const len = drag ? Math.hypot(drag.b[0] - drag.a[0], drag.b[1] - drag.a[1]) : 0;
  const look: Point | null = drag && len > 0 ? [(drag.b[1] - drag.a[1]) / len, -(drag.b[0] - drag.a[0]) / len] : null;
  const mid: Point | null = drag ? [(drag.a[0] + drag.b[0]) / 2, (drag.a[1] + drag.b[1]) / 2] : null;
  return (
    <g>
      <rect
        x={0} y={0} width={cam.w} height={cam.h}
        className="cursor-crosshair fill-transparent touch-none"
        aria-label="Drag across the plan to place the section's cut"
        onPointerDown={(e) => {
          const p = local(e);
          if (!p || e.button !== 0) return;
          e.currentTarget.setPointerCapture(e.pointerId);
          setDrag({ a: p, b: p });
        }}
        onPointerMove={(e) => {
          const p = local(e);
          if (drag && p) setDrag({ ...drag, b: p });
        }}
        onPointerUp={(e) => {
          const p = local(e);
          // Under 2 mm on the paper is a click, not a cut.
          if (drag && p && Math.hypot(p[0] - drag.a[0], p[1] - drag.a[1]) >= 2 * mm) onCut(toPlan(drag.a), toPlan(p));
          setDrag(null);
        }}
        onPointerCancel={() => setDrag(null)}
      />
      {drag && look && mid && (
        <g className="pointer-events-none">
          <line x1={drag.a[0]} y1={drag.a[1]} x2={drag.b[0]} y2={drag.b[1]} className="stroke-select" strokeWidth={0.4 * mm} strokeDasharray={`${3 * mm} ${1.5 * mm}`} />
          <line x1={mid[0]} y1={mid[1]} x2={mid[0] + look[0] * 6 * mm} y2={mid[1] + look[1] * 6 * mm} className="stroke-select" strokeWidth={0.4 * mm} />
          <circle cx={mid[0] + look[0] * 6 * mm} cy={mid[1] + look[1] * 6 * mm} r={0.9 * mm} className="fill-select" />
        </g>
      )}
    </g>
  );
}

/** What a drag on a detail's mark holds, and the cursor that shows it. */
type Grip = { grip: DetailGrip; cursor: string };

/**
 * Dragging a detail's mark on the sheet's plan: inside it moves the detail, and a circle's edge or a rectangle's edge or
 * corner resizes it about its centre, taking the standard scale nearest the size dragged (detailDragged). The marks themselves stay as they are during the drag, with
 * the detail as it will be drawn over them in the selection colour and, for a resize, its scale beside it; the panel
 * changes once, when the drag ends, so it's one undo step. Escape during a drag stops it and changes nothing.
 */
function DetailDrag({ sheet, cam, scale, views, onDetail, selected, onSelect }: {
  sheet: Sheet; cam: { cx: number; cy: number; z: number; w: number; h: number }; scale: number; views: Rect[];
  onDetail: (i: number, panel: SheetPanel) => void;
  selected?: number | null;
  onSelect?: (i: number) => void;
}) {
  const [drag, setDrag] = useState<{ i: number; grip: Grip; a: Point; b: Point } | null>(null);
  /** The grip under the pointer, for the cursor. */
  const [hover, setHover] = useState<{ i: number; grip: Grip } | null>(null);
  const mm = 1 / UNIT;
  const at = (p: Point): Point => [cam.w / 2 + (p[0] - cam.cx) * cam.z, cam.h / 2 - (p[1] - cam.cy) * cam.z];
  const toPlan = (p: Point): Point => [cam.cx + (p[0] - cam.w / 2) / cam.z, cam.cy - (p[1] - cam.h / 2) / cam.z];
  /** A pointer's place in the plan's drawing units, through the drawing's own transform. */
  const local = (e: React.PointerEvent<SVGElement>): Point | null => {
    const m = (e.currentTarget as SVGGraphicsElement).getScreenCTM();
    if (!m) return null;
    const q = new DOMPoint(e.clientX, e.clientY).matrixTransform(m.inverse());
    return [q.x, q.y];
  };
  /** Screen pixels to a unit of the drawing, as the preview is shown. */
  const pxPerUnit = (e: React.PointerEvent<SVGElement>) => Math.abs((e.currentTarget as SVGGraphicsElement).getScreenCTM()?.a ?? 1);
  /**
   * Which grip of a circle a pointer is on: its edge within EDGE_PX on the screen either side, or anywhere inside to move
   * it. A circle under three times that across on the screen keeps all its inside for moving, so a small one can still
   * be picked up, and grows from just outside its edge.
   */
  const EDGE_PX = 7;
  /** Whether a point `d` from the middle is on an edge `half` from it: outside, or inside within EDGE_PX when it's big enough. */
  const onEdge = (d: number, half: number, px: number) => d > half || (half * px >= 3 * EDGE_PX && (half - d) * px <= EDGE_PX);
  const circleGrip = (c: Point, r: number, p: Point, px: number): Grip => ({ grip: onEdge(Math.hypot(p[0] - c[0], p[1] - c[1]), r, px) ? 'edge' : 'move', cursor: 'cursor-nwse-resize' });
  /**
   * Which grip of a rectangle a pointer is on, as for a circle along each side: within EDGE_PX of two sides is a corner,
   * of one a side (left or right) or an end (top or bottom), and anywhere else inside moves it. The cursor shows which.
   */
  const rectGrip = (c: Point, rw: number, rh: number, p: Point, px: number): Grip => {
    const dx = p[0] - c[0], dy = p[1] - c[1];
    const x = onEdge(Math.abs(dx), rw / 2, px), y = onEdge(Math.abs(dy), rh / 2, px);
    if (x && y) return { grip: 'corner', cursor: Math.sign(dx) === Math.sign(dy) ? 'cursor-nwse-resize' : 'cursor-nesw-resize' };
    if (x) return { grip: 'side', cursor: 'cursor-ew-resize' };
    if (y) return { grip: 'end', cursor: 'cursor-ns-resize' };
    return { grip: 'move', cursor: 'cursor-move' };
  };
  useEffect(() => {
    if (!drag) return;
    // Ahead of the dialog, which would close on Escape.
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.stopPropagation();
      e.preventDefault();
      setDrag(null);
    };
    window.addEventListener('keydown', key, true);
    return () => window.removeEventListener('keydown', key, true);
  }, [drag]);
  const panels = (sheet.panels ?? []).slice(0, views.length);
  const dragged = (d: NonNullable<typeof drag>) => detailDragged(panels[d.i], views[d.i].w, views[d.i].h, d.grip.grip, toPlan(d.a), toPlan(d.b));
  // Under 1 mm on the paper is a click, not a drag.
  const moved = (d: NonNullable<typeof drag>) => Math.hypot(d.b[0] - d.a[0], d.b[1] - d.a[1]) >= mm;
  const handlers = (i: number, gripAt: (p: Point, px: number) => Grip) => ({
    onPointerDown: (e: React.PointerEvent<SVGElement>) => {
      const p = local(e);
      if (!p || e.button !== 0 || drag) return;
      e.stopPropagation();
      e.currentTarget.setPointerCapture(e.pointerId);
      onSelect?.(i);
      setDrag({ i, grip: gripAt(p, pxPerUnit(e)), a: p, b: p });
    },
    onPointerMove: (e: React.PointerEvent<SVGElement>) => {
      const p = local(e);
      if (!p) return;
      if (drag) {
        if (drag.i === i) setDrag({ ...drag, b: p });
        return;
      }
      const grip = gripAt(p, pxPerUnit(e));
      if (hover?.i !== i || hover.grip.grip !== grip.grip || hover.grip.cursor !== grip.cursor) setHover({ i, grip });
    },
    onPointerLeave: () => setHover(null),
    onPointerUp: (e: React.PointerEvent<SVGElement>) => {
      const p = local(e);
      if (drag && drag.i === i && p) {
        const d = { ...drag, b: p };
        if (moved(d)) onDetail(i, dragged(d));
      }
      setDrag(null);
    },
    onPointerCancel: () => setDrag(null),
  });
  /** The cursor over a detail's mark: the grip held, or the one under the pointer. */
  const cursor = (i: number) => {
    const g = drag?.i === i ? drag.grip : hover?.i === i ? hover.grip : null;
    return !g || g.grip === 'move' ? 'cursor-move' : g.cursor;
  };
  const preview = drag && moved(drag) ? detailWindow(dragged(drag), views[drag.i].w, views[drag.i].h) : null;
  const picked = selected != null && panels[selected]?.kind === 'detail' && panels[selected].center
    ? detailWindow(panels[selected], views[selected].w, views[selected].h) : null;
  return (
    <g>
      {/* The detail picked, outlined in the selection colour over its mark. */}
      {picked && (() => {
        const c = at(picked.center);
        if (picked.shape === 'circle') return <circle cx={c[0]} cy={c[1]} r={(picked.r! / scale) * mm} className="pointer-events-none fill-none stroke-select" strokeWidth={0.5 * mm} />;
        const rw = (picked.w / scale) * mm, rh = (picked.h / scale) * mm;
        return <rect x={c[0] - rw / 2} y={c[1] - rh / 2} width={rw} height={rh} className="pointer-events-none fill-none stroke-select" strokeWidth={0.5 * mm} />;
      })()}
      {panels.map((p, i) => {
        if (p.kind !== 'detail' || !p.center) return null;
        const w = detailWindow(p, views[i].w, views[i].h);
        const c = at(w.center);
        const name = `detail ${panelMarks(sheet)[i] ?? i + 1}`;
        if (w.shape === 'circle') {
          const r = (w.r! / scale) * mm;
          return (
            // The circle and a band round its edge, EDGE_PX either side on the screen whatever the sheet's size.
            <circle
              key={i} cx={c[0]} cy={c[1]} r={r} strokeWidth={2 * EDGE_PX} vectorEffect="non-scaling-stroke" pointerEvents="all"
              className={cn('fill-transparent stroke-transparent touch-none', cursor(i))}
              aria-label={`Drag to move ${name}, or drag its edge to resize it`} {...handlers(i, (q, px) => circleGrip(c, r, q, px))}
            />
          );
        }
        const rw = (w.w / scale) * mm, rh = (w.h / scale) * mm;
        return (
          // The rectangle and a band round its edges, as for a circle.
          <rect
            key={i} x={c[0] - rw / 2} y={c[1] - rh / 2} width={rw} height={rh} strokeWidth={2 * EDGE_PX} vectorEffect="non-scaling-stroke" pointerEvents="all"
            className={cn('fill-transparent stroke-transparent touch-none', cursor(i))}
            aria-label={`Drag to move ${name}, or drag an edge or corner to resize it`} {...handlers(i, (q, px) => rectGrip(c, rw, rh, q, px))}
          />
        );
      })}
      {drag && preview && (() => {
        const c = at(preview.center);
        if (preview.shape === 'circle') {
          const r = (preview.r! / scale) * mm;
          return (
            <g className="pointer-events-none">
              <circle cx={c[0]} cy={c[1]} r={r} className="fill-select/10 stroke-select" strokeWidth={0.4 * mm} strokeDasharray={`${2 * mm} ${1 * mm}`} />
              {drag.grip.grip !== 'move' && (
                <text x={c[0]} y={c[1] - r - 1.5 * mm} fontSize={3 * mm} textAnchor="middle" fontWeight={600} className="fill-select font-sans">{scaleText(preview.scale)}</text>
              )}
            </g>
          );
        }
        const rw = (preview.w / scale) * mm, rh = (preview.h / scale) * mm;
        return (
          <g className="pointer-events-none">
            <rect x={c[0] - rw / 2} y={c[1] - rh / 2} width={rw} height={rh} className="fill-select/10 stroke-select" strokeWidth={0.4 * mm} strokeDasharray={`${2 * mm} ${1 * mm}`} />
            {drag.grip.grip !== 'move' && (
              <text x={c[0]} y={c[1] - rh / 2 - 1.5 * mm} fontSize={3 * mm} textAnchor="middle" fontWeight={600} className="fill-select font-sans">{scaleText(preview.scale)}</text>
            )}
          </g>
        );
      })()}
    </g>
  );
}

/**
 * Drawing a detail on the sheet's plan: a circle from its centre out, or a rectangle corner to corner, taking the
 * standard scale nearest the size drawn (detailDrawn). The detail as it will be is drawn in the selection colour, with
 * its scale, during the drag, and handed on once when it ends. A click only moves its centre there. Escape (in the
 * dialog) stops it and leaves the detail as it was.
 */
function DetailDraw({ panel, view, cam, scale, onDraw }: {
  panel: SheetPanel; view: Rect; cam: { cx: number; cy: number; z: number; w: number; h: number }; scale: number;
  onDraw: (panel: SheetPanel) => void;
}) {
  const [drag, setDrag] = useState<{ a: Point; b: Point } | null>(null);
  const mm = 1 / UNIT;
  const local = (e: React.PointerEvent<SVGRectElement>): Point | null => {
    const m = e.currentTarget.getScreenCTM();
    if (!m) return null;
    const q = new DOMPoint(e.clientX, e.clientY).matrixTransform(m.inverse());
    return [q.x, q.y];
  };
  const at = (p: Point): Point => [cam.w / 2 + (p[0] - cam.cx) * cam.z, cam.h / 2 - (p[1] - cam.cy) * cam.z];
  const toPlan = (p: Point): Point => [cam.cx + (p[0] - cam.w / 2) / cam.z, cam.cy - (p[1] - cam.h / 2) / cam.z];
  // Under 1 mm on the paper is a click: the plan millimetres a millimetre of paper covers.
  const drawn = (d: { a: Point; b: Point }) => detailDrawn(panel, view.w, view.h, toPlan(d.a), toPlan(d.b), scale);
  const preview = drag ? detailWindow(drawn(drag), view.w, view.h) : null;
  const circle = panel.shape === 'circle';
  return (
    <g>
      <rect
        x={0} y={0} width={cam.w} height={cam.h}
        className="cursor-crosshair fill-transparent touch-none"
        aria-label={circle ? 'Drag from the middle of the detail out to its edge to draw its circle' : 'Drag from corner to corner to draw the detail'}
        onPointerDown={(e) => {
          const p = local(e);
          if (!p || e.button !== 0) return;
          e.currentTarget.setPointerCapture(e.pointerId);
          setDrag({ a: p, b: p });
        }}
        onPointerMove={(e) => {
          const p = local(e);
          if (drag && p) setDrag({ ...drag, b: p });
        }}
        onPointerUp={(e) => {
          const p = local(e);
          if (drag && p) onDraw(drawn({ ...drag, b: p }));
          setDrag(null);
        }}
        onPointerCancel={() => setDrag(null)}
      />
      {drag && preview && (() => {
        const c = at(preview.center);
        const top = c[1] - (preview.shape === 'circle' ? preview.r! : preview.h / 2) / scale * mm;
        return (
          <g className="pointer-events-none">
            {preview.shape === 'circle'
              ? <circle cx={c[0]} cy={c[1]} r={(preview.r! / scale) * mm} className="fill-select/10 stroke-select" strokeWidth={0.4 * mm} strokeDasharray={`${2 * mm} ${1 * mm}`} />
              : <rect x={c[0] - (preview.w / scale / 2) * mm} y={top} width={(preview.w / scale) * mm} height={(preview.h / scale) * mm} className="fill-select/10 stroke-select" strokeWidth={0.4 * mm} strokeDasharray={`${2 * mm} ${1 * mm}`} />}
            {circle && <line x1={drag.a[0]} y1={drag.a[1]} x2={drag.b[0]} y2={drag.b[1]} className="stroke-select" strokeWidth={0.3 * mm} />}
            <text x={c[0]} y={top - 1.5 * mm} fontSize={3 * mm} textAnchor="middle" fontWeight={600} className="fill-select font-sans">{scaleText(preview.scale)}</text>
          </g>
        );
      })()}
    </g>
  );
}

/** Colours for the parts of an elevation, section or face. Written out so Tailwind finds the classes. */
const VIEW_CLASS: Record<string, string> = {
  base: 'fill-rack-beam/60 stroke-rack-beam', upright: 'fill-rack-upright stroke-rack-upright', beam: 'fill-rack-beam stroke-rack-beam',
  deck: 'fill-rack-deck stroke-rack-deck', rail: 'fill-rack-beam stroke-rack-beam', arm: 'fill-rack-beam stroke-rack-beam',
  pallet: 'fill-pallet stroke-pallet', load: 'fill-load/70 stroke-foreground/40',
  floor: 'fill-floor stroke-wall', wall: 'fill-wall/40 stroke-wall', column: 'fill-column stroke-column',
  rack_upright: 'fill-rack-upright stroke-rack-upright', rack_beam: 'fill-rack-beam stroke-rack-beam', rack_deck: 'fill-rack-deck stroke-rack-deck',
  door_dock: 'fill-door-dock/60 stroke-door-dock', door_roller: 'fill-door-roller/50 stroke-door-roller', door_personnel: 'fill-door-personnel/50 stroke-door-personnel',
  door_curtain: 'fill-door-roller/30 stroke-door-roller', leveller: 'fill-leveller stroke-leveller', shelter: 'fill-column/50 stroke-column',
  mezzanine: 'fill-mezzanine/60 stroke-mezzanine', handrail: 'fill-rack-beam stroke-rack-beam', conveyor: 'fill-conveyor/60 stroke-conveyor',
  equipment: 'fill-equipment/50 stroke-equipment', kerb: 'fill-kerb stroke-kerb', opening: 'fill-background stroke-foreground',
  restraint: 'fill-foreground/70 stroke-foreground', bumper: 'fill-foreground/80 stroke-foreground',
};

/**
 * Sections and faces worked out before, by what they show: a sheet draws again on every change to it (its paper,
 * its title), and a section of a big site projects about 100,000 solids. Kept while the elements are the same,
 * which their text says (pictures and CAD drawings left out, as a sheet never draws them).
 */
const viewCache = new Map<string, { elements: string; view: DrawnView | null }>();
function cachedView(layout: Layout, key: string, make: () => DrawnView | null): DrawnView | null {
  const elements = JSON.stringify(layout.elements.filter((e) => e.type !== 'underlay' && e.type !== 'cad_underlay'));
  const had = viewCache.get(key);
  if (had && had.elements === elements) return had.view;
  const view = make();
  viewCache.set(key, { elements, view });
  // A few views at a time: the sheets open in the dialog.
  while (viewCache.size > 12) viewCache.delete(viewCache.keys().next().value!);
  return view;
}

/**
 * An elevation, section or face drawn at a standard scale that fits its view, with the ground line and its
 * dimensions. Parts seen beyond a section's cut are drawn fainter and thinner than what it cuts through. Drawn again
 * only when the view or its area changes.
 */
const ViewDrawing = memo(ViewDrawingOf, (a, b) => a.view === b.view && a.units === b.units && a.vr.x === b.vr.x && a.vr.y === b.vr.y && a.vr.w === b.vr.w && a.vr.h === b.vr.h);

function ViewDrawingOf({ view, vr, units }: { view: DrawnView; vr: Rect; units: Units }) {
  const e = view.extent;
  // Room round it for the dimensions: two lines below and one at each side.
  const pad = ELEVATION_DIM_OFFSET_MM * 2.6;
  const scale = sheetFitScale({ min: [e.x0 - pad, e.z0 - pad * 1.1], max: [e.x1 + pad, e.z1 + pad * 0.3] }, vr, 1.02);
  const cam = { cx: (e.x0 + e.x1) / 2, cy: (e.z0 + e.z1 - pad * 0.8) / 2, z: 1 / scale / UNIT, w: vr.w / UNIT, h: vr.h / UNIT };
  return (
    <svg x={vr.x} y={vr.y} width={vr.w} height={vr.h} viewBox={`0 0 ${cam.w} ${cam.h}`} overflow="hidden">
      <g transform={`matrix(${cam.z} 0 0 ${-cam.z} ${cam.w / 2 - cam.cx * cam.z} ${cam.h / 2 + cam.cy * cam.z})`}>
        <line x1={e.x0 - pad / 2} y1={0} x2={e.x1 + pad / 2} y2={0} className="stroke-foreground" strokeWidth={1.5} vectorEffect="non-scaling-stroke" />
        {view.parts.map((p, i) => (
          <rect key={i} x={p.x} y={p.z} width={p.w} height={p.h} className={VIEW_CLASS[p.kind] ?? 'fill-equipment/30 stroke-equipment'}
            strokeWidth={p.cut ? 1.4 : p.cut === false ? 0.3 : 0.5} opacity={p.cut === false ? 0.55 : undefined} vectorEffect="non-scaling-stroke" />
        ))}
      </g>
      {(view.levels ?? []).map((lv, i) => {
        // A hidden line, dashed, with its name above its right end, clear of the heights up the left. In paper units: a quarter of a millimetre each.
        const x0 = cam.w / 2 + (lv.x0 - cam.cx) * cam.z, x1 = cam.w / 2 + (lv.x1 - cam.cx) * cam.z;
        const y = cam.h / 2 - (lv.z - cam.cy) * cam.z;
        return (
          <g key={`level${i}`}>
            <line x1={x0} y1={y} x2={x1} y2={y} className="stroke-foreground" strokeWidth={1} strokeDasharray="12 6" />
            <text x={x1 - 6} y={y - 4} fontSize={9} textAnchor="end" className="fill-foreground font-sans">{lv.label}</text>
          </g>
        );
      })}
      <DimensionMarks dims={view.dimensions} cam={cam} units={units} size={9} />
    </svg>
  );
}

/** The scale a drawn view comes out at in its area, as ViewDrawing works it out. */
function viewScale(view: DrawnView, vr: Rect) {
  const e = view.extent, pad = ELEVATION_DIM_OFFSET_MM * 2.6;
  return sheetFitScale({ min: [e.x0 - pad, e.z0 - pad * 1.1], max: [e.x1 + pad, e.z1 + pad * 0.3] }, vr, 1.02);
}

/**
 * A view beside the plan, with its title under it: a run's elevation, a section, a building face or wall, or a detail
 * at a standard scale, or a picture of the 3D view.
 */
function SheetPanelView({ layout, sheet, panel, index, heats, mark, area, units, picture }: {
  layout: Layout; sheet: Sheet; panel: SheetPanel; index: number; heats: PanelHeat[]; mark: string | null; area: { rect: Rect; view: Rect }; units: Units; picture: string | null;
}) {
  const { rect: r, view: vr } = area;
  const clipId = `detail${useId().replace(/[^a-zA-Z0-9]/g, '')}`;
  const title = (t: string, sub: string) => (
    <g>
      <text x={r.x + 3} y={r.y + r.h - 2.6} fontSize={2.8} fontWeight={600} className="fill-foreground font-sans">{fit(t, r.w * 0.65, 2.8)}</text>
      <text x={r.x + r.w - 3} y={r.y + r.h - 2.6} fontSize={2.2} textAnchor="end" className="fill-muted-foreground font-sans">{sub}</text>
    </g>
  );
  const frame = <rect x={r.x} y={r.y} width={r.w} height={r.h} className="fill-none stroke-foreground" strokeWidth={0.25} />;
  const empty = (say: string, t: string) => (
    <g>
      {frame}
      <text x={vr.x + vr.w / 2} y={vr.y + vr.h / 2} fontSize={2.4} textAnchor="middle" className="fill-muted-foreground font-sans">{say}</text>
      {title(t, '')}
    </g>
  );
  const name = panelTitle(layout, panel, mark);
  switch (panel.kind) {
    case '3d':
      return (
        <g>
          {frame}
          {picture
            ? <image href={picture} x={vr.x} y={vr.y} width={vr.w} height={vr.h} preserveAspectRatio="xMidYMid meet" />
            : <text x={vr.x + vr.w / 2} y={vr.y + vr.h / 2} fontSize={2.4} textAnchor="middle" className="fill-muted-foreground font-sans">The 3D view is drawn here when the sheet is shown</text>}
          {title(name, 'Not to scale')}
        </g>
      );
    case 'elevation': {
      const run = ofType(layout, 'racking_run').find((x) => x.id === panel.runId);
      if (!run) return empty('Choose a racking run for this elevation', panel.title || 'Elevation');
      const face = panel.face ?? 'front';
      const e = runElevation(run, face);
      const view: DrawnView = { extent: { x0: 0, x1: e.widthMm, z0: 0, z1: e.heightMm }, parts: e.parts, dimensions: e.dimensions };
      return <g>{frame}<ViewDrawing view={view} vr={vr} units={units} />{title(panel.title || elevationTitle(run, face), scaleText(viewScale(view, vr)))}</g>;
    }
    case 'section': {
      if (!panel.from || !panel.to) return empty('Choose where the section cuts', name);
      const view = cachedView(layout, `section|${panel.from}|${panel.to}|${panel.depthMm ?? ''}`, () => sectionView(layout, panel.from!, panel.to!, { depthMm: panel.depthMm }))!;
      if (!view.parts.length) return empty('The section cuts through nothing', name);
      return <g>{frame}<ViewDrawing view={view} vr={vr} units={units} />{title(name, scaleText(viewScale(view, vr)))}</g>;
    }
    case 'face': {
      const view = cachedView(layout, `face|${panel.buildingId}|${panel.edge}|${panel.wallId}|${panel.face ?? ''}`, () => faceElevation(layout, panel));
      if (!view) return empty('Choose a building face or a wall', name);
      return <g>{frame}<ViewDrawing view={view} vr={vr} units={units} />{title(name, scaleText(viewScale(view, vr)))}</g>;
    }
    case 'detail': {
      if (!panel.center) return empty('Choose where the detail is', name);
      const w = detailWindow(panel, vr.w, vr.h);
      const shown = sheetElements(layout, sheet);
      const sorted = shown.filter((e) => e.type !== 'dimension').sort((a, b) => ORDER[a.type] - ORDER[b.type]);
      const cam = { cx: w.center[0], cy: w.center[1], z: 1 / w.scale / UNIT, w: vr.w / UNIT, h: vr.h / UNIT };
      if (w.shape === 'circle') {
        // The circle fills the view's height or width, whichever is less, with the plan cut at its edge and the title
        // centred under it.
        const rad = Math.min(vr.w, vr.h) / 2;
        const cx = vr.x + vr.w / 2, cy = vr.y + vr.h / 2;
        return (
          <g>
            {frame}
            <svg x={vr.x} y={vr.y} width={vr.w} height={vr.h} viewBox={`0 0 ${cam.w} ${cam.h}`} overflow="hidden">
              <defs><clipPath id={clipId}><circle cx={cam.w / 2} cy={cam.h / 2} r={rad / UNIT} /></clipPath></defs>
              <g clipPath={`url(#${clipId})`}>
                <PlanContent layout={layout} sorted={sorted} labelled={{ ...layout, elements: shown }} cam={cam} units={units} detail={w} heats={heats} />
              </g>
            </svg>
            <circle cx={cx} cy={cy} r={rad} className="fill-none stroke-foreground" strokeWidth={0.5} />
            <text x={cx} y={r.y + r.h - 2.6} fontSize={2.8} textAnchor="middle" className="fill-foreground font-sans">
              <tspan fontWeight={600}>{fit(name, r.w * 0.6, 2.8)}</tspan>
              <tspan dx={2.5} fontSize={2.2} className="fill-muted-foreground">{scaleText(w.scale)}</tspan>
            </text>
          </g>
        );
      }
      return (
        <g>
          {frame}
          <svg x={vr.x} y={vr.y} width={vr.w} height={vr.h} viewBox={`0 0 ${cam.w} ${cam.h}`} overflow="hidden">
            <PlanContent layout={layout} sorted={sorted} labelled={{ ...layout, elements: shown }} cam={cam} units={units} heats={heats} />
          </svg>
          {title(name, scaleText(w.scale))}
        </g>
      );
    }
    case 'results': {
      const rv = resultsView(layout, sheet, index, units, vr);
      if (!rv) return empty('Choose a mapping study', name);
      if (!rv.study.results) return empty('The study has no readings yet: import them on the study', name);
      const fitsOn = rv.layout.shown < rv.layout.total ? resultsFitOn(layout, sheet, index, units) : undefined;
      return <g>{frame}<SheetResultsView rv={rv} layout={layout} fitsOn={fitsOn} />{title(name, `°C, times in ${rv.study.results.timeZone ?? 'as written'}`)}</g>;
    }
    default:
      return empty('This view needs a newer FinnDraw', panel.title || 'View');
  }
}

/**
 * A picture of the 3D view for each of a sheet's 3D panels, drawn in the sheet's light colours, at about 150 dots an
 * inch. three.js loads only when a sheet has a 3D view, as it does for the 3D view itself.
 */
function usePanelPictures(layout: Layout, sheet: Sheet | null, library: ComponentLibrary, units: Units): (string | null)[] {
  const panels = sheet?.panels ?? [];
  const want = panels.some((p) => p.kind === '3d');
  const view = sheet && want ? sheetView(layout, sheet).layout : null;
  const key = view ? JSON.stringify([panels, view.panels.map((a) => [a.view.w, a.view.h]), sheet?.colour]) : '';
  const [pictures, setPictures] = useState<(string | null)[]>([]);
  useEffect(() => {
    if (!view || !sheet) {
      setPictures([]);
      return;
    }
    let live = true;
    void import('@/editor/scene3d').then(({ snapshot3d }) => {
      if (!live) return;
      const host = document.createElement('div');
      host.setAttribute('data-theme', 'light');
      if (!sheet.colour) host.setAttribute('data-print', 'mono');
      host.hidden = true;
      document.body.appendChild(host);
      try {
        // Pictures and drawings to trace over aren't printed, here as on the plan.
        const shown = { ...layout, elements: layout.elements.filter((e) => e.type !== 'underlay' && e.type !== 'cad_underlay') };
        setPictures(panels.map((p, i) => {
          const a = view.panels[i];
          if (p.kind !== '3d' || !a) return null;
          const px = 6;
          return snapshot3d(shown, { library, units, widthPx: Math.round(a.view.w * px), heightPx: Math.round(a.view.h * px), yawDeg: p.yawDeg, pitchDeg: p.pitchDeg, tokensFrom: host });
        }));
      } finally {
        host.remove();
      }
    });
    return () => { live = false; };
    // The layout's elements, the panels and their sizes are what the pictures show.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [layout.elements, key, library, units]);
  return pictures;
}

const today = () => new Date().toISOString().slice(0, 10);

/** The revision after the last: B after A, P02 after P01. */
export function nextRevision(revs: Revision[]): string {
  const last = revs[revs.length - 1]?.number;
  if (!last) return 'A';
  const m = last.match(/^(.*?)(\d+)$/);
  if (m) return `${m[1]}${String(Number(m[2]) + 1).padStart(m[2].length, '0')}`;
  if (/^[A-Y]$/i.test(last)) return String.fromCharCode(last.charCodeAt(0) + 1);
  return '';
}

/**
 * Printing a sheet: a preview at the size of the window with the sheet's settings beside it, and the sheet itself at
 * its true size for the printer (the browser's print to PDF makes the PDF). The sheet's settings are kept in the
 * layout, so the same sheet prints again; the viewer keeps them only while it's open.
 */
export function PrintDialog() {
  const ed = useEditor();
  const open = ed.drawings === 'print';
  const saved = ed.layout.sheets ?? [];
  const [sheetId, setSheetId] = useState<string | null>(null);
  const [draft, setDraft] = useState<Sheet | null>(null);
  const [printing, setPrinting] = useState(false);
  /** The section panel whose cut a drag across the preview's plan places, if any. */
  const [cutting, setCutting] = useState<number | null>(null);
  /** The detail panel a drag across the preview's plan draws, if any. */
  const [drawing, setDrawing] = useState<number | null>(null);
  /** The detail picked on the preview, whose view is shown picked in the list. */
  const [chosen, setChosen] = useState<number | null>(null);
  /** Another sheet: nothing picked or being drawn on it. */
  const fresh = () => { setCutting(null); setDrawing(null); setChosen(null); };

  useEffect(() => {
    if (!open) return;
    fresh();
    const first = saved[0];
    setSheetId(first?.id ?? null);
    setDraft(first ? null : newSheet({ drawnBy: saved.find((s) => s.drawnBy)?.drawnBy }));
    // Only when the dialog opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const sheet: Sheet | null = draft ?? saved.find((s) => s.id === sheetId) ?? null;

  /**
   * Change the sheet. In the editor the sheet is kept in the layout, each change one undo step, and a new sheet is
   * added to the layout with its first change; the viewer keeps changes only while the dialog is open.
   */
  const put = (patch: Partial<Sheet>) => {
    if (!sheet) return;
    const next = { ...sheet, ...patch };
    for (const k of Object.keys(next) as (keyof Sheet)[]) if (next[k] === undefined) delete next[k];
    if (ed.readOnly) return setDraft(next);
    if (saved.some((s) => s.id === next.id)) {
      ed.updateLayout((l) => { l.sheets = (l.sheets ?? []).map((s) => (s.id === next.id ? next : s)); });
    } else {
      ed.updateLayout((l) => { l.sheets = [...(l.sheets ?? []), next]; });
      setSheetId(next.id);
      setDraft(null);
    }
  };

  const addSheet = () => {
    const s = newSheet({ drawnBy: sheet?.drawnBy, paper: sheet?.paper, orientation: sheet?.orientation, title: 'Sheet' });
    ed.updateLayout((l) => { l.sheets = [...(l.sheets ?? []), s]; });
    setSheetId(s.id);
    setDraft(null);
    fresh();
  };
  const removeSheet = () => {
    if (!sheet) return;
    ed.updateLayout((l) => { l.sheets = (l.sheets ?? []).filter((s) => s.id !== sheet.id); if (!l.sheets.length) delete l.sheets; });
    fresh();
    const rest = saved.filter((s) => s.id !== sheet.id);
    setSheetId(rest[0]?.id ?? null);
    setDraft(rest.length ? null : newSheet({ drawnBy: sheet.drawnBy }));
  };

  const view = useMemo(() => (sheet ? sheetView(ed.layout, sheet) : null), [ed.layout, sheet, ed.rev]);
  const pictures = usePanelPictures(ed.layout, open ? sheet : null, ed.library, ed.units);

  // Print at the sheet's paper size, then put things back.
  useEffect(() => {
    if (!printing || !view) return;
    const style = document.createElement('style');
    style.textContent = `@page { size: ${view.layout.paper.w}mm ${view.layout.paper.h}mm; margin: 0; }`;
    document.head.appendChild(style);
    const done = () => setPrinting(false);
    window.addEventListener('afterprint', done, { once: true });
    const t = setTimeout(() => window.print(), 50);
    return () => {
      clearTimeout(t);
      window.removeEventListener('afterprint', done);
      style.remove();
    };
  }, [printing, view]);

  const panel = useRef<HTMLDivElement>(null);
  useEffect(() => { if (open) panel.current?.focus(); }, [open]);

  if (!open || !sheet || !view) return null;
  const hidden = new Set(sheet.hiddenTypes ?? []);
  const toggle = (types: ElementType[], show: boolean) => {
    const next = new Set(hidden);
    for (const t of types) (show ? next.delete(t) : next.add(t));
    put({ hiddenTypes: next.size ? [...next] : undefined });
  };
  const present = new Set(ed.layout.elements.map((e) => e.type));
  const preset = SHEET_PRESETS.find((p) => p.hiddenTypes.length === hidden.size && p.hiddenTypes.every((t) => hidden.has(t)))?.id ?? '_own';
  const close = () => ed.setDrawings(null);

  return (
    <div
      ref={panel}
      tabIndex={-1}
      role="dialog"
      aria-modal="true"
      aria-label="Print a sheet"
      className="fixed inset-0 z-50 flex flex-col bg-background outline-none md:flex-row"
      onKeyDown={(e) => {
        if (e.key !== 'Escape') return;
        if (cutting !== null) setCutting(null);
        else if (drawing !== null) setDrawing(null);
        else close();
      }}
    >
      <div className="flex min-h-0 flex-1 items-center justify-center overflow-auto bg-muted/40 p-4 md:p-8">
        <SheetSvg
          layout={ed.layout} sheet={sheet} units={ed.units} today={today()} pictures={pictures}
          className="max-h-full w-auto max-w-full shadow-lg ring-1 ring-border"
          onCut={cutting !== null && sheet.panels?.[cutting]?.kind === 'section' ? (from, to) => {
            const cut = sectionDragged(ed.layout, from, to);
            if (cut) put({ panels: (sheet.panels ?? []).map((p, j) => (j === cutting ? { ...p, ...cut } : p)) });
            setCutting(null);
          } : undefined}
          onDetail={(i, p) => {
            put({ panels: (sheet.panels ?? []).map((q, j) => (j === i ? p : q)) });
            setDrawing(null);
            setChosen(i);
          }}
          drawDetail={drawing !== null && sheet.panels?.[drawing]?.kind === 'detail' ? drawing : undefined}
          selected={chosen}
          onSelect={setChosen}
        />
      </div>
      <aside className="flex max-h-[55vh] w-full shrink-0 flex-col overflow-y-auto border-t border-border bg-card md:max-h-none md:w-80 md:border-l md:border-t-0">
        <div className="sticky top-0 z-10 flex items-center justify-between border-b border-border bg-card px-4 py-2">
          <span className="text-sm font-semibold">Print a sheet</span>
          <button type="button" onClick={close} aria-label="Close" className="flex h-9 w-9 items-center justify-center rounded-md text-muted-foreground hover:bg-muted/40 hover:text-foreground"><X className="h-4 w-4" /></button>
        </div>
        <div className="space-y-3 px-4 py-3">
          <Button className="w-full" onClick={() => setPrinting(true)}><Printer />Print or save as PDF</Button>
          <p className="text-xs text-muted-foreground">In the print dialog choose Save as PDF for a PDF. Set the paper to {PAPERS[sheet.paper].label} and the scale to 100% (no fitting to the page) so {scaleText(view.scale)} measures true.</p>
          {!view.fits && (
            <p className="rounded-md border border-warning/40 bg-warning/10 p-2 text-xs">
              At {scaleText(view.scale)} the plan doesn't fit {PAPERS[sheet.paper].label}{view.fitsOn ? `; it would on ${PAPERS[view.fitsOn].label}` : ''}. Choose Fit, a smaller scale or bigger paper, or centre the sheet on the part you want.
            </p>
          )}
        </div>
        <div className="space-y-2 border-t border-border px-4 py-3">
          {(saved.length > 1 || (saved.length > 0 && !ed.readOnly)) && (
            <div className="flex items-end gap-1.5">
              <div className="min-w-0 flex-1">
                <SelectField label="Sheet" value={sheet.id} options={[...saved.map((s) => ({ value: s.id, label: s.title || 'Sheet' })), ...(draft && !saved.some((s) => s.id === draft.id) ? [{ value: draft.id, label: draft.title || 'Sheet' }] : [])]} onChange={(v) => { if (v !== draft?.id) { setSheetId(v); setDraft(null); fresh(); } }} />
              </div>
              {!ed.readOnly && <Button size="sm" variant="outline" onClick={addSheet} title="Add another sheet" aria-label="Add another sheet"><Plus /></Button>}
              {!ed.readOnly && saved.length > 0 && <Button size="sm" variant="outline" onClick={removeSheet} title="Remove this sheet" aria-label="Remove this sheet"><Trash /></Button>}
            </div>
          )}
          <SelectField
            label="Shows"
            value={preset}
            options={[...SHEET_PRESETS.map((p) => ({ value: p.id, label: p.label })), ...(preset === '_own' ? [{ value: '_own', label: 'Your choice (below)' }] : [])]}
            onChange={(v) => {
              const p = SHEET_PRESETS.find((x) => x.id === v);
              if (p) put({ hiddenTypes: p.hiddenTypes.length ? p.hiddenTypes : undefined, title: SHEET_PRESETS.some((x) => x.title === sheet.title) || !sheet.title ? p.title : sheet.title });
            }}
          />
          <TextField label="Title" value={sheet.title} onChange={(v) => put({ title: v ?? '' })} />
          <TextField label="Drawing number" value={sheet.drawingNumber} onChange={(v) => put({ drawingNumber: v || undefined })} />
          <TextField label="Drawn by" value={sheet.drawnBy} onChange={(v) => put({ drawnBy: v || undefined })} />
          <SelectField label="Paper" value={sheet.paper} options={PAPER_SIZES.map((p) => ({ value: p, label: PAPERS[p].label }))} onChange={(v) => put({ paper: v })} />
          <SelectField label="Orientation" value={sheet.orientation} options={[{ value: 'landscape', label: 'Landscape' }, { value: 'portrait', label: 'Portrait' }]} onChange={(v) => put({ orientation: v })} />
          <SelectField
            label="Scale"
            value={String(SHEET_SCALES.includes(sheet.scale as (typeof SHEET_SCALES)[number]) ? sheet.scale : 0)}
            options={SHEET_SCALES.map((s) => ({ value: String(s), label: s ? scaleText(s) : `Fit (${scaleText(view.fitted ? view.scale : sheetView(ed.layout, { ...sheet, scale: 0 }).scale)})` }))}
            onChange={(v) => put({ scale: Number(v) })}
          />
          <SelectField label="Colour" value={sheet.colour ? 'colour' : 'mono'} options={[{ value: 'colour', label: 'Colour' }, { value: 'mono', label: 'Black and white' }]} onChange={(v) => put({ colour: v === 'colour' })} />
          <Tick label="Legend" checked={sheet.legend !== false} onChange={(c) => put({ legend: c ? undefined : false })} />
          <div className="flex flex-wrap gap-1.5 pt-1">
            <Button size="sm" variant="outline" onClick={() => put({ center: [Math.round(ed.plan.center[0]), Math.round(ed.plan.center[1])] })} title="Centre the sheet on the middle of the plan view"><Crosshair />Centre on the plan view</Button>
            {sheet.center && <Button size="sm" variant="outline" onClick={() => put({ center: undefined })}>Centre on the drawing</Button>}
          </div>
        </div>
        <div className="space-y-2 border-t border-border px-4 py-3">
          <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">On this sheet</p>
          {SHEET_GROUPS.map((g) => {
            const types = g.types.filter((t) => present.has(t));
            if (!types.length) return null;
            return (
              <div key={g.label} className="space-y-1">
                <Tick label={g.label} checked={types.every((t) => !hidden.has(t))} mixed={types.some((t) => !hidden.has(t)) && types.some((t) => hidden.has(t))} onChange={(c) => toggle(types, c)} bold />
                <div className="ml-5 grid grid-cols-2 gap-x-2 gap-y-1">
                  {types.map((t) => <Tick key={t} label={ELEMENT_LABELS[t]} checked={!hidden.has(t)} onChange={(c) => toggle([t], c)} />)}
                </div>
              </div>
            );
          })}
          <p className="text-xs text-muted-foreground">Pictures and CAD drawings to trace over are never printed.</p>
        </div>
        <PanelsSection
          sheet={sheet} put={put}
          cutting={cutting} setCutting={(i) => { setCutting(i); setDrawing(null); }}
          drawing={drawing} setDrawing={(i) => { setDrawing(i); setCutting(null); if (i !== null) setChosen(i); }}
          chosen={chosen} setChosen={setChosen}
        />
        <TitleBlockSection />
        <RevisionsSection />
      </aside>
      {printing && createPortal(
        <div className="fd-print-host"><SheetSvg layout={ed.layout} sheet={sheet} units={ed.units} today={today()} pictures={pictures} print /></div>,
        document.body,
      )}
    </div>
  );
}

function Tick({ label, checked, onChange, mixed, bold }: { label: string; checked: boolean; onChange: (v: boolean) => void; mixed?: boolean; bold?: boolean }) {
  return (
    <label className={cn('flex items-center gap-2 text-xs', bold && 'font-medium')}>
      <Checkbox checked={mixed ? 'indeterminate' : checked} onCheckedChange={(c) => onChange(c === true)} />
      {label}
    </label>
  );
}

/** The drawing's revision list: the title block shows the latest. */
function RevisionsSection() {
  const ed = useEditor();
  const revs = ed.layout.revisions ?? [];
  const [form, setForm] = useState<Revision>({ number: nextRevision(revs), date: today(), by: ed.layout.sheets?.[0]?.drawnBy, description: '' });
  useEffect(() => { setForm((f) => ({ ...f, number: nextRevision(ed.layout.revisions ?? []) })); }, [ed.layout.revisions]);
  const input = 'h-8 w-full rounded-md border border-input bg-background px-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring';
  const add = () => {
    if (!form.number.trim() || !form.description.trim() || !/^\d{4}-\d{2}-\d{2}$/.test(form.date)) return ed.flash('A revision needs a number, a date and a description');
    const r: Revision = { number: form.number.trim(), date: form.date, description: form.description.trim(), ...(form.by?.trim() ? { by: form.by.trim() } : {}) };
    ed.updateLayout((l) => { l.revisions = [...(l.revisions ?? []), r]; });
    setForm({ ...form, description: '' });
  };
  return (
    <div className="space-y-2 border-t border-border px-4 py-3">
      <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Revisions</p>
      {!revs.length && <p className="text-xs text-muted-foreground">None yet. The title block shows the latest.</p>}
      <ul className="space-y-1">
        {[...revs].reverse().map((r, i) => (
          <li key={`${r.number}${i}`} className="flex items-start gap-2 rounded-md border border-border p-1.5 text-xs">
            <span className="w-8 shrink-0 font-semibold">{r.number}</span>
            <span className="min-w-0 flex-1"><span className="text-muted-foreground">{longDate(r.date)}{r.by ? `, ${r.by}` : ''}</span><br />{r.description}</span>
            {!ed.readOnly && (
              <button type="button" aria-label={`Remove revision ${r.number}`} title="Remove" className="rounded p-0.5 text-muted-foreground hover:bg-muted hover:text-foreground"
                onClick={() => ed.updateLayout((l) => { l.revisions = (l.revisions ?? []).filter((_, j) => j !== revs.length - 1 - i); if (!l.revisions.length) delete l.revisions; })}>
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </li>
        ))}
      </ul>
      {!ed.readOnly && (
        <div className="space-y-1.5 rounded-md border border-border p-2">
          <div className="grid grid-cols-3 gap-1.5">
            <div><Label className="text-[11px] text-muted-foreground">Revision</Label><input className={input} value={form.number} onChange={(e) => setForm({ ...form, number: e.target.value })} /></div>
            <div className="col-span-2"><Label className="text-[11px] text-muted-foreground">Date</Label><input type="date" className={input} value={form.date} onChange={(e) => setForm({ ...form, date: e.target.value })} /></div>
          </div>
          <div><Label className="text-[11px] text-muted-foreground">By</Label><input className={input} value={form.by ?? ''} onChange={(e) => setForm({ ...form, by: e.target.value })} /></div>
          <div><Label className="text-[11px] text-muted-foreground">What changed</Label><input className={input} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} onKeyDown={(e) => { if (e.key === 'Enter') add(); }} /></div>
          <Button size="sm" variant="outline" onClick={add}><Plus />Add the revision</Button>
        </div>
      )}
    </div>
  );
}

const LOOKING: { value: 'north' | 'south' | 'east' | 'west'; label: string }[] = [
  { value: 'north', label: 'Across, looking north' }, { value: 'south', label: 'Across, looking south' },
  { value: 'east', label: 'Up the plan, looking east' }, { value: 'west', label: 'Up the plan, looking west' },
];
const VIEW_KINDS: Record<SheetPanel['kind'], string> = { elevation: 'Elevation', '3d': '3D view', section: 'Section', detail: 'Detail', face: 'Face or wall elevation', results: 'Study results' };

/** The views beside the plan: a run's elevation, a section, a detail, a building face or wall, or the 3D view, up to three. */
function PanelsSection({ sheet, put, cutting, setCutting, drawing, setDrawing, chosen, setChosen }: {
  sheet: Sheet; put: (patch: Partial<Sheet>) => void; cutting: number | null; setCutting: (i: number | null) => void;
  drawing: number | null; setDrawing: (i: number | null) => void; chosen: number | null; setChosen: (i: number | null) => void;
}) {
  // The view picked on the preview, scrolled into sight in the list.
  const cards = useRef<(HTMLDivElement | null)[]>([]);
  useEffect(() => { if (chosen !== null) cards.current[chosen]?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); }, [chosen]);
  const ed = useEditor();
  const panels = sheet.panels ?? [];
  const runs = ofType(ed.layout, 'racking_run');
  const faces = faceTargets(ed.layout);
  const studies = ofType(ed.layout, 'mapping_study');
  const withReadings = studies.filter((st) => st.results);
  const marks = panelMarks(sheet);
  /** A results view's heat map as the editor's is showing it, when it's on that study. */
  const asOnPlan = (studyId: string | undefined): Partial<SheetPanel> | null => {
    const h = ed.heat;
    const st = studies.find((x) => x.id === studyId);
    if (!h || h.studyId !== studyId || !st?.results) return null;
    return {
      heatMap: h.mode === 'max' ? undefined : h.mode,
      heatAt: h.mode === 'time' && h.timeMs !== undefined ? studyInstant(st.results, h.timeMs) : undefined,
      heatHeight: h.height === 'all' ? undefined : h.height,
      heatScale: h.scale === 'range' ? undefined : h.scale,
    };
  };
  const faceKey = (p: Pick<SheetPanel, 'buildingId' | 'edge' | 'wallId'>) => (p.wallId ? `w:${p.wallId}` : p.buildingId ? `b:${p.buildingId}:${p.edge ?? 0}` : '');
  const set = (i: number, patch: Partial<SheetPanel>) => {
    const next = panels.map((p, j) => (j === i ? { ...p, ...patch } : p));
    for (const p of next) for (const k of Object.keys(p) as (keyof SheetPanel)[]) if (p[k] === undefined) delete p[k];
    put({ panels: next });
  };
  const remove = (i: number) => {
    setCutting(null);
    setDrawing(null);
    setChosen(null);
    const next = panels.filter((_, j) => j !== i);
    put({ panels: next.length ? next : undefined });
  };
  /** The middle of what's selected, else of the plan view. */
  const focus = (): Point => {
    const sel = ed.layout.elements.filter((e) => ed.selection.includes(e.id)).flatMap((e) => outlines(ed.layout, e).flat());
    const b = bounds(sel);
    return b ? [Math.round((b.min[0] + b.max[0]) / 2), Math.round((b.min[1] + b.max[1]) / 2)] : [Math.round(ed.plan.center[0]), Math.round(ed.plan.center[1])];
  };
  /** A section turned to look towards `deg`, about the middle of its line. */
  const turned = (deg: number, p: SheetPanel) => {
    const mid: Point = p.from && p.to ? [(p.from[0] + p.to[0]) / 2, (p.from[1] + p.to[1]) / 2] : focus();
    const d = ((((deg + 180) % 360) + 360) % 360) - 180;
    return sectionAt(ed.layout, d, sectionOffsetThrough(ed.layout, d, mid));
  };
  const add = (kind: SheetPanel['kind']) => {
    const run = runs.find((r) => ed.selection.includes(r.id)) ?? runs[0];
    const at = focus();
    const face = faces.find((f) => f.docks) ?? faces[0];
    const study = withReadings.find((st) => ed.selection.includes(st.id)) ?? withReadings.find((st) => st.id === ed.heat?.studyId) ?? withReadings[0];
    const panel: SheetPanel = kind === 'elevation' ? { kind, ...(run ? { runId: run.id } : {}), face: 'front' }
      : kind === 'section' ? { kind, ...sectionAcross(ed.layout, 'north', at[1]) }
      : kind === 'detail' ? { kind, center: at, widthMm: DETAIL_WIDTH_MM, shape: 'circle' }
      : kind === 'face' ? { kind, ...(face?.target ?? {}) }
      : kind === 'results' ? { kind, ...(study ? { studyId: study.id } : {}), ...Object.fromEntries(Object.entries(asOnPlan(study?.id) ?? {}).filter(([, v]) => v !== undefined)) }
      : { kind };
    put({ panels: [...panels, panel] });
    // A new detail is drawn by the next drag on the sheet; Escape leaves it round the selection.
    if (kind === 'detail') setDrawing(panels.length);
  };
  return (
    <div className="space-y-2 border-t border-border px-4 py-3">
      <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Views beside the plan</p>
      {!panels.length && <p className="text-xs text-muted-foreground">A racking run's elevation, a section through the building, a detail at a larger scale, a dock face or wall seen square on, a picture of the 3D view, or a mapping study's results, up to three, beside the plan (below it on a portrait sheet).</p>}
      {panels.map((p, i) => {
        const facing = p.kind === 'section' && p.from && p.to ? sectionFacing(p.from, p.to) : null;
        const angle = p.kind === 'section' && p.from && p.to ? sectionAngle(ed.layout, p.from, p.to) : null;
        return (
          <div
            key={i} ref={(el) => { cards.current[i] = el; }}
            className={cn('space-y-1.5 rounded-md border border-border p-2', chosen === i && p.kind === 'detail' && 'ring-2 ring-select')}
            onFocus={() => { if (p.kind === 'detail') setChosen(i); }}
          >
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium">{VIEW_KINDS[p.kind] ?? 'View'}{marks[i] ? ` ${marks[i]}` : ''}</span>
              <button type="button" aria-label="Remove this view" title="Remove this view" className="rounded p-0.5 text-muted-foreground hover:bg-muted hover:text-foreground" onClick={() => remove(i)}><X className="h-3.5 w-3.5" /></button>
            </div>
            {p.kind === 'elevation' && (
              <>
                <SelectField label="Run" value={p.runId} placeholder="Choose a run" options={runs.map((r) => ({ value: r.id, label: r.name ?? r.id }))} onChange={(v) => set(i, { runId: v })} />
                <SelectField label="Seen from" value={p.face ?? 'front'} options={[{ value: 'front', label: 'The front' }, { value: 'back', label: 'The back' }]} onChange={(v) => set(i, { face: v })} />
              </>
            )}
            {p.kind === 'section' && (
              <>
                <SelectField
                  label="Cut"
                  value={facing?.looking ?? (angle ? '_angle' : '_line')}
                  options={[...LOOKING, { value: '_angle' as const, label: 'At an angle' }, ...(facing || angle ? [] : [{ value: '_line' as const, label: 'Along the line given' }])]}
                  onChange={(v) => {
                    if (v === '_line') return;
                    if (v === '_angle') { if (angle) set(i, turned(angle.lookingDeg + 30, p)); return; }
                    set(i, sectionAcross(ed.layout, v, facing?.at ?? focus()[v === 'north' || v === 'south' ? 1 : 0]));
                  }}
                />
                {facing && <LengthField label={facing.looking === 'north' || facing.looking === 'south' ? 'At, up the plan' : 'At, across the plan'} value={facing.at} min={-1e9} onChange={(v) => set(i, sectionAcross(ed.layout, facing.looking, v))} />}
                {angle && (
                  <NumberField label="Looking towards, °" value={angle.lookingDeg} min={-360} max={360} onChange={(v) => { if (v !== undefined) set(i, turned(v, p)); }} hint="Degrees round from east, anticlockwise: 90 looks north. The cut turns about its middle" />
                )}
                {angle && !facing && (
                  <LengthField label="From the middle" value={angle.offsetMm} min={-1e9} onChange={(v) => set(i, sectionAt(ed.layout, angle.lookingDeg, v))} hint="How far the cut stands from the buildings' middle, the way it looks" />
                )}
                {angle && (
                  <Button size="sm" variant="outline" onClick={() => set(i, sectionAt(ed.layout, angle.lookingDeg, sectionOffsetThrough(ed.layout, angle.lookingDeg, focus())))} title="Move the cut to the middle of what's selected, or of the plan view, at the same angle"><Crosshair />Through the selection</Button>
                )}
                <Button
                  size="sm" variant={cutting === i ? 'default' : 'outline'} aria-pressed={cutting === i}
                  onClick={() => setCutting(cutting === i ? null : i)}
                  title="Drag across the plan on the sheet to place the cut: it looks to the left of the way you drag, and goes square when it's within 3 degrees of square or diagonal"
                ><Spline />{cutting === i ? 'Drag on the sheet, or Escape' : 'Drag the cut on the plan'}</Button>
                <LengthField label="Shows beyond the cut" value={p.depthMm ?? SECTION_DEPTH_MM} onChange={(v) => set(i, { depthMm: v === SECTION_DEPTH_MM ? undefined : v })} hint="What's further off isn't drawn, but the walls always are" />
              </>
            )}
            {p.kind === 'detail' && (
              <>
                <SelectField
                  label="Drawn in"
                  value={p.shape ?? 'rectangle'}
                  options={[{ value: 'circle', label: 'A circle' }, { value: 'rectangle', label: 'A rectangle' }]}
                  onChange={(v) => set(i, { shape: v === 'circle' ? 'circle' : undefined })}
                />
                <LengthField label={p.shape === 'circle' ? 'Across on the plan' : 'Width on the plan'} value={p.widthMm ?? DETAIL_WIDTH_MM} min={100} onChange={(v) => set(i, { widthMm: v })} hint={p.shape === 'circle' ? "The circle's diameter. With the scale at Fit, it takes the largest that fits" : undefined} />
                <SelectField
                  label="Scale"
                  value={String(p.scale ?? 0)}
                  options={[{ value: '0', label: p.shape === 'circle' ? 'Fit the circle' : 'Fit the width' }, ...DETAIL_SCALES.map((d) => ({ value: String(d), label: scaleText(d) }))]}
                  onChange={(v) => set(i, { scale: Number(v) || undefined })}
                />
                <Button size="sm" variant="outline" onClick={() => set(i, { center: focus() })} title="Centre the detail on what's selected, or on the plan view"><Crosshair />Centre on the selection</Button>
                <Button
                  size="sm" variant={drawing === i ? 'default' : 'outline'} aria-pressed={drawing === i}
                  onClick={() => setDrawing(drawing === i ? null : i)}
                  title={p.shape === 'circle'
                    ? 'Drag on the plan on the sheet from the middle of the detail out to its edge. It takes the standard scale nearest the size you draw'
                    : 'Drag on the plan on the sheet from corner to corner. It takes the standard scale nearest the size you draw'}
                ><Circle />{drawing === i ? 'Drag on the sheet, or Escape' : 'Draw it on the plan'}</Button>
              </>
            )}
            {p.kind === 'face' && (
              <>
                <SelectField
                  label="Face or wall"
                  value={faceKey(p) || undefined}
                  placeholder={faces.length ? 'Choose one' : 'No doors on a face or wall yet'}
                  options={faces.map((f) => ({ value: faceKey(f.target), label: `${f.label}: ${f.docks ? `${f.docks} dock door${f.docks === 1 ? '' : 's'}` : `${f.doors} door${f.doors === 1 ? '' : 's'}`}` }))}
                  onChange={(v) => {
                    const f = faces.find((x) => faceKey(x.target) === v);
                    if (f) set(i, { buildingId: f.target.buildingId, edge: f.target.edge, wallId: f.target.wallId });
                  }}
                />
                {p.wallId && <SelectField label="Seen from" value={p.face ?? 'front'} options={[{ value: 'front', label: 'Its right side' }, { value: 'back', label: 'Its left side' }]} onChange={(v) => set(i, { face: v })} />}
              </>
            )}
            {p.kind === 'results' && <ResultsFields sheet={sheet} i={i} panel={p} set={(patch) => set(i, patch)} asOnPlan={asOnPlan(p.studyId)} />}
            {p.kind === '3d' && (
              <>
                <NumberField label="Looking from, °" value={p.yawDeg} onChange={(v) => set(i, { yawDeg: v })} hint="Degrees round from east, anticlockwise: -115 when left empty" />
                <NumberField label="Looking down, °" value={p.pitchDeg} min={2} max={89} onChange={(v) => set(i, { pitchDeg: v })} hint="35 when left empty" />
              </>
            )}
            <TextField label="Title" value={p.title} placeholder={panelTitle(ed.layout, { ...p, title: undefined }, marks[i])} onChange={(v) => set(i, { title: v })} />
          </div>
        );
      })}
      {panels.length < 3 && (
        <div className="flex flex-wrap gap-1.5">
          <Button size="sm" variant="outline" onClick={() => add('elevation')} disabled={!runs.length} title={runs.length ? 'A racking run seen from its front or back, with its level heights' : 'Draw a racking run first'}><Plus />Elevation</Button>
          <Button size="sm" variant="outline" onClick={() => add('section')} title="A cut through the building, through the selection"><Plus />Section</Button>
          <Button size="sm" variant="outline" onClick={() => add('detail')} title="Part of the plan at a larger scale, round the selection"><Plus />Detail</Button>
          <Button size="sm" variant="outline" onClick={() => add('face')} disabled={!faces.length} title={faces.length ? 'A dock face or a wall seen square on, with its doors and their heights' : 'Put a door on a building face or a wall first'}><Plus />Dock face or wall</Button>
          <Button size="sm" variant="outline" onClick={() => add('3d')}><Plus />3D view</Button>
          <Button size="sm" variant="outline" onClick={() => add('results')} disabled={!withReadings.length} title={withReadings.length ? "A mapping study's results: its heat map on the plan, its figures, every logger and a chart" : 'Import readings into a mapping study first'}><Plus />Study results</Button>
        </div>
      )}
    </div>
  );
}

/**
 * A study's results on the sheet: which study, what its heat map on the plan shows (as the editor's heat map offers:
 * the study's highest, mean or lowest, or at a time, at every height or one, across the zone's range or the readings),
 * whether to draw the chart, and how many loggers fit.
 */
function ResultsFields({ sheet, i, panel: p, set, asOnPlan }: {
  sheet: Sheet; i: number; panel: SheetPanel; set: (patch: Partial<SheetPanel>) => void; asOnPlan: Partial<SheetPanel> | null;
}) {
  const ed = useEditor();
  const studies = ofType(ed.layout, 'mapping_study');
  const st = studies.find((x) => x.id === p.studyId);
  const r = st?.results;
  const sum = st && r ? studySummary(ed.layout, st) : null;
  const levels = st ? Math.max(0, ...loggerPositions(st).map((g) => g.loggers.length)) : 0;
  const mode = p.heatMap ?? 'max';
  const timeMs = r && p.heatAt ? parseStudyTime(r, p.heatAt) ?? sum?.first : sum?.first;
  const rv = useMemo(() => resultsView(ed.layout, sheet, i, ed.units), [ed.layout, ed.rev, sheet, i, ed.units]);
  const left = rv ? rv.layout.total - rv.layout.shown : 0;
  const fitsOn = left ? resultsFitOn(ed.layout, sheet, i, ed.units) : undefined;
  return (
    <>
      <SelectField
        label="Study" value={p.studyId} placeholder="Choose a study"
        options={studies.map((x) => ({ value: x.id, label: `${x.name}${x.results ? '' : ' (no readings)'}` }))}
        onChange={(v) => set({ studyId: v, heatAt: undefined })}
      />
      {r && sum?.first !== undefined && (
        <>
          <SelectField
            label="Heat map on the plan" value={mode}
            options={(Object.keys(HEAT_MAP_LABELS) as (keyof typeof HEAT_MAP_LABELS)[]).map((k) => ({ value: k, label: HEAT_MAP_LABELS[k] }))}
            onChange={(v) => set({ heatMap: v === 'max' ? undefined : v, heatAt: v === 'time' ? p.heatAt ?? studyInstant(r, sum.first!) : undefined })}
          />
          {mode === 'time' && timeMs !== undefined && (
            <Row label={studyTime(r, timeMs)}>
              <input
                type="range" aria-label="Time" className="w-full accent-primary"
                min={sum.first} max={sum.last} step={60_000} value={timeMs}
                onChange={(e) => set({ heatAt: studyInstant(r, Number(e.target.value)) })}
              />
            </Row>
          )}
          {mode !== 'none' && (
            <>
              <SelectField
                label="Height" value={String(p.heatHeight ?? 'all')}
                options={[{ value: 'all', label: 'Every height' }, ...Array.from({ length: levels }, (_, k) => ({ value: String(k + 1), label: k === 0 ? 'Lowest logger' : k === levels - 1 ? `Highest logger (${k + 1})` : `Logger ${k + 1} up` }))]}
                onChange={(v) => set({ heatHeight: v === 'all' ? undefined : Number(v) })}
              />
              <SelectField
                label="Colours across" value={sum.range ? p.heatScale ?? 'range' : 'readings'}
                options={[...(sum.range ? [{ value: 'range' as const, label: "The zone's range" }] : []), { value: 'readings' as const, label: 'The readings' }]}
                onChange={(v) => set({ heatScale: v === 'range' ? undefined : v })}
              />
            </>
          )}
          {asOnPlan && (
            <Button size="sm" variant="outline" onClick={() => set({ heatMap: undefined, heatAt: undefined, heatHeight: undefined, heatScale: undefined, ...asOnPlan })} title="The heat map as the plan is showing it now">
              As on the plan
            </Button>
          )}
          <Tick label="A chart of the readings, when there's room" checked={p.chart !== false} onChange={(c) => set({ chart: c ? undefined : false })} />
          {left > 0 && rv && (
            <p className="rounded-md border border-warning/40 bg-warning/10 p-2 text-xs">
              {rv.layout.shown} of {rv.layout.total} loggers fit on this sheet. {fitsOn ? `On ${PAPERS[fitsOn].label} they all do.` : 'Bigger paper would fit them all.'}
            </p>
          )}
        </>
      )}
    </>
  );
}

/** Where a company's title block is kept in this browser, to use on other sites. */
const TITLE_BLOCK_KEY = 'finndraw:title-block';

function savedTitleBlock(): TitleBlock | null {
  try {
    const t = JSON.parse(localStorage.getItem(TITLE_BLOCK_KEY) ?? 'null');
    return t && typeof t === 'object' ? (t as TitleBlock) : null;
  } catch {
    return null;
  }
}

/** A company's own title block: name, logo, address, fields of its own and the note, kept in the layout and, if wanted, in this browser for other sites. */
function TitleBlockSection() {
  const ed = useEditor();
  const tb = ed.layout.titleBlock ?? {};
  const [saved, setSaved] = useState(savedTitleBlock);
  if (ed.readOnly) return null;
  const put = (patch: Partial<TitleBlock>) => {
    const next: TitleBlock = { ...tb, ...patch };
    for (const k of Object.keys(next) as (keyof TitleBlock)[]) {
      const v = next[k];
      if (v === undefined || (Array.isArray(v) && !v.length)) delete next[k];
    }
    ed.updateLayout((l) => { if (Object.keys(next).length) l.titleBlock = next; else delete l.titleBlock; });
  };
  const lines = tb.lines ?? [];
  const fields = tb.fields ?? [];
  const pickLogo = () => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'image/png,image/jpeg,image/webp';
    input.onchange = async () => {
      const f = input.files?.[0];
      if (!f) return;
      try {
        const p = await readPicture(f);
        if (p.dataUrl.length > 400_000) return ed.flash('That logo is too big to keep in the layout: use a smaller picture');
        put({ logo: { dataUrl: p.dataUrl, widthPx: p.widthPx, heightPx: p.heightPx } });
      } catch (e) {
        ed.flash((e as Error).message);
      }
    };
    input.click();
  };
  const keep = () => {
    try {
      localStorage.setItem(TITLE_BLOCK_KEY, JSON.stringify(tb));
      setSaved(tb);
      ed.flash('Kept in this browser: other sites can use it from here');
    } catch {
      ed.flash('The browser wouldn\'t keep it: the logo may be too big');
    }
  };
  const input = 'h-8 w-full rounded-md border border-input bg-background px-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring';
  return (
    <div className="space-y-2 border-t border-border px-4 py-3">
      <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Title block</p>
      <p className="text-xs text-muted-foreground">Your company's name, logo and fields on every sheet of this site.</p>
      <TextField label="Company" value={tb.company} onChange={(v) => put({ company: v })} />
      {[0, 1, 2, 3].slice(0, Math.min(4, lines.length + 1)).map((i) => (
        <TextField key={i} label={i ? '' : 'Address'} value={lines[i]} placeholder={i ? 'Another line' : 'Street, town, phone'} onChange={(v) => {
          const next = [...lines];
          if (v) next[i] = v; else next.splice(i, 1);
          put({ lines: next.filter(Boolean) });
        }} />
      ))}
      <div className="flex flex-wrap items-center gap-1.5">
        <Button size="sm" variant="outline" onClick={pickLogo}><ImagePlus />{tb.logo ? 'Another logo' : 'Logo'}</Button>
        {tb.logo && <Button size="sm" variant="outline" onClick={() => put({ logo: undefined })}>No logo</Button>}
      </div>
      {fields.map((f, i) => (
        <div key={i} className="flex items-center gap-1.5">
          <input aria-label={`Field ${i + 1} name`} className={input} defaultValue={f.label} placeholder="Checked by" onBlur={(e) => put({ fields: fields.map((x, j) => (j === i ? { ...x, label: e.target.value } : x)) })} />
          <input aria-label={`Field ${i + 1} value`} className={input} defaultValue={f.value} onBlur={(e) => put({ fields: fields.map((x, j) => (j === i ? { ...x, value: e.target.value } : x)) })} />
          <button type="button" aria-label={`Remove field ${i + 1}`} title="Remove" className="rounded p-0.5 text-muted-foreground hover:bg-muted hover:text-foreground" onClick={() => put({ fields: fields.filter((_, j) => j !== i) })}><X className="h-3.5 w-3.5" /></button>
        </div>
      ))}
      {fields.length < 4 && <Button size="sm" variant="outline" onClick={() => put({ fields: [...fields, { label: fields.length ? 'Approved by' : 'Checked by', value: '' }] })}><Plus />A field</Button>}
      <TextField label="Note" value={tb.note} placeholder="Check dimensions on site" onChange={(v) => put({ note: v })} />
      <div className="flex flex-wrap gap-1.5 pt-1">
        {Object.keys(tb).length > 0 && <Button size="sm" variant="outline" onClick={keep} title="Keep this title block in this browser, to use on other sites"><Save />Keep for other sites</Button>}
        {saved && JSON.stringify(saved) !== JSON.stringify(tb) && <Button size="sm" variant="outline" onClick={() => ed.updateLayout((l) => { l.titleBlock = saved; })} title={`Use the title block kept in this browser${saved.company ? ` (${saved.company})` : ''}`}>Use the kept one</Button>}
      </div>
    </div>
  );
}
