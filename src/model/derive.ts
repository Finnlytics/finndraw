import { addressFormatter } from './address';
import { BASE_BIN_RULES, rackingPreset, zoneSettings } from './defaults';
import { doorPlace, findElement, ofType, runBase, sorterDestinations, zoneAt, zoneLocator } from './geometry';
import { type Face, faceProbe, rackCells, throughLanes } from './racking';
import type {
  BinRules, BinType, DockShelter, Door, Layout, Leveller, PickToLight, Point, RackingRun, TemperatureRange, TemperatureZone, VehicleRestraint, WmsZoneType, Zone,
} from './types';
import { add, area, centroid, deg, pointInPolygon, scale, tidy, tidyPoint } from './vec2';
import { outlines } from './geometry';

/**
 * What FinnWMS imports from a layout: zones, aisles, bins (from racking, dock doors and
 * marshalling lanes), docks and yard slots, all with the ids and fields FinnWMS needs to create or
 * update its records. Field names follow FinnWMS's (warehouse_zone, warehouse_aisle,
 * warehouse_bin), in camelCase.
 *
 * This is a versioned contract with FinnWMS, described by schema/wms-export.v1.schema.json. Within
 * version 1 only add fields (to these types and the schema together); never remove, rename or
 * retype one.
 */
export interface WmsExport {
  format: 'finndraw.wms-export';
  version: 1;
  layoutId: string;
  layoutVersion: 1;
  facility: { name: string; code?: string };
  zones: WmsZone[];
  aisles: WmsAisle[];
  bins: WmsBin[];
  docks: WmsDock[];
  yardSlots: YardSlot[];
  warnings: string[];
}

export interface WmsZone {
  id: string;
  code?: string;
  name: string;
  zoneType: WmsZoneType;
  finnDrawZoneType: string;
  temperatureZone: TemperatureZone | null;
  temperatureRangeC: TemperatureRange | null;
  pickable: boolean;
  allocatable: boolean;
  quarantine: boolean;
  restrictedAccess: boolean;
  hazmatCertified: boolean;
  maxWeightKg: number | null;
  maxVolumeCbm: number | null;
  sortOrder: number;
  polygon: Point[];
  areaM2: number;
}

export interface WmsAisle {
  id: string;
  code: string;
  name: string;
  zoneId: string | null;
  sortOrder: number;
  start: Point;
  end: Point;
  widthMm: number;
}

export interface WmsBin {
  /** Stable while the run keeps its id and the bin keeps its bay, level and position. */
  id: string;
  label: string;
  binType: BinType;
  zoneId: string | null;
  aisleId: string | null;
  /** Lower is easier to reach; 1 is the floor level. */
  level: number | null;
  walkSequence: number;
  maxPalletPositions: number | null;
  maxWeightKg: number | null;
  maxVolumeCbm: number | null;
  /** Null inherits the zone's. */
  temperatureZone: TemperatureZone | null;
  hazmatCertified: boolean;
  singleOwner: boolean;
  singleLot: boolean;
  singleExpiry: boolean;
  /** Centre of the bin's floor or load surface: plan x, y and height z, in mm. */
  position: [number, number, number];
  /** Width, depth and clear height in mm. */
  size: [number, number, number];
  rotationDeg: number;
  source: { elementId: string; elementType: string; face?: Face; bay?: number; level?: number; position?: number };
  /** A pick-to-light or put-to-light module at the bin. Added within wms-export v1, so a reader may not know it. */
  light?: PickToLight['lightType'];
  /** The sorter chute or spur a staging bin stands for. Added within wms-export v1, so a reader may not know it. */
  sortDestination?: { sorterId: string; number: number; side: 'left' | 'right'; sorterType?: string };
}

export interface WmsDock {
  id: string;
  doorNumber: string;
  binId: string;
  doorType: Door['doorType'];
  direction: 'inbound' | 'outbound' | 'both';
  zoneId: string | null;
  leveller: Leveller | null;
  shelter: boolean;
  widthMm: number;
  heightMm: number;
  position: Point;
  /** The shelter or seal, when the door says what it is. Added within wms-export v1, so a reader may not know it. */
  dockShelter?: DockShelter;
  /** What holds the vehicle at the door, when it has something. Added within wms-export v1. */
  restraint?: VehicleRestraint;
  /** The dock floor's height above the yard, when the door gives one. Added within wms-export v1 (round 13). */
  sillHeightMm?: number;
}

