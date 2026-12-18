import { useMemo, useRef, useState } from 'react';
import { studyTime, thinReadings, valueAt } from '@/model/results';
import type { MappingStudy, TemperatureRange } from '@/model/types';

const W = 288, H = 156, PAD = { l: 30, r: 8, t: 10, b: 20 };
const deg = (v: number) => `${(Math.round(v * 10) / 10).toLocaleString('en-GB')} °C`;

/**
 * Every logger's readings over time: one logger picked out in the primary colour, the rest in a
 * muted tone behind it, and the zone's range as a band. Hover for the picked logger's reading at
 * a time; click to show the heat map at that time.
 */
export function LoggerChart({ study, focus, range, timeMs, onTime }: {
  study: MappingStudy;
  /** The logger to pick out. */
  focus: string | null;
  range?: TemperatureRange;
  /** The heat map's time, marked with a line. */
  timeMs?: number;
  onTime: (ms: number) => void;
}) {
  const svg = useRef<SVGSVGElement>(null);
  const [hover, setHover] = useState<number | null>(null);
  const r = study.results;
  // Month, day and time, in the study's zone (with its offset, so the hour the clocks go back reads both ways).
  const stamp = (ms: number) => studyTime(r, ms).slice(5);

  const data = useMemo(() => {
    if (!r) return null;
    const start = Date.parse(`${r.start}Z`);
    const series = r.series.filter((s) => s.t.length).map((s) => ({ id: s.loggerId, s, thin: thinReadings(s.t, s.c, 140) }));
    if (!series.length) return null;
    let t0 = Infinity, t1 = -Infinity, lo = Infinity, hi = -Infinity;
    for (const { thin } of series) {
      t0 = Math.min(t0, thin.t[0]); t1 = Math.max(t1, thin.t[thin.t.length - 1]);
      for (const c of thin.c) { lo = Math.min(lo, c); hi = Math.max(hi, c); }
    }
    if (range) { lo = Math.min(lo, range.minC); hi = Math.max(hi, range.maxC); }
    const pad = Math.max(0.5, (hi - lo) * 0.08);
    return { start, series, t0, t1: t1 > t0 ? t1 : t0 + 1, lo: lo - pad, hi: hi + pad };
  }, [r, range]);

  if (!r || !data) return null;
  const x = (t: number) => PAD.l + ((t - data.t0) / (data.t1 - data.t0)) * (W - PAD.l - PAD.r);
  const y = (c: number) => PAD.t + (1 - (c - data.lo) / (data.hi - data.lo)) * (H - PAD.t - PAD.b);
  const line = (t: number[], c: number[]) => t.map((v, i) => `${i ? 'L' : 'M'}${x(v).toFixed(1)} ${y(c[i]).toFixed(1)}`).join('');
  const picked = data.series.find((s) => s.id === focus);
  const label = study.loggers.find((l) => l.id === focus)?.label;
  // Round-numbered ticks, three to five of them.
  const step = [0.5, 1, 2, 5, 10, 20].find((v) => (data.hi - data.lo) / v <= 5) ?? 50;
  const ticks: number[] = [];
  for (let v = Math.ceil(data.lo / step) * step; v <= data.hi; v += step) ticks.push(Math.round(v * 10) / 10);
  const msAt = (px: number) => data.start + (data.t0 + ((px - PAD.l) / (W - PAD.l - PAD.r)) * (data.t1 - data.t0)) * 1000;
  const fromEvent = (e: React.MouseEvent) => {
    const b = svg.current!.getBoundingClientRect();
    const px = ((e.clientX - b.left) / b.width) * W;
    return Math.min(Math.max(px, PAD.l), W - PAD.r);
  };
  const hoverMs = hover === null ? null : msAt(hover);
  const hoverValue = hoverMs !== null && picked ? valueAt(r, picked.s, hoverMs) : undefined;
  const timeX = timeMs !== undefined ? x((timeMs - data.start) / 1000) : null;

  return (
    <figure className="space-y-1">
      <figcaption className="flex items-baseline justify-between text-xs">
        <span className="font-medium">{label ? `Logger ${label}` : 'Readings'}</span>
        <span className="text-muted-foreground">{data.series.length} loggers, °C</span>
      </figcaption>
      <div className="relative">
        <svg
          ref={svg}
          viewBox={`0 0 ${W} ${H}`}
          className="w-full cursor-crosshair select-none"
          role="img"
          aria-label={`Readings of ${data.series.length} loggers over time${label ? `, logger ${label} picked out` : ''}`}
          onPointerMove={(e) => setHover(fromEvent(e))}
          onPointerLeave={() => setHover(null)}
          onClick={(e) => onTime(Math.round(msAt(fromEvent(e)) / 60_000) * 60_000)}
        >
          {range && (
            <>
              <rect x={PAD.l} width={W - PAD.l - PAD.r} y={y(range.maxC)} height={Math.max(0, y(range.minC) - y(range.maxC))} className="fill-foreground/5" />
              {[range.minC, range.maxC].map((v) => <line key={v} x1={PAD.l} x2={W - PAD.r} y1={y(v)} y2={y(v)} className="stroke-muted-foreground/60" strokeDasharray="3 3" strokeWidth={1} />)}
            </>
          )}
          {ticks.map((v) => (
            <g key={v}>
              <line x1={PAD.l} x2={W - PAD.r} y1={y(v)} y2={y(v)} className="stroke-border" strokeWidth={0.5} />
              <text x={PAD.l - 4} y={y(v)} className="fill-muted-foreground text-[9px] tabular-nums" textAnchor="end" dominantBaseline="middle">{v.toLocaleString('en-GB')}</text>
            </g>
          ))}
          <text x={PAD.l} y={H - 4} className="fill-muted-foreground text-[9px] tabular-nums">{stamp(data.start + data.t0 * 1000)}</text>
          <text x={W - PAD.r} y={H - 4} className="fill-muted-foreground text-[9px] tabular-nums" textAnchor="end">{stamp(data.start + data.t1 * 1000)}</text>
          <g className="fill-none">
            {data.series.filter((s) => s !== picked).map((s) => <path key={s.id} d={line(s.thin.t, s.thin.c)} className="stroke-muted-foreground/35" strokeWidth={1} />)}
            {picked && <path d={line(picked.thin.t, picked.thin.c)} className="stroke-primary" strokeWidth={2} strokeLinejoin="round" />}
          </g>
          {timeX !== null && timeX >= PAD.l && timeX <= W - PAD.r && <line x1={timeX} x2={timeX} y1={PAD.t} y2={H - PAD.b} className="stroke-foreground/70" strokeWidth={1} />}
          {hover !== null && (
            <>
              <line x1={hover} x2={hover} y1={PAD.t} y2={H - PAD.b} className="stroke-muted-foreground" strokeWidth={0.75} strokeDasharray="2 2" />
              {hoverValue !== undefined && <circle cx={hover} cy={y(hoverValue)} r={4} className="fill-primary stroke-card" strokeWidth={2} />}
            </>
          )}
        </svg>
        {hover !== null && hoverMs !== null && (
          <div
            className="pointer-events-none absolute top-0 rounded-md border border-border bg-popover px-2 py-1 text-[11px] text-popover-foreground shadow-md"
            style={{ left: `${(hover / W) * 100}%`, transform: hover > W / 2 ? 'translateX(calc(-100% - 8px))' : 'translateX(8px)' }}
          >
            <div className="tabular-nums text-muted-foreground">{stamp(hoverMs)}</div>
            {label && <div className="tabular-nums">{label}: {hoverValue === undefined ? 'no reading' : deg(hoverValue)}</div>}
          </div>
        )}
      </div>
      <p className="text-[11px] text-muted-foreground">
        {range ? 'The band is the zone\'s range. ' : ''}Pick a logger in the table to show it. Click the chart to show the heat map at that time.
      </p>
    </figure>
  );
}
