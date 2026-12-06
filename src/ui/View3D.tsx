import { useEffect, useMemo, useRef } from 'react';
import { Ruler } from 'lucide-react';
import { type BuildOptions, Scene3D } from '@/editor/scene3d';
import type { Editor } from '@/editor/editor';
import { compareLayouts, comparisonScene } from '@/model/compare';
import { findElement } from '@/model/geometry';
import { cn } from '@/lib/utils';
import { heatSlices } from '@/model/results';
import { useEditor } from './useEditor';
import { FrameButton } from './FrameButton';
import { useThemeVersion } from './useTheme';

/**
 * What the 3D view is built from: the layout and its loads, pictures from this session, the heat map at each logger
 * height, the dimensions, and a comparison when one is shown.
 */
function buildOptions(ed: Editor, compare: BuildOptions['compare']): BuildOptions {
  const h = ed.heat;
  const study = h && findElement(ed.layout, h.studyId, 'mapping_study');
  return {
    loads: ed.showLoads, selection: ed.selection, hover: ed.hoverId, library: ed.library,
    pictureUrl: (u: Parameters<Editor['pictureUrl']>[0]) => ed.pictureUrl(u),
    heat: h && study?.results ? heatSlices(ed.layout, study, h, true) : null,
    dimensions: ed.dimensions3d ? { units: ed.units } : null,
    compare,
  };
}

/** The 3D view of the layout. Drag to orbit, Shift or right drag to pan, scroll or pinch to zoom, click to select. */
export function View3D() {
  const ed = useEditor();
  const host = useRef<HTMLDivElement>(null);
  const scene = useRef<Scene3D | null>(null);
  const theme = useThemeVersion();
  const selection = ed.selection.join(',');
  // A comparison on the plan shows in 3D too: worked out again only when the layout or the file compared with changes.
  const compare = useMemo(() => {
    const c = ed.comparing;
    return c ? comparisonScene(c.layout, ed.layout, compareLayouts(c.layout, ed.layout)) : null;
  }, [ed, ed.comparing, ed.layout, ed.rev]);
  const compareRef = useRef(compare);
  compareRef.current = compare;

  useEffect(() => {
    const s = new Scene3D(host.current!, (id, shift) => ed.select(id ? [id] : null, shift), {
      canDrag: (id) => ed.toolName === 'select' && !ed.readOnly && ed.selection.includes(id),
      start: (_id, grab, px) => ed.startMove3d([grab[0], grab[1]], px),
      move: (p, px, alt) => {
        const snapped = ed.drag3d?.to([p[0], p[1]], px, alt);
        return snapped && !['free', 'grid'].includes(snapped.kind) ? [snapped.p[0], snapped.p[1], p[2]] : null;
      },
      end: () => ed.endMove3d(),
      cancel: () => ed.cancelMove3d(),
    });
    scene.current = s;
    s.onModelLoaded = () => s.build(ed.layout, buildOptions(ed, compareRef.current));
    s.build(ed.layout, buildOptions(ed, compareRef.current));
    s.frame(ed.layout);
    return () => {
      s.dispose();
      scene.current = null;
    };
  }, [ed]);

  useEffect(() => {
    scene.current?.applyTheme();
  }, [theme]);

  // Rebuild at most once a frame, and while something is being dragged at most every 120 ms: a
  // large site has 100,000 boxes, and a drag changes the layout on every pointer move.
  const pending = useRef(0);
  const last = useRef(0);
  useEffect(() => {
    cancelAnimationFrame(pending.current);
    const build = () => {
      last.current = performance.now();
      scene.current?.build(ed.layout, buildOptions(ed, compare));
    };
    const wait = ed.dragging ? Math.max(0, 120 - (performance.now() - last.current)) : 0;
    const timer = wait > 0 ? window.setTimeout(() => { pending.current = requestAnimationFrame(build); }, wait) : 0;
    if (!timer) pending.current = requestAnimationFrame(build);
    return () => window.clearTimeout(timer);
  }, [ed, ed.rev, ed.showLoads, theme, ed.heat, ed.dimensions3d, ed.units, compare]);

  // Selecting and hovering only recolour what's built. selection is a string so this only runs when it really changes.
  useEffect(() => {
    scene.current?.highlight(ed.selection, ed.hoverId);
  }, [ed, selection, ed.hoverId]);

  useEffect(() => {
    if (ed.frame3d) scene.current?.frame(ed.layout, ed.frame3dIds);
  }, [ed, ed.frame3d]);

  return (
    <div className="relative h-full w-full overflow-hidden bg-canvas" aria-label="3D view" onPointerDownCapture={(e) => ed.setPointer(e.pointerType)}>
      <div ref={host} className="absolute inset-0" />
      {ed.layout.elements.length > 0 && <FrameButton />}
      {ed.layout.elements.some((e) => e.type === 'dimension') && (
        <button
          type="button"
          onClick={() => ed.setDimensions3d(!ed.dimensions3d)}
          aria-pressed={ed.dimensions3d}
          aria-label="Show dimensions in 3D"
          title={ed.dimensions3d ? 'Hide the dimensions in 3D' : 'Show the dimensions in 3D'}
          className={cn('pointer-events-auto absolute right-3 top-14 z-10 inline-flex h-9 items-center gap-1.5 rounded-md border border-border bg-card/95 px-2.5 text-xs font-medium shadow-sm hover:bg-muted hover:text-foreground', ed.dimensions3d ? 'text-primary' : 'text-muted-foreground')}
        >
          <Ruler className="h-4 w-4" />
          <span>Dimensions</span>
        </button>
      )}
      <div className="pointer-events-none absolute bottom-3 left-3 right-3 truncate text-[11px] text-muted-foreground">
        <span className="hidden sm:inline">Drag to orbit · Drag a selected element to move it · Shift or right drag to pan · Scroll or pinch to zoom · F to frame</span>
        <span className="sm:hidden">One finger orbits · Two pinch and pan · Tap to select</span>
      </div>
    </div>
  );
}
