import { useDeferredValue, useEffect, useId, useMemo, useState } from 'react';
import { CircleCheck, CircleExclamationPoint, LayoutGrid } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { cn } from '@/lib/utils';
import {
  BRIEF_RACKING, BRIEF_TRUCKS, BUILDING_FACES, type BriefTemperature, type BuildingFace, SITE_KINDS, SITE_PRESETS, type SiteBrief, YARD_SIZES,
  briefProblems, describeGenerated, generateSite,
} from '@/model/generate';
import { RACKING_LABELS } from '@/model/defaults';
import { SITE_REGIONS } from '@/model/types';
import { SelectField } from './Fields';
import { useEditor } from './useEditor';

const KIND_LABELS = { warehouse: 'Warehouse', cross_dock: 'Cross dock', store: 'Store or small store room' } as const;
const TRUCK_LABELS = { reach: 'Reach truck', counterbalance: 'Counterbalance truck', vna: 'Very narrow aisle truck', pallet_truck: 'Pallet truck (floor level only)', none: 'None: worked on foot' } as const;
const YARD_LABELS = { none: 'No yard', small: 'Small', medium: 'Medium', large: 'Large' } as const;
const REGION_LABELS = { na: 'North America', eu: 'Europe', uk: 'UK', apac: 'Asia Pacific', latam: 'Latin America', mena: 'Middle East and North Africa' } as const;
const TEMPS: BriefTemperature[] = ['ambient', 'chilled', 'frozen'];

/** A number box that keeps what's typed and hands back a number, or undefined when it's empty. */
function NumberBox({ label, value, onChange, suffix, hint }: { label: string; value: number | undefined; onChange: (v: number | undefined) => void; suffix?: string; hint?: string }) {
  const id = useId();
  const [text, setText] = useState(value === undefined ? '' : String(value));
  useEffect(() => {
    const shown = text.trim() === '' ? undefined : Number(text.replace(/,/g, ''));
    if (shown !== value) setText(value === undefined ? '' : String(value));
  }, [value]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div className="space-y-1" title={hint}>
      <Label htmlFor={id} className="text-xs font-normal text-muted-foreground">{label}</Label>
      <div className="flex items-center gap-1.5">
        <Input
          id={id}
          inputMode="decimal"
          className="h-8 px-2 text-sm"
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            const t = e.target.value.replace(/,/g, '').trim();
            if (!t) return onChange(undefined);
            const v = Number(t);
            if (Number.isFinite(v)) onChange(v);
          }}
        />
        {suffix && <span className="shrink-0 text-xs text-muted-foreground">{suffix}</span>}
      </div>
    </div>
  );
}