export interface YardSlot {
  id: string;
  code: string;
  kind: 'parking_car' | 'parking_van' | 'parking_hgv' | 'trailer_bay';
  elementId: string;
  position: Point;
  rotationDeg: number;
  size: [number, number];
}

/** Floor area per pallet on a floor bin, allowing for access round it. A planning figure. */
export const FLOOR_M2_PER_PALLET = 2;

/** Cubic metres to three places, never rounded down to nothing: FinnWMS refuses a volume limit of 0. */
const cbm = (w: number, d: number, h: number) => (w * d * h > 0 ? Math.max(0.001, Math.round((w * d * h) / 1e6) / 1000) : 0);
const natural = new Intl.Collator('en', { numeric: true });

/** Merge bin rules, later ones winning field by field. */
export function mergeRules(...layers: (BinRules | undefined)[]): BinRules {
  const out: BinRules = {};
  for (const l of layers) {
    if (!l) continue;
    for (const [k, v] of Object.entries(l)) if (v !== undefined) (out as Record<string, unknown>)[k] = v;
  }
  return out;
}

/** The aisle a row of racking opens onto: the linked one, else one drawn in front of it. */
function rowAisle(layout: Layout, run: RackingRun, face: Face) {
  const linked = findElement(layout, face === 'back' ? run.backAisleId : run.aisleId, 'aisle');
  if (linked) return linked;
  const probe = faceProbe(run, face);
  return ofType(layout, 'aisle').find((a) => outlines(layout, a).some((poly) => pointInPolygon(probe, poly)));
}

function rowAisleCode(layout: Layout, run: RackingRun, face: Face, fallback: string) {
  const linked = findElement(layout, face === 'back' ? run.backAisleId : run.aisleId, 'aisle');
  if (linked) return { code: linked.code, aisleId: linked.id };
  const own = face === 'back' ? run.backAisleCode ?? run.aisleCode : run.aisleCode;
  if (own) return { code: own, aisleId: null };
  const found = rowAisle(layout, run, face);
  if (found) return { code: found.code, aisleId: found.id };
  return { code: fallback, aisleId: null };
}

