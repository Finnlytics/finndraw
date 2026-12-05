import { useState } from 'react';
import {
  AlignJustify, BrickWall, Car, ChevronDown, ChevronRight, DoorOpen, Fence, Grid2x2, LandPlot, Layers, type LucideIcon,
  Layers2, MousePointer2, MoveHorizontal, Package, PanelLeftOpen, Route, RulerDimensionLine, Spline, SquareDashed, SquareRoundCorner, Truck, Warehouse, Waypoints, X,
} from 'lucide-react';
import { Label } from '@/components/ui/label';
import { Checkbox } from '@/components/ui/checkbox';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { cn } from '@/lib/utils';
import { ZONE_LABELS } from '@/model/defaults';
import { type Element, ZONE_TYPES } from '@/model/types';
import { editLength, parseLength } from '@/model/units';
import type { ToolName } from '@/editor/tools';
import { useEditor } from './useEditor';

interface ToolItem { tool: ToolName; icon: LucideIcon; label: string; key: string }

const SECTIONS: { title: string; items: ToolItem[] }[] = [
  { title: 'Building', items: [
    { tool: 'select', icon: MousePointer2, label: 'Select', key: 'V' },
    { tool: 'building', icon: Warehouse, label: 'Building', key: 'B' },
    { tool: 'door', icon: DoorOpen, label: 'Door', key: 'D' },
    { tool: 'wall', icon: BrickWall, label: 'Wall', key: 'W' },
    { tool: 'columns', icon: Grid2x2, label: 'Columns', key: 'C' },
  ] },
  { title: 'Storage', items: [
    { tool: 'zone', icon: LandPlot, label: 'Zone', key: 'Z' },
    { tool: 'racking', icon: Layers, label: 'Racking', key: 'R' },
    { tool: 'aisle', icon: MoveHorizontal, label: 'Aisle', key: 'A' },
  ] },
  { title: 'Equipment', items: [
    { tool: 'mezzanine', icon: Layers2, label: 'Mezzanine', key: 'N' },
    { tool: 'conveyor', icon: Waypoints, label: 'Conveyor', key: 'K' },
    { tool: 'equipment', icon: Package, label: 'Equipment', key: 'E' },
    { tool: 'area', icon: SquareDashed, label: 'Area', key: 'U' },
  ] },
  { title: 'Yard', items: [
    { tool: 'road', icon: Route, label: 'Road', key: 'O' },
    { tool: 'gate', icon: Fence, label: 'Gate', key: 'G' },
    { tool: 'parking', icon: Car, label: 'Parking', key: 'P' },
    { tool: 'trailer_bays', icon: Truck, label: 'Trailer bays', key: 'T' },
    { tool: 'marshalling', icon: AlignJustify, label: 'Marshalling lanes', key: 'M' },
    { tool: 'kerb', icon: SquareRoundCorner, label: 'Kerb', key: 'J' },
    { tool: 'swept_path', icon: Spline, label: 'Swept path', key: 'S' },
  ] },
  { title: 'Drawing', items: [
    { tool: 'dimension', icon: RulerDimensionLine, label: 'Dimension', key: 'H' },
  ] },
];

