import { useEffect, useRef } from 'react';
import { Scene3D } from '@/editor/scene3d';
import { useEditor } from './useEditor';
import { useThemeVersion } from './useTheme';

/** The 3D view of the layout. Drag to orbit, Shift or right drag to pan, scroll or pinch to zoom, click to select. */
export function View3D() {
  const ed = useEditor();
  const host = useRef<HTMLDivElement>(null);
  const scene = useRef<Scene3D | null>(null);
  const theme = useThemeVersion();
  const selection = ed.selection.join(',');

  useEffect(() => {
    const s = new Scene3D(host.current!, (id, shift) => ed.select(id ? [id] : null, shift), {
      canDrag: (id) => ed.toolName === 'select' && ed.selection.includes(id),
      start: (_id, grab, px) => ed.startMove3d([grab[0], grab[1]], px),
      move: (p, px, alt) => {
        const snapped = ed.drag3d?.to([p[0], p[1]], px, alt);
        return snapped && !['free', 'grid'].includes(snapped.kind) ? [snapped.p[0], snapped.p[1], p[2]] : null;
      },
      end: () => ed.endMove3d(),
    });
    scene.current = s;
    s.onModelLoaded = () => s.build(ed.layout, { loads: ed.showLoads, selection: ed.selection, hover: ed.hoverId, library: ed.library });
    s.build(ed.layout, { loads: ed.showLoads, selection: ed.selection, hover: ed.hoverId, library: ed.library });
    s.frame(ed.layout);
    return () => {
      s.dispose();
      scene.current = null;
    };
  }, [ed]);

  useEffect(() => {
    scene.current?.applyTheme();
  }, [theme]);

  // Rebuild at most once a frame: a drag in the plan changes the layout on every pointer move.
  const pending = useRef(0);
  useEffect(() => {
    cancelAnimationFrame(pending.current);
    pending.current = requestAnimationFrame(() => {
      scene.current?.build(ed.layout, { loads: ed.showLoads, selection: ed.selection, hover: ed.hoverId, library: ed.library });
    });
    // selection is a string so the effect only runs when it really changes.
  }, [ed, ed.rev, ed.showLoads, selection, ed.hoverId, theme]);

  useEffect(() => {
    if (ed.frame3d) scene.current?.frame(ed.layout, ed.selection);
  }, [ed, ed.frame3d]);

  return (
    <div className="relative h-full w-full overflow-hidden bg-canvas" aria-label="3D view">
      <div ref={host} className="absolute inset-0" />
      <div className="pointer-events-none absolute bottom-3 left-3 text-[11px] text-muted-foreground">
        Drag to orbit · Drag a selected element to move it · Shift or right drag to pan · Scroll or pinch to zoom · F to frame
      </div>
    </div>
  );
}
