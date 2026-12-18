import { memo, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeftRight, Check, Cross, FolderOpen, ImagePlus, LayoutGrid, Snowflake, Split, SquarePen, Warehouse, X } from 'lucide-react';
import { SAMPLES, type SampleId } from '@/editor/samples';
import { type HeatGrid, heatGrid, heatPoints, heatScale, studyTime } from '@/model/results';
import { type ChangeKind, compareLayouts, comparisonMarks } from '@/model/compare';
import { STAIR_GOING_MM, buildingEdge, columnFootprints, doorPlace, findElement, mezzanineStairs, ofType, outlines, rowCells, sorterDestinations, stripQuads } from '@/model/geometry';
import { underlayCorners } from '@/model/underlay';
import { cadCorners } from '@/model/cad';
import { sweptLegs, sweptPath } from '@/model/swept';
import { sweptHits } from '@/model/yard';
import { loggerPositions } from '@/model/mapping';
import { UPRIGHT_MM, rackRows, runLength, throughLanes } from '@/model/racking';
import type { CadPath, CadUnderlay, Element, Layout, Point, ZoneType } from '@/model/types';
import { add, area, centroid, edges, rectCorners, rotate, scale, sub } from '@/model/vec2';
import { cn } from '@/lib/utils';
import type { Editor } from '@/editor/editor';
import { gridStep } from '@/editor/snap';
import { type LineTone, type Overlay, type PtrEvt, pickElement, vertices } from '@/editor/tools';
import { useEditor } from './useEditor';
import { FrameButton } from './FrameButton';
import { DimensionMarks } from './Dimensions';
import { FloatingToolOptions } from './Sidebar';

/** Classes per zone type. Written out in full so Tailwind finds them. */
export const ZONE_CLASS: Record<ZoneType, { fill: string; stroke: string; text: string }> = {
  ambient: { fill: 'fill-zone-ambient/15', stroke: 'stroke-zone-ambient', text: 'fill-zone-ambient' },
  chilled: { fill: 'fill-zone-chilled/15', stroke: 'stroke-zone-chilled', text: 'fill-zone-chilled' },
  frozen: { fill: 'fill-zone-frozen/15', stroke: 'stroke-zone-frozen', text: 'fill-zone-frozen' },
  quarantine: { fill: 'fill-zone-quarantine/15', stroke: 'stroke-zone-quarantine', text: 'fill-zone-quarantine' },
  returns: { fill: 'fill-zone-returns/15', stroke: 'stroke-zone-returns', text: 'fill-zone-returns' },
  unknown_goods: { fill: 'fill-zone-unknown/15', stroke: 'stroke-zone-unknown', text: 'fill-zone-unknown' },
  restricted: { fill: 'fill-zone-restricted/15', stroke: 'stroke-zone-restricted', text: 'fill-zone-restricted' },
  staging: { fill: 'fill-zone-staging/15', stroke: 'stroke-zone-staging', text: 'fill-zone-staging' },
  cross_dock: { fill: 'fill-zone-crossdock/15', stroke: 'stroke-zone-crossdock', text: 'fill-zone-crossdock' },
  hazardous: { fill: 'fill-zone-hazardous/15', stroke: 'stroke-zone-hazardous', text: 'fill-zone-hazardous' },
  pick: { fill: 'fill-zone-pick/15', stroke: 'stroke-zone-pick', text: 'fill-zone-pick' },
  bulk: { fill: 'fill-zone-bulk/15', stroke: 'stroke-zone-bulk', text: 'fill-zone-bulk' },
  receiving: { fill: 'fill-zone-receiving/15', stroke: 'stroke-zone-receiving', text: 'fill-zone-receiving' },
  packing: { fill: 'fill-zone-packing/15', stroke: 'stroke-zone-packing', text: 'fill-zone-packing' },
  dispatch: { fill: 'fill-zone-dispatch/15', stroke: 'stroke-zone-dispatch', text: 'fill-zone-dispatch' },
};

const DOOR_CLASS = {
  dock: 'fill-door-dock', roller_shutter: 'fill-door-roller', personnel: 'fill-door-personnel', high_speed: 'fill-door-roller',
  strip_curtain: 'fill-door-roller/50', cold_room: 'fill-door-personnel',
};

const TONE_CLASS: Record<LineTone, string> = {
  x: 'stroke-axis-x', y: 'stroke-axis-y', inference: 'stroke-accent', plain: 'stroke-foreground', guide: 'stroke-guide',
  track: 'stroke-muted-foreground', preview: 'stroke-primary',
};

const MARKER_CLASS: Record<string, string> = {
  endpoint: 'fill-snap-endpoint', midpoint: 'fill-snap-midpoint', intersection: 'fill-snap-endpoint', edge: 'fill-snap-edge',
  guide: 'fill-guide', track: 'fill-accent', close: 'fill-primary',
};

const pts = (p: Point[]) => p.map((q) => `${q[0]},${q[1]}`).join(' ');
const pathOf = (polys: Point[][], closed = true) =>
  polys.map((p) => `M${p.map((q) => `${q[0]} ${q[1]}`).join(' L')}${closed ? ' Z' : ''}`).join(' ');

const NS = { vectorEffect: 'non-scaling-stroke' } as const;

