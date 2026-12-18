import { useId } from 'react';
import { cn } from '@/lib/utils';
import { loggerPositions } from '@/model/mapping';
import { type PanelHeat, type ResultsView } from '@/model/report';
import { maxOf, studyRange, studyTime, studyZoneText, thinReadings } from '@/model/results';
import { PAPERS, type Rect } from '@/model/sheet';
import type { Layout, PaperSize, Point } from '@/model/types';
import { HeatCells } from './PlanView';

/** Text cut to fit a width on the sheet, at a size in millimetres, as the rest of the sheet cuts it. */
const fit = (t: string, w: number, size: number) => (t.length * size * 0.55 > w ? `${t.slice(0, Math.max(3, Math.floor(w / (size * 0.55)) - 1))}…` : t);
const n1 = (v: number) => (Math.round(v * 10) / 10).toLocaleString('en-GB');

/** A heat map's cells over its zone on a sheet's plan, in plan millimetres. */
export function SheetHeatCells({ heat }: { heat: PanelHeat }) {
  const clip = `sheet-heat-${useId().replace(/[^a-zA-Z0-9]/g, '')}`;
  if (!heat.zone || !heat.grid) return null;
  return <HeatCells polygon={heat.zone.polygon} grid={heat.grid} lo={heat.lo} hi={heat.hi} clip={clip} />;
}

/**
 * Each logger position's figure on a sheet's heat map above its dot, and its label below it, at a set distance on the
 * paper so they don't run into each other at any scale (the plan's own label for the position is left off). In the
 * plan's label units, a quarter of a millimetre on the paper. A figure outside the range is bold, in the warning colour.
 */
export function SheetHeatValues({ heat, cam, keep }: {
  heat: PanelHeat; cam: { cx: number; cy: number; z: number; w: number; h: number }; keep?: (p: Point) => boolean;
}) {
  const dot = 350 * cam.z;
  const at = (q: Point): Point => [cam.w / 2 + (q[0] - cam.cx) * cam.z, cam.h / 2 - (q[1] - cam.cy) * cam.z];
  const shown = (q: Point) => !keep || keep(q);
  return (
    <g className="pointer-events-none select-none">
      {heat.points.filter((p) => shown(p.position)).map((p) => {
        const [x, y] = at(p.position);
        return (
          <text key={p.prefix + p.position.join(',')} x={x} y={y - dot - 3} fontSize={10} textAnchor="middle" paintOrder="stroke" strokeWidth={3}
            fontWeight={p.outside ? 700 : 600} className={cn('font-sans stroke-background', p.outside ? 'fill-destructive' : 'fill-foreground')}>
            {n1(p.value)}
          </text>
        );
      })}
      {loggerPositions(heat.study).filter((g) => shown(g.position)).map((g) => {
        const [x, y] = at(g.position);
        return <text key={g.prefix + g.position.join(',')} x={x} y={y + dot + 9} fontSize={8} textAnchor="middle" paintOrder="stroke" strokeWidth={3} className="fill-logger stroke-background font-sans">{g.prefix}</text>;
      })}
    </g>
  );
}

/**
 * A study's results beside the plan: its summary, the heat map's colour scale, a row for every logger (down as many
 * columns as the view takes) and a chart of the readings where there's room, laid out by `resultsLayout`. When some
 * loggers don't fit, the line after the last says how many and on which paper they would.
 */
