import { useEffect, useMemo, useRef } from 'react';
import { CircleCheck, CircleExclamationPoint, Copy, ExternalLink, Focus, ImagePlus, Plus, RefreshCw, RotateCw, Ruler, Thermometer, Trash, Undo2, X } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { findComponent, palletFrom, pickLightFrom, restraintFrom, shelterFrom, truckFrom, vehicleFrom } from '@/model/components';
import { pathLength, steeringLockDeg, sweptLegs, sweptPath } from '@/model/swept';
import { bayArrival, designVehicle, dockArrival, driverSeat, endsReversing, reverseSide, sweptHits } from '@/model/yard';
import { startReverse } from '@/editor/tools';
import { aisleLoad, runLoadKg } from '@/model/checks';
import { addLoggerPosition, loggerPositions, removeLoggerPosition, setPositionHeights, setPositionPurpose, studyCeiling } from '@/model/mapping';
import { type CheckRef, aisleNeeded, whoLoggerHeights } from '@/model/standards';
import { ELEMENT_LABELS, RACKING_LABELS, ZONE_DEFAULTS, ZONE_LABELS, zoneSettings } from '@/model/defaults';
import { STAIR_GOING_MM, STAIR_RISE_MM, doorPlace, mezzanineStairs, ofType, sorterDestinations } from '@/model/geometry';
import { fitBayWidth, levelClearHeights, runDepth, runLength } from '@/model/racking';
import {
  AREA_TYPES, type BinRules, CONVEYOR_TYPES, DECKING_TYPES, DOOR_TYPES, EQUIPMENT_TYPES, type Element, LEVELLER_TYPES, LOGGER_PURPOSES, type MappingStudy, RACKING_TYPES, SITE_REGIONS, type Underlay, type CadUnderlay, type SweptPath,
  SORTER_TYPES, type Sorter, TEMPERATURE_ZONES, WMS_ZONE_TYPES, ZONE_TYPES,
} from '@/model/types';
import { editLength, formatArea, parseLength } from '@/model/units';
import { area, centroid, dist } from '@/model/vec2';
import { underlaySize } from '@/model/underlay';
import { cadExtent } from '@/model/cad';
import { formatAddress } from '@/model/address';
import { DEFAULT_LEVELLER } from '@/model/ops';
import { AUTO_DIMENSION_TYPES, dimensionText, dimensionValues, dimensionsFor } from '@/model/dimensions';
import { rackAccessories } from '@/model/bom';
import { CheckField, LengthField, NumberField, PointField, Row, Section, SelectField, Stat, TextField } from './Fields';
import { zoneChoices } from '@/model/timezones';
import { StudyResults } from './StudyResults';
import { useEditor } from './useEditor';

const TYPE_LABEL = ELEMENT_LABELS;

const opts = <T extends string>(values: readonly T[], label: (v: T) => string = (v) => v.replace(/_/g, ' ')) =>
  values.map((v) => ({ value: v, label: label(v) }));

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

const REGION_LABELS: Record<(typeof SITE_REGIONS)[number], string> = {
  na: 'North America', eu: 'Europe', uk: 'United Kingdom', apac: 'Asia Pacific', latam: 'Latin America', mena: 'Middle East and North Africa',
};

export function PropertiesPanel() {
  const ed = useEditor();
  const sel = ed.selection.map((id) => ed.element(id)).filter((e): e is Element => !!e);
  // A new selection starts at the top of the panel, not wherever the last one was scrolled to.
  const panel = useRef<HTMLElement>(null);
  const key = ed.selection.join(',');
  useEffect(() => { panel.current?.scrollTo({ top: 0 }); }, [key]);
  const drawer = useRef<HTMLElement>(null);
  useEffect(() => { drawer.current?.scrollTo({ top: 0 }); }, [key]);
  const body = (
    <>
      {/* In the viewer every field shows but none can be changed. */}
      <fieldset disabled={ed.readOnly} className="m-0 min-w-0 border-0 p-0">
        {sel.length === 0 && <SitePanel />}
        {sel.length === 1 && <ElementPanel el={sel[0]} />}
        {sel.length > 1 && !ed.readOnly && (
          <Section title={`${sel.length} selected`}>
            <SelectionActions />
          </Section>
        )}
      </fieldset>
      <IssuesPanel />
    </>
  );
  const close = () => ed.setDrawer('props', false);
  // On a wide screen the properties are a panel on the right; narrower, a drawer opened from the header.
  return (
    <>
      <aside ref={panel} className="hidden w-80 shrink-0 flex-col overflow-y-auto border-l border-border bg-card lg:flex" aria-label="Properties">
        {body}
      </aside>
      {ed.propsOpen && (
        <div className="fixed inset-0 z-40 lg:hidden">
          <div className="absolute inset-0 bg-background/60 backdrop-blur-[1px]" onClick={close} aria-hidden />
          <aside ref={drawer} className="absolute inset-y-0 right-0 flex w-80 max-w-[90vw] flex-col overflow-y-auto border-l border-border bg-card shadow-lg" aria-label="Properties">
            <div className="sticky top-0 z-10 flex items-center justify-between border-b border-border bg-card px-4 py-2">
              <span className="text-sm font-semibold">{sel.length === 1 ? (sel[0].name ?? 'Properties') : sel.length > 1 ? `${sel.length} selected` : 'Site'}</span>
              <button type="button" onClick={close} aria-label="Close the properties" className="flex h-9 w-9 items-center justify-center rounded-md text-muted-foreground hover:bg-muted/40 hover:text-foreground">
                <X className="h-4 w-4" />
              </button>
            </div>
            {body}
          </aside>
        </div>
      )}
    </>
  );
}

function SelectionActions({ focusable = true }: { focusable?: boolean }) {
  const ed = useEditor();
  if (ed.readOnly) return null;
  const turnable = ed.selection.some((id) => { const el = ed.element(id); return el && ('rotationDeg' in el || el.type === 'column'); });
  return (
    <div className="flex flex-wrap gap-1.5">
      <Button size="sm" variant="outline" onClick={() => ed.duplicateSelection()} title="Duplicate (Ctrl or Cmd+D)"><Copy />Duplicate</Button>
      {turnable && <Button size="sm" variant="outline" onClick={() => ed.rotateSelection(90)} title="Turn a quarter (Q)"><RotateCw />Turn</Button>}
      {focusable && <Button size="sm" variant="outline" onClick={() => ed.zoomExtents(true)} title="Frame (Shift+F)"><Focus />Frame</Button>}
      <Button size="sm" variant="outline" className="text-destructive" onClick={() => ed.deleteSelection()} title="Delete"><Trash />Delete</Button>
    </div>
  );
}

function SitePanel() {
  const ed = useEditor();
  const l = ed.layout;
  const w = ed.wms;
  const buildings = ofType(l, 'building');
  const floor = buildings.reduce((s, b) => s + area(b.outline), 0);
  // Counted once per export, not on every render: a big site has 40,000 bins.
  const { pallets, byType } = useMemo(() => {
    let pallets = 0;
    const byType: Record<string, number> = {};
    for (const b of w.bins) {
      if (b.binType === 'pallet') pallets += b.maxPalletPositions ?? 0;
      byType[b.binType] = (byType[b.binType] ?? 0) + 1;
    }
    return { pallets, byType };
  }, [w]);
  const example = formatAddress(l.addressing.pattern, { aisle: '03', bay: 7, level: 2, position: 1, run: 'Run 1' });
  return (
    <>
      <Section title="Site">
        <TextField label="Layout name" value={l.name} onChange={(v) => v && ed.updateLayout((x) => { x.name = v; })} />
        <TextField label="Site name" value={l.site.name} onChange={(v) => v && ed.updateLayout((x) => { x.site.name = v; })} />
        <TextField label="Facility code" value={l.site.facilityCode} placeholder="FinnWMS code" onChange={(v) => ed.updateLayout((x) => {
          if (v) x.site.facilityCode = v;
          else delete x.site.facilityCode;
        })} />
        <SelectField
          label="Region"
          value={l.site.region ?? '_none'}
          options={[{ value: '_none', label: 'Not set' }, ...SITE_REGIONS.map((r) => ({ value: r, label: REGION_LABELS[r] }))]}
          onChange={(v) => ed.updateLayout((x) => {
            if (v === '_none') delete x.site.region;
            else x.site.region = v as typeof SITE_REGIONS[number];
          })}
        />
        <SelectField
          label="Time zone"
          value={l.site.timeZone ?? '_none'}
          options={[{ value: '_none', label: 'Not set' }, ...zoneChoices()]}
          onChange={(v) => ed.updateLayout((x) => {
            if (v === '_none') delete x.site.timeZone;
            else x.site.timeZone = v;
          })}
        />
        <DesignVehicleField />
        <TextField label="Bin addresses" value={l.addressing.pattern} onChange={(v) => v && ed.updateLayout((x) => { x.addressing.pattern = v; })} />
        <p className="text-xs text-muted-foreground">
          Aisle 03, bay 7, level 2, position 1 reads <span className="font-mono text-foreground">{example}</span>. Tokens: {'{aisle} {bay} {level} {levelLetter} {position} {positionLetter} {run}'}, and {'{bay:3}'} pads to three digits.
        </p>
      </Section>
      <Section title="For FinnWMS">
        <Stat label="Floor area" value={formatArea(floor, ed.units)} />
        <Stat label="Zones" value={w.zones.length} />
        <Stat label="Aisles" value={w.aisles.length} />
        <Stat label="Bins" value={w.bins.length.toLocaleString('en-GB')} />
        {Object.entries(byType).map(([t, n]) => <Stat key={t} sub label={cap(t.replace('_', ' '))} value={n.toLocaleString('en-GB')} />)}
        <Stat label="Pallet positions" value={pallets.toLocaleString('en-GB')} />
        <Stat label="Dock doors" value={w.docks.length} />
        <Stat label="Yard slots" value={w.yardSlots.length} />
        <Button size="sm" variant="outline" className="mt-1 w-full" onClick={() => ed.setFinnWmsDialog('send')}>Set up in FinnWMS</Button>
      </Section>
    </>
  );
}