/** One element drawn on the plan, in plan millimetres. */
export function ElementShape({ layout, el, state }: { layout: Layout; el: Element; state: 'normal' | 'selected' | 'hover' | 'ghost' }) {
  const sel = state === 'selected', hov = state === 'hover', ghost = state === 'ghost';
  const edge = sel ? 'stroke-select' : hov ? 'stroke-select/70' : undefined;
  const w = sel ? 2.5 : hov ? 2 : 1;
  const g = cn(ghost && 'opacity-60');
  switch (el.type) {
    case 'building': {
      const t = el.wallThicknessMm;
      const quads = edges(el.outline).map(([a, b], i) => {
        const e = buildingEdge(el, i);
        if (!e) return [a, b, b, a] as Point[];
        return [a, b, add(b, scale(e.inward, t)), add(a, scale(e.inward, t))] as Point[];
      });
      return (
        <g className={g}>
          <polygon points={pts(el.outline)} className={cn('fill-floor/30', edge ?? 'stroke-wall')} strokeWidth={w} {...NS} />
          <path d={pathOf(quads)} className="fill-wall stroke-none" />
        </g>
      );
    }
    case 'zone': {
      const c = ZONE_CLASS[el.zoneType];
      return <polygon points={pts(el.polygon)} className={cn(c.fill, edge ?? c.stroke, g)} strokeWidth={w} strokeDasharray={sel ? undefined : '6 4'} {...NS} />;
    }
    case 'racking_run': {
      const L = runLength(el);
      const toW = (x: number, y: number) => add(el.position, rotate([x, y], el.rotationDeg));
      const rows = rackRows(el);
      const rects = rows.map((r) => [toW(0, r.y0), toW(L, r.y0), toW(L, r.y1), toW(0, r.y1)]);
      const dividers: Point[][] = [];
      for (const r of rows) for (let b = 1; b < el.bays; b++) dividers.push([toW(b * el.bayWidthMm, r.y0), toW(b * el.bayWidthMm, r.y1)]);
      // Carton flow shows its lanes; a lane between bay lines is a bin.
      const lanes: Point[][] = [];
      const per = Math.max(1, Math.floor(el.positionsPerLevel));
      if (el.rackingType === 'carton_flow' && per > 1) {
        for (const r of rows) {
          for (let b = 0; b < el.bays; b++) {
            for (let p = 1; p < per; p++) {
              const x = b * el.bayWidthMm + UPRIGHT_MM / 2 + (p * (el.bayWidthMm - UPRIGHT_MM)) / per;
              lanes.push([toW(x, r.y0), toW(x, r.y1)]);
            }
          }
        }
      }
      // The faces stock is worked from: drive-through lanes from both ends.
      const fronts: Point[][] = rows.map((r) => (r.face === 'front' ? [toW(0, r.y0), toW(L, r.y0)] : [toW(0, r.y1), toW(L, r.y1)]));
      if (throughLanes(el) && rows.length === 1) fronts.push([toW(0, rows[0].y1), toW(L, rows[0].y1)]);
      // Mobile racking's base, drawn as its rails under the run.
      const rails: Point[][] = el.rackingType === 'mobile'
        ? rows.flatMap((r) => [[toW(0, r.y0 + 150), toW(L, r.y0 + 150)], [toW(0, r.y1 - 150), toW(L, r.y1 - 150)]])
        : [];
      return (
        <g className={g}>
          <path d={pathOf(rects)} className={cn('fill-rack-upright/20', edge ?? 'stroke-rack-upright')} strokeWidth={w} {...NS} />
          <path d={pathOf(dividers, false)} className="fill-none stroke-rack-upright/60" strokeWidth={0.75} {...NS} />
          {lanes.length > 0 && <path d={pathOf(lanes, false)} className="fill-none stroke-rack-upright/35" strokeWidth={0.5} {...NS} />}
          {rails.length > 0 && <path d={pathOf(rails, false)} className="fill-none stroke-rack-beam/60" strokeWidth={0.75} strokeDasharray="6 4" {...NS} />}
          <path d={pathOf(fronts, false)} className="fill-none stroke-rack-beam" strokeWidth={2} {...NS} />
          {/* Pick-to-light: a dotted line along the lit faces. */}
          {el.pickToLight && <path d={pathOf(fronts, false)} className="fill-none stroke-equipment" strokeWidth={3} strokeDasharray="1 5" strokeLinecap="round" {...NS} />}
        </g>
      );
    }
    case 'aisle': {
      const q = stripQuads([el.start, el.end], el.widthMm);
      return (
        <g className={g}>
          <path d={pathOf(q)} className={cn('fill-aisle/10', edge ?? 'stroke-aisle/60')} strokeWidth={w} strokeDasharray={sel ? undefined : '3 5'} {...NS} />
          <line x1={el.start[0]} y1={el.start[1]} x2={el.end[0]} y2={el.end[1]} className="stroke-aisle/50" strokeWidth={1} strokeDasharray="12 8" {...NS} />
        </g>
      );
    }
    case 'door': {
      const p = doorPlace(layout, el);
      if (!p) return null;
      const t = Math.max(p.thicknessMm, 200);
      const frame = [sub(p.a, scale(p.edge.inward, t * 0.25)), sub(p.b, scale(p.edge.inward, t * 0.25)), add(p.b, scale(p.edge.inward, t)), add(p.a, scale(p.edge.inward, t))];
      const lev = el.leveller;
      const levPoly = lev && (() => {
        const half = scale(p.edge.dir, lev.widthMm / 2);
        const c0 = add(p.center, scale(p.edge.inward, t)), c1 = add(c0, scale(p.edge.inward, lev.lengthMm));
        return [sub(c0, half), add(c0, half), add(c1, half), sub(c1, half)];
      })();
      return (
        <g className={g}>
          {levPoly && <polygon points={pts(levPoly)} className={cn('fill-leveller/70', edge ?? 'stroke-leveller')} strokeWidth={w} {...NS} />}
          <polygon points={pts(frame)} className={cn(DOOR_CLASS[el.doorType], edge ?? 'stroke-none')} strokeWidth={w} {...NS} />
        </g>
      );
    }
    case 'wall': {
      const q = stripQuads([el.start, el.end], el.thicknessMm);
      const mesh = el.wallType === 'mesh';
      return <path d={pathOf(q)} className={cn(mesh ? 'fill-none' : 'fill-wall', edge ?? 'stroke-wall', g)} strokeWidth={mesh ? 1.5 : w} strokeDasharray={mesh ? '2 3' : undefined} {...NS} />;
    }
    case 'column':
    case 'column_grid': {
      const list = columnFootprints(el);
      return <path d={pathOf(list)} className={cn('fill-column', edge ?? 'stroke-column', g)} strokeWidth={sel || hov ? 3 : 1} {...NS} />;
    }
    case 'gate': {
      const b = add(el.position, rotate([el.widthMm, 0], el.rotationDeg));
      const post = (c: Point) => rectCorners(c, el.rotationDeg, -250, -250, 250, 250);
      return (
        <g className={g}>
          <path d={pathOf(outlines(layout, el))} className={cn('fill-gate/10', edge ?? 'stroke-none')} strokeWidth={w} {...NS} />
          <line x1={el.position[0]} y1={el.position[1]} x2={b[0]} y2={b[1]} className="stroke-gate" strokeWidth={3} {...NS} />
          <path d={pathOf([post(el.position), post(b)])} className="fill-gate" />
        </g>
      );
    }
    case 'parking':
    case 'trailer_bays':
    case 'marshalling_lanes': {
      const lane = el.type === 'marshalling_lanes';
      const cells = lane
        ? rowCells(el.position, el.rotationDeg, el.count, el.laneWidthMm, el.laneLengthMm)
        : rowCells(el.position, el.rotationDeg, el.count, el.bayWidthMm, el.bayDepthMm);
      return (
        <g className={g}>
          <path d={pathOf(cells)} className={cn(lane ? 'fill-zone-staging/10' : 'fill-parking/40', 'stroke-marking/80')} strokeWidth={1} strokeDasharray={lane ? '4 3' : undefined} {...NS} />
          {(sel || hov) && <path d={pathOf(outlines(layout, el))} className={cn('fill-none', edge)} strokeWidth={w} {...NS} />}
        </g>
      );
    }
    case 'area':
      return <polygon points={pts(el.polygon)} className={cn('fill-area/15', edge ?? 'stroke-area', g)} strokeWidth={w} strokeDasharray={sel ? undefined : '2 3'} {...NS} />;
    case 'mezzanine': {
      const deck = rectCorners(el.position, el.rotationDeg, 0, 0, el.widthMm, el.depthMm);
      const stairs = mezzanineStairs(el);
      // Step lines across each flight.
      const treads: Point[][] = stairs.flatMap((st) => Array.from({ length: Math.min(st.steps, 40) }, (_, k) => {
        const c = add(st.foot, scale(st.up, k * STAIR_GOING_MM));
        return [sub(c, scale(st.along, st.widthMm / 2)), add(c, scale(st.along, st.widthMm / 2))];
      }));
      return (
        <g className={g}>
          <polygon points={pts(deck)} className={cn('fill-mezzanine/20', edge ?? 'stroke-mezzanine')} strokeWidth={w} {...NS} />
          <line x1={deck[0][0]} y1={deck[0][1]} x2={deck[2][0]} y2={deck[2][1]} className="stroke-mezzanine/50" strokeWidth={1} {...NS} />
          <line x1={deck[1][0]} y1={deck[1][1]} x2={deck[3][0]} y2={deck[3][1]} className="stroke-mezzanine/50" strokeWidth={1} {...NS} />
          {stairs.map((st, i) => <polygon key={i} points={pts(st.footprint)} className={cn('fill-mezzanine/30', edge ?? 'stroke-mezzanine')} strokeWidth={1} {...NS} />)}
          <path d={pathOf(treads, false)} className="fill-none stroke-mezzanine/70" strokeWidth={0.75} {...NS} />
        </g>
      );
    }
    case 'conveyor': {
      if (el.conveyorType === 'spiral') {
        const c = el.points[0];
        if (!c) return null;
        const r = (el.diameterMm ?? 2000) / 2;
        return (
          <g className={g}>
            <circle cx={c[0]} cy={c[1]} r={r} className={cn('fill-conveyor/25', edge ?? 'stroke-conveyor')} strokeWidth={w} {...NS} />
            <circle cx={c[0]} cy={c[1]} r={Math.max(r - el.widthMm, 50)} className="fill-none stroke-conveyor/60" strokeWidth={1} {...NS} />
          </g>
        );
      }
      const d = `M${el.points.map((p) => `${p[0]} ${p[1]}`).join(' L')}`;
      const chutes = sorterDestinations(el).map((x) => x.polygon);
      return (
        <g className={g}>
          {chutes.length > 0 && <path d={pathOf(chutes)} className={cn('fill-conveyor/15', edge ?? 'stroke-conveyor/60')} strokeWidth={1} {...NS} />}
          <path d={pathOf(stripQuads(el.points, el.widthMm))} className={cn('fill-conveyor/30', edge ?? 'stroke-conveyor')} strokeWidth={w} {...NS} />
          <path d={d} className="fill-none stroke-conveyor/70" strokeWidth={1} strokeDasharray={el.conveyorType === 'roller' ? '2 3' : el.sorter ? '10 3 2 3' : undefined} {...NS} />
        </g>
      );
    }
    case 'equipment': {
      if (el.shape === 'cylinder') {
        return <circle cx={el.position[0]} cy={el.position[1]} r={el.widthMm / 2} className={cn('fill-equipment/40', edge ?? 'stroke-equipment', g)} strokeWidth={w} {...NS} />;
      }
      const q = outlines(layout, el)[0];
      // A line along the front, the side people work from.
      return (
        <g className={g}>
          <polygon points={pts(q)} className={cn('fill-equipment/40', edge ?? 'stroke-equipment')} strokeWidth={w} {...NS} />
          <line x1={q[0][0]} y1={q[0][1]} x2={q[1][0]} y2={q[1][1]} className="stroke-equipment" strokeWidth={2.5} {...NS} />
        </g>
      );
    }
    case 'mapping_study':
      return (
        <g className={g}>
          {loggerPositions(el).map((gr) => (
            <circle
              key={gr.prefix + gr.position.join(',')}
              cx={gr.position[0]}
              cy={gr.position[1]}
              r={350}
              className={cn(gr.loggers[0].purpose && gr.loggers[0].purpose !== 'grid' ? 'fill-logger/60' : 'fill-logger', edge ?? 'stroke-canvas')}
              strokeWidth={sel || hov ? 2 : 1}
              {...NS}
            />
          ))}
        </g>
      );
    case 'underlay':
    case 'cad_underlay':
      // Drawn by UnderlayLayer, under everything else.
      return null;
    case 'kerb': {
      if (el.closed && el.points.length > 2) {
        return <polygon points={pts(el.points)} className={cn('fill-kerb/25', edge ?? 'stroke-kerb', g)} strokeWidth={sel || hov ? w : 1.5} {...NS} />;
      }
      const d = `M${el.points.map((p) => `${p[0]} ${p[1]}`).join(' L')}`;
      return (
        <g className={g}>
          <path d={d} className={cn('fill-none', sel ? 'stroke-select' : hov ? 'stroke-select/70' : 'stroke-kerb')} strokeWidth={Math.max(el.widthMm, 1)} strokeLinejoin="round" />
          <path d={d} className="fill-none stroke-kerb" strokeWidth={1.5} {...NS} />
        </g>
      );
    }
    case 'swept_path': {
      const r = sweptPath(el);
      const bodies: Point[][] = r.poses.flatMap((p) => (p.trailer ? [p.tractor, p.trailer] : [p.tractor]));
      const last = r.poses[r.poses.length - 1];
      // Where the vehicle stopped to change direction: the last pose of each leg but the last.
      const stops = r.poses.filter((p, i) => i + 1 < r.poses.length && !!p.reverse !== !!r.poses[i + 1].reverse);
      const legs = sweptLegs(el);
      const hits = ghost ? [] : sweptHits(layout, el);
      const line = (p: Point[]) => `M${p.map((q) => `${q[0]} ${q[1]}`).join(' L')}`;
      return (
        <g className={g}>
          {/* One path of every position the body takes: with nonzero filling, the overlaps fill once. */}
          <path d={pathOf(bodies)} className="fill-swept/15 stroke-none" fillRule="nonzero" />
          {r.tracks.map((t, i) => <path key={i} d={line(t)} className="fill-none stroke-swept/70" strokeWidth={1} {...NS} />)}
          <path d={line(r.path)} className={cn('fill-none', edge ?? 'stroke-swept')} strokeWidth={sel || hov ? 2.5 : 1.5} {...NS} />
          <path d={line(el.points)} className="fill-none stroke-swept/50" strokeWidth={1} strokeDasharray="6 4" {...NS} />
          {/* Later legs: reversing, the back of the vehicle's line dash-dot; forwards again, the steering axle's. */}
          {r.legs.map((leg, i) => (
            <path key={i} d={line(leg.path)} className={cn('fill-none', edge ?? 'stroke-swept')} strokeWidth={sel || hov ? 2.5 : 1.5} strokeDasharray={'turn' in leg ? '14 5 3 5' : undefined} {...NS} />
          ))}
          {legs.slice(1).map((leg, i) => (
            <path key={i} d={line([legs[i].points[legs[i].points.length - 1], ...leg.points])} className="fill-none stroke-swept/40" strokeWidth={1} strokeDasharray="2 4" {...NS} />
          ))}
          {stops.map((stop, i) => (
            <path key={i} d={pathOf(stop.trailer ? [stop.tractor, stop.trailer] : [stop.tractor])} className="fill-none stroke-swept/70" strokeWidth={1} strokeDasharray="4 3" {...NS} />
          ))}
          {last && <path d={pathOf(last.trailer ? [last.tractor, last.trailer] : [last.tractor])} className="fill-swept/30 stroke-swept" strokeWidth={1.5} {...NS} />}
          {hits.map((h, i) => (
            <path key={i} d={pathOf([h.part === 'trailer' ? h.pose.trailer! : h.pose.tractor])} className="fill-destructive/25 stroke-destructive" strokeWidth={1.5} {...NS} />
          ))}
        </g>
      );
    }
    case 'road': {
      const d = `M${el.points.map((p) => `${p[0]} ${p[1]}`).join(' L')}`;
      return (
        <g className={g}>
          <path d={d} className={cn('fill-none', sel ? 'stroke-select/80' : hov ? 'stroke-select/50' : 'stroke-road')} strokeWidth={el.widthMm} strokeLinejoin="round" />
          <path d={d} className="fill-none stroke-marking/70" strokeWidth={1.5} strokeDasharray="10 10" {...NS} />
        </g>
      );
    }
  }
}

