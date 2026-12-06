import { useMemo } from 'react';
import { CircleCheck, CircleExclamationPoint, Download, FileBraces, FolderOpen } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { FINNWMS_LAYOUT_MAX, finnWmsReadiness } from '@/model/finnwms';
import { useEditor } from './useEditor';

const size = (b: number) => (b < 1024 * 1024 ? `${Math.max(1, Math.round(b / 1024)).toLocaleString('en-GB')} KB` : `${(b / 1024 / 1024).toLocaleString('en-GB', { maximumFractionDigits: 1 })} MB`);
const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString('en-GB')} ${n === 1 ? one : many}`;

function Step({ n, title, children }: { n: number; title: string; children: React.ReactNode }) {
  return (
    <li className="flex gap-3">
      <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-primary/10 text-xs font-semibold text-primary">{n}</span>
      <div className="min-w-0 flex-1 space-y-1.5 text-sm">
        <p className="font-medium">{title}</p>
        {children}
      </div>
    </li>
  );
}

/** The steps for setting a FinnWMS facility up from this design, with checks against what FinnWMS takes. */
function SendSteps() {
  const ed = useEditor();
  const wms = ed.wms;
  const r = useMemo(() => finnWmsReadiness(ed.layout, wms), [ed.layout, wms, ed.rev]);
  const left = [
    r.leftOut.pictures && plural(r.leftOut.pictures, 'picture'),
    r.leftOut.drawings && plural(r.leftOut.drawings, 'CAD drawing'),
    r.leftOut.readings && `the readings of ${plural(r.leftOut.readings, 'mapping study', 'mapping studies')}`,
  ].filter(Boolean).join(', ');
  return (
    <>
      <ul className="space-y-1 rounded-md border border-border bg-muted/30 p-3 text-xs">
        <li>{plural(wms.zones.length, 'zone')}, {plural(wms.aisles.length, 'aisle')}, {plural(r.bins, 'bin')} and {plural(wms.docks.length, 'dock')} from {ed.layout.name}.</li>
        {r.problems.map((p) => (
          <li key={p} className="flex items-start gap-1.5 text-foreground"><CircleExclamationPoint className="mt-0.5 h-3.5 w-3.5 shrink-0 text-destructive" />{p}</li>
        ))}
        {r.warnings.length > 0 && (
          <li className="flex items-start gap-1.5"><CircleExclamationPoint className="mt-0.5 h-3.5 w-3.5 shrink-0 text-warning" />
            <span>{plural(r.warnings.length, 'warning')} in the export, such as: {r.warnings[0]}</span>
          </li>
        )}
        {r.notes.map((n) => (
          <li key={n} className="flex items-start gap-1.5"><CircleExclamationPoint className="mt-0.5 h-3.5 w-3.5 shrink-0 text-muted-foreground" />{n}</li>
        ))}
        {!r.problems.length && <li className="flex items-start gap-1.5"><CircleCheck className="mt-0.5 h-3.5 w-3.5 shrink-0 text-success" />Nothing FinnWMS's import would refuse: within its limits (50,000 bins, a 5 MB layout, 25 MB an upload), every bin and aisle in a zone, labels unique and only the zone and bin types FinnWMS has.</li>}
      </ul>
      <ol className="space-y-4">
        <Step n={1} title="Download the FinnWMS export">
          <p className="text-muted-foreground">The zones, aisles, bins and dock doors FinnDraw works out from the design ({size(r.exportBytes)}). FinnWMS sets the facility up from this.</p>
          <Button size="sm" variant="outline" onClick={() => ed.exportWms()}><Download />Download the export</Button>
        </Step>
        <Step n={2} title="Download the layout for FinnWMS">
          <p className="text-muted-foreground">
            The design itself, which FinnWMS keeps to draw the site view ({size(r.layoutBytes)}{r.layoutBytes > FINNWMS_LAYOUT_MAX ? ', too big for FinnWMS to keep' : ''}).
            {left ? ` It leaves out ${left}: they stay in your own file.` : ''} Optional, but without it FinnWMS can't draw the site.
          </p>
          <Button size="sm" variant="outline" onClick={() => ed.exportLayoutForWms()} disabled={r.layoutBytes > FINNWMS_LAYOUT_MAX}><FileBraces />Download the layout for FinnWMS</Button>
        </Step>
        <Step n={3} title="Upload both in FinnWMS">
          <p className="text-muted-foreground">
            In FinnWMS, go to Zones &amp; Bins, then <span className="font-medium text-foreground">Set up from a FinnDraw design</span>. Pick the facility, choose the export as the FinnWMS export and the layout as the FinnDraw design, then <span className="font-medium text-foreground">See what it would do</span>.
          </p>
        </Step>
        <Step n={4} title="Check the preview, then apply it">
          <p className="text-muted-foreground">
            FinnWMS lists the zones, aisles, bins and dock doors it would create or change, and makes nothing until you apply it. Bins holding stock are never deleted or moved. Importing a changed design again updates what's there, matched on FinnDraw's ids, so keep working on the same file.
          </p>
        </Step>
      </ol>
    </>
  );
}

/** The steps for opening the layout FinnWMS keeps for a facility. */
function OpenSteps() {
  const ed = useEditor();
  return (
    <ol className="space-y-4">
      <Step n={1} title="Get the layout from FinnWMS">
        <p className="text-muted-foreground">
          FinnWMS keeps the layout it was last set up from. Ask its API for it and save the answer to a file:
        </p>
        <code className="block rounded-md border border-border bg-muted/40 px-2 py-1.5 font-mono text-xs">GET /api/v1/facilities/:id/layout</code>
        <p className="text-muted-foreground">It needs a token with <span className="font-mono text-xs">wms:read</span>. FinnDraw doesn't call FinnWMS itself: the file comes to it from you.</p>
      </Step>
      <Step n={2} title="Open the file">
        <p className="text-muted-foreground">
          FinnDraw opens FinnWMS's answer as it is, or a layout file. It opens as a new file named for the design and its version in FinnWMS, so it isn't saved over your own.
        </p>
        <Button size="sm" variant="outline" onClick={() => void ed.openFromFinnWms()}><FolderOpen />Choose the file</Button>
      </Step>
      <Step n={3} title="Carry on from it">
        <p className="text-muted-foreground">
          It has no pictures, CAD drawings or mapping readings (FinnWMS doesn't keep them); everything else is as FinnWMS applied it, with the same ids. If you still have your own file of the design, it's the fuller copy.
        </p>
      </Step>
    </ol>
  );
}

export function FinnWmsDialog() {
  const ed = useEditor();
  const mode = ed.finnWmsDialog;
  return (
    <Dialog open={!!mode} onOpenChange={(o) => { if (!o) ed.setFinnWmsDialog(null); }}>
      <DialogContent className="max-h-[85vh] max-w-xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{mode === 'open' ? 'Open a layout from FinnWMS' : 'Set up a FinnWMS facility from this design'}</DialogTitle>
          <DialogDescription>
            {mode === 'open'
              ? 'Read back the layout a FinnWMS facility was set up from, to change it and import it again.'
              : 'FinnWMS sets up a facility\'s zones, aisles, bins and dock doors from FinnDraw\'s files. Nothing is sent from here: you download the files and upload them in FinnWMS.'}
          </DialogDescription>
        </DialogHeader>
        {mode === 'open' ? <OpenSteps /> : mode === 'send' ? <SendSteps /> : null}
      </DialogContent>
    </Dialog>
  );
}