/** Where a check's figure came from: a "Sourced" badge, or what to check it against. */
function RefNote({ r }: { r: CheckRef }) {
  return (
    <span className="mt-1 flex items-start gap-1.5 text-muted-foreground">
      <Badge variant={r.confirmed ? 'success' : 'warning'} className="shrink-0 px-1.5 py-0 text-[10px]">{r.confirmed ? 'Sourced' : 'Unconfirmed'}</Badge>
      <span>
        {r.confirmed ? r.source : `Check against ${r.checkAgainst}`}
        {r.url && (
          <a href={r.url} target="_blank" rel="noreferrer" className="ml-1 inline-flex items-center text-primary hover:underline" onClick={(e) => e.stopPropagation()} aria-label="Open the source">
            <ExternalLink className="h-3 w-3" />
          </a>
        )}
      </span>
    </span>
  );
}

function IssuesPanel() {
  const ed = useEditor();
  const issues = ed.issues;
  const checked = ed.checked;
  return (
    <>
      <Section title="Checks">
        {issues.length === 0 ? (
          <p className="flex items-center gap-2 text-sm text-success"><CircleCheck className="h-4 w-4" />Nothing flagged by the checks below</p>
        ) : (
          <ul className="space-y-1.5" aria-live="polite">
            {issues.slice(0, 40).map((i, k) => (
              <li key={k}>
                <button
                  type="button"
                  className="flex w-full items-start gap-2 rounded-md p-1 text-left text-xs hover:bg-muted/40"
                  onClick={() => i.elementId && ed.select(i.elementId)}
                >
                  <CircleExclamationPoint className={i.level === 'error' ? 'mt-0.5 h-3.5 w-3.5 shrink-0 text-destructive' : 'mt-0.5 h-3.5 w-3.5 shrink-0 text-warning'} />
                  <span className="min-w-0">
                    {i.ref ? i.message.split('. Source:')[0].split('. Unconfirmed figure')[0] : i.message}
                    {i.ref && <RefNote r={i.ref} />}
                  </span>
                </button>
              </li>
            ))}
            {issues.length > 40 && <li className="text-xs text-muted-foreground">and {issues.length - 40} more</li>}
          </ul>
        )}
      </Section>
      {checked.length > 0 && (
        <Section title="What was checked">
          <ul className="space-y-2">
            {checked.map((c) => (
              <li key={c.id} className="text-xs">
                <div className="flex items-baseline justify-between gap-2">
                  <span className="font-medium">{c.title}</span>
                  <span className={c.flagged ? 'shrink-0 tabular-nums text-warning' : 'shrink-0 tabular-nums text-muted-foreground'}>
                    {c.checked ? `${c.flagged} of ${c.checked} flagged` : 'nothing to check'}
                  </span>
                </div>
                <p className="text-muted-foreground">{c.note}</p>
                {c.ref && <span className="block text-muted-foreground">Figure: <span className="text-foreground">{c.ref.figure}</span><RefNote r={c.ref} /></span>}
              </li>
            ))}
          </ul>
          <p className="text-[11px] text-muted-foreground">
            These checks look at the plan against the figures shown. They don't make a design compliant with any standard; a racking, fire or dock specialist should still check it.
          </p>
        </Section>
      )}
    </>
  );
}

function ElementPanel({ el }: { el: Element }) {
  const ed = useEditor();
  const set = (patch: Record<string, unknown>) => ed.update(el.id, patch);
  const comp = findComponent(ed.library, el.componentId);
  return (
    <>
      <Section title={TYPE_LABEL[el.type]}>
        <TextField label="Name" value={el.name} onChange={(v) => set({ name: v })} />
        <Body el={el} set={set} />
        <AutoDimensions el={el} />
        <TextField label="Notes" value={el.notes} onChange={(v) => set({ notes: v })} />
        <p className="font-mono text-[11px] text-muted-foreground" title="Stable id: FinnWMS matches on it when it re-imports">{el.id}</p>
        <SelectionActions />
      </Section>
      {el.type === 'racking_run' && <AccessoriesSection el={el} set={set} />}
      {comp && (
        <Section title="Component">
          <p className="text-sm font-medium">{comp.name}</p>
          {comp.description && <p className="text-xs text-muted-foreground">{comp.description}</p>}
          <div className="flex flex-wrap gap-1">{comp.regions.map((r) => <Badge key={r} variant="muted">{r.toUpperCase()}</Badge>)}</div>
          {comp.clearances?.map((c) => (
            <div key={c.name} className="rounded-md border border-border p-2 text-xs">
              <div className="flex items-center justify-between gap-2">
                <span>{cap(c.name)}</span>
                <span className="font-medium tabular-nums">{ed.fmt(c.valueMm)}</span>
              </div>
              <div className="mt-1 flex items-start gap-1.5 text-muted-foreground">
                <Badge variant={c.confirmed ? 'success' : 'warning'} className="shrink-0 px-1.5 py-0 text-[10px]">{c.confirmed ? 'Sourced' : 'Check'}</Badge>
                <span>{c.source}</span>
              </div>
            </div>
          ))}
        </Section>
      )}
    </>
  );
}

type Setter = (patch: Record<string, unknown>) => void;

function RulesFields({ rules, onChange, fallback }: { rules: BinRules | undefined; onChange: (r: BinRules | undefined) => void; fallback?: BinRules }) {
  const r = rules ?? {};
  const put = (patch: Partial<BinRules>) => {
    const next = { ...r, ...patch };
    for (const k of Object.keys(next) as (keyof BinRules)[]) if (next[k] === undefined) delete next[k];
    onChange(Object.keys(next).length ? next : undefined);
  };
  return (
    <div className="space-y-2">
      <CheckField label="One owner per bin" value={r.singleOwner} fallback={fallback?.singleOwner ?? false} onChange={(v) => put({ singleOwner: v })} />
      <CheckField label="One lot per bin" value={r.singleLot} fallback={fallback?.singleLot ?? false} onChange={(v) => put({ singleLot: v })} />
      <CheckField label="One expiry date per bin" value={r.singleExpiry} fallback={fallback?.singleExpiry ?? false} onChange={(v) => put({ singleExpiry: v })} />
      <NumberField label="Max weight, kg" value={r.maxWeightKg} min={0} onChange={(v) => put({ maxWeightKg: v })} hint="Leave empty for the default" />
    </div>
  );
}

