import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';

const GROUPS: { title: string; keys: [string, string][] }[] = [
  {
    title: 'Tools',
    keys: [
      ['V or Space', 'Select'],
      ['B', 'Building outline'],
      ['D', 'Door on an outside wall or a wall'],
      ['W', 'Wall: partition, fire wall, cold room panels or a cage'],
      ['C', 'Column grid'],
      ['Z', 'Zone'],
      ['R', 'Racking run (on a mezzanine if drawn on its deck)'],
      ['A', 'Aisle'],
      ['N, K, E, U', 'Mezzanine, conveyor, equipment (packing benches, chargers, tanks), area (charging, ante room, office)'],
      ['O, G, P, T, M', 'Road, gate, parking, trailer bays, marshalling lanes'],
      ['J, S', 'Kerb (click its first point again for an island), swept path of a vehicle'],
      ['H', 'Dimension: aligned, linear or running. Click the points, then where the line goes'],
      ['I', 'Trace over a picture or a DXF drawing: pick one, or drop it on the plan'],
    ],
  },
  {
    title: 'Drawing',
    keys: [
      ['Type a value, Enter', 'Exact length, offset or size: 72m,48m for a rectangle, 12b for 12 bays, 100m for a picture\'s scale'],
      ['Enter or double-click', 'Finish an outline or a line'],
      ['Arrow keys', 'Lock to x (left, right), y (up) or the remembered edge (down)'],
      ['Hover a point', 'Track it, so you can line up with it'],
      ['Alt', 'Hold to stop snapping'],
      ['Tab', 'Face the other way, or turn a quarter'],
      ['R while drawing a swept path', 'Stop and reverse: click where the back of the vehicle backs to, onto a dock door or into a trailer bay. R again stops and drives forwards again'],
      ['Esc', 'Cancel, then back to Select'],
    ],
  },
  {
    title: 'Selection',
    keys: [
      ['Click, Shift+click', 'Select, add to the selection'],
      ['Drag', 'Move with snapping; drag a corner to reshape, or the middle of a dimension to move its line. Drag on empty floor to box select (right to left catches what it crosses)'],
      ['Arrow keys', 'Nudge 100 mm, Shift for 1 m'],
      ['Q, Shift+Q', 'Turn a quarter one way or the other'],
      ['Ctrl or Cmd+D', 'Duplicate'],
      ['Ctrl or Cmd+A', 'Select everything (not locked or hidden pictures)'],
      ['Delete or Backspace', 'Delete'],
    ],
  },
  {
    title: 'View and files',
    keys: [
      ['F, Shift+F, Frame', 'Frame everything, or the selection; the Frame button over each view frames the selection, or everything with nothing selected'],
      ['L', 'Show or hide loads in the 3D view'],
      ['Scroll, pinch, right or middle drag', 'Pan and zoom the plan'],
      ['Drag in 3D', 'Orbit; Shift or right drag pans; drag a selected element to move it'],
      ['Ctrl or Cmd+Z, Shift+Z', 'Undo, redo'],
      ['Ctrl or Cmd+S, Shift+S, O', 'Save, save as, open'],
      ['Ctrl or Cmd+P', 'Print a sheet or save it as a PDF'],
      ['?', 'This list'],
    ],
  },
  {
    title: 'Touch',
    keys: [
      ['Tap, one finger', 'Select, draw and move as with the mouse; on empty floor with Select, pans the plan; in 3D, orbits'],
      ['Two fingers', 'Pinch to zoom and move to pan, in the plan and in 3D'],
      ['Finish, Cancel', 'While drawing an outline, a wall or a path, the bar over the plan ends it, as Enter and Esc do'],
      ['Corners', 'Handles grow and snapping reaches further once a finger has touched the plan; a mouse puts them back'],
      ['Header buttons', 'On a narrow screen, open the tools and the properties as drawers'],
    ],
  },
];

export function HelpDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (v: boolean) => void }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[85vh] max-w-3xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Keys and mouse</DialogTitle>
          <DialogDescription>
            Draw in the plan and look in 3D. Drop a picture on the plan to trace over it, or logger CSV files on a selected mapping study to import its readings.
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-x-8 gap-y-4 md:grid-cols-2">
          {GROUPS.map((g) => (
            <section key={g.title}>
              <h3 className="mb-1.5 text-xs font-semibold uppercase tracking-wider text-muted-foreground">{g.title}</h3>
              <dl className="grid grid-cols-[8.5rem_1fr] gap-x-3 gap-y-1 text-sm">
                {g.keys.map(([k, v]) => (
                  <div key={k + v} className="contents">
                    <dt className="font-mono text-xs leading-5 text-muted-foreground">{k}</dt>
                    <dd className="leading-5">{v}</dd>
                  </div>
                ))}
              </dl>
            </section>
          ))}
        </div>
        <p className="text-xs text-muted-foreground">
          FinnDraw is open source under the MIT licence. Designs, pictures and readings stay in your browser and your own files; nothing is uploaded. Source and the layout format:{' '}
          <a className="text-primary underline-offset-4 hover:underline" href="https://github.com/Finnlytics/finndraw" target="_blank" rel="noreferrer">github.com/Finnlytics/finndraw</a>
        </p>
      </DialogContent>
    </Dialog>
  );
}