/** Every element, in drawing order: zones under the building's contents, the yard first. */
export const ORDER: Record<Element['type'], number> = {
  road: 0, parking: 1, trailer_bays: 1, gate: 2, building: 3, zone: 4, aisle: 5, marshalling_lanes: 6, racking_run: 7,
  area: 4, mezzanine: 6, conveyor: 7, equipment: 7, wall: 8, column: 9, column_grid: 9, door: 10, mapping_study: 11, underlay: -1, cad_underlay: -1, kerb: 1, swept_path: 12, dimension: 13,
};


/** The heat map's colour for a value from 0 (cold) to 1 (hot), mixed from the --fd-heat tokens. */
function heatFill(t: number): string {
  const q = Math.round(Math.max(0, Math.min(1, t)) * 50) * 2;
  return q <= 50
    ? `color-mix(in oklab, hsl(var(--fd-heat-mid)) ${q * 2}%, hsl(var(--fd-heat-cold)))`
    : `color-mix(in oklab, hsl(var(--fd-heat-hot)) ${(q - 50) * 2}%, hsl(var(--fd-heat-mid)))`;
}

/** What the heat map shows: the values at each position, the zone, and the colour scale. */
function useHeat(ed: Editor) {
  const h = ed.heat;
  const study = h && findElement(ed.layout, h.studyId, 'mapping_study');
  const zone = study && findElement(ed.layout, study.zoneId, 'zone');
  if (!h || !study?.results) return null;
  const points = heatPoints(ed.layout, study, h.mode, { timeMs: h.timeMs, height: h.height });
  const { lo, hi } = heatScale(ed.layout, study, h.scale);
  return { h, study, zone, points, lo, hi };
}