function Body({ el, set }: { el: Element; set: Setter }) {
  const ed = useEditor();
  const l = ed.layout;
  switch (el.type) {
    case 'building':
      return (
        <>
          <LengthField label="Height" value={el.heightMm} onChange={(v) => set({ heightMm: v })} />
          <LengthField label="Wall thickness" value={el.wallThicknessMm} onChange={(v) => set({ wallThicknessMm: v })} />
          <CheckField label="Sprinklers" value={!!el.sprinklers} fallback={false} onChange={(v) => set({ sprinklers: v ? {} : undefined })} hint="Ceiling sprinklers: checks the clearance above racking and the flue spaces" />
          {el.sprinklers && (
            <>
              <LengthField label="Deflector height" value={el.sprinklers.deflectorHeightMm} onChange={(v) => set({ sprinklers: { ...el.sprinklers, deflectorHeightMm: v } })} hint={`Height of the sprinkler deflectors above the floor. Empty takes 300 mm below the building height (${ed.fmt(el.heightMm - 300)})`} />
              <CheckField label="In-rack sprinklers" value={el.sprinklers.inRack} fallback={false} onChange={(v) => set({ sprinklers: { ...el.sprinklers, inRack: v || undefined } })} />
            </>
          )}
          <Stat label="Floor area" value={formatArea(area(el.outline), ed.units)} />
          <Stat label="Corners" value={el.outline.length} />
          <Stat label="Doors" value={ofType(l, 'door').filter((d) => d.buildingId === el.id).length} />
        </>
      );
    case 'wall':
      return (
        <>
          <SelectField label="Type" value={el.wallType ?? 'partition'} options={opts(['partition', 'fire', 'insulated', 'mesh'] as const)} onChange={(v) => set({ wallType: v })} />
          <LengthField label="Thickness" value={el.thicknessMm} onChange={(v) => set({ thicknessMm: v })} />
          <LengthField label="Height" value={el.heightMm} onChange={(v) => set({ heightMm: v })} />
          <PointField label="Start" value={el.start} onChange={(p) => set({ start: p })} />
          <PointField label="End" value={el.end} onChange={(p) => set({ end: p })} />
          <Stat label="Length" value={ed.fmt(dist(el.start, el.end))} />
        </>
      );
    case 'column':
      return (
        <>
          <PointField label="Position" value={el.position} onChange={(p) => set({ position: p })} />
          <LengthField label="Width" value={el.widthMm} onChange={(v) => set({ widthMm: v })} />
          <LengthField label="Depth" value={el.depthMm} onChange={(v) => set({ depthMm: v })} />
          <LengthField label="Height" value={el.heightMm} onChange={(v) => set({ heightMm: v })} />
          <NumberField label="Rotation, °" value={el.rotationDeg ?? 0} min={-360} max={360} onChange={(v) => set({ rotationDeg: v || undefined })} />
        </>
      );
    case 'column_grid':
      return (
        <>
          <PointField label="First column" value={el.origin} onChange={(p) => set({ origin: p })} />
          <NumberField label="Columns along x" value={el.countX} integer min={1} onChange={(v) => v && set({ countX: v })} />
          <NumberField label="Columns along y" value={el.countY} integer min={1} onChange={(v) => v && set({ countY: v })} />
          <LengthField label="Spacing x" value={el.spacingXMm} onChange={(v) => set({ spacingXMm: v })} />
          <LengthField label="Spacing y" value={el.spacingYMm} onChange={(v) => set({ spacingYMm: v })} />
          <LengthField label="Column size" value={el.widthMm} onChange={(v) => set({ widthMm: v, depthMm: v })} />
          <LengthField label="Height" value={el.heightMm} onChange={(v) => set({ heightMm: v })} />
          <NumberField label="Rotation, °" value={el.rotationDeg} onChange={(v) => set({ rotationDeg: v ?? 0 })} />
        </>
      );
    case 'door': {
      const edge = doorPlace(l, el)?.edge ?? null;
      const zones = ofType(l, 'zone');
      return (
        <>
          <SelectField label="Type" value={el.doorType} options={opts(DOOR_TYPES, (v) => cap(v.replace('_', ' ')))} onChange={(v) => set({ doorType: v, ...(v === 'dock' ? {} : { leveller: null }) })} />
          <TextField label="Door number" value={el.doorNumber} onChange={(v) => set({ doorNumber: v })} />
          <LengthField label="From corner" value={el.offsetMm} onChange={(v) => set({ offsetMm: v })} hint="Distance along the wall from its start corner to the door centre" />
          <LengthField label="Width" value={el.widthMm} onChange={(v) => set({ widthMm: v })} />
          <LengthField label="Height" value={el.heightMm} onChange={(v) => set({ heightMm: v })} />
          <LengthField label="Dock height" value={el.sillHeightMm ?? 0} onChange={(v) => set({ sillHeightMm: v })} />
          <SelectField label="Direction" value={el.direction ?? 'both'} options={opts(['inbound', 'outbound', 'both'] as const, cap)} onChange={(v) => set({ direction: v })} />
          <SelectField
            label="Opens onto"
            value={el.opensOntoZoneId ?? '_auto'}
            options={[{ value: '_auto', label: 'The zone inside it' }, ...zones.map((z) => ({ value: z.id, label: z.name }))]}
            onChange={(v) => set({ opensOntoZoneId: v === '_auto' ? undefined : v })}
          />
          {el.doorType === 'dock' && (
            <>
              <ShelterFields el={el} set={set} />
              <SelectField
                label="Leveller"
                value={el.leveller?.levellerType ?? 'none'}
                options={[{ value: 'none', label: 'None' }, ...opts(LEVELLER_TYPES, (v) => cap(v.replace(/_/g, ' ')))]}
                onChange={(v) => set({ leveller: v === 'none' ? null : { ...(el.leveller ?? DEFAULT_LEVELLER), levellerType: v } })}
              />
              {el.leveller && (
                <>
                  <LengthField label="Leveller length" value={el.leveller.lengthMm} onChange={(v) => set({ leveller: { ...el.leveller!, lengthMm: v } })} />
                  <LengthField label="Leveller width" value={el.leveller.widthMm} onChange={(v) => set({ leveller: { ...el.leveller!, widthMm: v } })} />
                  <NumberField label="Capacity, kg" value={el.leveller.capacityKg} min={0} onChange={(v) => set({ leveller: { ...el.leveller!, capacityKg: v } })} />
                </>
              )}
            </>
          )}
          {edge && <Stat label="Wall length" value={ed.fmt(edge.length)} />}
        </>
      );
    }
    case 'zone': {
      const s = zoneSettings(el);
      const d = ZONE_DEFAULTS[el.zoneType];
      const bins = ed.wms.bins.filter((b) => b.zoneId === el.id).length;
      return (
        <>
          <TextField label="Code" value={el.code} onChange={(v) => set({ code: v })} />
          <SelectField label="Zone type" value={el.zoneType} options={opts(ZONE_TYPES, (v) => ZONE_LABELS[v])} onChange={(v) => set({ zoneType: v })} />
          <SelectField
            label="FinnWMS type"
            value={el.wmsZoneType ?? '_auto'}
            options={[{ value: '_auto', label: `${d.wmsZoneType.replace('_', ' ')} (default)` }, ...opts(WMS_ZONE_TYPES)]}
            onChange={(v) => set({ wmsZoneType: v === '_auto' ? undefined : v })}
          />
          <SelectField
            label="Temperature"
            value={el.temperatureZone ?? '_auto'}
            options={[{ value: '_auto', label: `${d.temperatureZone ?? 'not set'} (default)` }, ...opts(TEMPERATURE_ZONES)]}
            onChange={(v) => set({ temperatureZone: v === '_auto' ? undefined : v })}
          />
          {s.temperatureRangeC && (
            <Row label="Range, °C">
              <div className="grid grid-cols-2 gap-1.5">
                <NumberInline value={s.temperatureRangeC.minC} onChange={(minC) => set({ temperatureRangeC: { ...s.temperatureRangeC!, minC } })} label="Lowest" />
                <NumberInline value={s.temperatureRangeC.maxC} onChange={(maxC) => set({ temperatureRangeC: { ...s.temperatureRangeC!, maxC } })} label="Highest" />
              </div>
            </Row>
          )}
          <div className="grid grid-cols-2 gap-2 pt-1">
            <CheckField label="Pickable" value={el.pickable} fallback={d.pickable} onChange={(v) => set({ pickable: v })} />
            <CheckField label="Allocatable" value={el.allocatable} fallback={d.allocatable} onChange={(v) => set({ allocatable: v })} />
            <CheckField label="Quarantine" value={el.quarantine} fallback={d.quarantine} onChange={(v) => set({ quarantine: v })} hint="A physical quarantine area: stock put here is held" />
            <CheckField label="Restricted" value={el.restrictedAccess} fallback={d.restrictedAccess} onChange={(v) => set({ restrictedAccess: v })} hint="Only named people may go in" />
            <CheckField label="Hazmat" value={el.hazmatCertified} fallback={d.hazmatCertified} onChange={(v) => set({ hazmatCertified: v })} />
          </div>
          <p className="pt-1 text-xs font-medium text-muted-foreground">Bin defaults in this zone</p>
          <RulesFields rules={el.binRules} onChange={(r) => set({ binRules: r })} />
          <Stat label="Area" value={formatArea(area(el.polygon), ed.units)} />
          <Stat label="Bins" value={bins.toLocaleString('en-GB')} />
          <Button size="sm" variant="outline" className="mt-1 w-full" onClick={() => ed.planMappingStudy(el.id)} title="Loggers in a grid from the WHO guidance, then move them by hand">
            <Thermometer />Plan a temperature mapping study
          </Button>
        </>
      );
    }
    case 'mapping_study':
      return <StudyBody el={el} set={set} />;
    case 'underlay':
      return <UnderlayBody el={el} set={set} />;
    case 'cad_underlay':
      return <CadBody el={el} set={set} />;
    case 'mezzanine': {
      const stairs = el.stairs ?? [];
      const flights = mezzanineStairs(el);
      const setStair = (i: number, patch: Partial<(typeof stairs)[number]>) => set({ stairs: stairs.map((st, k) => (k === i ? { ...st, ...patch } : st)) });
      return (
        <>
          <LengthField label="Width" value={el.widthMm} onChange={(v) => v > 0 && set({ widthMm: v })} hint="Along the front" />
          <LengthField label="Depth" value={el.depthMm} onChange={(v) => v > 0 && set({ depthMm: v })} />
          <LengthField label="Deck height" value={el.deckHeightMm} onChange={(v) => v > 0 && set({ deckHeightMm: v })} hint="Top of the deck above the floor" />
          <LengthField label="Deck thickness" value={el.deckThicknessMm} onChange={(v) => set({ deckThicknessMm: v || undefined })} />
          <Stat label="Clear height below" value={ed.fmt(el.deckHeightMm - (el.deckThicknessMm ?? 150))} />
          <NumberField label="Load, kg/m²" value={el.loadKgPerM2} min={0} onChange={(v) => set({ loadKgPerM2: v })} hint="Uniformly distributed load the deck is rated for; take it from the structural engineer" />
          <LengthField label="Column spacing" value={el.columnSpacingMm} onChange={(v) => set({ columnSpacingMm: v || undefined })} />
          <Stat label="Deck area" value={formatArea(el.widthMm * el.depthMm, ed.units)} />
          {ofType(ed.layout, 'racking_run').filter((r) => r.mezzanineId === el.id).map((r) => {
            const kg = runLoadKg(r), m2 = (runLength(r) * runDepth(r)) / 1e6;
            const over = el.loadKgPerM2 !== undefined && kg / m2 > el.loadKgPerM2;
            return <Stat key={r.id} label={r.name ?? 'Racking'} value={<span className={over ? 'text-destructive' : undefined}>{Math.round(kg / m2).toLocaleString('en-GB')} kg/m² full</span>} />;
          })}
          <p className="pt-1 text-xs font-medium text-muted-foreground">Stairs</p>
          {stairs.map((st, i) => (
            <div key={i} className="space-y-1.5 rounded-md border border-border p-2">
              <div className="flex items-center justify-between text-xs">
                <span>Flight {i + 1}, {flights[i]?.steps ?? 0} steps</span>
                <button type="button" className="text-muted-foreground hover:text-destructive" aria-label={`Remove flight ${i + 1}`} onClick={() => set({ stairs: stairs.filter((_, k) => k !== i) })}><X className="h-3.5 w-3.5" /></button>
              </div>
              <SelectField label="Side" value={st.side} options={opts(['front', 'back', 'left', 'right'] as const, cap)} onChange={(v) => setStair(i, { side: v })} />
              <LengthField label="Along the side" value={st.offsetMm} onChange={(v) => setStair(i, { offsetMm: v })} />
              <LengthField label="Width" value={st.widthMm} onChange={(v) => v > 0 && setStair(i, { widthMm: v })} />
            </div>
          ))}
          <Button size="sm" variant="outline" onClick={() => set({ stairs: [...stairs, { side: 'front', offsetMm: 0, widthMm: 1000 }] })}><Plus />Add stairs</Button>
          <p className="text-[11px] text-muted-foreground">Stairs are laid out at a {STAIR_RISE_MM} mm rise and {STAIR_GOING_MM} mm going, as a planning figure. Check the stair design and the deck load with the structural engineer and the building regulations.</p>
          <PointField label="Front left corner" value={el.position} onChange={(p) => set({ position: p })} />
          <NumberField label="Rotation, °" value={el.rotationDeg} onChange={(v) => set({ rotationDeg: v ?? 0 })} />
        </>
      );
    }
    case 'conveyor':
      return (
        <>
          <SelectField label="Type" value={el.conveyorType} options={opts(CONVEYOR_TYPES, cap)} onChange={(v) => set({ conveyorType: v, ...(v === 'spiral' ? { diameterMm: el.diameterMm ?? 2000, endHeightMm: el.endHeightMm ?? el.heightMm + 3000 } : {}) })} />
          <LengthField label="Width" value={el.widthMm} onChange={(v) => v > 0 && set({ widthMm: v })} />
          <LengthField label={el.conveyorType === 'spiral' ? 'Bottom height' : 'Bed height'} value={el.heightMm} onChange={(v) => set({ heightMm: v })} />
          <LengthField label={el.conveyorType === 'spiral' ? 'Top height' : 'End height'} value={el.endHeightMm} onChange={(v) => set({ endHeightMm: v })} hint={el.conveyorType === 'spiral' ? undefined : 'For an incline; empty keeps it level'} />
          {el.conveyorType === 'spiral' && <LengthField label="Diameter" value={el.diameterMm} onChange={(v) => v > 0 && set({ diameterMm: v })} />}
          <SelectField label="Direction" value={el.direction ?? 'forward'} options={[{ value: 'forward', label: 'Along the points' }, { value: 'reverse', label: 'Back along them' }]} onChange={(v) => set({ direction: v })} />
          {el.conveyorType !== 'spiral' && <Stat label="Length" value={ed.fmt(el.points.slice(1).reduce((acc, p, i) => acc + dist(el.points[i], p), 0))} />}
          {el.conveyorType !== 'spiral' && <SorterFields el={el} set={set} />}
        </>
      );
    case 'equipment':
      return (
        <>
          <SelectField label="Type" value={el.equipmentType} options={opts(EQUIPMENT_TYPES, (v) => cap(v.replace(/_/g, ' ')))} onChange={(v) => set({ equipmentType: v })} />
          {el.equipmentType === 'packing_bench' && <TextField label="Code" value={el.code} placeholder="Pack station bin label" onChange={(v) => set({ code: v })} />}
          <SelectField label="Shape" value={el.shape ?? 'box'} options={[{ value: 'box', label: 'Box' }, { value: 'cylinder', label: 'Round' }]} onChange={(v) => set({ shape: v === 'box' ? undefined : v })} />
          <LengthField label={el.shape === 'cylinder' ? 'Diameter' : 'Width'} value={el.widthMm} onChange={(v) => v > 0 && set({ widthMm: v })} />
          {el.shape !== 'cylinder' && <LengthField label="Depth" value={el.depthMm} onChange={(v) => v > 0 && set({ depthMm: v })} />}
          <LengthField label="Height" value={el.heightMm} onChange={(v) => v > 0 && set({ heightMm: v })} />
          <PointField label="Centre" value={el.position} onChange={(p) => set({ position: p })} />
          <NumberField label="Rotation, °" value={el.rotationDeg} onChange={(v) => set({ rotationDeg: v ?? 0 })} />
          {el.equipmentType === 'packing_bench' && <p className="text-[11px] text-muted-foreground">A packing bench becomes a pack station bin in FinnWMS.</p>}
        </>
      );
    case 'area':
      return (
        <>
          <SelectField label="Type" value={el.areaType} options={opts(AREA_TYPES, (v) => (v === 'mhe_charging' ? 'MHE charging' : cap(v.replace(/_/g, ' '))))} onChange={(v) => set({ areaType: v })} />
          {el.areaType === 'mhe_charging' && <NumberField label="Chargers" value={el.chargers} integer min={0} onChange={(v) => set({ chargers: v })} />}
          <LengthField label="Room height" value={el.heightMm} onChange={(v) => set({ heightMm: v || undefined })} />
          {el.areaType === 'ante_room' && (
            <Row label="Range, °C">
              <div className="grid grid-cols-2 gap-1.5">
                <NumberInline label="Lowest" value={el.temperatureRangeC?.minC ?? 2} onChange={(minC) => set({ temperatureRangeC: { maxC: el.temperatureRangeC?.maxC ?? 8, minC } })} />
                <NumberInline label="Highest" value={el.temperatureRangeC?.maxC ?? 8} onChange={(maxC) => set({ temperatureRangeC: { minC: el.temperatureRangeC?.minC ?? 2, maxC } })} />
              </div>
            </Row>
          )}
          <Stat label="Area" value={formatArea(area(el.polygon), ed.units)} />
          <p className="text-[11px] text-muted-foreground">Areas aren't stock locations, so FinnWMS doesn't get them as zones.</p>
        </>
      );
    case 'racking_run': {
      const fit = fitBayWidth(el, 75);
      const clear = levelClearHeights(el);
      const bins = ed.wms.bins.filter((b) => b.source.elementId === el.id);
      const aisles = ofType(l, 'aisle');
      const pallets = ed.library.filter((c) => c.family === 'pallet');
      const levelsText = el.levels.map((x) => editLength(x.heightMm, ed.units)).join(', ');
      return (
        <>
          <SelectField label="Type" value={el.rackingType} options={opts(RACKING_TYPES, (v) => RACKING_LABELS[v])} onChange={(v) => set({ rackingType: v })} />
          <SelectField label="Layout" value={el.configuration} options={[{ value: 'single', label: 'Single' }, { value: 'back_to_back', label: 'Back to back' }]} onChange={(v) => set({ configuration: v })} />
          {(el.mezzanineId || ofType(l, 'mezzanine').length > 0) && (
            <SelectField
              label="Stands on"
              value={el.mezzanineId ?? '_floor'}
              options={[{ value: '_floor', label: 'The floor' }, ...ofType(l, 'mezzanine').map((m) => ({ value: m.id, label: `${m.name ?? 'Mezzanine'} (deck at ${ed.fmt(m.deckHeightMm)})` }))]}
              onChange={(v) => set({ mezzanineId: v === '_floor' ? undefined : v })}
            />
          )}
          <NumberField label="Bays" value={el.bays} integer min={1} onChange={(v) => v && set({ bays: v })} />
          <LengthField label="Bay width" value={el.bayWidthMm} onChange={(v) => set({ bayWidthMm: v })} hint="Upright centre to upright centre" />
          {fit && fit !== el.bayWidthMm && (
            <Button size="sm" variant="ghost" className="h-7 w-full text-xs" onClick={() => set({ bayWidthMm: fit })}>
              Fit bays to the pallets ({ed.fmt(fit)}, 75 mm gaps; check against EN 15620 or MH16.1)
            </Button>
          )}
          <LengthField label="Depth" value={el.depthMm} onChange={(v) => set({ depthMm: v })} />
          {el.configuration === 'back_to_back' && <LengthField label="Flue gap" value={el.flueGapMm} onChange={(v) => set({ flueGapMm: v })} />}
          <LengthField label="Upright height" value={el.uprightHeightMm} onChange={(v) => set({ uprightHeightMm: v })} />
          <Row label="Level heights" hint="Load surface of each level from the floor, lowest first, separated by commas">
            <LevelsInput text={levelsText} onCommit={(t) => {
              const hs = t.split(/[,;]/).map((x) => parseLength(x, ed.units));
              if (!hs.length || hs.some((h) => h === null || h < 0)) return false;
              set({ levels: (hs as number[]).map((heightMm, i) => ({ ...el.levels[i], heightMm })) });
            }} />
          </Row>
          <p className="text-[11px] text-muted-foreground">Clear heights: {clear.map((c) => ed.fmt(c)).join(', ')}</p>
          <NumberField label="Per level" value={el.positionsPerLevel} integer min={1} onChange={(v) => v && set({ positionsPerLevel: v })} hint="Pallets or locations side by side in a bay on each level" />
          <NumberField label={el.rackingType === 'carton_flow' ? 'Cartons deep' : 'Pallets deep'} value={el.palletsDeep} integer min={1} onChange={(v) => set({ palletsDeep: v })} />
          <SelectField
            label="Pallet"
            value={el.pallet?.id ?? '_none'}
            options={[{ value: '_none', label: 'Not set' }, ...pallets.map((p) => ({ value: palletFrom(p).id, label: p.name }))]}
            onChange={(v) => set({ pallet: v === '_none' ? undefined : palletFrom(pallets.find((p) => palletFrom(p).id === v)!) })}
          />
          {el.pallet && (
            <SelectField label="Pallet faces aisle" value={el.palletOrientation ?? 'short_side_to_aisle'} options={[{ value: 'short_side_to_aisle', label: 'Short side' }, { value: 'long_side_to_aisle', label: 'Long side' }]} onChange={(v) => set({ palletOrientation: v })} />
          )}
          <LengthField label="Load height" value={el.loadHeightMm} onChange={(v) => set({ loadHeightMm: v })} />
          <NumberField label="Load weight, kg" value={el.loadWeightKg} min={0} onChange={(v) => set({ loadWeightKg: v })} hint={el.rackingType === 'carton_flow' ? 'Per carton' : 'Per pallet. A parameter of the load, not the pallet type'} />
          <SelectField
            label="Pick-to-light"
            value={el.pickToLight?.componentId ?? (el.pickToLight ? '_own' : '_none')}
            options={[
              { value: '_none', label: 'None' },
              ...ed.library.filter((c) => c.family === 'picking').map((c) => ({ value: c.id, label: c.name })),
              ...(el.pickToLight && !el.pickToLight.componentId ? [{ value: '_own', label: cap(el.pickToLight.lightType.replace(/_/g, ' ')) }] : []),
            ]}
            onChange={(v) => {
              if (v === '_none') set({ pickToLight: undefined });
              else { const c = findComponent(ed.library, v); if (c) set({ pickToLight: { ...pickLightFrom(c), levels: el.pickToLight?.levels } }); }
            }}
          />
          {el.pickToLight && (
            <Row label="Lit levels" hint="Levels with lights, from 1, separated by commas; empty for every level">
              <LevelsInput label="Lit levels" placeholder="Every level" text={(el.pickToLight.levels ?? []).join(', ')} onCommit={(t) => {
                const ls = t.split(/[,;\s]+/).filter(Boolean).map(Number);
                if (ls.some((n) => !Number.isInteger(n) || n < 1 || n > el.levels.length)) return false;
                set({ pickToLight: { ...el.pickToLight!, levels: ls.length ? [...new Set(ls)].sort((a, b) => a - b) : undefined } });
              }} />
            </Row>
          )}
          <SelectField
            label="Front aisle"
            value={el.aisleId ?? '_auto'}
            options={[{ value: '_auto', label: 'The aisle in front' }, ...aisles.map((a) => ({ value: a.id, label: `Aisle ${a.code}` }))]}
            onChange={(v) => set({ aisleId: v === '_auto' ? undefined : v })}
          />
          {el.configuration === 'back_to_back' && (
            <SelectField
              label="Back aisle"
              value={el.backAisleId ?? '_auto'}
              options={[{ value: '_auto', label: 'The aisle behind' }, ...aisles.map((a) => ({ value: a.id, label: `Aisle ${a.code}` }))]}
              onChange={(v) => set({ backAisleId: v === '_auto' ? undefined : v })}
            />
          )}
          <Row label="Bay numbers" hint="First number and step along the run. Step 2 gives odd or even numbers">
            <div className="grid grid-cols-2 gap-1.5">
              <NumberInline label="First" value={el.bayNumbering?.start ?? 1} onChange={(start) => set({ bayNumbering: { start, step: el.bayNumbering?.step ?? 1 } })} />
              <NumberInline label="Step" value={el.bayNumbering?.step ?? 1} onChange={(step) => step > 0 && set({ bayNumbering: { start: el.bayNumbering?.start ?? 1, step } })} />
            </div>
          </Row>
          {el.configuration === 'back_to_back' && (
            <Row label="Back bay numbers">
              <div className="grid grid-cols-2 gap-1.5">
                <NumberInline label="First" value={el.backBayNumbering?.start ?? el.bayNumbering?.start ?? 1} onChange={(start) => set({ backBayNumbering: { start, step: el.backBayNumbering?.step ?? el.bayNumbering?.step ?? 1 } })} />
                <NumberInline label="Step" value={el.backBayNumbering?.step ?? el.bayNumbering?.step ?? 1} onChange={(step) => step > 0 && set({ backBayNumbering: { start: el.backBayNumbering?.start ?? 1, step } })} />
              </div>
            </Row>
          )}
          <p className="pt-1 text-xs font-medium text-muted-foreground">Bin rules for this run</p>
          <RulesFields rules={el.binRules} onChange={(r) => set({ binRules: r })} />
          <PointField label="Front left corner" value={el.position} onChange={(p) => set({ position: p })} />
          <NumberField label="Rotation, °" value={el.rotationDeg} onChange={(v) => set({ rotationDeg: v ?? 0 })} />
          <Stat label="Length" value={ed.fmt(runLength(el))} />
          <Stat label="Depth overall" value={ed.fmt(runDepth(el))} />
          <Stat label="Bins" value={bins.length.toLocaleString('en-GB')} />
          {bins.length > 0 && <Stat label="Addresses" value={<span className="font-mono text-xs">{bins[0].label} to {bins[bins.length - 1].label}</span>} />}
        </>
      );
    }
    case 'aisle':
      return (
        <>
          <TextField label="Code" value={el.code} onChange={(v) => v && set({ code: v })} />
          <LengthField label="Width" value={el.widthMm} onChange={(v) => set({ widthMm: v })} />
          <PointField label="Start" value={el.start} onChange={(p) => set({ start: p })} />
          <PointField label="End" value={el.end} onChange={(p) => set({ end: p })} />
          <SelectField
            label="Zone"
            value={el.zoneId ?? '_auto'}
            options={[{ value: '_auto', label: 'The zone it is in' }, ...ofType(l, 'zone').map((z) => ({ value: z.id, label: z.name }))]}
            onChange={(v) => set({ zoneId: v === '_auto' ? undefined : v })}
          />
          <Stat label="Length" value={ed.fmt(dist(el.start, el.end))} />
          <AisleTruck el={el} set={set} />
        </>
      );
    case 'gate':
      return (
        <>
          <TextField label="Code" value={el.code} onChange={(v) => set({ code: v })} />
          <LengthField label="Width" value={el.widthMm} onChange={(v) => set({ widthMm: v })} />
          <SelectField label="Direction" value={el.direction} options={opts(['in', 'out', 'both'] as const, cap)} onChange={(v) => set({ direction: v })} />
          <CheckField label="Gatehouse" value={el.gatehouse} fallback={false} onChange={(v) => set({ gatehouse: v })} />
          <PointField label="Position" value={el.position} onChange={(p) => set({ position: p })} />
          <NumberField label="Rotation, °" value={el.rotationDeg} onChange={(v) => set({ rotationDeg: v ?? 0 })} />
        </>
      );
    case 'parking':
    case 'trailer_bays':
      return (
        <>
          <TextField label="Code" value={el.code} onChange={(v) => set({ code: v })} />
          {el.type === 'trailer_bays' && <CheckField label="For whole vehicles (tractor and trailer)" value={el.withTractor} fallback={false} onChange={(v) => set({ withTractor: v || undefined })} hint="Leave unticked for trailers dropped on their own" />}
          {el.type === 'parking' && <SelectField label="Vehicle" value={el.vehicle} options={opts(['car', 'van', 'hgv'] as const, (v) => (v === 'hgv' ? 'HGV' : cap(v)))} onChange={(v) => set({ vehicle: v })} />}
          <NumberField label="Bays" value={el.count} integer min={1} onChange={(v) => v && set({ count: v })} />
          <LengthField label="Bay width" value={el.bayWidthMm} onChange={(v) => set({ bayWidthMm: v })} />
          <LengthField label="Bay length" value={el.bayDepthMm} onChange={(v) => set({ bayDepthMm: v })} />
          <PointField label="Position" value={el.position} onChange={(p) => set({ position: p })} />
          <NumberField label="Rotation, °" value={el.rotationDeg} onChange={(v) => set({ rotationDeg: v ?? 0 })} />
        </>
      );
    case 'marshalling_lanes':
      return (
        <>
          <TextField label="Code" value={el.code} onChange={(v) => set({ code: v })} />
          <NumberField label="Lanes" value={el.count} integer min={1} onChange={(v) => v && set({ count: v })} />
          <LengthField label="Lane width" value={el.laneWidthMm} onChange={(v) => set({ laneWidthMm: v })} />
          <LengthField label="Lane length" value={el.laneLengthMm} onChange={(v) => set({ laneLengthMm: v })} />
          <SelectField
            label="Loads through"
            value={el.doorId ?? '_none'}
            options={[{ value: '_none', label: 'Not set' }, ...ofType(l, 'door').filter((d) => d.doorType === 'dock').map((d) => ({ value: d.id, label: d.doorNumber ?? d.name ?? d.id }))]}
            onChange={(v) => set({ doorId: v === '_none' ? undefined : v })}
          />
          <PointField label="Position" value={el.position} onChange={(p) => set({ position: p })} />
          <NumberField label="Rotation, °" value={el.rotationDeg} onChange={(v) => set({ rotationDeg: v ?? 0 })} />
        </>
      );
    case 'kerb':
      return (
        <>
          <CheckField label="An island (closed)" value={el.closed} fallback={false} onChange={(v) => set({ closed: v || undefined })} />
          <LengthField label="Width" value={el.widthMm} onChange={(v) => set({ widthMm: v })} />
          <LengthField label="Height" value={el.heightMm} onChange={(v) => set({ heightMm: v })} />
          <Stat label="Length" value={ed.fmt(pathLength(el.closed ? [...el.points, el.points[0]] : el.points))} />
        </>
      );
    case 'swept_path':
      return <SweptBody el={el} set={set} />;
    case 'dimension': {
      const values = dimensionValues(el);
      const forEl = el.forId ? ed.element(el.forId) : undefined;
      return (
        <>
          <SelectField
            label="Type"
            value={el.dimensionType}
            options={[{ value: 'aligned', label: 'Aligned' }, { value: 'linear', label: 'Linear' }, { value: 'running', label: 'Running' }]}
            onChange={(v) => set({ dimensionType: v, ...(v === 'linear' ? { axis: el.axis ?? 'x' } : { axis: undefined }) })}
          />
          {el.dimensionType !== 'aligned' && (
            <SelectField
              label="Measures"
              value={el.axis ?? '_along'}
              options={[...(el.dimensionType === 'running' ? [{ value: '_along', label: 'Along the line from the first point' }] : []), { value: 'x', label: 'Across the plan (x)' }, { value: 'y', label: 'Up the plan (y)' }]}
              onChange={(v) => set({ axis: v === '_along' ? undefined : v })}
            />
          )}
          <LengthField label="Offset" value={el.offsetMm} min={-1e9} onChange={(v) => set({ offsetMm: v })} hint="How far the line stands from the first point: positive to the left looking along it, negative to the right. Or drag the handle in the middle of the line" />
          {values.length === 1 && <TextField label="Text" value={el.text} placeholder={dimensionText(values[0], ed.units)} onChange={(v) => set({ text: v || undefined })} />}
          <Stat label={values.length === 1 ? 'Measures' : 'Figures'} value={values.map((v) => ed.fmt(v)).join(', ')} />
          <Stat label="Points" value={el.points.length} />
          {forEl && <Stat label="Made for" value={forEl.name ?? TYPE_LABEL[forEl.type]} />}
        </>
      );
    }
    case 'road':
      return (
        <>
          <LengthField label="Width" value={el.widthMm} onChange={(v) => set({ widthMm: v })} />
          <CheckField label="One way" value={el.oneWay} fallback={false} onChange={(v) => set({ oneWay: v })} />
          <Stat label="Length" value={ed.fmt(el.points.slice(1).reduce((s, p, i) => s + dist(el.points[i], p), 0))} />
        </>
      );
  }
}

