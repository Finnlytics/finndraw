import { cn } from '@/lib/utils';
import { dimensionGeometry, dimensionText, extensionLines } from '@/model/dimensions';
import type { Dimension, Point } from '@/model/types';
import type { Units } from '@/model/units';

/** Turns plan millimetres into the drawing's own units (screen pixels on the plan, quarter millimetres on a sheet). */
export interface DimCam { cx: number; cy: number; z: number; w: number; h: number }

const toS = (c: DimCam, p: Point): Point => [(p[0] - c.cx) * c.z + c.w / 2, c.h / 2 - (p[1] - c.cy) * c.z];

/** Text angles kept between -90 and 90 degrees, so figures never read upside down. */
const readable = (deg: number) => {
  let d = ((deg % 360) + 360) % 360;
  if (d > 180) d -= 360;
  if (d > 90.5) d -= 180;
  if (d < -89.5) d += 180;
  return d;
};

/**
 * Dimensions drawn in the view's own units, so ticks and figures stay one size at any zoom: on the plan in screen
 * pixels, on a printed sheet in quarter millimetres. Architectural ticks at each end of a figure; a running
 * dimension marks its first point with a small circle and writes each figure at its end, across the line.
 */
export function DimensionMarks({ dims, cam, units, selected, hover, size = 11 }: { dims: Dimension[]; cam: DimCam; units: Units; selected?: Set<string>; hover?: string | null; size?: number }) {
  const u = size / 11;
  return (
    <g className="pointer-events-none select-none">
      {dims.map((d) => {
        const g = dimensionGeometry(d);
        if (!g) return null;
        const sel = selected?.has(d.id), hov = hover === d.id;
        const stroke = sel ? 'stroke-select' : hov ? 'stroke-select/70' : 'stroke-dimension';
        const fill = sel ? 'fill-select' : 'fill-dimension';
        const a = toS(cam, g.line[0]), b = toS(cam, g.line[1]);
        const long = Math.hypot(b[0] - a[0], b[1] - a[1]);
        const ds: Point = [g.dir[0], -g.dir[1]], ns: Point = [g.normal[0], -g.normal[1]];
        // The side of the line away from what's measured, for the figures.
        const side = d.offsetMm < 0 ? -1 : 1;
        const out: Point = [ns[0] * side, ns[1] * side];
        const ext = extensionLines(g, (3 * u) / cam.z, (5 * u) / cam.z).map(([p, q]) => [toS(cam, p), toS(cam, q)] as [Point, Point]);
        const t = 4 * u;
        const slash: Point = [(ds[0] + ns[0]) * Math.SQRT1_2 * t, (ds[1] + ns[1]) * Math.SQRT1_2 * t];
        const feet = g.feet.map((f) => toS(cam, f));
        const running = d.dimensionType === 'running';
        const angle = readable(-g.textDeg);
        // Running figures are written across the line, reading away from it: turned half round when that reads upside down.
        const raw = (Math.atan2(out[1], out[0]) * 180) / Math.PI;
        const across = readable(raw);
        const flip = Math.abs(((across - raw + 540) % 360) - 180) > 1;
        const showText = long > 12 * u || g.segments.length === 1;
        let lastRun: Point = feet[0];
        return (
          <g key={d.id}>
            {ext.map(([p, q], i) => (p[0] === q[0] && p[1] === q[1] ? null : <line key={i} x1={p[0]} y1={p[1]} x2={q[0]} y2={q[1]} className={stroke} strokeWidth={0.75 * u} />))}
            <line x1={a[0] - ds[0] * 2 * u} y1={a[1] - ds[1] * 2 * u} x2={b[0] + ds[0] * 2 * u} y2={b[1] + ds[1] * 2 * u} className={stroke} strokeWidth={(sel || hov ? 1.75 : 1) * u} />
            {feet.map((f, i) => (running && i === 0
              ? <circle key={i} cx={f[0]} cy={f[1]} r={2.5 * u} className={cn('fill-none', stroke)} strokeWidth={u} />
              : <line key={i} x1={f[0] - slash[0]} y1={f[1] - slash[1]} x2={f[0] + slash[0]} y2={f[1] + slash[1]} className={stroke} strokeWidth={1.5 * u} />))}
            {showText && g.segments.map((sgm, i) => {
              const text = d.text && g.segments.length === 1 ? d.text : dimensionText(sgm.valueMm, units);
              const sa = toS(cam, sgm.a), sb = toS(cam, sgm.b);
              const room = Math.hypot(sb[0] - sa[0], sb[1] - sa[1]);
              if (running) {
                // Across the line, a figure needs about its height from the last one; one that doesn't fit is left off.
                const at = toS(cam, sgm.at);
                if (Math.hypot(at[0] - lastRun[0], at[1] - lastRun[1]) < size * 1.1) return null;
                lastRun = at;
                const p: Point = [at[0] + out[0] * 4 * u, at[1] + out[1] * 4 * u];
                return (
                  <text key={i} x={p[0]} y={p[1]} transform={`rotate(${across} ${p[0]} ${p[1]})`} textAnchor={flip ? 'end' : 'start'} dominantBaseline="middle"
                    className={cn(fill, 'stroke-canvas/80 font-sans')} fontSize={size} paintOrder="stroke" strokeWidth={3 * u}>{text}</text>
                );
              }
              // Along the line, a figure that's wider than its part of the line is left off (unless it's the only one).
              if (g.segments.length > 1 && room < text.length * size * 0.6 + 2 * u) return null;
              const at = toS(cam, sgm.at);
              const p: Point = [at[0] + out[0] * 7 * u, at[1] + out[1] * 7 * u];
              return (
                <text key={i} x={p[0]} y={p[1]} transform={`rotate(${angle} ${p[0]} ${p[1]})`} textAnchor="middle" dominantBaseline="middle"
                  className={cn(fill, 'stroke-canvas/80 font-sans')} fontSize={size} paintOrder="stroke" strokeWidth={3 * u}>{text}</text>
              );
            })}
            {showText && running && (() => {
              const p: Point = [feet[0][0] + out[0] * 4 * u, feet[0][1] + out[1] * 4 * u];
              return <text x={p[0]} y={p[1]} transform={`rotate(${across} ${p[0]} ${p[1]})`} textAnchor={flip ? 'end' : 'start'} dominantBaseline="middle" className={cn(fill, 'stroke-canvas/80 font-sans')} fontSize={size} paintOrder="stroke" strokeWidth={3 * u}>0</text>;
            })()}
          </g>
        );
      })}
    </g>
  );
}