/** The colour of each kind of change when a comparison is on the plan. */
export const DIFF_CLASS: Record<ChangeKind, { stroke: string; fill: string; swatch: string }> = {
  added: { stroke: 'stroke-diff-added', fill: 'fill-diff-added/15', swatch: 'bg-diff-added' },
  removed: { stroke: 'stroke-diff-removed', fill: 'fill-diff-removed/10', swatch: 'bg-diff-removed' },
  moved: { stroke: 'stroke-diff-moved', fill: 'fill-diff-moved/15', swatch: 'bg-diff-moved' },
  resized: { stroke: 'stroke-diff-resized', fill: 'fill-diff-resized/15', swatch: 'bg-diff-resized' },
  changed: { stroke: 'stroke-diff-changed', fill: 'fill-diff-changed/10', swatch: 'bg-diff-changed' },
};
export const DIFF_TITLES: Record<ChangeKind, string> = { added: 'Added', removed: 'Removed', moved: 'Moved or turned', resized: 'Resized or reshaped', changed: 'Otherwise changed' };

/** The comparison with an earlier file, worked out once per change to the layout. */
function useComparison(ed: Editor) {
  const c = ed.comparing;
  return useMemo(() => {
    if (!c) return null;
    const result = compareLayouts(c.layout, ed.layout, ed.units);
    return { result, marks: comparisonMarks(c.layout, ed.layout, result) };
  }, [c, ed.layout, ed.rev, ed.units]);
}

/**
 * A comparison on the plan: what was removed drawn dashed where it was, what was added, moved,
 * resized or changed outlined where it is now in its colour, with its old place dashed behind it.
 */
function CompareLayer({ ed }: { ed: Editor }) {
  const cmp = useComparison(ed);
  if (!cmp) return null;
  const path = (polys: Point[][]) => polys.map((p) => `M${p.map((q) => `${q[0]},${q[1]}`).join('L')}Z`).join('');
  return (
    <g className="pointer-events-none">
      {cmp.marks.map((m) => {
        const c = DIFF_CLASS[m.kind];
        return (
          <g key={m.id}>
            {m.was.length > 0 && <path d={path(m.was)} className={cn(c.stroke, m.kind === 'removed' ? c.fill : 'fill-none')} strokeWidth={1.5} strokeDasharray="5 4" {...NS} />}
            {m.now.length > 0 && <path d={path(m.now)} className={cn(c.stroke, c.fill)} strokeWidth={2.5} {...NS} />}
          </g>
        );
      })}
    </g>
  );
}

/** What the colours of a comparison on the plan mean, with the file compared with. */
function CompareLegend() {
  const ed = useEditor();
  const cmp = useComparison(ed);
  if (!cmp || !ed.comparing) return null;
  const kinds = (Object.keys(DIFF_TITLES) as ChangeKind[]);
  return (
    <div className="pointer-events-auto absolute bottom-12 left-3 max-w-[min(30rem,calc(100%-1.5rem))] rounded-md border border-border bg-card/95 p-2 text-[11px] text-card-foreground shadow-md" role="region" aria-label="Comparison on the plan">
      <div className="mb-1 flex items-center justify-between gap-3">
        <span className="truncate font-medium">Compared with {ed.comparing.fileName}</span>
        <button type="button" className="text-muted-foreground hover:text-foreground" onClick={() => ed.setComparing(null)} aria-label="Stop showing the comparison">Hide</button>
      </div>
      <ul className="flex flex-wrap gap-x-3 gap-y-0.5">
        {kinds.map((k) => (
          <li key={k} className="flex items-center gap-1.5">
            <span className={cn('inline-block h-2.5 w-2.5 rounded-sm', DIFF_CLASS[k].swatch)} aria-hidden />
            <span className="tabular-nums">{cmp.result.counts[k]}</span> {DIFF_TITLES[k].toLowerCase()}
          </li>
        ))}
      </ul>
      {!cmp.marks.length && <p className="mt-1 text-muted-foreground">No differences on the plan.</p>}
    </div>
  );
}

/** The heat map over the study's zone on the plan. */
function HeatLayer({ ed }: { ed: Editor }) {
  const heat = useHeat(ed);
  if (!heat?.zone || !heat.points.length) return null;
  const g = heatGrid(heat.zone.polygon, heat.points);
  if (!g) return null;
  return <HeatCells polygon={heat.zone.polygon} grid={g} lo={heat.lo} hi={heat.hi} clip={`heat-${heat.study.id}`} />;
}

/**
 * A heat map's cells over a zone, in plan millimetres, clipped to the zone: the plan's and a printed sheet's. Cells of
 * one colour in a row are drawn as one.
 */
export function HeatCells({ polygon, grid: g, lo, hi, clip }: { polygon: Point[]; grid: HeatGrid; lo: number; hi: number; clip: string }) {
  const rects: { x: number; y: number; w: number; fill: string }[] = [];
  for (let j = 0; j < g.ny; j++) {
    let run: { i0: number; fill: string } | null = null;
    for (let i = 0; i <= g.nx; i++) {
      const v = i < g.nx ? g.values[j * g.nx + i] : NaN;
      const fill = Number.isNaN(v) ? '' : heatFill((v - lo) / (hi - lo));
      if (run && fill !== run.fill) {
        rects.push({ x: g.x0 + run.i0 * g.cellMm, y: g.y0 + j * g.cellMm, w: (i - run.i0) * g.cellMm, fill: run.fill });
        run = null;
      }
      if (!run && fill) run = { i0: i, fill };
    }
  }
  return (
    <g className="pointer-events-none" opacity={0.6}>
      <clipPath id={clip}><polygon points={pts(polygon)} /></clipPath>
      <g clipPath={`url(#${clip})`}>
        {rects.map((r, k) => <rect key={k} x={r.x} y={r.y} width={r.w + 1} height={g.cellMm + 1} style={{ fill: r.fill }} />)}
      </g>
    </g>
  );
}

/** Each position's value on the heat map, in screen space. */
function HeatLabels({ ed, cam }: { ed: Editor; cam: Cam }) {
  const heat = useHeat(ed);
  if (!heat) return null;
  return (
    <g className="pointer-events-none select-none">
      {heat.points.map((p) => {
        const [x, y] = toScreen(cam, p.position);
        return (
          <text key={p.prefix + p.position.join(',')} x={x} y={y + 14} className={cn('font-sans font-semibold stroke-canvas', p.outside ? 'fill-destructive' : 'fill-foreground')} fontSize={11} textAnchor="middle" paintOrder="stroke" strokeWidth={3}>
            {(Math.round(p.value * 10) / 10).toLocaleString('en-GB')}
          </text>
        );
      })}
    </g>
  );
}

const HEAT_TITLE = { max: 'Highest', mean: 'Mean', min: 'Lowest', time: 'At' } as const;

function HeatLegend() {
  const ed = useEditor();
  const heat = useHeat(ed);
  if (!heat) return null;
  const f = (v: number) => `${(Math.round(v * 10) / 10).toLocaleString('en-GB')} °C`;
  const title = heat.h.mode === 'time' && heat.h.timeMs !== undefined ? `At ${studyTime(heat.study.results, heat.h.timeMs)}` : `${HEAT_TITLE[heat.h.mode]} of the study`;
  return (
    <div className="pointer-events-auto absolute bottom-3 right-3 w-56 rounded-md border border-border bg-card/95 p-2 text-[11px] text-card-foreground shadow-md">
      <div className="mb-1 flex items-center justify-between gap-2">
        <span className="truncate font-medium">{heat.study.name}</span>
        <button type="button" className="text-muted-foreground hover:text-foreground" onClick={() => ed.setHeat(null)} aria-label="Hide the heat map">Hide</button>
      </div>
      <div className="mb-1 text-muted-foreground">{title}{heat.h.height === 'all' ? ', every height' : `, logger ${heat.h.height} from the bottom`}</div>
      <div className="bg-heat-ramp h-2 rounded-sm" />
      <div className="mt-0.5 flex justify-between tabular-nums text-muted-foreground"><span>{f(heat.lo)}</span><span>{f(heat.hi)}</span></div>
      {!heat.zone && <p className="mt-1 text-warning">The study has no zone, so only the values are shown.</p>}
    </div>
  );
}