function NumberInline({ value, onChange, label }: { value: number; onChange: (v: number) => void; label: string }) {
  return (
    <input
      aria-label={label}
      title={label}
      defaultValue={value}
      key={value}
      inputMode="decimal"
      className="h-8 w-full rounded-md border border-input bg-background px-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50"
      onBlur={(e) => {
        const v = Number(e.target.value);
        if (Number.isFinite(v) && v !== value) onChange(v);
      }}
      onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }}
    />
  );
}

function LevelsInput({ text, onCommit, label = 'Level heights', placeholder }: { text: string; onCommit: (t: string) => boolean | void; label?: string; placeholder?: string }) {
  return (
    <input
      aria-label={label}
      placeholder={placeholder}
      defaultValue={text}
      key={text}
      className="h-8 w-full rounded-md border border-input bg-background px-2 text-sm placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50"
      onBlur={(e) => {
        if (e.target.value !== text && onCommit(e.target.value) === false) e.target.value = text;
      }}
      onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }}
    />
  );
}

function AisleTruck({ el, set }: { el: Extract<Element, { type: 'aisle' }>; set: Setter }) {
  const ed = useEditor();
  const trucks = ed.library.filter((c) => c.family === 'truck');
  const load = aisleLoad(ed.layout, el);
  const need = el.truck ? aisleNeeded(el.truck, load) : null;
  return (
    <>
      <SelectField
        label="Truck"
        value={el.truck?.id ?? '_none'}
        options={[{ value: '_none', label: 'Not set' }, ...trucks.map((t) => ({ value: truckFrom(t).id, label: t.name }))]}
        onChange={(v) => set({ truck: v === '_none' ? undefined : truckFrom(trucks.find((t) => truckFrom(t).id === v)!) })}
      />
      {el.truck && (
        <>
          <LengthField label="Wa (turning)" value={el.truck.turningRadiusMm} onChange={(v) => set({ truck: { ...el.truck!, turningRadiusMm: v } })} hint="Outer turning radius, from the truck's data sheet" />
          <LengthField label="x (load distance)" value={el.truck.loadDistanceMm} onChange={(v) => set({ truck: { ...el.truck!, loadDistanceMm: v } })} hint="Front axle centre to the fork face, from the data sheet" />
          {el.truck.truckType === 'counterbalance_4_wheel' && (
            <LengthField label="b13 (inner)" value={el.truck.innerTurningRadiusMm} onChange={(v) => set({ truck: { ...el.truck!, innerTurningRadiusMm: v } })} hint="Inner turning radius, from the data sheet" />
          )}
          <LengthField label="Lift height" value={el.truck.maxLiftMm} onChange={(v) => set({ truck: { ...el.truck!, maxLiftMm: v } })} />
          <Stat label="Aisle needed" value={need ? ed.fmt(need.widthMm) : 'Ask the maker'} />
          <p className="text-[11px] text-muted-foreground">
            {need ? `${need.formula}, with ${load.from}. ` : ''}Toyota's right-angle stacking aisle. The truck figures are typical for the class until you put in your truck's.
          </p>
        </>
      )}
    </>
  );
}

