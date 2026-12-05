import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Crosshair, Plus, Printer, Trash, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Label } from '@/components/ui/label';
import { cn } from '@/lib/utils';
import { ELEMENT_LABELS } from '@/model/defaults';
import { ofType } from '@/model/geometry';
import {
  LEGEND_COLUMN_W, LEGEND_HEAD_H, LEGEND_ROW_H, PAPERS, SHEET_GROUPS, SHEET_PRESETS, SHEET_SCALES, legendEntries, newSheet, scaleBarLength, scaleText,
  sheetElements, sheetView,
} from '@/model/sheet';
import { PAPER_SIZES, type ElementType, type Layout, type Revision, type Sheet, type ZoneType } from '@/model/types';
import type { Units } from '@/model/units';
import { DimensionMarks } from './Dimensions';
import { SelectField, TextField } from './Fields';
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
export function SheetSvg({ layout, sheet, units, today, className, print }: { layout: Layout; sheet: Sheet; units: Units; today: string; className?: string; print?: boolean }) {
  const v = sheetView(layout, sheet);
  const L = v.layout;
  const d = L.drawing;
  const shown = sheetElements(layout, sheet);
  const sorted = shown.filter((e) => e.type !== 'dimension').sort((a, b) => ORDER[a.type] - ORDER[b.type]);
  const labelled = { ...layout, elements: shown };
  const cam = { cx: v.center[0], cy: v.center[1], z: 1 / v.scale / UNIT, w: d.w / UNIT, h: d.h / UNIT };
  const revs = layout.revisions ?? [];
  const latest = revs[revs.length - 1];
  const legend = legendEntries(layout, sheet);
  const tb = L.titleBlock;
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
      {/* The plan, clipped to its area. */}
      <svg x={d.x} y={d.y} width={d.w} height={d.h} viewBox={`0 0 ${cam.w} ${cam.h}`} overflow="hidden">
        <g transform={`matrix(${cam.z} 0 0 ${-cam.z} ${cam.w / 2 - cam.cx * cam.z} ${cam.h / 2 + cam.cy * cam.z})`}>
          {layout.site.boundary && !(sheet.hiddenTypes ?? []).length && (
            <polygon points={layout.site.boundary.map((q) => q.join(',')).join(' ')} className="fill-none stroke-muted-foreground/50" strokeWidth={1} strokeDasharray="8 6" vectorEffect="non-scaling-stroke" />
          )}
          {sorted.map((el) => <ElementShape key={el.id} layout={layout} el={el} state="normal" />)}
        </g>
        <Labels layout={labelled} cam={cam} />
        <DimensionMarks dims={ofType(labelled, 'dimension')} cam={cam} units={units} size={10} />
      </svg>
      <rect x={L.frame.x} y={L.frame.y} width={L.frame.w} height={L.frame.h} className="fill-none stroke-foreground" strokeWidth={0.5} />
      {line(L.frame.x, d.y + d.h, L.frame.x + L.frame.w, d.y + d.h, 0.5)}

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
        {text(tb.x + 1.5, tb.y + tb.h - 3.4, units === 'metric' ? 'Dimensions in millimetres. Check dimensions on site.' : 'Dimensions in feet and inches. Check dimensions on site.', 1.9, 'fill-muted-foreground')}
        {text(tb.x + 1.5, tb.y + tb.h - 1.2, 'Drawn with FinnDraw', 1.7, 'fill-muted-foreground')}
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

  useEffect(() => {
    if (!open) return;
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
  };
  const removeSheet = () => {
    if (!sheet) return;
    ed.updateLayout((l) => { l.sheets = (l.sheets ?? []).filter((s) => s.id !== sheet.id); if (!l.sheets.length) delete l.sheets; });
    const rest = saved.filter((s) => s.id !== sheet.id);
    setSheetId(rest[0]?.id ?? null);
    setDraft(rest.length ? null : newSheet({ drawnBy: sheet.drawnBy }));
  };

  const view = useMemo(() => (sheet ? sheetView(ed.layout, sheet) : null), [ed.layout, sheet, ed.rev]);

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
      onKeyDown={(e) => { if (e.key === 'Escape') close(); }}
    >
      <div className="flex min-h-0 flex-1 items-center justify-center overflow-auto bg-muted/40 p-4 md:p-8">
        <SheetSvg layout={ed.layout} sheet={sheet} units={ed.units} today={today()} className="max-h-full w-auto max-w-full shadow-lg ring-1 ring-border" />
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
                <SelectField label="Sheet" value={sheet.id} options={[...saved.map((s) => ({ value: s.id, label: s.title || 'Sheet' })), ...(draft && !saved.some((s) => s.id === draft.id) ? [{ value: draft.id, label: draft.title || 'Sheet' }] : [])]} onChange={(v) => { if (v !== draft?.id) { setSheetId(v); setDraft(null); } }} />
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
        <RevisionsSection />
      </aside>
      {printing && createPortal(
        <div className="fd-print-host"><SheetSvg layout={ed.layout} sheet={sheet} units={ed.units} today={today()} print /></div>,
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
