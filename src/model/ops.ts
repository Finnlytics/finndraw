/**
 * Operations on a layout, shared by the editor and the MCP server. Each one changes the layout in
 * place and returns what it made. None of them knows about React or three.js.
 */
import { type ComponentLibrary, findComponent, levellerFrom, palletFrom, pickLightFrom, restraintFrom, shelterFrom, truckFrom, vehicleFrom } from './components';
import { rackingPreset } from './defaults';
import { autoDimensions, dimensionMeasures } from './dimensions';
import { clampDoorOffset, doorEdge, ofType } from './geometry';
import { ID_PREFIX, newId } from './ids';
import {
  DEFAULT_ADDRESS_PATTERN, type Dimension, type Door, type Element, type ElementType, LAYOUT_FORMAT, LAYOUT_VERSION, type Layout, type Leveller,
  type RackingRun, type RackingType,
} from './types';

/** An element as a caller describes it: the type, plus any fields. Missing fields get defaults. */
export type ElementInput = { type: ElementType; id?: string } & Record<string, unknown>;

export interface NewLayoutOptions {
  name?: string;
  siteName?: string;
  facilityCode?: string;
  addressPattern?: string;
}

export function createLayout(o: NewLayoutOptions = {}): Layout {
  const now = new Date().toISOString();
  return {
    format: LAYOUT_FORMAT,
    version: LAYOUT_VERSION,
    id: newId(ID_PREFIX.layout),
    name: o.name ?? 'Untitled site',
    units: 'mm',
    site: { id: newId(ID_PREFIX.site), name: o.siteName ?? o.name ?? 'Untitled site', ...(o.facilityCode ? { facilityCode: o.facilityCode } : {}) },
    addressing: { pattern: o.addressPattern ?? DEFAULT_ADDRESS_PATTERN },
    elements: [],
    meta: { createdWith: 'FinnDraw', createdAt: now, updatedAt: now },
  };
}

export const DEFAULT_LEVELLER: Leveller = { levellerType: 'hydraulic_swing_lip', lengthMm: 2500, widthMm: 2000, capacityKg: 6000 };

/** Fields every element of a type starts with. */
function typeDefaults(type: ElementType, input: ElementInput): Record<string, unknown> {
  switch (type) {
    case 'building': return { name: 'Building', heightMm: 10000, wallThicknessMm: 250, outline: [] };
    case 'wall': return { heightMm: 6000, thicknessMm: 200, wallType: 'partition' };
    case 'column': return { widthMm: 400, depthMm: 400, heightMm: 10000 };
    case 'column_grid': return { rotationDeg: 0, countX: 4, countY: 3, spacingXMm: 12000, spacingYMm: 18000, widthMm: 400, depthMm: 400, heightMm: 10000 };
    case 'door': {
      const doorType = (input.doorType as string) ?? 'dock';
      if (doorType === 'personnel') return { doorType, widthMm: 1000, heightMm: 2100, sillHeightMm: 0, leveller: null };
      if (doorType === 'roller_shutter') return { doorType, widthMm: 4000, heightMm: 4500, sillHeightMm: 0, leveller: null };
      if (doorType === 'high_speed') return { doorType, widthMm: 3000, heightMm: 3500, sillHeightMm: 0, leveller: null };
      if (doorType === 'strip_curtain') return { doorType, widthMm: 2500, heightMm: 3000, sillHeightMm: 0, leveller: null };
      if (doorType === 'cold_room') return { doorType, widthMm: 1000, heightMm: 2100, sillHeightMm: 0, leveller: null };
      // Only a dock door has a leveller, a shelter and a direction to start with.
      return { doorType: 'dock', widthMm: 3000, heightMm: 3000, sillHeightMm: 1200, leveller: { ...DEFAULT_LEVELLER }, shelter: true, direction: 'both' };
    }
    case 'zone': return { name: 'Zone', zoneType: 'ambient', polygon: [] };
    case 'racking_run': {
      const rackingType = ((input.rackingType as RackingType) ?? 'selective_pallet');
      const p = rackingPreset(rackingType);
      return {
        rackingType,
        rotationDeg: 0,
        bays: 10,
        bayWidthMm: p.bayWidthMm,
        depthMm: p.depthMm,
        uprightHeightMm: p.uprightHeightMm,
        levels: p.levelHeightsMm.map((heightMm) => ({ heightMm })),
        configuration: 'single',
        positionsPerLevel: p.positionsPerLevel,
        palletsDeep: p.palletsDeep,
        loadWeightKg: p.maxWeightKg,
      };
    }
    case 'aisle': return { widthMm: 3200 };
    case 'gate': return { rotationDeg: 0, widthMm: 8000, direction: 'both', gatehouse: false };
    case 'parking': {
      const vehicle = (input.vehicle as string) ?? 'car';
      const size = vehicle === 'hgv' ? [3500, 18000] : vehicle === 'van' ? [3000, 6500] : [2400, 4800];
      return { rotationDeg: 0, count: 10, vehicle, bayWidthMm: size[0], bayDepthMm: size[1] };
    }
    case 'trailer_bays': return { rotationDeg: 0, count: 6, bayWidthMm: 3500, bayDepthMm: 18000 };
    case 'marshalling_lanes': return { rotationDeg: 0, count: 6, laneWidthMm: 1400, laneLengthMm: 13600 };
    case 'road': return { widthMm: 7300, points: [], oneWay: false };
    case 'mapping_study': return { name: 'Mapping study', gridSpacingMm: 10000, loggers: [] };
    case 'mezzanine': return {
      rotationDeg: 0, widthMm: 10000, depthMm: 6000, deckHeightMm: 3000, deckThicknessMm: 150, loadKgPerM2: 500, columnSpacingMm: 4000,
      stairs: [{ side: 'front', offsetMm: 500, widthMm: 1000 }],
    };
    case 'conveyor': {
      const conveyorType = (input.conveyorType as string) ?? 'roller';
      return conveyorType === 'spiral'
        ? { conveyorType, points: [], widthMm: 600, heightMm: 800, endHeightMm: 4000, diameterMm: 2000 }
        : { conveyorType, points: [], widthMm: 600, heightMm: 800 };
    }
    case 'equipment': return { equipmentType: 'other', rotationDeg: 0, widthMm: 1000, depthMm: 1000, heightMm: 1000 };
    case 'area': return { areaType: 'other', polygon: [] };
    case 'underlay': return { name: 'Picture', rotationDeg: 0, mmPerPx: 50, opacity: 0.5 };
    case 'kerb': return { points: [], widthMm: 150, heightMm: 125 };
    case 'swept_path': return { points: [] };
    case 'cad_underlay': return { name: 'Drawing', rotationDeg: 0, mmPerUnit: 1, opacity: 0.7, layers: [], paths: [] };
    case 'dimension': return { dimensionType: 'aligned', points: [], offsetMm: 1000 };
  }
}