/** Bins from one racking run, with addresses, rules and zones resolved. */
export function runBins(layout: Layout, run: RackingRun, runIndex: number, warnings: string[], findZone = zoneLocator(layout)): WmsBin[] {
  const preset = rackingPreset(run.rackingType);
  const runZone = findElement(layout, run.zoneId, 'zone');
  const aisles = {
    front: rowAisleCode(layout, run, 'front', `R${runIndex + 1}`),
    back: rowAisleCode(layout, run, 'back', `R${runIndex + 1}B`),
  };
  if (!run.aisleId && !run.aisleCode && !aisles.front.aisleId) {
    warnings.push(run.rackingType === 'mobile'
      ? `${run.name ?? run.id}: mobile racking's aisle moves, so give the run an aisle code; its bins use the code ${aisles.front.code}`
      : `${run.name ?? run.id}: no aisle in front of it, so its bins use the code ${aisles.front.code}`);
  }
  // Drive-through lanes are loaded from behind and picked from the front; the bins take the front aisle's code.
  if (throughLanes(run) && run.configuration === 'single' && !rowAisle(layout, run, 'back')) {
    warnings.push(`${run.name ?? run.id}: drive-through lanes are loaded from behind, but there's no aisle behind it`);
  }
  const deep = Math.max(1, run.palletsDeep ?? preset.palletsDeep);
  const base = runBase(layout, run);
  const lit = run.pickToLight && new Set(run.pickToLight.levels ?? run.levels.map((_, i) => i + 1));
  const out: WmsBin[] = [];
  const address = addressFormatter(layout.addressing.pattern);
  // Cells in the same zone, on the same level, with the same overrides and size get the same rules.
  const ruleCache = new Map<string, BinRules>();
  const settings = new Map<Zone, ReturnType<typeof zoneSettings>>();
  const allOverrides = run.binOverrides ?? [];
  for (const c of rackCells(run)) {
    const zone = runZone ?? findZone(c.center);
    let zs = zone && settings.get(zone);
    if (zone && !zs) settings.set(zone, (zs = zoneSettings(zone)));
    const overrides = allOverrides.filter((o) =>
      (!o.face || o.face === c.face)
      && (!o.bays || (c.bay >= o.bays[0] && c.bay <= o.bays[1]))
      && (!o.levels || o.levels.includes(c.level)));
    const key = `${zone?.id ?? ''}|${c.level}|${overrides.map((o) => allOverrides.indexOf(o)).join(',')}|${c.size.join(',')}`;
    let rules = ruleCache.get(key);
    if (!rules) ruleCache.set(key, (rules = mergeRules(
      BASE_BIN_RULES,
      {
        binType: preset.binType,
        maxPalletPositions: preset.binType === 'pallet' ? deep : undefined,
        maxWeightKg: (run.loadWeightKg ?? preset.maxWeightKg) * deep,
        maxVolumeCbm: cbm(c.size[0], c.size[1], c.size[2]) || undefined,
        hazmatCertified: zs?.hazmatCertified,
      },
      zone?.binRules,
      run.binRules,
      run.levels[c.level - 1]?.binRules,
      ...overrides.map((o) => o.rules),
    )));
    const aisle = aisles[c.face];
    const label = address({
      aisle: aisle.code, bay: c.bayNumber, level: c.level, position: c.position, run: run.name ?? String(runIndex + 1),
    });
    out.push({
      id: `${run.id}/${c.face === 'front' ? 'F' : 'B'}${c.bay}-${c.level}-${c.position}`,
      label,
      binType: rules.binType ?? 'pallet',
      zoneId: zone?.id ?? null,
      aisleId: aisle.aisleId,
      level: c.level,
      walkSequence: 0,
      maxPalletPositions: rules.maxPalletPositions ?? null,
      maxWeightKg: rules.maxWeightKg ?? null,
      maxVolumeCbm: rules.maxVolumeCbm ?? null,
      temperatureZone: rules.temperatureZone ?? null,
      hazmatCertified: !!rules.hazmatCertified,
      singleOwner: !!rules.singleOwner,
      singleLot: !!rules.singleLot,
      singleExpiry: !!rules.singleExpiry,
      position: [tidy(c.center[0]), tidy(c.center[1]), tidy(base + c.z)],
      size: [tidy(c.size[0]), tidy(c.size[1]), tidy(c.size[2])],
      rotationDeg: run.rotationDeg,
      source: { elementId: run.id, elementType: run.type, face: c.face, bay: c.bay, level: c.level, position: c.position },
      ...(lit?.has(c.level) && { light: run.pickToLight!.lightType }),
    });
  }
  return out;
}