function StudyBody({ el, set }: { el: MappingStudy; set: Setter }) {
  const ed = useEditor();
  const zones = ofType(ed.layout, 'zone');
  const zone = zones.find((z) => z.id === el.zoneId);
  const groups = loggerPositions(el);
  const ceiling = studyCeiling(ed.layout, el);
  return (
    <>
      <SelectField
        label="Zone"
        value={el.zoneId ?? '_none'}
        options={[{ value: '_none', label: 'Not set' }, ...zones.map((z) => ({ value: z.id, label: z.name }))]}
        onChange={(v) => set({ zoneId: v === '_none' ? undefined : v })}
      />
      <LengthField label="Grid spacing" value={el.gridSpacingMm} onChange={(v) => v > 0 && set({ gridSpacingMm: v })} hint="WHO: one logger every 5 to 10 m (20 to 30 m in very large stores, with a reason)" />
      <LengthField label="Ceiling height" value={el.ceilingHeightMm} onChange={(v) => set({ ceilingHeightMm: v || undefined })} hint={`Empty uses the building height (${ed.fmt(ceiling)})`} />
      <NumberField label="Duration, hours" value={el.durationHours} min={1} onChange={(v) => set({ durationHours: v })} hint="WHO: at least 7 days for ambient stores, 24 to 72 hours for cold rooms" />
      <Stat label="Positions" value={groups.length} />
      <Stat label="Loggers" value={el.loggers.length} />
      <p className="text-[11px] text-muted-foreground">
        Heights for a {ed.fmt(ceiling)} ceiling: {whoLoggerHeights(ceiling).map((h) => ed.fmt(h)).join(', ')}. Select the study and drag a position on the plan to move its loggers.
      </p>
      <div className="flex flex-wrap gap-1.5">
        <Button size="sm" variant="outline" disabled={!zone} onClick={() => { if (confirm(el.results ? 'Replace every logger with a new grid? Readings for loggers that go are removed.' : 'Replace every logger with a new grid?')) ed.regenerateStudy(el.id); }}><RefreshCw />Make the grid again</Button>
        <Button size="sm" variant="outline" disabled={!zone} onClick={() => ed.editStudy(el.id, (st) => { addLoggerPosition(st, centroid(zone!.polygon), whoLoggerHeights(ceiling)); })}><Plus />Add a position</Button>
      </div>
      <StudyResults el={el} />
      <p className="pt-2 text-xs font-medium text-muted-foreground">Positions</p>
      <ul className="space-y-1.5">
        {groups.map((g) => (
          <li key={`${g.prefix}${g.position.join(',')}`} className="rounded-md border border-border p-2 text-xs">
            <div className="mb-1 flex items-center justify-between gap-2">
              <span className="font-mono font-medium">{g.prefix}</span>
              <span className="text-muted-foreground tabular-nums">{ed.fmt(g.position[0])}, {ed.fmt(g.position[1])}</span>
              <button type="button" className="text-muted-foreground hover:text-destructive" aria-label={`Remove ${g.prefix}`} onClick={() => ed.editStudy(el.id, (st) => removeLoggerPosition(st, g.position))}><X className="h-3.5 w-3.5" /></button>
            </div>
            <div className="grid grid-cols-[1fr_7rem] gap-1.5">
              <LevelsInput
                text={g.loggers.map((x) => editLength(x.heightMm, ed.units)).join(', ')}
                onCommit={(t) => {
                  const hs = t.split(/[,;]/).map((x) => parseLength(x, ed.units));
                  if (!hs.length || hs.some((h) => h === null || h < 0)) return false;
                  ed.editStudy(el.id, (st) => setPositionHeights(st, g.position, hs as number[]));
                }}
              />
              <SelectField
                bare
                label="Purpose"
                value={g.loggers[0].purpose ?? 'grid'}
                options={opts(LOGGER_PURPOSES, (v) => cap(v.replace('_', ' ')))}
                onChange={(v) => ed.editStudy(el.id, (st) => setPositionPurpose(st, g.position, v as (typeof LOGGER_PURPOSES)[number]))}
              />
            </div>
          </li>
        ))}
      </ul>
    </>
  );
}