/** The next free door number, D01, D02 and so on. */
export function nextDoorNumber(layout: Layout): string {
  const used = new Set(ofType(layout, 'door').map((d) => d.doorNumber));
  for (let i = 1; ; i++) {
    const n = `D${String(i).padStart(2, '0')}`;
    if (!used.has(n)) return n;
  }
}

/** The next free aisle code, 01, 02 and so on. */
export function nextAisleCode(layout: Layout): string {
  const used = new Set(ofType(layout, 'aisle').map((a) => a.code));
  for (let i = 1; ; i++) {
    const c = String(i).padStart(2, '0');
    if (!used.has(c)) return c;
  }
}

function nextName(layout: Layout, type: ElementType, base: string): string {
  const n = layout.elements.filter((e) => e.type === type).length + 1;
  return `${base} ${n}`;
}

const BASE_NAMES: Partial<Record<ElementType, string>> = {
  building: 'Building', wall: 'Wall', column: 'Column', column_grid: 'Columns', racking_run: 'Run', gate: 'Gate',
  parking: 'Parking', trailer_bays: 'Trailer bays', marshalling_lanes: 'Marshalling', road: 'Road',
  mezzanine: 'Mezzanine', conveyor: 'Conveyor', equipment: 'Equipment', area: 'Area', kerb: 'Kerb', swept_path: 'Swept path', dimension: 'Dimension',
};

/**
 * Build a complete element from what the caller gave: type defaults, then the library component's
 * defaults, then the caller's own fields. Doesn't add it to the layout.
 */