/** Every bin the layout gives FinnWMS, in walk order with walk sequences set. */
export function deriveBins(layout: Layout, warnings: string[] = []): WmsBin[] {
  const bins: WmsBin[] = [];
  const findZone = zoneLocator(layout);
  ofType(layout, 'racking_run').forEach((run, i) => { for (const b of runBins(layout, run, i, warnings, findZone)) bins.push(b); });

  // Dock doors are bins in FinnWMS: receiving and loading happen "at" them.
  let dockN = 0;
  for (const door of ofType(layout, 'door')) {
    if (door.doorType !== 'dock') continue;
    dockN++;
    const place = doorPlace(layout, door);
    if (!place) continue;
    const inside = add(place.center, scale(place.edge.inward, 1500));
    const zone = findElement(layout, door.opensOntoZoneId, 'zone') ?? zoneAt(layout, inside);
    bins.push({
      id: `${door.id}/dock`,
      label: door.doorNumber ?? `DOCK-${String(dockN).padStart(2, '0')}`,
      binType: 'dock_door',
      zoneId: zone?.id ?? null,
      aisleId: null,
      level: null,
      walkSequence: 0,
      maxPalletPositions: null,
      maxWeightKg: null,
      maxVolumeCbm: null,
      temperatureZone: null,
      hazmatCertified: false,
      singleOwner: false,
      singleLot: false,
      singleExpiry: false,
      position: [tidy(place.center[0]), tidy(place.center[1]), door.sillHeightMm ?? 0],
      size: [door.widthMm, door.leveller?.lengthMm ?? 0, door.heightMm],
      rotationDeg: tidy(deg(Math.atan2(place.edge.dir[1], place.edge.dir[0]))),
      source: { elementId: door.id, elementType: 'door' },
    });
  }

  // Marshalling lanes are staging bins, one per lane.
  for (const m of ofType(layout, 'marshalling_lanes')) {
    const code = m.code ?? m.name ?? 'ML';
    for (let i = 0; i < m.count; i++) {
      const local: Point = [(i + 0.5) * m.laneWidthMm, m.laneLengthMm / 2];
      const r = (m.rotationDeg * Math.PI) / 180;
      const center: Point = add(m.position, [local[0] * Math.cos(r) - local[1] * Math.sin(r), local[0] * Math.sin(r) + local[1] * Math.cos(r)]);
      const zone = zoneAt(layout, center);
      bins.push({
        id: `${m.id}/${i + 1}`,
        label: `${code}-${String(i + 1).padStart(2, '0')}`,
        binType: 'staging',
        zoneId: zone?.id ?? null,
        aisleId: null,
        level: 1,
        walkSequence: 0,
        maxPalletPositions: Math.max(1, Math.floor(m.laneLengthMm / 1300)),
        maxWeightKg: null,
        maxVolumeCbm: null,
        temperatureZone: null,
        hazmatCertified: false,
        singleOwner: false,
        singleLot: false,
        singleExpiry: false,
        position: [tidy(center[0]), tidy(center[1]), 0],
        size: [m.laneWidthMm, m.laneLengthMm, 0],
        rotationDeg: m.rotationDeg,
        source: { elementId: m.id, elementType: m.type, position: i + 1 },
      });
    }
  }

  // Packing benches are pack station bins, one per bench.
  let bench = 0;
  for (const eq of ofType(layout, 'equipment')) {
    if (eq.equipmentType !== 'packing_bench') continue;
    bench++;
    const zone = zoneAt(layout, eq.position);
    bins.push({
      id: `${eq.id}/bench`,
      label: eq.code ?? `PACK-${String(bench).padStart(2, '0')}`,
      binType: 'pack_station',
      zoneId: zone?.id ?? null,
      aisleId: null,
      level: 1,
      walkSequence: 0,
      maxPalletPositions: null,
      maxWeightKg: null,
      maxVolumeCbm: null,
      temperatureZone: null,
      hazmatCertified: false,
      singleOwner: false,
      singleLot: false,
      singleExpiry: false,
      position: [tidy(eq.position[0]), tidy(eq.position[1]), eq.heightMm],
      size: [eq.widthMm, eq.depthMm, 0],
      rotationDeg: eq.rotationDeg,
      source: { elementId: eq.id, elementType: eq.type },
    });
  }

  // Each chute or spur of a sorter is a staging bin, so FinnWMS can direct goods to it.
  let sorterN = 0;
  for (const c of ofType(layout, 'conveyor')) {
    if (!c.sorter) continue;
    sorterN++;
    const code = c.sorter.code ?? (sorterN === 1 ? 'SRT' : `SRT${sorterN}`);
    const reach = c.sorter.chuteLengthMm;
    for (const d of sorterDestinations(c)) {
      const centre = add(d.base, scale(d.out, reach / 2));
      const zone = zoneAt(layout, centre) ?? zoneAt(layout, d.base);
      bins.push({
        id: `${c.id}/sort/${d.index}`,
        label: `${code}-${String(d.index).padStart(2, '0')}`,
        binType: 'staging',
        zoneId: zone?.id ?? null,
        aisleId: null,
        level: 1,
        walkSequence: 0,
        maxPalletPositions: null,
        maxWeightKg: null,
        maxVolumeCbm: null,
        temperatureZone: null,
        hazmatCertified: false,
        singleOwner: false,
        singleLot: false,
        singleExpiry: false,
        position: [tidy(centre[0]), tidy(centre[1]), 0],
        size: [c.sorter.chuteWidthMm, reach, 0],
        rotationDeg: tidy(deg(Math.atan2(d.along[1], d.along[0]))),
        source: { elementId: c.id, elementType: c.type, position: d.index },
        sortDestination: { sorterId: c.id, number: d.index, side: d.side, sorterType: c.sorter.sorterType },
      });
    }
  }

  // A zone with nothing in it to hold stock (a quarantine cage, a floor area) gets one floor bin,
  // so FinnWMS has somewhere to put stock there. Its pallet positions are a floor estimate.
  const filled = new Set(bins.map((b) => b.zoneId));
  for (const z of ofType(layout, 'zone')) {
    if (filled.has(z.id)) continue;
    const s = zoneSettings(z);
    const c = centroid(z.polygon);
    const m2 = area(z.polygon) / 1e6;
    const staging = ['staging', 'shipping_dock', 'cross_dock', 'receiving'].includes(s.wmsZoneType);
    const rules = mergeRules(BASE_BIN_RULES, z.binRules);
    bins.push({
      id: `${z.id}/floor`,
      label: `${z.code ?? z.name.toUpperCase().replace(/[^A-Z0-9]+/g, '')}-FLOOR`,
      binType: staging ? 'staging' : 'floor',
      zoneId: z.id,
      aisleId: null,
      level: 1,
      walkSequence: 0,
      maxPalletPositions: rules.maxPalletPositions ?? Math.max(1, Math.floor(m2 / FLOOR_M2_PER_PALLET)),
      maxWeightKg: rules.maxWeightKg ?? null,
      maxVolumeCbm: rules.maxVolumeCbm ?? null,
      temperatureZone: rules.temperatureZone ?? null,
      hazmatCertified: !!(rules.hazmatCertified ?? s.hazmatCertified),
      singleOwner: !!rules.singleOwner,
      singleLot: !!rules.singleLot,
      singleExpiry: !!rules.singleExpiry,
      position: [tidy(c[0]), tidy(c[1]), 0],
      size: [0, 0, 0],
      rotationDeg: 0,
      source: { elementId: z.id, elementType: 'zone' },
    });
  }

  // Walk order: by aisle, then bay along it, then level, then position. Docks and lanes after.
  // The aisle codes are ranked once, so the sort compares numbers rather than strings.
  const aisleOf = (b: WmsBin) => {
    const i = b.label.indexOf('-');
    return i < 0 ? b.label : b.label.slice(0, i);
  };
  const aisleCodes = bins.map(aisleOf);
  const codes = [...new Set(aisleCodes)].sort(natural.compare);
  // Codes the collator holds equal (A1 and A01) share a rank, as they compared equal before.
  const rank = new Map<string, number>();
  codes.forEach((c, i) => rank.set(c, i && natural.compare(codes[i - 1], c) === 0 ? rank.get(codes[i - 1])! : i));
  const keyed = bins.map((b, i) => ({ b, racking: b.source.elementType === 'racking_run' ? 0 : 1, aisle: rank.get(aisleCodes[i])! }));
  keyed.sort((x, y) => {
    const a = x.b, b = y.b;
    return x.racking - y.racking
      || x.aisle - y.aisle
      || (a.source.bay ?? 0) - (b.source.bay ?? 0)
      || (a.level ?? 0) - (b.level ?? 0)
      || (a.source.position ?? 0) - (b.source.position ?? 0)
      || natural.compare(a.label, b.label);
  });
  const order = keyed.map((k) => k.b);
  order.forEach((b, i) => { b.walkSequence = (i + 1) * 10; });
  return order;
}