/** A drawing's paths as one SVG path string per layer, worked out once per set of paths. */
const cadPathCache = new WeakMap<CadPath[], Map<number, string>>();
function cadLayerPaths(u: CadUnderlay): Map<number, string> {
  const hit = cadPathCache.get(u.paths);
  if (hit) return hit;
  const parts = new Map<number, string[]>();
  for (const p of u.paths) {
    const pts = p.points;
    let d = `M${pts[0]} ${pts[1]}`;
    for (let i = 2; i + 1 < pts.length; i += 2) d += `L${pts[i]} ${pts[i + 1]}`;
    if (p.closed) d += 'Z';
    const list = parts.get(p.layer) ?? [];
    list.push(d);
    parts.set(p.layer, list);
  }
  const out = new Map([...parts].map(([k, v]) => [k, v.join('')]));
  cadPathCache.set(u.paths, out);
  return out;
}

/** A CAD drawing's lines, circles and texts, in its own units under one transform. */
function CadDrawing({ u, selected }: { u: CadUnderlay; selected: boolean }) {
  const paths = cadLayerPaths(u);
  const show = (layer: number) => !u.layers[layer]?.hidden;
  const t = `translate(${u.position[0]} ${u.position[1]}) rotate(${u.rotationDeg}) scale(${u.mmPerUnit})`;
  return (
    <g>
      <g transform={t} opacity={u.opacity ?? 0.7} className="pointer-events-none">
        {[...paths].filter(([layer]) => show(layer)).map(([layer, d]) => (
          <path key={layer} d={d} className="fill-none stroke-cad" strokeWidth={1} {...NS} />
        ))}
        {(u.circles ?? []).filter((c) => show(c.layer)).map((c, i) => (
          <circle key={i} cx={c.center[0]} cy={c.center[1]} r={c.radius} className="fill-none stroke-cad" strokeWidth={1} {...NS} />
        ))}
        {(u.texts ?? []).filter((x) => show(x.layer)).map((x, i) => (
          <text
            key={i}
            transform={`translate(${x.at[0]} ${x.at[1]}) rotate(${x.rotationDeg ?? 0}) scale(1 -1)`}
            fontSize={x.height}
            textAnchor={x.align ?? 'start'}
            className="fill-cad font-sans"
          >
            {x.text}
          </text>
        ))}
      </g>
      {selected && <polygon points={pts(cadCorners(u))} className="fill-none stroke-select" strokeWidth={2} {...NS} />}
    </g>
  );
}

/** Pictures to trace over, under everything else. One that isn't in the file shows where it goes. */
const UnderlayLayer = memo(function UnderlayLayer({ ed, selection }: { ed: Editor; rev: number; selection: string }) {
  const sel = new Set(selection.split(',').filter(Boolean));
  return (
    <>
      {ofType(ed.layout, 'underlay').filter((u) => !u.hidden).map((u) => {
        const url = ed.pictureUrl(u);
        const corners = underlayCorners(u);
        const t = `translate(${u.position[0]} ${u.position[1]}) rotate(${u.rotationDeg}) scale(${u.mmPerPx} ${-u.mmPerPx}) translate(0 ${-u.image.heightPx})`;
        return (
          <g key={u.id}>
            {url
              ? <image href={url} width={u.image.widthPx} height={u.image.heightPx} transform={t} opacity={u.opacity ?? 0.5} preserveAspectRatio="none" />
              : <polygon points={pts(corners)} className="fill-muted/30 stroke-muted-foreground" strokeWidth={1} strokeDasharray="6 4" {...NS} />}
            {sel.has(u.id) && <polygon points={pts(corners)} className="fill-none stroke-select" strokeWidth={2} {...NS} />}
          </g>
        );
      })}
      {ofType(ed.layout, 'cad_underlay').filter((u) => !u.hidden).map((u) => <CadDrawing key={u.id} u={u} selected={sel.has(u.id)} />)}
    </>
  );
});

const ElementsLayer = memo(function ElementsLayer({ layout, selection, hover }: { layout: Layout; rev: number; selection: string; hover: string | null }) {
  const sel = new Set(selection.split(',').filter(Boolean));
  const sorted = [...layout.elements].sort((a, b) => ORDER[a.type] - ORDER[b.type]);
  return (
    <>
      {layout.site.boundary && (
        <polygon points={pts(layout.site.boundary)} className="fill-none stroke-muted-foreground/50" strokeWidth={1} strokeDasharray="8 6" {...NS} />
      )}
      {sorted.map((el) => (
        <ElementShape key={el.id} layout={layout} el={el} state={sel.has(el.id) ? 'selected' : hover === el.id ? 'hover' : 'normal'} />
      ))}
    </>
  );
});

interface Cam { cx: number; cy: number; z: number; w: number; h: number }
const toScreen = (c: Cam, p: Point): Point => [(p[0] - c.cx) * c.z + c.w / 2, c.h / 2 - (p[1] - c.cy) * c.z];
const toWorld = (c: Cam, x: number, y: number): Point => [(x - c.w / 2) / c.z + c.cx, (c.h / 2 - y) / c.z + c.cy];

/**
 * Names on the plan, in screen space so they stay upright and readable. `keep`, given, says which places on the plan
 * may have one: inside a circular detail.
 */
export function Labels({ layout, cam, heatStudy, keep }: { layout: Layout; cam: Cam; heatStudy?: string; keep?: (p: Point) => boolean }) {
  const out: { key: string; p: Point; text: string; cls: string; size: number }[] = [];
  const dots: { key: string; p: Point }[] = [];
  /** A name that fits across its shape on screen, or its code when only that fits, or nothing. */
  const fit = (polys: Point[][], size: number, name?: string, code?: string): string | null => {
    const xs = polys.flat().map((q) => q[0]);
    const across = xs.length ? (Math.max(...xs) - Math.min(...xs)) * cam.z : 0;
    const wide = (t: string) => t.length * size * 0.6;
    if (name && wide(name) <= across) return name;
    if (code && wide(code) <= across) return code;
    return null;
  };
  for (const el of layout.elements) {
    const polys = outlines(layout, el);
    const a = polys.reduce((s, p) => s + area(p), 0) * cam.z * cam.z;
    if (el.type === 'zone') {
      const text = a > 3000 ? fit(polys, 12, el.name, el.code) : null;
      if (text) out.push({ key: el.id, p: centroid(el.polygon), text, cls: ZONE_CLASS[el.zoneType].text, size: 12 });
    } else if (el.type === 'aisle') {
      // At the start of the aisle, a little way in, so it doesn't sit on a zone line.
      const l = Math.hypot(el.end[0] - el.start[0], el.end[1] - el.start[1]) || 1;
      const inset = Math.min(l / 2, 14 / cam.z);
      const at: Point = [el.start[0] + ((el.end[0] - el.start[0]) / l) * inset, el.start[1] + ((el.end[1] - el.start[1]) / l) * inset];
      if (el.widthMm * cam.z > 9) out.push({ key: el.id, p: at, text: el.code, cls: 'fill-aisle', size: 11 });
    } else if (el.type === 'door') {
      const p = doorPlace(layout, el);
      if (p && el.doorNumber && el.widthMm * cam.z > 14) out.push({ key: el.id, p: sub(p.center, scale(p.edge.inward, 1500)), text: el.doorNumber, cls: 'fill-foreground', size: 10 });
    } else if (el.type === 'racking_run') {
      const L = runLength(el);
      if (L * cam.z > 80 && cam.z > 0.03 && el.name) out.push({ key: el.id, p: centroid(polys[0]), text: el.name, cls: 'fill-foreground/80', size: 10 });
    } else if (el.type === 'area' || el.type === 'mezzanine' || el.type === 'equipment') {
      const text = a > 4000 ? fit(polys, 11, el.name, el.type === 'equipment' ? el.code : undefined) : null;
      if (text) out.push({ key: el.id, p: centroid(polys[0]), text, cls: el.type === 'area' ? 'fill-area' : el.type === 'mezzanine' ? 'fill-mezzanine' : 'fill-muted-foreground', size: 11 });
    } else if (el.type === 'mapping_study') {
      for (const gr of loggerPositions(el)) {
        // Below about 7 px across, the plan-sized dots are lost, so draw them at screen size.
        if (350 * cam.z < 3.5) dots.push({ key: `${el.id}${gr.position.join(',')}`, p: gr.position });
        // With its heat map showing, the figures mark the positions instead.
        if (cam.z > 0.025 && el.id !== heatStudy) out.push({ key: `${el.id}${gr.prefix}${gr.position.join(',')}`, p: [gr.position[0], gr.position[1] - 900], text: gr.prefix, cls: 'fill-logger', size: 10 });
      }
    } else if (el.type === 'building' || el.type === 'trailer_bays' || el.type === 'parking' || el.type === 'marshalling_lanes' || el.type === 'gate') {
      const text = a > 6000 && el.type !== 'building' ? fit(polys, 11, el.name, 'code' in el ? el.code : undefined) : null;
      if (text) out.push({ key: el.id, p: centroid(polys[0]), text, cls: 'fill-muted-foreground', size: 11 });
    }
  }
  // Drop labels that would sit on one already placed: zones first, as the list was built.
  const placed: [number, number, number, number][] = [];
  const shown = out.filter((l) => {
    if (keep && !keep(l.p)) return false;
    const [x, y] = toScreen(cam, l.p);
    const w = l.text.length * l.size * 0.3 + 3, h = l.size * 0.6 + 1;
    const box: [number, number, number, number] = [x - w, y - h, x + w, y + h];
    if (placed.some((b) => box[0] < b[2] && box[2] > b[0] && box[1] < b[3] && box[3] > b[1])) return false;
    placed.push(box);
    return true;
  });
  return (
    <g className="pointer-events-none select-none">
      {dots.map((d) => {
        const [x, y] = toScreen(cam, d.p);
        return <circle key={d.key} cx={x} cy={y} r={3.5} className="fill-logger stroke-canvas" strokeWidth={1} />;
      })}
      {shown.map((l) => {
        const [x, y] = toScreen(cam, l.p);
        return (
          <text key={l.key} x={x} y={y} className={cn(l.cls, 'stroke-canvas font-sans font-medium')} fontSize={l.size} textAnchor="middle" dominantBaseline="middle" paintOrder="stroke" strokeWidth={3}>
            {l.text}
          </text>
        );
      })}
    </g>
  );
}