export function SheetResultsView({ rv, layout, fitsOn }: { rv: ResultsView; layout: Layout; fitsOn?: PaperSize }) {
  const L = rv.layout;
  const f = L.font;
  const gradient = `heat-ramp-${useId().replace(/[^a-zA-Z0-9]/g, '')}`;
  const pad = f * 1.2;
  const text = (x: number, y: number, s: string, cls = 'fill-foreground', o: { anchor?: 'start' | 'end' | 'middle'; weight?: number; size?: number } = {}) => (
    <text x={x} y={y} fontSize={o.size ?? f} textAnchor={o.anchor} fontWeight={o.weight} className={cn('font-sans', cls)}>{s}</text>
  );
  let line = 0;
  const lastTable = L.tables[L.tables.length - 1];
  return (
    <g>
      {/* The summary */}
      {L.summary.map((s, i) => {
        const y0 = L.summaryRect.y + (line + 0.75) * L.lineH;
        line += s.lines.length;
        return (
          <g key={i}>
            {text(L.summaryRect.x, y0, s.label, 'fill-muted-foreground')}
            {s.lines.map((v, k) => <g key={k}>{text(L.summaryRect.x + L.labelW, y0 + k * L.lineH, fit(v, L.summaryRect.w - L.labelW, f), s.flag ? 'fill-destructive' : 'fill-foreground', { weight: s.flag ? 600 : undefined })}</g>)}
          </g>
        );
      })}

      {/* The heat map's colour scale */}
      {L.legend && rv.heat && (
        <g>
          <defs>
            <linearGradient id={gradient}>
              <stop offset="0" style={{ stopColor: 'hsl(var(--fd-heat-cold))' }} />
              <stop offset="0.5" style={{ stopColor: 'hsl(var(--fd-heat-mid))' }} />
              <stop offset="1" style={{ stopColor: 'hsl(var(--fd-heat-hot))' }} />
            </linearGradient>
          </defs>
          {text(L.legend.x, L.legend.y + L.lineH * 0.75, fit(`Heat map on the plan: ${rv.heat.text}`, L.summaryRect.w, f), 'fill-foreground', { weight: 600 })}
          <rect x={L.legend.x} y={L.legend.y + L.lineH} width={L.legend.w} height={2.4} fill={`url(#${gradient})`} opacity={0.6} className="stroke-foreground/40" strokeWidth={0.1} />
          {text(L.legend.x, L.legend.y + L.lineH + 2.4 + L.lineH * 0.8, `${n1(rv.heat.lo)} °C`, 'fill-muted-foreground')}
          {text(L.legend.x + L.legend.w, L.legend.y + L.lineH + 2.4 + L.lineH * 0.8, `${n1(rv.heat.hi)} °C`, 'fill-muted-foreground', { anchor: 'end' })}
          {text(L.legend.x + L.legend.w / 2, L.legend.y + L.lineH + 2.4 + L.lineH * 0.8, `across ${rv.heat.across}`, 'fill-muted-foreground', { anchor: 'middle' })}
        </g>
      )}

      {/* The loggers, down the columns */}
      {L.tables.map((t, ti) => (
        <g key={ti}>
          {L.columns.map((c) => <g key={c.key}>{text(c.end ? t.x + c.x + c.w - pad / 2 : t.x + c.x, t.y + L.headH * 0.7, fit(c.head, c.w - pad / 2, f), 'fill-muted-foreground', { anchor: c.end ? 'end' : 'start', weight: 600 })}</g>)}
          <line x1={t.x} y1={t.y + L.headH} x2={t.x + Math.min(t.w, L.columns.reduce((a, c) => a + c.w, 0))} y2={t.y + L.headH} className="stroke-foreground" strokeWidth={0.2} />
          {rv.report.rows.slice(t.from, t.to).map((r, k) => {
            const y = t.y + L.headH + k * L.rowH;
            return (
              <g key={r.loggerId}>
                {(t.from + k) % 2 === 1 && <rect x={t.x} y={y} width={L.columns.reduce((a, c) => a + c.w, 0)} height={L.rowH} className="fill-muted" />}
                {L.columns.map((c) => {
                  const flag = (c.key === 'low' && r.low) || (c.key === 'high' && r.high) || (c.key === 'outside' && r.outside);
                  const muted = r.none && c.key === 'file';
                  return (
                    <g key={c.key}>
                      {text(c.end ? t.x + c.x + c.w - pad / 2 : t.x + c.x, y + L.rowH * 0.74, fit(r.cells[c.key], c.w - pad / 2, f),
                        flag ? 'fill-destructive' : muted ? 'fill-muted-foreground' : 'fill-foreground', { anchor: c.end ? 'end' : 'start', weight: flag || c.key === 'logger' ? 600 : undefined })}
                    </g>
                  );
                })}
              </g>
            );
          })}
        </g>
      ))}
      {L.shown < L.total && lastTable && text(
        lastTable.x, lastTable.y + L.headH + (lastTable.to - lastTable.from + 0.75) * L.rowH,
        fit(`${L.total - L.shown} more ${L.total - L.shown === 1 ? 'logger doesn\'t' : 'loggers don\'t'} fit here${fitsOn ? `: on ${PAPERS[fitsOn].label} they all do` : ': print on bigger paper for every logger'}`, lastTable.w, f),
        'fill-destructive', { weight: 600 },
      )}

      {L.chart && <SheetChart rv={rv} layout={layout} r={L.chart} font={f} />}
    </g>
  );
}

/**
 * Every logger's readings over time, small, for a sheet: the warmest logger darker over the rest, the zone's range as
 * dashed lines, the heat map's time when it's at a time, and the first and last times in the study's zone with their
 * offsets. Long studies are thinned to each stretch's lowest and highest, as the editor's chart is.
 */