function UnderlayBody({ el, set }: { el: Underlay; set: Setter }) {
  const ed = useEditor();
  const url = ed.pictureUrl(el);
  const inFile = !!el.image.dataUrl;
  const kb = url ? Math.round((url.length * 3) / 4 / 1024) : 0;
  const [w, h] = underlaySize(el);
  return (
    <>
      <Stat label="Picture" value={<span className="block max-w-40 truncate" title={el.image.fileName}>{el.image.fileName ?? 'Picture'}</span>} />
      <Stat label="Pixels" value={`${el.image.widthPx} × ${el.image.heightPx}`} />
      {!url && (
        <div className="rounded-md border border-warning/50 bg-warning/10 p-2 text-xs">
          <p className="mb-1.5">The picture isn't kept in this file. Pick {el.image.fileName ?? 'it'} again to see it.</p>
          <Button size="sm" variant="outline" onClick={() => ed.relinkPicture(el.id)}><ImagePlus />Pick the picture</Button>
        </div>
      )}
      <div className="flex flex-wrap gap-1.5 pt-1">
        <Button size="sm" variant="outline" disabled={el.hidden} onClick={() => { ed.select(el.id); ed.setTool('picture_scale'); }} title="Click two points a known distance apart, then type the real distance"><Ruler />Set the scale</Button>
        <Button size="sm" variant="outline" disabled={el.hidden} onClick={() => { ed.select(el.id); ed.setTool('picture_straighten'); }} title="Click two points along a wall in the picture"><RotateCw />Straighten</Button>
      </div>
      <LengthField label="Width on the plan" value={Math.round(w)} onChange={(v) => v > 0 && set({ mmPerPx: v / el.image.widthPx })} hint="Sets the scale from the picture's full width" />
      <Stat label="Height on the plan" value={ed.fmt(h)} />
      <NumberField label="mm per pixel" value={Math.round(el.mmPerPx * 1000) / 1000} min={0.0001} onChange={(v) => v && v > 0 && set({ mmPerPx: v })} />
      <OpacityRow value={el.opacity ?? 0.5} onLive={(v) => { el.opacity = v; }} />
      <CheckField label="Locked (can't be picked or moved on the plan)" value={el.locked} onChange={(v) => set({ locked: v || undefined })} />
      <CheckField label="Hidden" value={el.hidden} onChange={(v) => set({ hidden: v || undefined })} />
      <CheckField label={`Keep the picture in the file${url ? ` (${kb.toLocaleString('en-GB')} KB)` : ''}`} value={inFile} onChange={(v) => ed.setPictureInFile(el.id, v)} hint="Untick for a lighter file: FinnDraw then asks for the picture again when you open it" />
      <PointField label="Bottom left corner" value={el.position} onChange={(p) => set({ position: p })} />
      <NumberField label="Rotation, °" value={el.rotationDeg} min={-360} max={360} onChange={(v) => set({ rotationDeg: v ?? 0 })} />
      <p className="text-[11px] text-muted-foreground">
        The picture stays in your browser and your own file; nothing is uploaded. The checks, the 3D view and FinnWMS leave it out. Lock it once it lines up, so it doesn't move while you draw over it.
      </p>
    </>
  );
}

/** An opacity slider that makes one undo step for the whole slide. */
function OpacityRow({ value, onLive }: { value: number; onLive: (v: number) => void }) {
  const ed = useEditor();
  return (
    <Row label="Opacity">
      <input
        type="range"
        min={5}
        max={100}
        step={5}
        aria-label="Opacity"
        value={Math.round(value * 100)}
        className="w-full accent-primary"
        onChange={(e) => {
          if (!ed.dragging) ed.begin();
          onLive(Number(e.target.value) / 100);
          ed.live();
        }}
        onPointerUp={() => ed.dragging && ed.end()}
        onKeyUp={() => ed.dragging && ed.end()}
        onBlur={() => ed.dragging && ed.end()}
      />
    </Row>
  );
}