function Grid({ cam }: { cam: Cam }) {
  const step = Math.max(gridStep(cam.z) * 5, 1000);
  const major = step * 10;
  const [x0, y1] = toWorld(cam, 0, 0), [x1, y0] = toWorld(cam, cam.w, cam.h);
  const lines: { x?: number; y?: number; major: boolean }[] = [];
  if ((x1 - x0) / step < 400) {
    for (let x = Math.floor(x0 / step) * step; x <= x1; x += step) lines.push({ x, major: Math.abs(x % major) < 1 });
    for (let y = Math.floor(y0 / step) * step; y <= y1; y += step) lines.push({ y, major: Math.abs(y % major) < 1 });
  }
  return (
    <g className="pointer-events-none">
      {lines.map((l, i) => {
        const cls = l.major ? 'stroke-grid-major' : 'stroke-grid-minor';
        if (l.x !== undefined) {
          const sx = toScreen(cam, [l.x, 0])[0];
          return <line key={i} x1={sx} x2={sx} y1={0} y2={cam.h} className={cls} strokeWidth={1} />;
        }
        const sy = toScreen(cam, [0, l.y!])[1];
        return <line key={i} y1={sy} y2={sy} x1={0} x2={cam.w} className={cls} strokeWidth={1} />;
      })}
      {(() => {
        const [ox, oy] = toScreen(cam, [0, 0]);
        return (
          <>
            <line x1={ox} y1={oy} x2={ox + 40} y2={oy} className="stroke-axis-x" strokeWidth={2} />
            <line x1={ox} y1={oy} x2={ox} y2={oy - 40} className="stroke-axis-y" strokeWidth={2} />
          </>
        );
      })()}
    </g>
  );
}

function OverlayLayer({ overlay, layout, cam }: { overlay: Overlay; layout: Layout; cam: Cam }) {
  return (
    <>
      <g transform={`matrix(${cam.z} 0 0 ${-cam.z} ${cam.w / 2 - cam.cx * cam.z} ${cam.h / 2 + cam.cy * cam.z})`} className="pointer-events-none">
        {overlay.ghosts.map((el, i) => <ElementShape key={`g${i}`} layout={layout} el={el} state="ghost" />)}
        {overlay.polys.map((p, i) => (
          <polyline key={`p${i}`} points={pts(p.closed ? [...p.points, p.points[0]] : p.points)} className="fill-primary/10 stroke-primary" strokeWidth={1.5} {...NS} />
        ))}
        {overlay.lines.map((l, i) => (
          <line key={`l${i}`} x1={l.a[0]} y1={l.a[1]} x2={l.b[0]} y2={l.b[1]} className={TONE_CLASS[l.tone]} strokeWidth={l.tone === 'guide' ? 1 : 1.5} strokeDasharray={l.dashed ? '5 4' : undefined} {...NS} />
        ))}
      </g>
      <g className="pointer-events-none">
        {overlay.markers.map((m, i) => {
          const [x, y] = toScreen(cam, m.p);
          const r = m.kind === 'track' ? 3.5 : 5;
          return m.kind === 'midpoint'
            ? <rect key={`m${i}`} x={x - r} y={y - r} width={r * 2} height={r * 2} className={MARKER_CLASS[m.kind]} transform={`rotate(45 ${x} ${y})`} />
            : <circle key={`m${i}`} cx={x} cy={y} r={r} className={cn(MARKER_CLASS[m.kind] ?? 'fill-primary', 'stroke-background')} strokeWidth={1.5} />;
        })}
        {overlay.box && (() => {
          const [ax, ay] = toScreen(cam, overlay.box.a), [bx, by] = toScreen(cam, overlay.box.b);
          return <rect x={Math.min(ax, bx)} y={Math.min(ay, by)} width={Math.abs(bx - ax)} height={Math.abs(by - ay)} className="fill-primary/10 stroke-primary" strokeDasharray={overlay.box.crossing ? '5 4' : undefined} />;
        })()}
      </g>
    </>
  );
}

/** The corners of the selection that can be dragged, as squares: bigger after a finger has touched the plan. */
function Handles({ ed, cam }: { ed: Editor; cam: Cam }) {
  if (ed.toolName !== 'select' || ed.readOnly) return null;
  const list = ed.selection.flatMap((id) => {
    const el = ed.element(id);
    return el ? vertices(el).map((v) => v.p) : [];
  });
  const h = ed.pxScale > 1 ? 8 : 4;
  return (
    <g className="pointer-events-none">
      {list.map((p, i) => {
        const [x, y] = toScreen(cam, p);
        return <rect key={i} x={x - h} y={y - h} width={h * 2} height={h * 2} rx={ed.pxScale > 1 ? 3 : 0} className="fill-background stroke-select" strokeWidth={1.5} />;
      })}
    </g>
  );
}

/** True when a plan point is on a handle of the selection, so a finger there reshapes rather than pans. */
function handleNear(ed: Editor, p: Point): boolean {
  return ed.selection.some((id) => {
    const el = ed.element(id);
    return !!el && vertices(el).some((v) => Math.hypot(v.p[0] - p[0], v.p[1] - p[1]) < ed.px(7));
  });
}

/**
 * On a touch screen there's no Enter or double click to finish an outline, a wall or a path, so while a tool is part
 * way through one this offers Finish and Cancel over the plan.
 */