/** "New site from a brief": a few numbers, a preview of what they give, and a button to lay it out. */
export function BriefDialog() {
  const ed = useEditor();
  const [brief, setBrief] = useState<SiteBrief>(SITE_PRESETS[0].brief);
  const [preset, setPreset] = useState<string | null>(SITE_PRESETS[0].id);
  const set = (patch: Partial<SiteBrief>) => { setBrief((b) => ({ ...b, ...patch })); setPreset(null); };

  const problems = briefProblems(brief);
  // Laying out a big site takes a moment, so the preview follows the typing rather than holding it up.
  const shown = useDeferredValue(brief);
  const result = useMemo(() => {
    if (!ed.briefOpen || briefProblems(shown).length) return null;
    try {
      return generateSite(shown, ed.library);
    } catch {
      return null;
    }
  }, [shown, ed.briefOpen, ed.library]);

  const faces = brief.dockFaces ?? ['south'];
  const toggleFace = (f: BuildingFace, on: boolean) => {
    const next = on ? [...faces.filter((x) => x !== f), f] : faces.filter((x) => x !== f);
    set({ dockFaces: next.length ? next : faces });
  };
  const share = (z: BriefTemperature) => Math.round((brief.temperatureZones?.find((t) => t.zone === z)?.share ?? 0) * 100);
  const setShare = (z: BriefTemperature, pct: number | undefined) => {
    const rest = (brief.temperatureZones ?? []).filter((t) => t.zone !== z);
    const next = pct ? [...rest, { zone: z, share: pct / 100 }] : rest;
    // Keep the order of the zones as they sit across the floor: ambient, chilled, frozen.
    set({ temperatureZones: TEMPS.flatMap((t) => next.filter((x) => x.zone === t)) });
  };
  const clearM = brief.clearHeightMm !== undefined ? brief.clearHeightMm / 1000 : undefined;
  const widthM = brief.widthMm !== undefined ? brief.widthMm / 1000 : undefined;
  const depthM = brief.depthMm !== undefined ? brief.depthMm / 1000 : undefined;
  const exact = brief.widthMm !== undefined && brief.depthMm !== undefined;
  // Width and depth take the place of the footprint.
  const setSize = (w: number | undefined, d: number | undefined) => set({
    widthMm: w === undefined ? undefined : Math.round(w * 1000), depthMm: d === undefined ? undefined : Math.round(d * 1000),
    ...(w !== undefined && d !== undefined && { footprintM2: undefined }),
  });

  return (
    <Dialog open={ed.briefOpen} onOpenChange={(o) => ed.setBrief(o)}>
      <DialogContent className="max-h-[90vh] max-w-2xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>New site from a brief</DialogTitle>
          <DialogDescription>
            Give a few numbers and FinnDraw lays out the building, dock doors, zones, racking and yard from the library, then checks it. Start from a preset or your own figures; the same brief always gives the same site.
          </DialogDescription>
        </DialogHeader>

        <div className="grid gap-2 sm:grid-cols-2">
          {SITE_PRESETS.map((p) => (
            <button
              key={p.id}
              type="button"
              aria-pressed={preset === p.id}
              onClick={() => { setBrief(p.brief); setPreset(p.id); }}
              className={cn('rounded-md border p-2.5 text-left text-sm transition-colors hover:border-primary/60 hover:bg-primary/5', preset === p.id ? 'border-primary bg-primary/5' : 'border-border')}
            >
              <span className="block font-medium">{p.name}</span>
              <span className="block text-xs text-muted-foreground">{p.description}</span>
            </button>
          ))}
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          <div className="space-y-1 sm:col-span-2">
            <Label htmlFor="brief-name" className="text-xs font-normal text-muted-foreground">Name</Label>
            <Input id="brief-name" className="h-8 px-2 text-sm" value={brief.name ?? ''} onChange={(e) => set({ name: e.target.value })} />
          </div>
          <SelectField label="Kind" value={brief.kind} options={SITE_KINDS.map((k) => ({ value: k, label: KIND_LABELS[k] }))} onChange={(kind) => set({ kind })} />
          <SelectField label="Region" value={brief.region ?? 'uk'} options={SITE_REGIONS.map((r) => ({ value: r, label: REGION_LABELS[r] }))} onChange={(region) => set({ region })} />
          <NumberBox label="Footprint" suffix="m²" value={exact ? undefined : brief.footprintM2} onChange={(footprintM2) => set({ footprintM2, widthMm: undefined, depthMm: undefined })} hint="The building's floor area. Leave it empty to size the building from the positions, or give its width and depth instead" />
          <div className="grid grid-cols-2 gap-2">
            <NumberBox label="Or width (west to east)" suffix="m" value={widthM} onChange={(v) => setSize(v, depthM)} hint="The building's exact size outside the walls: width along the south face, depth north to south. Give both" />
            <NumberBox label="by depth" suffix="m" value={depthM} onChange={(v) => setSize(widthM, v)} />
          </div>
          <NumberBox label={brief.racking === 'shelving' ? 'Shelf locations wanted' : 'Pallet positions wanted'} value={brief.palletPositions} onChange={(palletPositions) => set({ palletPositions })} hint="With no footprint, the building is made big enough for them" />
          <NumberBox label="Clear height" suffix="m" value={clearM} onChange={(v) => set({ clearHeightMm: v === undefined ? undefined : Math.round(v * 1000) })} hint="Floor to the underside of the roof at the eaves" />
          <NumberBox label="Dock doors" value={brief.dockDoors} onChange={(v) => set({ dockDoors: v === undefined ? undefined : Math.round(v) })} hint="0 gives a level roller shutter for deliveries" />
          <NumberBox label="Sorter spurs" value={brief.sortDestinations || undefined} onChange={(v) => set({ sortDestinations: v === undefined ? undefined : Math.round(v) })} hint="A sliding shoe sorter along the dispatch floor with this many spurs towards the doors. Empty for none" />
          <div className="space-y-1 sm:col-span-2">
            <span className="text-xs text-muted-foreground">Dock faces (goods in on the first ticked: {faces[0]})</span>
            <div className="flex flex-wrap gap-4">
              {BUILDING_FACES.map((f) => {
                const id = `brief-face-${f}`;
                return (
                  <div key={f} className="flex items-center gap-2">
                    <Checkbox id={id} checked={faces.includes(f)} onCheckedChange={(c) => toggleFace(f, c === true)} />
                    <Label htmlFor={id} className="text-sm font-normal capitalize">{f}</Label>
                  </div>
                );
              })}
            </div>
          </div>
          <div className="grid grid-cols-3 gap-2 sm:col-span-2">
            {TEMPS.map((z) => (
              <NumberBox key={z} label={`${z[0].toUpperCase()}${z.slice(1)} share`} suffix="%" value={share(z) || undefined} onChange={(v) => setShare(z, v)} />
            ))}
          </div>
          <SelectField label="Racking" value={brief.racking ?? 'selective_pallet'} options={BRIEF_RACKING.map((r) => ({ value: r, label: RACKING_LABELS[r] }))} onChange={(racking) => set({ racking })} />
          <SelectField label="Aisle truck" value={brief.truck ?? 'reach'} options={BRIEF_TRUCKS.map((t) => ({ value: t, label: TRUCK_LABELS[t] }))} onChange={(truck) => set({ truck })} />
          <SelectField label="Yard" value={brief.yard ?? 'medium'} options={YARD_SIZES.map((y) => ({ value: y, label: YARD_LABELS[y] }))} onChange={(yard) => set({ yard })} />
          <NumberBox label="Pick mezzanine" suffix="m²" value={brief.mezzanineM2 || undefined} onChange={(v) => set({ mezzanineM2: v === undefined ? undefined : Math.round(v) })} hint="Shelving on a deck over the ambient store, at the far end of its aisles, with packing benches under it. Empty for none" />
          {(brief.offices ?? true) && (
            <>
              <NumberBox label="Office staff" suffix="people" value={brief.officeStaff || undefined} onChange={(v) => set({ officeStaff: v === undefined ? undefined : Math.round(v) })} hint="Sizes the offices at 10 m² a person. Empty for a size that suits the building" />
              <NumberBox label="Busiest shift" suffix="people" value={brief.shiftStaff || undefined} onChange={(v) => set({ shiftStaff: v === undefined ? undefined : Math.round(v) })} hint="Sizes the welfare area (canteen, lockers, toilets) at 2 m² a person. Empty for a size that suits the building" />
            </>
          )}
          <div className="flex flex-wrap gap-x-4 gap-y-2 sm:col-span-2">
            {([
              ['sprinklers', 'Sprinklers in the roof', brief.sprinklers ?? brief.kind !== 'store'],
              ['columns', 'Columns', brief.columns ?? brief.kind !== 'store'],
              ['offices', 'Offices and welfare', brief.offices ?? true],
            ] as const).map(([k, label, on]) => (
              <div key={k} className="flex items-center gap-2">
                <Checkbox id={`brief-${k}`} checked={on} onCheckedChange={(c) => set({ [k]: c === true })} />
                <Label htmlFor={`brief-${k}`} className="text-sm font-normal">{label}</Label>
              </div>
            ))}
          </div>
        </div>

        <div className="space-y-1.5 rounded-md border border-border bg-muted/30 p-3 text-xs" aria-live="polite">
          {problems.length > 0 && problems.map((p) => (
            <p key={p} className="flex items-start gap-1.5 text-foreground"><CircleExclamationPoint className="mt-0.5 h-3.5 w-3.5 shrink-0 text-destructive" />{p}</p>
          ))}
          {result && (
            <>
              <p className="text-sm text-foreground">{describeGenerated(result)}.</p>
              {result.unmet.map((u) => (
                <p key={u} className="flex items-start gap-1.5 text-foreground"><CircleExclamationPoint className="mt-0.5 h-3.5 w-3.5 shrink-0 text-warning" />{u}</p>
              ))}
              {!result.unmet.length && !result.issues.length && (
                <p className="flex items-start gap-1.5"><CircleCheck className="mt-0.5 h-3.5 w-3.5 shrink-0 text-success" />Everything asked for fits, and nothing is flagged by the checks.</p>
              )}
              <ul className="list-disc space-y-0.5 pl-4 text-muted-foreground">
                {result.notes.slice(1).map((n) => <li key={n}>{n}</li>)}
              </ul>
            </>
          )}
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => ed.setBrief(false)}>Cancel</Button>
          <Button disabled={!result || problems.length > 0 || shown !== brief} onClick={() => result && void ed.openGenerated(result)}><LayoutGrid />Lay it out</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
