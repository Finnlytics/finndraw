import { useMemo, useState } from 'react';
import { Copy, Download, Eye, FolderOpen } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { BOM_GROUPS, billOfMaterials, bomCsv } from '@/model/bom';
import { type ChangeKind, type LayoutComparison, compareLayouts, comparisonText } from '@/model/compare';
import { ELEMENT_LABELS } from '@/model/defaults';
import type { Layout } from '@/model/types';
import { useEditor } from './useEditor';

const fileBase = (name: string) => name.replace(/\.finndraw\.json$|\.json$/i, '') || 'layout';

function downloadText(name: string, text: string, type: string) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

const qty = (n: number, unit: string) => (unit === 'each' ? n.toLocaleString('en-GB') : `${n.toLocaleString('en-GB', { maximumFractionDigits: 1 })} ${unit}`);

/** The bill of materials: racking and equipment counted from the layout, with a CSV to send. */
export function BomDialog() {
  const ed = useEditor();
  const open = ed.drawings === 'bom';
  const bom = useMemo(() => (open ? billOfMaterials(ed.layout) : null), [open, ed.layout, ed.rev]);
  const name = (id: string) => ed.element(id)?.name ?? id;
  // Each source once, in the order the lines name them.
  const sources = useMemo(() => [...new Map((bom?.lines ?? []).flatMap((l) => l.sources ?? []).map((s) => [s.title, s])).values()], [bom]);
  return (
    <Dialog open={open} onOpenChange={(o) => ed.setDrawings(o ? 'bom' : null)}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>Bill of materials</DialogTitle>
          <DialogDescription>
            Racking and equipment counted from the layout, for a supplier or contractor to price. No prices. Counts follow each run's bays, levels, rows and positions; check the specification with the maker.
          </DialogDescription>
        </DialogHeader>
        {bom && !bom.lines.length && <p className="text-sm text-muted-foreground">Nothing to count yet: draw some racking, doors, conveyors or equipment.</p>}
        {bom && bom.lines.length > 0 && (
          <div className="space-y-4">
            {BOM_GROUPS.map((g) => {
              const lines = bom.lines.filter((l) => l.group === g);
              if (!lines.length) return null;
              return (
                <section key={g}>
                  <h3 className="mb-1 text-xs font-semibold uppercase tracking-wider text-muted-foreground">{g}</h3>
                  <table className="w-full table-fixed text-sm">
                    <colgroup><col className="w-[38%]" /><col /><col className="w-24" /></colgroup>
                    <thead className="sr-only"><tr><th>Item</th><th>Specification</th><th>Quantity</th></tr></thead>
                    <tbody>
                      {lines.map((l) => (
                        <tr key={`${l.item}${l.spec}${l.unit}`} className="border-b border-border/60 align-top last:border-b-0">
                          <td className="py-1 pr-3 font-medium">{l.item}</td>
                          <td className="py-1 pr-3 text-muted-foreground" title={`${l.note ? `${l.note} ` : ''}From ${l.elementIds.map(name).join(', ')}${l.sources?.length ? `. Sources below.` : ''}`}>{l.spec}</td>
                          <td className="py-1 text-right tabular-nums">{qty(l.quantity, l.unit)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </section>
              );
            })}
            <ul className="space-y-1 rounded-md border border-border bg-muted/30 p-3 text-xs text-muted-foreground">
              {bom.notes.map((n) => <li key={n}>{n}</li>)}
            </ul>
            {sources.length > 0 && (
              <div className="text-xs text-muted-foreground">
                <p className="mb-1 font-semibold uppercase tracking-wider">Sources for the planning figures</p>
                <ul className="list-disc space-y-0.5 pl-4">
                  {sources.map((s) => (
                    <li key={s.title}>
                      {s.url ? <a href={s.url} target="_blank" rel="noreferrer" className="underline underline-offset-2 hover:text-foreground">{s.title}</a> : s.title}
                      {!s.confirmed && <span> (not confirmed: check it)</span>}
                    </li>
                  ))}
                </ul>
              </div>
            )}
            <div className="flex flex-wrap gap-2">
              <Button onClick={() => downloadText(`${fileBase(ed.fileName)}.bom.csv`, bomCsv(ed.layout, bom), 'text/csv')}><Download />Download as CSV</Button>
              <p className="self-center text-xs text-muted-foreground">One line per item, with the elements it was counted from and how.</p>
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

const KIND_TITLES: Record<ChangeKind, string> = { removed: 'Removed', added: 'Added', moved: 'Moved or turned', resized: 'Resized or reshaped', changed: 'Otherwise changed' };
const KIND_BADGE: Record<ChangeKind, 'destructive' | 'success' | 'muted' | 'warning' | 'info'> = { removed: 'destructive', added: 'success', moved: 'info', resized: 'warning', changed: 'muted' };

/**
 * Comparing two saved files: an earlier file against this layout, or against another file. Elements are matched on
 * their ids, so a moved run is the same run in both.
 */
export function CompareDialog() {
  const ed = useEditor();
  const open = ed.drawings === 'compare';
  const [before, setBefore] = useState<{ layout: Layout; fileName: string } | null>(null);
  const [after, setAfter] = useState<{ layout: Layout; fileName: string } | null>(null);
  const [copied, setCopied] = useState(false);
  const now = after?.layout ?? ed.layout;
  const result: LayoutComparison | null = useMemo(() => (before ? compareLayouts(before.layout, now, ed.units) : null), [before, now, ed.units, ed.rev]);
  const pick = async (which: 'before' | 'after') => {
    const f = await ed.pickLayout();
    if (f) (which === 'before' ? setBefore : setAfter)(f);
  };
  const show = (id: string) => {
    if (after || !ed.element(id)) return;
    ed.setDrawings(null);
    ed.select(id);
    ed.zoomExtents(true);
  };
  const copy = async () => {
    if (!result) return;
    try {
      await navigator.clipboard.writeText(comparisonText(result));
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      ed.flash('The browser didn\'t allow copying');
    }
  };
  return (
    <Dialog open={open} onOpenChange={(o) => ed.setDrawings(o ? 'compare' : null)}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Compare with a saved file</DialogTitle>
          <DialogDescription>
            What changed between an earlier file and this layout (or a later file): elements added, removed, moved, resized or otherwise changed. Elements are matched on their ids, so it works between saved versions of the same design. The files are read in your browser.
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-2 sm:grid-cols-2">
          <div className="rounded-md border border-border p-3 text-sm">
            <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Earlier</p>
            <p className="my-1 truncate font-medium">{before ? before.fileName : 'Not chosen yet'}</p>
            <Button size="sm" variant={before ? 'outline' : 'default'} onClick={() => void pick('before')}><FolderOpen />Choose the earlier file</Button>
          </div>
          <div className="rounded-md border border-border p-3 text-sm">
            <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Later</p>
            <p className="my-1 truncate font-medium">{after ? after.fileName : `This layout (${ed.layout.name})`}</p>
            <div className="flex flex-wrap gap-1.5">
              <Button size="sm" variant="outline" onClick={() => void pick('after')}><FolderOpen />Another file</Button>
              {after && <Button size="sm" variant="outline" onClick={() => setAfter(null)}>This layout</Button>}
            </div>
          </div>
        </div>
        {result && (
          <div className="space-y-3">
            <div className="flex flex-wrap items-center gap-1.5 text-xs">
              {(Object.keys(KIND_TITLES) as ChangeKind[]).map((k) => <Badge key={k} variant={result.counts[k] ? KIND_BADGE[k] : 'muted'}>{result.counts[k]} {KIND_TITLES[k].toLowerCase()}</Badge>)}
              <Button size="sm" variant="outline" className="ml-auto" onClick={() => void copy()}><Copy />{copied ? 'Copied' : 'Copy the list'}</Button>
              {before && (
                <Button
                  size="sm"
                  onClick={() => {
                    if (after) ed.compareFiles(before, after);
                    else ed.setComparing(before);
                    ed.setDrawings(null);
                  }}
                  title={after ? `Show ${after.fileName} read-only, with what changed coloured on the plan and in 3D. Back returns to this site` : 'Colour what changed on the plan and in 3D: added, removed, moved, resized and otherwise changed'}
                >
                  <Eye />Show on the plan
                </Button>
              )}
            </div>
            {before && before.layout.id !== now.id && (
              <p className="rounded-md border border-warning/40 bg-warning/10 p-2 text-xs">These look like different designs (their layout ids differ), so most elements will show as removed and added. Compare saved versions of the same design.</p>
            )}
            {!result.changes.length && !result.site.length && <p className="text-sm text-muted-foreground">No differences.</p>}
            {result.site.length > 0 && (
              <section>
                <h3 className="mb-1 text-xs font-semibold uppercase tracking-wider text-muted-foreground">Site</h3>
                <ul className="text-sm">{result.site.map((s) => <li key={s}>{s.charAt(0).toUpperCase() + s.slice(1)}</li>)}</ul>
              </section>
            )}
            {(Object.keys(KIND_TITLES) as ChangeKind[]).map((k) => {
              const list = result.changes.filter((c) => c.kinds[0] === k);
              if (!list.length) return null;
              return (
                <section key={k}>
                  <h3 className="mb-1 text-xs font-semibold uppercase tracking-wider text-muted-foreground">{KIND_TITLES[k]}</h3>
                  <ul className="divide-y divide-border/60 text-sm">
                    {list.map((c) => (
                      <li key={c.id} className="py-1">
                        <button type="button" disabled={!!after || !ed.element(c.id)} onClick={() => show(c.id)} className="text-left enabled:hover:text-primary" title={!after && ed.element(c.id) ? 'Show it on the plan' : undefined}>
                          <span className="font-medium">{c.name}</span>
                          {c.name !== ELEMENT_LABELS[c.type] && <span className="text-muted-foreground"> ({ELEMENT_LABELS[c.type] ?? c.type})</span>}
                        </button>
                        {c.details.length > 0 && <p className="text-xs text-muted-foreground">{c.details.join('; ')}</p>}
                      </li>
                    ))}
                  </ul>
                </section>
              );
            })}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