function TouchFinish() {
  const ed = useEditor();
  if (ed.pxScale === 1 || !ed.tool.busy() || ed.toolName === 'select') return null;
  const btn = 'inline-flex h-10 items-center gap-1.5 rounded-md px-4 text-sm font-medium';
  return (
    <div className="pointer-events-auto absolute bottom-12 left-1/2 z-10 flex -translate-x-1/2 gap-2 rounded-lg border border-border bg-card/95 p-1.5 shadow-lg">
      <button type="button" className={cn(btn, 'bg-primary text-primary-foreground hover:bg-primary/90')} onClick={() => { ed.tool.onEnter(); ed.emit(); }}><Check className="h-4 w-4" />Finish</button>
      <button type="button" className={cn(btn, 'text-muted-foreground hover:bg-muted/40 hover:text-foreground')} onClick={() => { ed.tool.cancel(); ed.emit(); }}><X className="h-4 w-4" />Cancel</button>
    </div>
  );
}

export function PlanView() {
  const ed = useEditor();
  const host = useRef<HTMLDivElement>(null);
  const svg = useRef<SVGSVGElement>(null);
  const [size, setSize] = useState({ w: 800, h: 600 });
  const pan = useRef<{ x: number; y: number } | null>(null);

  useEffect(() => {
    const el = host.current!;
    const obs = new ResizeObserver(() => {
      const w = el.clientWidth || 1, h = el.clientHeight || 1;
      setSize({ w, h });
      ed.resizePlan(w, h);
    });
    obs.observe(el);
    return () => obs.disconnect();
  }, [ed]);

  const cam: Cam = { cx: ed.plan.center[0], cy: ed.plan.center[1], z: ed.plan.zoom, w: size.w, h: size.h };

  const evt = (e: React.PointerEvent | React.MouseEvent | PointerEvent): PtrEvt => {
    const r = svg.current!.getBoundingClientRect();
    const x = e.clientX - r.left, y = e.clientY - r.top;
    const p = toWorld({ cx: ed.plan.center[0], cy: ed.plan.center[1], z: ed.plan.zoom, w: r.width, h: r.height }, x, y);
    return { p, x, y, shift: e.shiftKey, alt: e.altKey };
  };

  // Wheel: pinch or mouse wheel zooms at the cursor, two-finger scroll pans (as Roughcut).
  useEffect(() => {
    const el = svg.current!;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const r = el.getBoundingClientRect();
      const x = e.clientX - r.left, y = e.clientY - r.top;
      const wd = (e as WheelEvent & { wheelDeltaY?: number }).wheelDeltaY ?? 0;
      const mouseWheel = e.deltaMode !== 0 || (e.deltaX === 0 && wd !== 0 && wd % 120 === 0);
      const c = { cx: ed.plan.center[0], cy: ed.plan.center[1], z: ed.plan.zoom, w: r.width, h: r.height };
      if (e.ctrlKey || mouseWheel) {
        const anchor = toWorld(c, x, y);
        const z = Math.max(0.0005, Math.min(2, ed.plan.zoom * Math.exp(-e.deltaY * (e.ctrlKey ? 0.012 : 0.0015))));
        ed.plan.zoom = z;
        ed.plan.center = [anchor[0] - (x - r.width / 2) / z, anchor[1] + (y - r.height / 2) / z];
      } else {
        ed.plan.center = [ed.plan.center[0] + e.deltaX / ed.plan.zoom, ed.plan.center[1] - e.deltaY / ed.plan.zoom];
      }
      ed.planMoved();
      ed.tool.refresh();
      ed.emit();
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [ed]);

  // Fingers on a touch screen: one draws, selects and moves as the mouse does, or pans when it starts on empty
  // floor with the select tool; two pinch to zoom and pan.
  const touches = useRef(new Map<number, { x: number; y: number }>());
  const pinch = useRef<{ d: number; mx: number; my: number } | null>(null);
  const panStart = useRef<{ x: number; y: number } | null>(null);
  const twoFingers = () => {
    const [a, b] = [...touches.current.values()];
    return { d: Math.hypot(a.x - b.x, a.y - b.y), mx: (a.x + b.x) / 2, my: (a.y + b.y) / 2 };
  };

  const onPointerDown = (e: React.PointerEvent) => {
    ed.setPointer(e.pointerType);
    svg.current!.focus();
    try { svg.current!.setPointerCapture(e.pointerId); } catch { /* a pointer the browser no longer tracks */ }
    if (e.pointerType === 'touch') {
      touches.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (touches.current.size === 2) {
        // A second finger stops what the first started.
        pan.current = null;
        ed.tool.cancel();
        pinch.current = twoFingers();
        return;
      }
      if (touches.current.size > 2) return;
      if (ed.toolName === 'select' && !pickElement(ed, evt(e).p, 5) && !handleNear(ed, evt(e).p)) {
        pan.current = { x: e.clientX, y: e.clientY };
        panStart.current = { x: e.clientX, y: e.clientY };
        return;
      }
    }
    // Middle or right drag pans; so does a left drag from empty floor in the viewer, which has nothing to box select for.
    if (e.button === 1 || e.button === 2 || (ed.readOnly && e.button === 0 && !pickElement(ed, evt(e).p))) {
      e.preventDefault();
      pan.current = { x: e.clientX, y: e.clientY };
      if (e.button === 0) panStart.current = { x: e.clientX, y: e.clientY };
      return;
    }
    if (e.button === 0) ed.tool.onDown(evt(e));
  };
  const onPointerMove = (e: React.PointerEvent) => {
    if (e.pointerType === 'touch' && touches.current.has(e.pointerId)) {
      touches.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pinch.current && touches.current.size === 2) {
        const now = twoFingers();
        const r = svg.current!.getBoundingClientRect();
        const x = now.mx - r.left, y = now.my - r.top;
        const c = { cx: ed.plan.center[0], cy: ed.plan.center[1], z: ed.plan.zoom, w: r.width, h: r.height };
        // Keep the point between the fingers under them as they spread and move.
        const anchor = toWorld(c, pinch.current.mx - r.left, pinch.current.my - r.top);
        const z = Math.max(0.0005, Math.min(2, ed.plan.zoom * (pinch.current.d > 0 ? now.d / pinch.current.d : 1)));
        ed.plan.zoom = z;
        ed.plan.center = [anchor[0] - (x - r.width / 2) / z, anchor[1] + (y - r.height / 2) / z];
        pinch.current = now;
        ed.planMoved();
        ed.emit();
        return;
      }
      if (pinch.current) return;
    }
    if (pan.current) {
      const dx = e.clientX - pan.current.x, dy = e.clientY - pan.current.y;
      pan.current = { x: e.clientX, y: e.clientY };
      ed.plan.center = [ed.plan.center[0] - dx / ed.plan.zoom, ed.plan.center[1] + dy / ed.plan.zoom];
      ed.planMoved();
      ed.emit();
      return;
    }
    const ev = evt(e);
    ed.cursor = ev.p;
    ed.tool.onMove(ev);
  };
  const onPointerUp = (e: React.PointerEvent) => {
    if (svg.current!.hasPointerCapture(e.pointerId)) svg.current!.releasePointerCapture(e.pointerId);
    if (e.pointerType === 'touch') {
      touches.current.delete(e.pointerId);
      if (pinch.current) {
        if (!touches.current.size) pinch.current = null;
        return;
      }
    }
    if (pan.current) {
      const st = panStart.current;
      const tap = (e.pointerType === 'touch' || ed.readOnly) && e.type === 'pointerup' && !!st && Math.hypot(e.clientX - st.x, e.clientY - st.y) < 8;
      pan.current = null;
      panStart.current = null;
      // A tap on empty floor with the select tool clears the selection, as a click does.
      if (tap && ed.toolName === 'select') { ed.tool.onDown(evt(e)); ed.tool.onUp(evt(e)); }
      return;
    }
    if (e.type === 'pointercancel') return void ed.tool.cancel();
    if (e.button === 0) ed.tool.onUp(evt(e));
  };

  const tip = ed.overlay.tip;
  const tipAt = tip && toScreen(cam, tip.p);
  const cursor = ed.toolName === 'select' ? (ed.hoverId ? 'cursor-pointer' : 'cursor-default') : 'cursor-crosshair';

  return (
    <div
      ref={host}
      className="relative h-full w-full overflow-hidden bg-canvas"
      onDragOver={(e) => { if (e.dataTransfer.types.includes('Files')) e.preventDefault(); }}
      onDrop={(e) => {
        const all = [...e.dataTransfer.files];
        const f = all[0];
        if (!f) return;
        e.preventDefault();
        if (ed.readOnly && !/\.json$/i.test(f.name)) return ed.flash('Drop a layout file (.json) to view it');
        if (f.type.startsWith('image/') || /\.(dxf|dwg)$/i.test(f.name)) return void ed.addPicture(f);
        if (/\.json$/i.test(f.name)) return void ed.openDropped(f);
        const readings = all.filter((x) => /\.(csv|txt|tsv)$/i.test(x.name));
        const study = ed.selection.map((id) => ed.element(id)).find((x) => x?.type === 'mapping_study')
          ?? (ofType(ed.layout, 'mapping_study').length === 1 ? ofType(ed.layout, 'mapping_study')[0] : undefined);
        if (readings.length && study) return void ed.startReadingsImport(study.id, readings);
        ed.flash(readings.length ? 'Select the mapping study the readings are for, then drop them again' : 'Drop a picture or DXF drawing to trace over, a layout (or a layout saved from FinnWMS) to open, or logger readings (CSV) onto a selected mapping study');
      }}
    >
      <svg
        ref={svg}
        tabIndex={0}
        width={size.w}
        height={size.h}
        className={cn('block touch-none select-none outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring', cursor)}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        onPointerLeave={() => { ed.cursor = null; ed.setHover(null); }}
        onDoubleClick={(e) => ed.tool.onDouble(evt(e))}
        onContextMenu={(e) => e.preventDefault()}
        role="application"
        aria-label="Site plan"
      >
        <Grid cam={cam} />
        <g transform={`matrix(${cam.z} 0 0 ${-cam.z} ${cam.w / 2 - cam.cx * cam.z} ${cam.h / 2 + cam.cy * cam.z})`}>
          <UnderlayLayer ed={ed} rev={ed.rev} selection={ed.selection.join(',')} />
          <ElementsLayer layout={ed.layout} rev={ed.rev} selection={ed.selection.join(',')} hover={ed.hoverId} />
          <HeatLayer ed={ed} />
          <CompareLayer ed={ed} />
        </g>
        <HeatLabels ed={ed} cam={cam} />
        <Labels layout={ed.layout} cam={cam} heatStudy={ed.heat?.studyId} />
        <DimensionMarks dims={ofType(ed.layout, 'dimension')} cam={cam} units={ed.units} selected={new Set(ed.selection)} hover={ed.hoverId} />
        <Handles ed={ed} cam={cam} />
        <OverlayLayer overlay={ed.overlay} layout={ed.layout} cam={cam} />
      </svg>
      {tip && tipAt && (
        <div
          className="pointer-events-none absolute left-0 top-0 rounded-md border border-border bg-popover px-2 py-1 text-xs text-popover-foreground shadow-md"
          style={{ transform: `translate(${tipAt[0] + 14}px, ${tipAt[1] + 14}px)` }}
        >
          {tip.text}
        </div>
      )}
      <ScaleBar zoom={cam.z} />
      <HeatLegend />
      <CompareLegend />
      {ed.layout.elements.length > 0 && <FrameButton />}
      <FloatingToolOptions />
      <TouchFinish />
      {!ed.layout.elements.length && ed.toolName === 'select' && !ed.restoring && (ed.readOnly ? <ViewerEmpty /> : <EmptyHint />)}
    </div>
  );
}

