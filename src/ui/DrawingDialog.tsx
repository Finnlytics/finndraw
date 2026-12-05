import { useEffect, useMemo, useState } from 'react';
import { CircleCheck, CircleExclamationPoint } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { CAD_UNITS, type LayerUse, checkScale, drawingUnits, suggestLayerUse } from '@/model/cad';
import { useEditor } from './useEditor';

const USES: { value: LayerUse; label: string }[] = [
  { value: 'lines', label: 'Lines to trace over' },
  { value: 'walls', label: 'Walls' },
  { value: 'columns', label: 'Columns' },
  { value: 'skip', label: 'Leave out' },
];

/** Choose a DXF drawing's units and what each of its layers becomes, then put it on the plan. */
export function DrawingDialog() {
  const ed = useEditor();
  const job = ed.cadPending;
  const d = job?.drawing;
  const guess = useMemo(() => (d ? drawingUnits(d) : null), [d]);
  const [mm, setMm] = useState<number | null>(null);
  const [use, setUse] = useState<Record<string, LayerUse>>({});
  useEffect(() => { setMm(null); setUse({}); }, [job]);
  if (!job || !d || !guess) return <Dialog open={false} />;

  const mmPerUnit = mm ?? guess.mmPerUnit;
  const unitsName = CAD_UNITS.find((u) => u.mm === mmPerUnit)?.name ?? guess.name;
  const check = checkScale(d, mmPerUnit);
  const counts = new Map<string, number>();
  for (const p of d.prims) counts.set(p.layer, (counts.get(p.layer) ?? 0) + 1);
  const layers = d.layers.filter((l) => counts.get(l.name));
  const useOf = (name: string) => use[name] ?? suggestLayerUse(name, d.layers.find((l) => l.name === name)?.off || d.layers.find((l) => l.name === name)?.frozen);
  const skipped = Object.entries(d.skipped);
  const choices = Object.fromEntries(layers.map((l) => [l.name, useOf(l.name)]));
  const making = (k: LayerUse) => layers.filter((l) => choices[l.name] === k).length;

  return (
    <Dialog open onOpenChange={(o) => { if (!o) ed.closeDrawingImport(); }}>
      <DialogContent className="max-h-[85vh] max-w-2xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Add {job.fileName} to trace over</DialogTitle>
          <DialogDescription>
            Read here in your browser; nothing is uploaded. Check the units, then choose what each layer becomes: lines to trace over, or walls and columns made for you. You can change the scale and hide layers afterwards.
          </DialogDescription>
        </DialogHeader>

        <div className="grid gap-3 sm:grid-cols-[12rem_1fr]">
          <div className="space-y-1">
            <span className="text-xs text-muted-foreground">Drawing units</span>
            <Select value={String(mmPerUnit)} onValueChange={(v) => setMm(Number(v))}>
              <SelectTrigger className="h-8 px-2 text-sm" aria-label="Drawing units"><SelectValue /></SelectTrigger>
              <SelectContent>
                {CAD_UNITS.map((u) => <SelectItem key={u.name} value={String(u.mm)}>{u.name.charAt(0).toUpperCase() + u.name.slice(1)}</SelectItem>)}
              </SelectContent>
            </Select>
            <p className="text-[11px] text-muted-foreground">{guess.why}.</p>
          </div>
          <ul className="space-y-1 text-xs">
            {check.notes.map((n) => (
              <li key={n.text} className="flex items-start gap-1.5">
                {n.level === 'ok' ? <CircleCheck className="mt-0.5 h-3.5 w-3.5 shrink-0 text-success" /> : <CircleExclamationPoint className="mt-0.5 h-3.5 w-3.5 shrink-0 text-warning" />}
                <span>{n.text}</span>
              </li>
            ))}
            {check.suggestedMmPerUnit && check.suggestedMmPerUnit !== mmPerUnit && (
              <li>
                <Button size="sm" variant="outline" className="h-7 text-xs" onClick={() => setMm(check.suggestedMmPerUnit!)}>
                  Use {CAD_UNITS.find((u) => u.mm === check.suggestedMmPerUnit)?.name}
                </Button>
              </li>
            )}
          </ul>
        </div>

        <table className="w-full text-xs">
          <thead className="text-left text-muted-foreground">
            <tr>
              <th className="py-1 pr-2 font-medium">Layer</th>
              <th className="py-1 pr-2 text-right font-medium">Things on it</th>
              <th className="w-48 py-1 font-medium">Becomes</th>
            </tr>
          </thead>
          <tbody>
            {layers.map((l) => (
              <tr key={l.name} className="border-t border-border align-middle">
                <td className="max-w-64 truncate py-1.5 pr-2 font-mono" title={l.name}>
                  {l.name}
                  {(l.off || l.frozen) && <span className="ml-1.5 font-sans text-muted-foreground">({l.off ? 'off' : 'frozen'} in the drawing)</span>}
                </td>
                <td className="py-1.5 pr-2 text-right tabular-nums">{(counts.get(l.name) ?? 0).toLocaleString('en-GB')}</td>
                <td className="py-1.5">
                  <Select value={choices[l.name]} onValueChange={(v) => setUse({ ...use, [l.name]: v as LayerUse })}>
                    <SelectTrigger className="h-7 px-2 text-xs" aria-label={`What ${l.name} becomes`}><SelectValue /></SelectTrigger>
                    <SelectContent>
                      {USES.map((u) => <SelectItem key={u.value} value={u.value}>{u.label}</SelectItem>)}
                    </SelectContent>
                  </Select>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="text-[11px] text-muted-foreground">
          Walls come from pairs of parallel lines (a wall's two faces) 50 to 700 mm apart, or long single lines at 200 mm thick; they're 6 m high. Columns come from each block, closed outline or circle up to 2 m across on a column layer, 10 m high. Change any of them afterwards.
          {skipped.length > 0 && ` Not read: ${skipped.map(([t, n]) => `${n} ${t}`).join(', ')}.`}
        </p>
        <DialogFooter>
          <span className="mr-auto self-center text-xs text-muted-foreground">
            {making('lines')} layers of lines{making('walls') ? `, ${making('walls')} of walls` : ''}{making('columns') ? `, ${making('columns')} of columns` : ''}
          </span>
          <Button variant="outline" onClick={() => ed.closeDrawingImport()}>Cancel</Button>
          <Button
            disabled={layers.every((l) => choices[l.name] === 'skip')}
            onClick={() => ed.importDrawing({ mmPerUnit, unitsName, unitsFrom: mm === null ? guess.from : 'person', layerUse: choices })}
          >
            Add to the plan
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