function CadBody({ el, set }: { el: CadUnderlay; set: Setter }) {
  const ed = useEditor();
  const e = cadExtent(el);
  const w = (e.max[0] - e.min[0]) * el.mmPerUnit, h = (e.max[1] - e.min[1]) * el.mmPerUnit;
  const counts = el.layers.map((_, i) => el.paths.filter((p) => p.layer === i).length + (el.circles ?? []).filter((c) => c.layer === i).length + (el.texts ?? []).filter((t) => t.layer === i).length);
  const from = { file: 'from the file', guess: 'guessed from its size', person: 'set by you' }[el.source.unitsFrom];
  return (
    <>
      <Stat label="Drawing" value={<span className="block max-w-40 truncate" title={el.source.fileName}>{el.source.fileName ?? 'Drawing'}</span>} />
      <Stat label="Units" value={<span title={from}>{el.source.units}</span>} />
      <Stat label="On the plan" value={`${ed.fmt(w)} × ${ed.fmt(h)}`} />
      <div className="flex flex-wrap gap-1.5 pt-1">
        <Button size="sm" variant="outline" disabled={el.hidden} onClick={() => { ed.select(el.id); ed.setTool('picture_scale'); }} title="Click two points a known distance apart, then type the real distance"><Ruler />Set the scale</Button>
        <Button size="sm" variant="outline" disabled={el.hidden} onClick={() => { ed.select(el.id); ed.setTool('picture_straighten'); }} title="Click two points along a wall in the drawing"><RotateCw />Straighten</Button>
      </div>
      <NumberField label="mm per unit" value={Math.round(el.mmPerUnit * 1e6) / 1e6} min={0.000001} onChange={(v) => v && v > 0 && set({ mmPerUnit: v, source: { ...el.source, unitsFrom: 'person', units: `${v} mm per unit` } })} hint="1 for millimetres, 1000 for metres, 304.8 for feet" />
      <OpacityRow value={el.opacity ?? 0.7} onLive={(v) => { el.opacity = v; }} />
      <CheckField label="Locked (can't be picked or moved on the plan)" value={el.locked} onChange={(v) => set({ locked: v || undefined })} />
      <CheckField label="Hidden" value={el.hidden} onChange={(v) => set({ hidden: v || undefined })} />
      <div className="space-y-1">
        <p className="text-xs text-muted-foreground">Layers</p>
        <ul className="max-h-48 space-y-0.5 overflow-y-auto rounded-md border border-border p-1.5">
          {el.layers.map((l, i) => (
            <li key={l.name}>
              <CheckField
                label={`${l.name} (${counts[i].toLocaleString('en-GB')})`}
                value={!l.hidden}
                onChange={(v) => set({ layers: el.layers.map((x, k) => (k === i ? (v ? { name: x.name } : { ...x, hidden: true }) : x)) })}
              />
            </li>
          ))}
        </ul>
      </div>
      <PointField label="Placed at" value={el.position} onChange={(p) => set({ position: p })} />
      <NumberField label="Rotation, °" value={el.rotationDeg} min={-360} max={360} onChange={(v) => set({ rotationDeg: v ?? 0 })} />
      <p className="text-[11px] text-muted-foreground">
        Read in your browser from the DXF file; nothing is uploaded. Lines snap as you draw over them. The checks, the 3D model and FinnWMS leave the drawing out. Lock it once it lines up.
      </p>
    </>
  );
}

function SweptBody({ el, set }: { el: SweptPath; set: Setter }) {
  const ed = useEditor();
  const vehicles = ed.library.filter((c) => c.family === 'vehicle');
  const r = sweptPath(el);
  const hits = sweptHits(ed.layout, el);
  const v = el.vehicle;
  const setV = (patch: Partial<SweptPath['vehicle']>) => set({ vehicle: { ...v, ...patch } });
  const known = vehicles.find((c) => vehicleFrom(c).id === v.id);
  return (
    <>
      <SelectField
        label="Vehicle"
        value={known ? v.id : '_own'}
        options={[...vehicles.map((c) => ({ value: vehicleFrom(c).id, label: c.name })), ...(known ? [] : [{ value: '_own', label: v.name ?? 'Your own' }])]}
        onChange={(id) => { const c = vehicles.find((x) => vehicleFrom(x).id === id); if (c) set({ vehicle: vehicleFrom(c) }); }}
      />
      <LengthField label="Length" value={v.overallLengthMm} onChange={(x) => setV({ overallLengthMm: x })} />
      <LengthField label="Width" value={v.widthMm} onChange={(x) => setV({ widthMm: x, ...(v.trailerWidthMm ? { trailerWidthMm: x } : {}) })} />
      <LengthField label="Wheelbase" value={v.wheelbaseMm} onChange={(x) => setV({ wheelbaseMm: x })} hint="Steering axle to the drive axle" />
      {v.vehicleType === 'articulated' && <LengthField label="Kingpin to bogie" value={v.kingpinToAxleMm} onChange={(x) => setV({ kingpinToAxleMm: x })} hint="Trailer kingpin to the middle of its axles" />}
      <LengthField label="Tightest turn" value={v.minTurningRadiusMm} onChange={(x) => setV({ minTurningRadiusMm: x })} hint="Radius of the tightest path of the middle of the steering axle" />
      <LengthField label="Round corners to" value={el.turnRadiusMm} onChange={(x) => set({ turnRadiusMm: x || undefined })} hint="A wider radius than the vehicle's tightest turn, for a gentler path" />
      <LengthField label="Body margin" value={el.clearanceMm} onChange={(x) => set({ clearanceMm: x || undefined })} hint="Kept clear round the vehicle for the check" />
      <Stat label="Path length" value={ed.fmt(pathLength(r.path))} />
      <Stat label="Most the trailer turns" value={`${Math.round(r.maxArticulationDeg)}°`} />
      {r.tight.length > 0 && <p className="text-xs text-warning">{r.tight.length} {r.tight.length === 1 ? 'turn is' : 'turns are'} tighter than the vehicle can make: lengthen the legs either side.</p>}
      {r.reverse ? <ReverseStats el={el} /> : (
        <Button size="sm" variant="outline" onClick={() => startReverse(ed, el.id)} title="Add a reversing leg: where the back of the vehicle backs to, onto a dock door or into a trailer bay">
          <Undo2 />Add a reversing leg
        </Button>
      )}
      {hits.length > 0
        ? (
          <ul className="space-y-0.5 text-xs">
            {hits.slice(0, 12).map((h) => <li key={`${h.id}${h.what}`} className="text-destructive">Hits {h.what}, {ed.fmt(h.atMm)} along</li>)}
            {hits.length > 12 && <li className="text-muted-foreground">and {hits.length - 12} more</li>}
          </ul>
        )
        : <p className="text-xs text-success">Clear of everything it was checked against</p>}
      <p className="text-[11px] text-muted-foreground">
        The middle of the steering axle follows the path, driving forwards; the rest of the vehicle follows it at low speed. Reversing, the back of the vehicle follows the dash-dot line and the trailer follows it; the tractor's line reversing is an approximation. Dashed outlines show where it stopped to change direction. The shaded area is where its body goes. Check important manoeuvres with swept path software.
      </p>
    </>
  );
}

/** A conveyor's sorter: its type and its sort destinations (chutes or spurs), or a button to make it one. */
function SorterFields({ el, set }: { el: Extract<Element, { type: 'conveyor' }>; set: Setter }) {
  const s = el.sorter;
  if (!s) {
    return (
      <Button size="sm" variant="outline" onClick={() => set({ sorter: { sorterType: 'sliding_shoe', destinations: 8, destinationSide: 'right', destinationSpacingMm: 2000, chuteLengthMm: 3000, chuteWidthMm: 760 } })}>
        <Plus />Make it a sorter
      </Button>
    );
  }
  const put = (patch: Partial<Sorter>) => set({ sorter: { ...s, ...patch, componentId: undefined } });
  const drawn = sorterDestinations(el).length;
  return (
    <>
      <SelectField label="Sorter" value={s.sorterType} options={opts(SORTER_TYPES, (v) => cap(v.replace(/_/g, ' ')))} onChange={(v) => put({ sorterType: v })} />
      <NumberField label="Destinations" value={s.destinations} integer min={0} onChange={(v) => v !== undefined && put({ destinations: v })} hint="Chutes or spurs, both sides together" />
      <SelectField label="On the" value={s.destinationSide} options={[{ value: 'right', label: 'Right' }, { value: 'left', label: 'Left' }, { value: 'both', label: 'Both sides' }]} onChange={(v) => put({ destinationSide: v })} />
      <LengthField label="Centres" value={s.destinationSpacingMm} onChange={(v) => v > 0 && put({ destinationSpacingMm: v })} hint="Between destinations on the same side" />
      <LengthField label="First at" value={s.firstDestinationMm} onChange={(v) => put({ firstDestinationMm: v || undefined })} hint="Along the line from its start; empty is one spacing in" />
      <LengthField label="Chute length" value={s.chuteLengthMm} onChange={(v) => v > 0 && put({ chuteLengthMm: v })} />
      <LengthField label="Chute width" value={s.chuteWidthMm} onChange={(v) => v > 0 && put({ chuteWidthMm: v })} />
      <NumberField label="Rate an hour" value={s.ratePerHour} min={0} onChange={(v) => put({ ratePerHour: v })} hint="For reference; not checked" />
      <TextField label="Bin code" value={s.code} placeholder="SRT" onChange={(v) => put({ code: v?.trim() || undefined })} />
      {drawn < s.destinations && <p className="text-xs text-warning">Only {drawn} of {s.destinations} fit along the line at these centres.</p>}
      <Button size="sm" variant="outline" onClick={() => set({ sorter: undefined })}><X />Not a sorter</Button>
      <p className="text-[11px] text-muted-foreground">Looking the way goods travel. The chutes' sizes are planning values; take them from the sorter maker's layout. Each destination is a staging bin in FinnWMS ({s.code ?? 'SRT'}-01, {s.code ?? 'SRT'}-02 and so on), so it can direct goods to it.</p>
    </>
  );
}

/** A dock door's shelter or seal, and what holds the vehicle, from the library or as entered. */
function ShelterFields({ el, set }: { el: Extract<Element, { type: 'door' }>; set: Setter }) {
  const ed = useEditor();
  const shelters = ed.library.filter((c) => c.family === 'shelter');
  const restraints = ed.library.filter((c) => c.family === 'restraint');
  const s = el.dockShelter;
  const shelterValue = s?.componentId && shelters.some((c) => c.id === s.componentId) ? s.componentId : s ? '_own' : el.shelter ? '_yes' : 'none';
  return (
    <>
      <SelectField
        label="Shelter or seal"
        value={shelterValue}
        options={[
          { value: 'none', label: 'None' },
          ...(el.shelter && !s ? [{ value: '_yes', label: 'Yes, type not set' }] : []),
          ...shelters.map((c) => ({ value: c.id, label: c.name })),
          ...(s && shelterValue === '_own' ? [{ value: '_own', label: 'Your own' }] : []),
        ]}
        onChange={(v) => {
          if (v === 'none') set({ shelter: false, dockShelter: undefined });
          else if (v === '_yes' || v === '_own') return;
          else { const c = shelters.find((x) => x.id === v); if (c) set({ shelter: true, dockShelter: shelterFrom(c) }); }
        }}
      />
      {s && (
        <>
          <LengthField label="Shelter projection" value={s.projectionMm} onChange={(v) => v && set({ dockShelter: { ...s, projectionMm: v, componentId: undefined } })} hint="How far it stands out from the wall" />
          <LengthField label="Shelter width" value={s.widthMm} onChange={(v) => v && set({ dockShelter: { ...s, widthMm: v, componentId: undefined } })} />
        </>
      )}
      <CheckField label="Bumpers" value={el.bumpers} fallback={(el.sillHeightMm ?? 0) > 0} onChange={(v) => set({ bumpers: v })} hint="Either side of the leveller, their tops at the dock height; on by default when the door has a dock height" />
      <SelectField
        label="Vehicle restraint"
        value={el.restraint?.componentId ?? (el.restraint ? '_own' : 'none')}
        options={[
          { value: 'none', label: 'None' },
          ...restraints.map((c) => ({ value: c.id, label: c.name })),
          ...(el.restraint && !el.restraint.componentId ? [{ value: '_own', label: cap(el.restraint.restraintType.replace(/_/g, ' ')) }] : []),
        ]}
        onChange={(v) => {
          if (v === 'none') set({ restraint: undefined });
          else { const c = restraints.find((x) => x.id === v); if (c) set({ restraint: restraintFrom(c) }); }
        }}
      />
    </>
  );
}

