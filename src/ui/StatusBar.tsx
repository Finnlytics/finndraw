import { useEditor } from './useEditor';

/** Hint, messages, cursor position and the measurements box, along the bottom as in Roughcut. */
export function StatusBar() {
  const ed = useEditor();
  const vcb = ed.vcbText || ed.measure;
  return (
    <footer className="flex h-9 shrink-0 items-center gap-4 border-t border-border bg-card px-4 text-xs">
      <span className="min-w-0 flex-1 truncate text-muted-foreground">{ed.hint}</span>
      <span className="shrink-0 font-medium text-primary" aria-live="polite">{ed.message}</span>
      {ed.cursor && (
        <span className="hidden shrink-0 font-mono text-muted-foreground tabular-nums sm:inline">
          x {ed.fmt(ed.cursor[0])} · y {ed.fmt(ed.cursor[1])}
        </span>
      )}
      {!ed.readOnly && <label className="flex shrink-0 items-center gap-2">
        <span className="text-muted-foreground">{ed.tool.vcbLabel}</span>
        <output
          className="flex h-6 w-36 items-center rounded-md border border-input bg-background px-2 font-mono text-foreground"
          title="Type a value and press Enter"
        >
          {vcb}
          {ed.vcbText && <span className="ml-px inline-block h-3.5 w-px animate-pulse bg-foreground" />}
        </output>
      </label>}
    </footer>
  );
}