function ScaleBar({ zoom }: { zoom: number }) {
  const ed = useEditor();
  const target = 120 / zoom;
  const nice = [1000, 2000, 5000, 10000, 20000, 50000, 100000, 200000].find((v) => v >= target * 0.6) ?? 200000;
  return (
    <div className="pointer-events-none absolute bottom-3 left-3 flex flex-col items-start gap-1 text-[11px] text-muted-foreground">
      <span>{ed.fmt(nice)}</span>
      <div className="h-1.5 border-x border-b border-muted-foreground" style={{ width: `${nice * zoom}px` }} />
    </div>
  );
}

const SAMPLE_ICONS: Record<SampleId, typeof Warehouse> = { 'cold-chain': Snowflake, 'cross-dock': ArrowLeftRight, 'hospital-store': Cross, 'fulfilment-centre': Split, sawley: Warehouse };

/** The viewer with nothing to show: open a layout file, or why the link's layout couldn't be read. */
function ViewerEmpty() {
  const ed = useEditor();
  return (
    <div className="pointer-events-none absolute inset-0 flex items-center justify-center p-3">
      <div className="pointer-events-auto w-full max-w-md rounded-lg border border-border bg-card/95 p-5 text-sm text-card-foreground shadow-lg">
        <p className="font-semibold">View a FinnDraw layout</p>
        {ed.shareError
          ? <p className="mt-1 text-destructive">{ed.shareError}. Ask for the layout file instead and open it here.</p>
          : <p className="mt-1 text-muted-foreground">Open the layout file you were sent, or drop it here. It's read in your browser and shown read-only; nothing is uploaded or kept.</p>}
        <div className="mt-4 flex flex-wrap gap-2">
          <button type="button" onClick={() => void ed.open()} className="inline-flex h-9 items-center gap-2 rounded-md bg-primary px-3 text-sm font-medium text-primary-foreground hover:bg-primary/90"><FolderOpen className="h-4 w-4" />Open a layout file</button>
          <button type="button" onClick={() => ed.editCopy()} className="inline-flex h-9 items-center gap-2 rounded-md border border-border px-3 text-sm font-medium hover:bg-muted/40">Go to the editor</button>
        </div>
      </div>
    </div>
  );
}

function EmptyHint() {
  const ed = useEditor();
  const card = 'flex items-start gap-3 rounded-md border border-border p-3 text-left transition-colors hover:border-primary/60 hover:bg-primary/5';
  const items: { icon: typeof Warehouse; title: string; text: string; run: () => void }[] = [
    { icon: SquarePen, title: 'A blank site', text: 'Drag out the building (B), or type 72m,48m after the first corner.', run: () => ed.setTool('building') },
    { icon: ImagePlus, title: 'Trace over a plan', text: 'A DXF from your CAD tool, a picture of a plan or an aerial screenshot. It stays in your browser.', run: () => void ed.addPicture() },
    { icon: LayoutGrid, title: 'A site from a brief', text: 'A few numbers (size, height, doors, temperatures, racking) and FinnDraw lays it out and checks it.', run: () => ed.setBrief(true) },
    ...SAMPLES.map((x) => ({ icon: SAMPLE_ICONS[x.id], title: x.title, text: x.text, run: () => void ed.loadSample(x.id) })),
  ];
  return (
    <div className="@container pointer-events-none absolute inset-0 flex items-center justify-center overflow-y-auto p-3 @sm:p-6">
      <div className="pointer-events-auto my-auto w-full max-w-lg rounded-lg border border-border bg-card/95 p-4 text-sm text-card-foreground shadow-lg @sm:p-5">
        <p className="font-semibold">Start a site</p>
        <p className="mb-3 text-muted-foreground">Draw a logistics site and FinnDraw works out the bins, aisles and docks FinnWMS needs. Start from:</p>
        <div className="grid gap-2 @md:grid-cols-2">
          {items.map((it) => {
            const Icon = it.icon;
            return (
              <button key={it.title} type="button" className={card} onClick={it.run}>
                <Icon className="mt-0.5 h-4 w-4 shrink-0 text-primary" />
                <span>
                  <span className="block font-medium">{it.title}</span>
                  <span className="block text-xs text-muted-foreground">{it.text}</span>
                </span>
              </button>
            );
          })}
        </div>
        <p className="mt-3 text-xs text-muted-foreground">Press ? for the keys. Your work is kept in this browser as you go; save it to a file with Ctrl or Cmd+S.</p>
      </div>
    </div>
  );
}