/** Everything FinnWMS needs from the layout, plus warnings about what it couldn't work out. */
export function deriveWms(layout: Layout): WmsExport {
  const warnings: string[] = [];
  const zones: WmsZone[] = ofType(layout, 'zone').map((z, i) => {
    const s = zoneSettings(z);
    const area = Math.abs(z.polygon.reduce((acc, p, k) => {
      const q = z.polygon[(k + 1) % z.polygon.length];
      return acc + p[0] * q[1] - q[0] * p[1];
    }, 0) / 2);
    return {
      id: z.id,
      code: z.code,
      name: z.name,
      zoneType: s.wmsZoneType,
      finnDrawZoneType: z.zoneType,
      temperatureZone: s.temperatureZone ?? null,
      temperatureRangeC: s.temperatureRangeC ?? null,
      pickable: s.pickable,
      allocatable: s.allocatable,
      quarantine: s.quarantine,
      restrictedAccess: s.restrictedAccess,
      hazmatCertified: s.hazmatCertified,
      maxWeightKg: z.maxWeightKg ?? null,
      maxVolumeCbm: z.maxVolumeCbm ?? null,
      sortOrder: (i + 1) * 10,
      polygon: z.polygon.map(tidyPoint),
      areaM2: Math.round(area / 1e4) / 100,
    };
  });

  const aisles: WmsAisle[] = ofType(layout, 'aisle')
    .sort((a, b) => natural.compare(a.code, b.code))
    .map((a, i) => {
      const zone = findElement(layout, a.zoneId, 'zone') ?? zoneAt(layout, centroid([a.start, a.end]));
      if (!zone) warnings.push(`Aisle ${a.code} isn't in a zone; FinnWMS needs one`);
      return { id: a.id, code: a.code, name: a.name ?? `Aisle ${a.code}`, zoneId: zone?.id ?? null, sortOrder: (i + 1) * 10, start: a.start, end: a.end, widthMm: a.widthMm };
    });

  const bins = deriveBins(layout, warnings);
  const unzoned = bins.filter((b) => !b.zoneId).length;
  if (unzoned) warnings.push(`${unzoned} bins aren't in a zone; FinnWMS needs a zone for every bin`);

  const docks: WmsDock[] = [];
  for (const b of bins) {
    if (b.binType !== 'dock_door') continue;
    const door = findElement(layout, b.source.elementId, 'door');
    if (!door) continue;
    docks.push({
      id: door.id,
      doorNumber: b.label,
      binId: b.id,
      doorType: door.doorType,
      direction: door.direction ?? 'both',
      zoneId: b.zoneId,
      leveller: door.leveller ?? null,
      shelter: !!door.shelter || !!door.dockShelter,
      widthMm: door.widthMm,
      heightMm: door.heightMm,
      position: [b.position[0], b.position[1]],
      ...(door.dockShelter && { dockShelter: { ...door.dockShelter } }),
      ...(door.restraint && { restraint: { ...door.restraint } }),
      ...(door.sillHeightMm !== undefined && { sillHeightMm: door.sillHeightMm }),
    });
  }

  const yardSlots: YardSlot[] = [];
  for (const el of layout.elements) {
    if (el.type !== 'parking' && el.type !== 'trailer_bays') continue;
    const kind: YardSlot['kind'] = el.type === 'trailer_bays' ? 'trailer_bay' : `parking_${el.vehicle}`;
    const code = el.code ?? (el.type === 'trailer_bays' ? 'TB' : 'P');
    for (let i = 0; i < el.count; i++) {
      const r = (el.rotationDeg * Math.PI) / 180;
      const lx = (i + 0.5) * el.bayWidthMm, ly = el.bayDepthMm / 2;
      yardSlots.push({
        id: `${el.id}/${i + 1}`,
        code: `${code}-${String(i + 1).padStart(2, '0')}`,
        kind,
        elementId: el.id,
        position: tidyPoint(add(el.position, [lx * Math.cos(r) - ly * Math.sin(r), lx * Math.sin(r) + ly * Math.cos(r)])),
        rotationDeg: el.rotationDeg,
        size: [el.bayWidthMm, el.bayDepthMm],
      });
    }
  }

  // FinnWMS refuses a bin whose aisle is in another zone: say which aisles, so the zone or the aisle can be set.
  const aisleZone = new Map(aisles.map((a) => [a.id, a.zoneId]));
  const astray = new Map<string, number>();
  for (const b of bins) if (b.aisleId && b.zoneId && aisleZone.get(b.aisleId) !== b.zoneId) astray.set(b.aisleId, (astray.get(b.aisleId) ?? 0) + 1);
  for (const [id, n] of astray) {
    const a = aisles.find((x) => x.id === id);
    warnings.push(`${n} bins on aisle ${a?.code ?? id} are in another zone than the aisle; FinnWMS needs a bin's aisle in its own zone, so set the aisle's zone or the run's`);
  }

  const labels = new Map<string, number>();
  for (const b of bins) labels.set(b.label, (labels.get(b.label) ?? 0) + 1);
  const dupes = [...labels].filter(([, n]) => n > 1).map(([l]) => l);
  if (dupes.length) warnings.push(`${dupes.length} bin labels are used more than once (${dupes.slice(0, 5).join(', ')}${dupes.length > 5 ? ', ...' : ''}); FinnWMS needs them unique`);

  return {
    format: 'finndraw.wms-export',
    version: 1,
    layoutId: layout.id,
    layoutVersion: 1,
    facility: { name: layout.site.name, code: layout.site.facilityCode },
    zones,
    aisles,
    bins,
    docks,
    yardSlots,
    warnings,
  };
}