/** The tools, as a list with names and keys, or as a column of icons for the narrow rail. */
function ToolList({ compact = false }: { compact?: boolean }) {
  const ed = useEditor();
  return (
    <nav className={compact ? 'flex flex-col items-center gap-3 py-2' : 'space-y-5 px-3 py-4'} aria-label="Tools">
      {SECTIONS.map((section) => (
        <div key={section.title} className={compact ? 'flex flex-col items-center gap-0.5 border-t border-border pt-2 first:border-t-0 first:pt-0' : undefined}>
          {!compact && <div className="px-3 pb-2 text-xs font-semibold uppercase tracking-wider text-muted-foreground">{section.title}</div>}
          <ul className={compact ? 'flex flex-col items-center gap-0.5' : 'space-y-0.5'}>
            {section.items.map((item) => {
              const Icon = item.icon;
              const active = ed.toolName === item.tool;
              return (
                <li key={item.tool}>
                  <button
                    type="button"
                    onClick={() => ed.setTool(item.tool)}
                    aria-pressed={active}
                    aria-label={compact ? `${item.label} (${item.key})` : undefined}
                    title={compact ? `${item.label} (${item.key})` : undefined}
                    className={cn(
                      'flex items-center rounded-md text-sm font-medium transition-colors',
                      compact ? 'h-10 w-10 justify-center' : 'w-full gap-3 px-3 py-1.5',
                      active ? 'bg-primary/10 text-primary' : 'text-muted-foreground hover:bg-muted/40 hover:text-foreground',
                    )}
                  >
                    <Icon className="h-4 w-4" />
                    {!compact && <span className="flex-1 text-left">{item.label}</span>}
                    {!compact && <kbd className="font-mono text-[10px] text-muted-foreground">{item.key}</kbd>}
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </nav>
  );
}

/**
 * The tools, their options and the site's elements. On a wide screen it's a panel on the left; on a tablet it's a
 * rail of tool icons, with everything in a drawer; on a phone it's only the drawer, opened from the header.
 */
export function Sidebar() {
  const ed = useEditor();
  const close = () => ed.setDrawer('tools', false);
  return (
    <>
      <aside className="hidden w-64 shrink-0 flex-col overflow-y-auto border-r border-border bg-card xl:flex" aria-label="Tools and site">
        <ToolList />
        <ToolOptions />
        <Outliner />
      </aside>
      <aside className="hidden w-14 shrink-0 flex-col items-center overflow-y-auto border-r border-border bg-card py-2 md:flex xl:hidden" aria-label="Tools">
        <button
          type="button"
          onClick={() => ed.setDrawer('tools', true)}
          title="Tools, their options and the site's elements"
          aria-label="Open the tools panel"
          className="mb-1 flex h-10 w-10 items-center justify-center rounded-md text-muted-foreground hover:bg-muted/40 hover:text-foreground"
        >
          <PanelLeftOpen className="h-4 w-4" />
        </button>
        <ToolList compact />
      </aside>
      {ed.toolsOpen && (
        <div className="fixed inset-0 z-40 xl:hidden">
          <div className="absolute inset-0 bg-background/60 backdrop-blur-[1px]" onClick={close} aria-hidden />
          <aside className="absolute inset-y-0 left-0 flex w-72 max-w-[85vw] flex-col overflow-y-auto border-r border-border bg-card shadow-lg" aria-label="Tools and site">
            <div className="flex items-center justify-between border-b border-border px-4 py-2">
              <span className="text-sm font-semibold">Tools</span>
              <button type="button" onClick={close} aria-label="Close the tools panel" className="flex h-9 w-9 items-center justify-center rounded-md text-muted-foreground hover:bg-muted/40 hover:text-foreground">
                <X className="h-4 w-4" />
              </button>
            </div>
            <ToolList />
            <ToolOptions />
            <Outliner />
          </aside>
        </div>
      )}
    </>
  );
}

/** The active tool's options over the plan, for the tablet layout where the tools are a rail of icons. */
export function FloatingToolOptions() {
  const ed = useEditor();
  if (ed.toolsOpen) return null;
  return (
    <div className="pointer-events-auto absolute left-3 top-3 z-10 hidden w-64 max-w-[calc(100%-8rem)] md:block xl:hidden">
      <ToolOptions floating />
    </div>
  );
}

function OptionSelect({ label, value, options, onChange }: { label: string; value: string; options: { value: string; label: string }[]; onChange: (v: string) => void }) {
  return (
    <div className="space-y-1">
      <Label className="text-xs text-muted-foreground">{label}</Label>
      <Select value={value} onValueChange={onChange}>
        <SelectTrigger className="h-8 px-2 text-sm"><SelectValue /></SelectTrigger>
        <SelectContent>
          {options.map((o) => <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>)}
        </SelectContent>
      </Select>
    </div>
  );
}

function ToolOptions({ floating = false }: { floating?: boolean }) {
  const ed = useEditor();
  const o = ed.options;
  const lib = ed.library;
  const comps = (pred: (c: (typeof lib)[number]) => boolean) => lib.filter(pred).map((c) => ({ value: c.id, label: `${c.name}${c.regions.includes('global') ? '' : ` (${c.regions.map((r) => r.toUpperCase()).join(', ')})`}` }));
  let body: React.ReactNode = null;
  switch (ed.toolName) {
    case 'racking':
      body = (
        <>
          <OptionSelect label="Racking" value={o.rackingComponentId} options={comps((c) => c.family === 'racking')} onChange={(v) => ed.setOption('rackingComponentId', v)} />
          <Check label="Add aisles in front" checked={o.makeAisles} onChange={(v) => ed.setOption('makeAisles', v)} />
          {o.makeAisles && <TruckOption />}
          <Check label="Face the other way (Tab)" checked={o.flip} onChange={(v) => ed.setOption('flip', v)} />
        </>
      );
      break;
    case 'door':
      body = <OptionSelect label="Door" value={o.doorComponentId} options={comps((c) => c.family === 'door')} onChange={(v) => ed.setOption('doorComponentId', v)} />;
      break;
    case 'zone':
      body = <OptionSelect label="Zone type" value={o.zoneType} options={ZONE_TYPES.map((z) => ({ value: z, label: ZONE_LABELS[z] }))} onChange={(v) => ed.setOption('zoneType', v as typeof o.zoneType)} />;
      break;
    case 'parking':
      body = <OptionSelect label="Parking" value={o.parkingComponentId} options={comps((c) => c.elementType === 'parking')} onChange={(v) => ed.setOption('parkingComponentId', v)} />;
      break;
    case 'trailer_bays':
      body = <OptionSelect label="Trailer bays" value={o.trailerComponentId} options={comps((c) => c.elementType === 'trailer_bays')} onChange={(v) => ed.setOption('trailerComponentId', v)} />;
      break;
    case 'aisle':
      body = (
        <>
          <LengthOption label="Aisle width" value={o.aisleWidthMm} onChange={(v) => ed.setOption('aisleWidthMm', v)} />
          <TruckOption />
        </>
      );
      break;
    case 'road':
      body = <LengthOption label="Road width" value={o.roadWidthMm} onChange={(v) => ed.setOption('roadWidthMm', v)} />;
      break;
    case 'wall':
      body = <OptionSelect label="Wall" value={o.wallComponentId} options={comps((c) => c.elementType === 'wall')} onChange={(v) => ed.setOption('wallComponentId', v)} />;
      break;
    case 'mezzanine':
      body = <OptionSelect label="Mezzanine" value={o.mezzanineComponentId} options={comps((c) => c.elementType === 'mezzanine')} onChange={(v) => ed.setOption('mezzanineComponentId', v)} />;
      break;
    case 'conveyor':
      body = <OptionSelect label="Conveyor" value={o.conveyorComponentId} options={comps((c) => c.elementType === 'conveyor')} onChange={(v) => ed.setOption('conveyorComponentId', v)} />;
      break;
    case 'equipment':
      body = (
        <>
          <OptionSelect label="Equipment" value={o.equipmentComponentId} options={comps((c) => c.elementType === 'equipment')} onChange={(v) => ed.setOption('equipmentComponentId', v)} />
          <Check label="Turn a quarter (Tab)" checked={o.flip} onChange={(v) => ed.setOption('flip', v)} />
        </>
      );
      break;
    case 'area':
      body = <OptionSelect label="Area" value={o.areaComponentId} options={comps((c) => c.elementType === 'area')} onChange={(v) => ed.setOption('areaComponentId', v)} />;
      break;
    case 'swept_path':
      body = <OptionSelect label="Vehicle" value={o.vehicleComponentId} options={comps((c) => c.family === 'vehicle')} onChange={(v) => ed.setOption('vehicleComponentId', v)} />;
      break;
    case 'gate':
      body = <Check label="Turn a quarter (Tab)" checked={o.flip} onChange={(v) => ed.setOption('flip', v)} />;
      break;
    case 'dimension':
      body = (
        <OptionSelect
          label="Dimension"
          value={o.dimensionType}
          options={[{ value: 'aligned', label: 'Aligned: along the line measured' }, { value: 'linear', label: 'Linear: across or up the plan' }, { value: 'running', label: 'Running: each from the first point' }]}
          onChange={(v) => { ed.setOption('dimensionType', v as typeof o.dimensionType); ed.setTool('dimension'); }}
        />
      );
      break;
    default:
      break;
  }
  if (['parking', 'trailer_bays', 'marshalling'].includes(ed.toolName)) {
    body = (
      <>
        {body}
        <Check label="Face the other way (Tab)" checked={o.flip} onChange={(v) => ed.setOption('flip', v)} />
      </>
    );
  }
  if (!body) return null;
  return (
    <div className={cn('space-y-3 rounded-lg border border-border p-3', floating ? 'bg-card/95 shadow-md' : 'mx-3 mb-4')}>
      <div className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Options</div>
      {body}
    </div>
  );
}

/** The truck new aisles are checked against. */
function TruckOption() {
  const ed = useEditor();
  const trucks = ed.library.filter((c) => c.family === 'truck').map((c) => ({ value: c.id, label: c.name }));
  return <OptionSelect label="Truck in the aisle" value={ed.options.truckComponentId || '_none'} options={[{ value: '_none', label: 'Not set' }, ...trucks]} onChange={(v) => ed.setOption('truckComponentId', v === '_none' ? '' : v)} />;
}

function Check({ label, checked, onChange }: { label: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className="flex items-center gap-2 text-xs">
      <Checkbox checked={checked} onCheckedChange={(c) => onChange(c === true)} />
      {label}
    </label>
  );
}

function LengthOption({ label, value, onChange }: { label: string; value: number; onChange: (v: number) => void }) {
  const ed = useEditor();
  return (
    <div className="space-y-1">
      <Label className="text-xs text-muted-foreground">{label}</Label>
      <input
        key={value}
        defaultValue={editLength(value, ed.units)}
        className="h-8 w-full rounded-md border border-input bg-background px-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        onBlur={(e) => {
          const v = parseLength(e.target.value, ed.units);
          if (v && v > 0) onChange(v);
          else e.target.value = editLength(value, ed.units);
        }}
        onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }}
      />
    </div>
  );
}

const GROUPS: { type: Element['type'][]; title: string }[] = [
  { type: ['building'], title: 'Buildings' },
  { type: ['door'], title: 'Doors' },
  { type: ['zone'], title: 'Zones' },
  { type: ['racking_run'], title: 'Racking' },
  { type: ['aisle'], title: 'Aisles' },
  { type: ['wall', 'column', 'column_grid'], title: 'Walls and columns' },
  { type: ['mezzanine', 'conveyor', 'equipment', 'area'], title: 'Equipment and areas' },
  { type: ['road', 'gate', 'parking', 'trailer_bays', 'marshalling_lanes', 'kerb', 'swept_path'], title: 'Yard' },
  { type: ['mapping_study'], title: 'Mapping studies' },
  { type: ['dimension'], title: 'Dimensions' },
  { type: ['underlay', 'cad_underlay'], title: 'Pictures and drawings' },
];

function itemLabel(el: Element): string {
  if (el.type === 'door') return el.doorNumber ? `${el.doorNumber}${el.name ? ` ${el.name}` : ''}` : el.name ?? el.doorType.replace('_', ' ');
  if (el.type === 'aisle') return `Aisle ${el.code}`;
  return el.name ?? el.type.replace('_', ' ');
}

/** The site's elements by kind. Click to select, double-click to frame. */
function Outliner() {
  const ed = useEditor();
  const [open, setOpen] = useState<Record<string, boolean>>({ Buildings: true, Zones: true, Racking: true });
  const sel = new Set(ed.selection);
  return (
    <div className="border-t border-border px-3 py-4">
      <div className="px-3 pb-2 text-xs font-semibold uppercase tracking-wider text-muted-foreground">Site</div>
      {GROUPS.map((g) => {
        const items = ed.layout.elements.filter((e) => g.type.includes(e.type));
        if (!items.length) return null;
        const isOpen = open[g.title] ?? false;
        const Chevron = isOpen ? ChevronDown : ChevronRight;
        return (
          <div key={g.title}>
            <button
              type="button"
              className="flex w-full items-center gap-1.5 rounded-md px-2 py-1 text-sm text-foreground hover:bg-muted/40"
              onClick={() => setOpen({ ...open, [g.title]: !isOpen })}
              aria-expanded={isOpen}
            >
              <Chevron className="h-3.5 w-3.5 text-muted-foreground" />
              <span className="flex-1 text-left">{g.title}</span>
              <span className="text-xs text-muted-foreground tabular-nums">{items.length}</span>
            </button>
            {isOpen && (
              <ul className="mb-1 ml-4 space-y-px">
                {items.map((el) => (
                  <li key={el.id}>
                    <button
                      type="button"
                      onClick={(e) => ed.select(el.id, e.shiftKey || e.metaKey)}
                      onDoubleClick={() => { ed.select(el.id); ed.zoomExtents(true); }}
                      onMouseEnter={() => ed.setHover(el.id)}
                      onMouseLeave={() => ed.setHover(null)}
                      className={cn(
                        'w-full truncate rounded-md px-2 py-0.5 text-left text-xs transition-colors',
                        sel.has(el.id) ? 'bg-primary/10 text-primary' : 'text-muted-foreground hover:bg-muted/40 hover:text-foreground',
                      )}
                    >
                      {itemLabel(el)}
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        );
      })}
      {!ed.layout.elements.length && <p className="px-3 text-xs text-muted-foreground">Nothing drawn yet.</p>}
    </div>
  );
}