function SheetChart({ rv, layout, r, font }: { rv: ResultsView; layout: Layout; r: Rect; font: number }) {
  const res = rv.study.results;
  if (!res) return null;
  const range = studyRange(layout, rv.study);
  const start = Date.parse(`${res.start}Z`);
  const pad = { l: font * 3.4, r: 1, t: font * 1.8, b: font * 2.2 };
  const w = r.w - pad.l - pad.r, h = r.h - pad.t - pad.b;
  const series = res.series.filter((s) => s.t.length).map((s) => ({ id: s.loggerId, maxC: maxOf(s.c), thin: thinReadings(s.t, s.c, Math.max(40, Math.round(w * 1.5))) }));
  if (!series.length || w <= 10 || h <= 10) return null;
  let t0 = Infinity, t1 = -Infinity, lo = Infinity, hi = -Infinity;
  for (const { thin } of series) {
    t0 = Math.min(t0, thin.t[0]); t1 = Math.max(t1, thin.t[thin.t.length - 1]);
    for (const c of thin.c) { lo = Math.min(lo, c); hi = Math.max(hi, c); }
  }
  if (range) { lo = Math.min(lo, range.minC); hi = Math.max(hi, range.maxC); }
  const yPad = Math.max(0.5, (hi - lo) * 0.08);
  lo -= yPad; hi += yPad;
  if (t1 <= t0) t1 = t0 + 1;
  const x = (t: number) => r.x + pad.l + ((t - t0) / (t1 - t0)) * w;
  const y = (c: number) => r.y + pad.t + (1 - (c - lo) / (hi - lo)) * h;
  const path = (t: number[], c: number[]) => t.map((v, i) => `${i ? 'L' : 'M'}${x(v).toFixed(2)} ${y(c[i]).toFixed(2)}`).join('');
  const warmest = series.reduce((a, b) => (b.maxC > a.maxC ? b : a));
  const label = rv.study.loggers.find((l) => l.id === warmest.id)?.label ?? '';
  const step = [0.5, 1, 2, 5, 10, 20].find((v) => (hi - lo) / v <= 5) ?? 50;
  const ticks: number[] = [];
  for (let v = Math.ceil(lo / step) * step; v <= hi; v += step) ticks.push(Math.round(v * 10) / 10);
  const heat = rv.heat;
  const timeX = heat?.mode === 'time' && heat.timeMs !== undefined ? x((heat.timeMs - start) / 1000) : null;
  const small = font * 0.85;
  const positions = loggerPositions(rv.study).length;
  return (
    <g>
      <text x={r.x} y={r.y + font} fontSize={font} fontWeight={600} className="fill-foreground font-sans">
        Readings, °C<tspan fontWeight={400} className="fill-muted-foreground">{` ${series.length} loggers at ${positions} ${positions === 1 ? 'place' : 'places'}; ${label}, the warmest, darker`}</tspan>
      </text>
      {ticks.map((v) => (
        <g key={v}>
          <line x1={r.x + pad.l} x2={r.x + pad.l + w} y1={y(v)} y2={y(v)} className="stroke-border" strokeWidth={0.1} />
          <text x={r.x + pad.l - 0.8} y={y(v) + small * 0.35} fontSize={small} textAnchor="end" className="fill-muted-foreground font-sans">{v.toLocaleString('en-GB')}</text>
        </g>
      ))}
      {range && [range.minC, range.maxC].map((v) => <line key={v} x1={r.x + pad.l} x2={r.x + pad.l + w} y1={y(v)} y2={y(v)} className="stroke-foreground" strokeWidth={0.2} strokeDasharray="1.2 0.8" />)}
      <g className="fill-none">
        {series.filter((s) => s !== warmest).map((s) => <path key={s.id} d={path(s.thin.t, s.thin.c)} className="stroke-muted-foreground/50" strokeWidth={0.12} />)}
        <path d={path(warmest.thin.t, warmest.thin.c)} className="stroke-foreground" strokeWidth={0.3} strokeLinejoin="round" />
      </g>
      {timeX !== null && timeX >= r.x + pad.l && timeX <= r.x + pad.l + w && <line x1={timeX} x2={timeX} y1={r.y + pad.t} y2={r.y + pad.t + h} className="stroke-foreground" strokeWidth={0.25} strokeDasharray="0.6 0.6" />}
      <rect x={r.x + pad.l} y={r.y + pad.t} width={w} height={h} className="fill-none stroke-foreground/60" strokeWidth={0.15} />
      <text x={r.x + pad.l} y={r.y + r.h - 0.4} fontSize={small} className="fill-muted-foreground font-sans">{studyTime(res, start + t0 * 1000)}</text>
      <text x={r.x + pad.l + w} y={r.y + r.h - 0.4} fontSize={small} textAnchor="end" className="fill-muted-foreground font-sans">{studyTime(res, start + t1 * 1000)}</text>
      {range && w > 56 && <text x={r.x + pad.l + w / 2} y={r.y + r.h - 0.4} fontSize={small} textAnchor="middle" className="fill-muted-foreground font-sans">{w > 90 ? `Dashed: the range. ${studyZoneText(res)}` : 'Dashed: the range'}</text>}
    </g>
  );
}
