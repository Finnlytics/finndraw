import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';

const KEYS: [string, string][] = [
  ['V or Space', 'Select'],
  ['B', 'Building outline'],
  ['D', 'Door on a wall'],
  ['W', 'Wall'],
  ['C', 'Column grid'],
  ['Z', 'Zone'],
  ['R', 'Racking run'],
  ['A', 'Aisle'],
  ['O, G, P, T, M', 'Road, gate, parking, trailer bays, marshalling lanes'],
  ['N, K, E, U', 'Mezzanine, conveyor, equipment (packing benches, chargers, tanks), area (charging, ante room, office)'],
  ['I', 'Trace over a picture: pick one, or drop it on the plan'],
  ['Type a value, Enter', 'Exact length, offset or size (72m,48m for a rectangle, 12b for 12 bays)'],
  ['Arrow keys', 'While drawing: lock to x (left, right), y (up) or the remembered edge (down). While selecting: nudge 100 mm, Shift for 1 m'],
  ['Hover a point', 'Track it, so you can line up with it'],
  ['Alt', 'Hold to stop snapping'],
  ['Tab', 'Face the other way'],
  ['Q, Shift+Q', 'Turn the selection a quarter'],
  ['Ctrl or Cmd+D', 'Duplicate'],
  ['Delete', 'Delete'],
  ['F, Shift+F', 'Frame everything, or the selection'],
  ['L', 'Show or hide loads in the 3D view'],
  ['Ctrl or Cmd+Z, Shift+Z', 'Undo, redo'],
  ['Ctrl or Cmd+S, O', 'Save, open'],
  ['Drag in 3D', 'Orbit; drag a selected element to move it, with snapping'],
  ['Esc', 'Cancel, then back to Select'],
];

export function HelpDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (v: boolean) => void }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle>Keys and mouse</DialogTitle>
          <DialogDescription>
            Draw in the plan and look in 3D. Scroll or drag with two fingers to pan the plan, pinch or use the mouse wheel to zoom, and drag with the right or middle button to pan.
          </DialogDescription>
        </DialogHeader>
        <dl className="grid grid-cols-[11rem_1fr] gap-x-4 gap-y-1.5 text-sm">
          {KEYS.map(([k, v]) => (
            <div key={k} className="contents">
              <dt className="font-mono text-xs text-muted-foreground">{k}</dt>
              <dd>{v}</dd>
            </div>
          ))}
        </dl>
        <p className="text-xs text-muted-foreground">
          FinnDraw is open source under the MIT licence. Designs stay in your browser and your own files. Source and the layout format:{' '}
          <a className="text-primary underline-offset-4 hover:underline" href="https://github.com/Finnlytics/finndraw" target="_blank" rel="noreferrer">github.com/Finnlytics/finndraw</a>
        </p>
      </DialogContent>
    </Dialog>
  );
}
