import { Focus } from 'lucide-react';
import { useEditor } from './useEditor';

/** Frames the selection, or the whole site with nothing selected, in both views. Shown over each view. */
export function FrameButton() {
  const ed = useEditor();
  const what = ed.selection.length ? (ed.selection.length === 1 ? 'the selection' : `the ${ed.selection.length} selected`) : 'the whole site';
  return (
    <button
      type="button"
      onClick={() => ed.frame()}
      title={`Frame ${what} (F frames everything, Shift+F the selection)`}
      aria-label={`Frame ${what}`}
      className="pointer-events-auto absolute right-3 top-3 z-10 inline-flex h-9 items-center gap-1.5 rounded-md border border-border bg-card/95 px-2.5 text-xs font-medium text-muted-foreground shadow-sm hover:bg-muted hover:text-foreground"
    >
      <Focus className="h-4 w-4" />
      <span>Frame</span>
    </button>
  );
}