export function buildElement(layout: Layout, input: ElementInput, library: ComponentLibrary = []): Element {
  const comp = findComponent(library, input.componentId as string | undefined);
  const fromComp: Record<string, unknown> = comp && comp.elementType === input.type ? { ...comp.defaults } : {};
  // A component on a racking run can name a pallet component; resolve it to the pallet's size.
  if (typeof fromComp.palletComponentId === 'string') {
    const pc = findComponent(library, fromComp.palletComponentId);
    if (pc) fromComp.pallet = palletFrom(pc);
    delete fromComp.palletComponentId;
  }
  // A truck can be named on an aisle by its component, from the library or the caller.
  const truckId = (input.truckComponentId ?? fromComp.truckComponentId) as string | undefined;
  if (typeof truckId === 'string') {
    const tc = findComponent(library, truckId);
    if (tc) fromComp.truck = truckFrom(tc);
    delete fromComp.truckComponentId;
  }
  // A swept path takes its vehicle from a vehicle component, by default the EU articulated lorry.
  if (input.type === 'swept_path' && !input.vehicle) {
    const vc = findComponent(library, (input.vehicleComponentId as string | undefined) ?? 'vehicle.artic-16.5m.eu');
    if (vc) fromComp.vehicle = vehicleFrom(vc);
  }
  // A door can name its shelter and restraint by component, from the library or the caller.
  // So can a racking run its pick-to-light modules.
  for (const [key, field, from] of [['shelterComponentId', 'dockShelter', shelterFrom], ['restraintComponentId', 'restraint', restraintFrom], ['pickToLightComponentId', 'pickToLight', pickLightFrom]] as const) {
    const cid = (input[key] ?? fromComp[key]) as string | undefined;
    if (typeof cid === 'string') {
      const c = findComponent(library, cid);
      if (c) fromComp[field] = from(c);
      if (c && field === 'dockShelter') fromComp.shelter = true;
    }
    delete fromComp[key];
  }
  if (typeof fromComp.levellerComponentId === 'string') {
    const lc = findComponent(library, fromComp.levellerComponentId);
    if (lc) fromComp.leveller = levellerFrom(lc);
    delete fromComp.levellerComponentId;
  }
  const typed = { ...input, ...fromComp, ...stripUndefined(input) } as ElementInput;
  const { truckComponentId: _t, vehicleComponentId: _v, shelterComponentId: _s, restraintComponentId: _r, pickToLightComponentId: _p, ...given } = stripUndefined(input);
  const el = {
    ...typeDefaults(input.type, typed),
    ...fromComp,
    ...given,
    id: input.id ?? newId(ID_PREFIX[input.type]),
  } as Record<string, unknown>;
  if (!el.name && BASE_NAMES[input.type]) el.name = nextName(layout, input.type, BASE_NAMES[input.type]!);
  if (input.type === 'door' && el.doorType === 'dock' && !el.doorNumber) el.doorNumber = nextDoorNumber(layout);
  if (input.type === 'aisle' && !el.code) el.code = nextAisleCode(layout);
  if (input.type === 'racking_run' && Array.isArray(el.levels)) {
    el.levels = (el.levels as unknown[]).map((l) => (typeof l === 'number' ? { heightMm: l } : l));
  }
  if (input.type === 'door') {
    const at = doorEdge(layout, el as unknown as Door);
    const edge = at?.edge;
    if (edge) el.offsetMm = clampDoorOffset(edge.length, el.widthMm as number, (el.offsetMm as number) ?? edge.length / 2);
  }
  return el as unknown as Element;
}

const stripUndefined = (o: Record<string, unknown>) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined));

/** Add an element and return it. */
export function addElement(layout: Layout, input: ElementInput, library: ComponentLibrary = []): Element {
  if (input.id && layout.elements.some((e) => e.id === input.id)) throw new Error(`An element with id ${input.id} already exists`);
  const el = buildElement(layout, input, library);
  layout.elements.push(el);
  touch(layout);
  return el;
}

/** Change fields on an element. Its id and type can't change. */
export function updateElement(layout: Layout, id: string, patch: Record<string, unknown>): Element {
  const el = layout.elements.find((e) => e.id === id);
  if (!el) throw new Error(`No element with id ${id}`);
  const { id: _i, type: _t, ...rest } = patch;
  for (const [k, v] of Object.entries(rest)) {
    if (v === undefined || v === null && k !== 'leveller') delete (el as unknown as Record<string, unknown>)[k];
    else (el as unknown as Record<string, unknown>)[k] = v;
  }
  touch(layout);
  return el;
}

/**
 * Remove an element. Doors go with their building, and links to the removed elements (a run's
 * aisle, a door's zone) are cleared. Returns the ids removed.
 */
export function removeElement(layout: Layout, id: string): string[] {
  const el = layout.elements.find((e) => e.id === id);
  if (!el) throw new Error(`No element with id ${id}`);
  const gone = new Set([id]);
  if (el.type === 'building') for (const d of ofType(layout, 'door')) if (d.buildingId === id) gone.add(d.id);
  if (el.type === 'wall') for (const d of ofType(layout, 'door')) if (d.wallId === id) gone.add(d.id);
  // Dimensions made for what's going go with it.
  for (const d of ofType(layout, 'dimension')) if (d.forId && gone.has(d.forId)) gone.add(d.id);
  layout.elements = layout.elements.filter((e) => !gone.has(e.id));
  for (const e of layout.elements) {
    const r = e as unknown as Record<string, unknown>;
    for (const k of ['aisleId', 'backAisleId', 'zoneId', 'opensOntoZoneId', 'doorId', 'mezzanineId']) {
      if (typeof r[k] === 'string' && gone.has(r[k] as string)) delete r[k];
    }
  }
  touch(layout);
  return [...gone];
}

