import { useEffect, useState } from 'react';
import { CircleCheck, CircleExclamationPoint, Copy, FileBraces } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { SHARE_LINK_LIMIT, type ShareEncoded, encodeShare, viewLink } from '@/model/share';
import { useEditor } from './useEditor';

const kb = (n: number) => `${Math.max(1, Math.round(n / 1024)).toLocaleString('en-GB')} KB`;
const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString('en-GB')} ${n === 1 ? one : many}`;

/** A link field with a button that copies it. */
function LinkField({ label, link }: { label: string; link: string }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(link);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // No clipboard: the field can still be selected and copied by hand.
    }
  };
  return (
    <div className="flex gap-2">
      <Input readOnly aria-label={label} value={link} className="h-8 min-w-0 flex-1 px-2 font-mono text-xs" onFocus={(e) => e.currentTarget.select()} />
      <Button size="sm" onClick={() => void copy()}><Copy />{copied ? 'Copied' : 'Copy'}</Button>
    </div>
  );
}

/**
 * Share a view: a link that opens this layout read-only, with the layout in the link itself for a small site, or the
 * viewer's link and the file for a big one. Nothing is uploaded either way.
 */
export function ShareDialog() {
  const ed = useEditor();
  const [enc, setEnc] = useState<ShareEncoded | null>(null);
  useEffect(() => {
    if (!ed.shareOpen) return;
    let live = true;
    setEnc(null);
    encodeShare(ed.layout).then((e) => { if (live) setEnc(e); }).catch(() => { if (live) setEnc(null); });
    return () => { live = false; };
  }, [ed.shareOpen, ed.layout, ed.rev]);
  const base = `${location.origin}${location.pathname}`;
  const left = enc ? [
    enc.leftOut.pictures && plural(enc.leftOut.pictures, 'picture'),
    enc.leftOut.drawings && plural(enc.leftOut.drawings, 'CAD drawing'),
    enc.leftOut.readings && `the readings of ${plural(enc.leftOut.readings, 'mapping study', 'mapping studies')}`,
  ].filter(Boolean).join(', ') : '';
  return (
    <Dialog open={ed.shareOpen} onOpenChange={(o) => ed.setShare(o)}>
      <DialogContent className="max-h-[90vh] max-w-xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Share a view</DialogTitle>
          <DialogDescription>
            A link that opens {ed.layout.name} read-only, without the editor's tools: your colleague can look round it in the plan and 3D, select things and see their properties and the checks, but not change it. Nothing is uploaded.
          </DialogDescription>
        </DialogHeader>
        {!enc && <p className="text-sm text-muted-foreground">Making the link</p>}
        {enc?.fits && (
          <div className="space-y-2 text-sm">
            <LinkField label="Link to the view" link={viewLink(base, enc.text)} />
            <ul className="space-y-1 rounded-md border border-border bg-muted/30 p-3 text-xs">
              <li className="flex items-start gap-1.5"><CircleCheck className="mt-0.5 h-3.5 w-3.5 shrink-0 text-success" />
                <span>The layout is in the link itself ({enc.text.length.toLocaleString('en-GB')} characters, from {kb(enc.jsonBytes)} of layout), after the #. Browsers never send that part to a server, so it goes only where you send the link.</span>
              </li>
              {left && <li className="flex items-start gap-1.5"><CircleExclamationPoint className="mt-0.5 h-3.5 w-3.5 shrink-0 text-warning" /><span>It leaves out {left}. To share those, send the file.</span></li>}
              <li className="text-muted-foreground">Anyone with the link can see the layout, so treat it as you would the file. The link shows the site as it is now; share again after changing it.</li>
            </ul>
          </div>
        )}
        {enc && !enc.fits && (
          <div className="space-y-2 text-sm">
            <p className="flex items-start gap-1.5 text-xs"><CircleExclamationPoint className="mt-0.5 h-3.5 w-3.5 shrink-0 text-warning" />
              <span>This site is too big to go in a link ({enc.text.length.toLocaleString('en-GB')} characters; links over {SHARE_LINK_LIMIT.toLocaleString('en-GB')} can be cut short by mail and chat apps). Send the layout file with this link instead: it opens the viewer, where they open the file.</span>
            </p>
            <LinkField label="Link to the viewer" link={viewLink(base)} />
            <Button size="sm" variant="outline" onClick={() => ed.exportLayout()}><FileBraces />Download the layout file</Button>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