/** The legs after driving forwards: each reversing leg, how the last one arrives at a dock door or a bay, and shunts forward. */
function ReverseStats({ el }: { el: SweptPath }) {
  const ed = useEditor();
  const r = sweptPath(el);
  const legs = sweptLegs(el);
  const ends = endsReversing(el);
  const rev = r.reverse!;
  const a = ends ? dockArrival(ed.layout, el, r) : null;
  const bay = ends && !a ? bayArrival(ed.layout, el, r) : null;
  const seat = driverSeat(ed.layout.site.region);
  const what = el.vehicle.vehicleType === 'articulated' ? 'tractor' : 'vehicle';
  const tight = r.legs.reduce((n, l) => n + l.tight.length, 0);
  const lock = Math.round(steeringLockDeg(el.vehicle));
  // Take the last leg off; with only the first reversing leg left, that's reversePoints.
  const removeLast = () => ed.update(el.id, el.legs?.length ? { legs: el.legs.length > 1 ? el.legs.slice(0, -1) : undefined } : { reversePoints: undefined });
  return (
    <>
      {r.legs.map((leg, i) => {
        // The first leg, driving forwards, is leg 1.
        const name = r.legs.length > 1 ? `Leg ${i + 2}` : 'Reversing';
        const what = r.legs.length > 1 ? ('turn' in leg ? 'reversing ' : 'forwards ') : '';
        if (!('turn' in leg)) return <Stat key={i} label={name} value={`${what}${ed.fmt(pathLength(leg.path))}${leg.startSwingDeg > lock + 1 ? `, sets off ${leg.startSwingDeg}° off line` : ''}`} />;
        const side = reverseSide(leg.turn, seat);
        const swing = leg.turn === 'straight' ? 'straight back' : `the back swings ${leg.turn}${side && side !== 'straight' ? ` (${side} side)` : ''}`;
        return <Stat key={i} label={name} value={`${what}${ed.fmt(pathLength(leg.path))}, ${swing}`} />;
      })}
      {a && <Stat label="Backs onto" value={`${a.level ? `${a.door.name ?? 'A door'} (level)` : `Dock door ${a.door.doorNumber ?? a.door.name ?? ''}`}: ${a.skewDeg}° off square, ${ed.fmt(a.offsetMm)} off centre, ${ed.fmt(Math.max(a.gapMm, 0))} out`} />}
      {bay && <Stat label="Backs into" value={`Bay ${bay.bay} of ${bay.bays.name ?? 'the trailer bays'}: ${bay.outMm > 100 ? `${ed.fmt(bay.outMm)} outside it` : 'inside its lines'}, ${bay.skewDeg}° to it`} />}
      {ends && !a && !bay && <p className="text-xs text-warning">The last reversing leg doesn't end at a dock door, a level door or in a trailer bay.</p>}
      {!ends && <p className="text-xs text-muted-foreground">It drives forwards at the end, so it isn't checked against a dock door or a bay.</p>}
      {r.reverses.some((x) => x.startSwingDeg > 15) && <p className="text-xs text-warning">To start reversing the {what} would have to swing {Math.max(...r.reverses.map((x) => x.startSwingDeg))}°: stop further on, or start the reversing leg in line.</p>}
      {tight > 0 && <p className="text-xs text-warning">{tight} {tight === 1 ? 'turn' : 'turns'} after the first leg {tight === 1 ? 'is' : 'are'} tighter than the vehicle can follow (reversing, {ed.fmt(rev.turnRadiusMm)}).</p>}
      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant="outline" onClick={() => startReverse(ed, el.id)} title={legs[legs.length - 1].direction === 'reverse' ? 'Stop and drive forwards again, to straighten up' : 'Stop and reverse again'}>
          <Undo2 />{legs[legs.length - 1].direction === 'reverse' ? 'Add a forward leg' : 'Add a reversing leg'}
        </Button>
        <Button size="sm" variant="outline" onClick={removeLast}><X />Remove the last leg</Button>
      </div>
    </>
  );
}

/** The vehicle the yard is designed for: the region's usual one, or one chosen. */
function DesignVehicleField() {
  const ed = useEditor();
  const l = ed.layout;
  const vehicles = ed.library.filter((c) => c.family === 'vehicle');
  const usual = designVehicle({ ...l, site: { ...l.site, designVehicle: undefined } }, ed.library);
  return (
    <SelectField
      label="Yard vehicle"
      value={l.site.designVehicle?.id ?? '_region'}
      options={[{ value: '_region', label: usual ? `The region's (${usual.name})` : "The region's (set the region)" }, ...vehicles.map((c) => ({ value: vehicleFrom(c).id, label: c.name }))]}
      onChange={(id) => ed.updateLayout((x) => {
        const c = vehicles.find((y) => vehicleFrom(y).id === id);
        if (c) x.site.designVehicle = vehicleFrom(c);
        else delete x.site.designVehicle;
      })}
    />
  );
}

/** What an element's automatic dimensions measure, in words, for the Add button. */
const AUTO_WHAT: Record<string, string> = {
  racking_run: 'its bays, length and depth', aisle: 'its clear width and length', building: 'its overall sizes and dock door centres',
  mezzanine: 'its width and depth', zone: 'its overall sizes, and each edge when it isn\'t a rectangle', area: 'its overall sizes, and each edge when it isn\'t a rectangle',
  column_grid: 'its column spacings both ways', wall: 'its length', equipment: 'its width and depth', parking: 'its bays and depth',
  trailer_bays: 'its bays and depth', marshalling_lanes: 'its lanes and their length',
};

/** Dimensions made automatically for an element: a racking run, an aisle, a building, a zone and others. */
function AutoDimensions({ el }: { el: Element }) {
  const ed = useEditor();
  if (ed.readOnly || !(AUTO_DIMENSION_TYPES as readonly string[]).includes(el.type)) return null;
  const has = dimensionsFor(ed.layout, el.id).length;
  const what = AUTO_WHAT[el.type] ?? 'its sizes';
  return (
    <div className="flex items-center justify-between gap-2 rounded-md border border-border p-2 text-xs text-muted-foreground">
      <span>{has ? `${has} dimensions made for it. Again replaces them.` : `Dimensions for ${what}.`}</span>
      <Button size="sm" variant="outline" onClick={() => ed.autoDimension(el.id)}><Ruler />{has ? 'Again' : 'Add'}</Button>
    </div>
  );
}

/** What's fitted to a run besides frames and beams, for the bill of materials. */
function AccessoriesSection({ el, set }: { el: Extract<Element, { type: 'racking_run' }>; set: Setter }) {
  const d = rackAccessories({ ...el, accessories: undefined });
  const a = el.accessories ?? {};
  const put = (patch: Partial<NonNullable<typeof el.accessories>>) => {
    const next = { ...a, ...patch };
    for (const k of Object.keys(next) as (keyof typeof next)[]) if (next[k] === undefined) delete next[k];
    set({ accessories: Object.keys(next).length ? next : undefined });
  };
  return (
    <Section title="For the bill of materials">
      <SelectField
        label="Decking"
        value={a.decking ?? '_auto'}
        options={[{ value: '_auto', label: `${cap(d.decking)} (default)` }, ...opts(DECKING_TYPES, cap)]}
        onChange={(v) => put({ decking: v === '_auto' ? undefined : v })}
      />
      <CheckField label="Pallet supports" value={a.palletSupports} fallback={d.palletSupports} onChange={(v) => put({ palletSupports: v })} hint="Two cross bars on each position, for pallets that don't reach from beam to beam" />
      {el.configuration === 'back_to_back' && <CheckField label="Row spacers" value={a.rowSpacers} fallback={d.rowSpacers} onChange={(v) => put({ rowSpacers: v })} />}
      <CheckField label="End-of-aisle barriers" value={a.endProtection} fallback={d.endProtection} onChange={(v) => put({ endProtection: v })} hint="At each end open to the floor" />
      <CheckField label="Upright guards" value={a.uprightGuards} fallback={d.uprightGuards} onChange={(v) => put({ uprightGuards: v })} hint="On each upright along a face worked by trucks" />
      <CheckField label="Load notices" value={a.loadNotices} fallback={d.loadNotices} onChange={(v) => put({ loadNotices: v })} hint="One on each row's front, as EN 15635 asks for" />
      {el.rackingType !== 'shelving' && (
        <>
          <NumberField label="Anchors a base plate" value={a.anchorsPerBasePlate} min={0} max={8} integer onChange={(v) => put({ anchorsPerBasePlate: v })} hint={`A planning figure: ${d.anchorsPerBasePlate} when left empty. The maker sets it from the loads and the floor`} />
          <NumberField label="Shims a base plate" value={a.shimsPerBasePlate} min={0} max={8} integer onChange={(v) => put({ shimsPerBasePlate: v })} hint={`A planning allowance: ${d.shimsPerBasePlate} when left empty. How many are used depends on the floor`} />
        </>
      )}
      {['selective_pallet', 'very_narrow_aisle', 'mobile', 'push_back', 'pallet_flow'].includes(el.rackingType) && (
        <CheckField label="Frames bought in parts" value={a.framesInParts} fallback={d.framesInParts} onChange={(v) => put({ framesInParts: v })} hint="Lists two uprights a frame and its horizontal and diagonal braces instead of the frame" />
      )}
      {el.rackingType !== 'shelving' && el.rackingType !== 'carton_flow' && el.rackingType !== 'cantilever' && (
        <CheckField label="Down-aisle bracing" value={a.downAisleBracing} fallback={d.downAisleBracing} onChange={(v) => put({ downAisleBracing: v })} hint="Spine bracing at the back and plan bracing on top, a braced bay in every five" />
      )}
    </Section>
  );
}