/** Copy an element with a new id, moved by an offset. Doors aren't duplicated this way. */
export function duplicateElement(layout: Layout, id: string): Element {
  const el = layout.elements.find((e) => e.id === id);
  if (!el) throw new Error(`No element with id ${id}`);
  const copy = JSON.parse(JSON.stringify(el)) as Element;
  copy.id = newId(ID_PREFIX[el.type]);
  if (copy.name) copy.name = `${copy.name} copy`;
  if (copy.type === 'door') copy.doorNumber = copy.doorType === 'dock' ? nextDoorNumber(layout) : undefined;
  if (copy.type === 'aisle') copy.code = nextAisleCode(layout);
  layout.elements.push(copy);
  touch(layout);
  return copy;
}

/** Fields that refer to another element by id. */
const REFERENCES = ['forId', 'mezzanineId', 'aisleId', 'backAisleId', 'zoneId', 'opensOntoZoneId', 'doorId', 'wallId', 'buildingId'] as const;

/**
 * Duplicate several elements together. Where one refers to another in the set (a dimension to the
 * run it measures, racking to its deck, a run to its aisle), the copy refers to the other copy,
 * not the original. A copied automatic dimension whose element wasn't copied becomes an ordinary one.
 */
export function duplicateElements(layout: Layout, ids: string[]): Element[] {
  const copies = ids.map((id) => duplicateElement(layout, id));
  const map = new Map(ids.map((id, i) => [id, copies[i].id]));
  for (const c of copies) {
    const r = c as unknown as Record<string, unknown>;
    for (const k of REFERENCES) {
      const to = typeof r[k] === 'string' ? map.get(r[k] as string) : undefined;
      if (to) r[k] = to;
      else if (k === 'forId' && r[k] !== undefined) delete r[k];
    }
  }
  return copies;
}

export function touch(layout: Layout) {
  layout.meta = { ...layout.meta, updatedAt: new Date().toISOString() };
}

/**
 * Replace an element's automatic dimensions with a fresh set (see autoDimensions) and return them. Dimensions drawn by
 * hand are left alone.
 */
export function addAutoDimensions(layout: Layout, id: string): Element[] {
  const fresh = autoDimensions(layout, id);
  if (!fresh.length) return [];
  layout.elements = layout.elements.filter((e) => !(e.type === 'dimension' && e.forId === id));
  return fresh.map((d) => addElement(layout, d));
}

/**
 * Bring automatic dimensions up to date with what they measure, after it's been resized, reshaped or
 * turned: each takes its element's fresh points, keeping the offset and text the person gave it. One
 * that no longer applies (a run's bay chain once it's past AUTO_MAX_BAYS, a face's door centres once
 * it has one door) goes. Dimensions drawn by hand, and automatic ones whose points were dragged by
 * hand (they lose forId), are left alone. Returns whether anything changed.
 */
export function followDimensions(layout: Layout, ids?: Iterable<string>): boolean {
  const dims = ofType(layout, 'dimension').filter((d) => d.forId);
  if (!dims.length) return false;
  const want = ids ? new Set(ids) : null;
  const byElement = new Map<string, Dimension[]>();
  for (const d of dims) if (!want || want.has(d.forId!)) byElement.set(d.forId!, [...(byElement.get(d.forId!) ?? []), d]);
  let changed = false;
  const gone = new Set<string>();
  for (const [id, mine] of byElement) {
    if (!layout.elements.some((e) => e.id === id)) continue;
    const fresh = new Map(autoDimensions(layout, id).map((f) => [f.measures as string, f as unknown as Dimension]));
    for (const d of mine) {
      const key = dimensionMeasures(d);
      if (!key) continue;
      const f = fresh.get(key);
      if (!f) {
        gone.add(d.id);
        continue;
      }
      const same = d.points.length === f.points.length && d.points.every((p, i) => Math.abs(p[0] - f.points[i][0]) < 0.05 && Math.abs(p[1] - f.points[i][1]) < 0.05)
        && d.dimensionType === f.dimensionType && d.axis === f.axis && d.name === f.name && d.measures === key;
      if (same) continue;
      d.points = f.points;
      d.dimensionType = f.dimensionType;
      if (f.axis) d.axis = f.axis;
      else delete d.axis;
      d.name = f.name;
      d.measures = key;
      changed = true;
    }
  }
  if (gone.size) {
    layout.elements = layout.elements.filter((e) => !gone.has(e.id));
    changed = true;
  }
  if (changed) touch(layout);
  return changed;
}

/** Racking runs, for code that wants them typed. */
export const rackingRuns = (layout: Layout): RackingRun[] => ofType(layout, 'racking_run');
