/**
 * Lays out a site from a short brief: a warehouse, a cross dock or a store, sized from a footprint or the storage
 * positions wanted, with its dock doors on the faces asked for, temperature zones behind cold room panels, racking
 * of the type asked for with aisles wide enough for the truck, and a yard. It uses the library components and runs
 * the checks on what it made, so the result either passes them or says what it couldn't fit and what was flagged.
 *
 * The same brief always gives the same site: ids come from what each element is, the layout's id from the brief,
 * and nothing depends on the time or chance. The layout keeps the brief it came from in meta.generatedFrom.
 */
import { type ComponentLibrary, findComponent, truckFrom } from './components';
import { rackingPreset, ZONE_LABELS } from './defaults';
import { deriveBins } from './derive';
import { addElement, buildElement, createLayout, type ElementInput } from './ops';
import { hasDecks, palletFaceMm } from './racking';
import { doorPlace, ofType, STAIR_GOING_MM, STAIR_RISE_MM } from './geometry';
import { aisleNeeded, figureFor } from './standards';
import type { Layout, Point, RackingRun, RackingType, SiteRegion, TruckProfile } from './types';
import { checkLayout, type Issue } from './validate';
import { apronNeeded, designVehicle } from './yard';

export const SITE_KINDS = ['warehouse', 'cross_dock', 'store'] as const;
export type SiteKind = (typeof SITE_KINDS)[number];

/** The faces of the building, in the order of its outline's edges: edge 0 is the south face. */
export const BUILDING_FACES = ['south', 'east', 'north', 'west'] as const;
export type BuildingFace = (typeof BUILDING_FACES)[number];

export const BRIEF_RACKING = ['selective_pallet', 'very_narrow_aisle', 'push_back', 'drive_in', 'pallet_shuttle', 'shelving'] as const;
export type BriefRacking = (typeof BRIEF_RACKING)[number];

export const BRIEF_TRUCKS = ['reach', 'counterbalance', 'vna', 'pallet_truck', 'none'] as const;
export type BriefTruck = (typeof BRIEF_TRUCKS)[number];

export const YARD_SIZES = ['none', 'small', 'medium', 'large'] as const;
export type YardSize = (typeof YARD_SIZES)[number];

export const BRIEF_TEMPERATURES = ['ambient', 'chilled', 'frozen'] as const;
export type BriefTemperature = (typeof BRIEF_TEMPERATURES)[number];

/** What a site is to be, in a few numbers. Everything but the kind has a default for the kind. */
export interface SiteBrief {
  kind: SiteKind;
  name?: string;
  region?: SiteRegion;
  /** The building's floor area in m², outside the walls. Give this or palletPositions, or both. */
  footprintM2?: number;
  /**
   * Storage positions wanted: pallet positions for pallet racking, shelf locations for shelving. With no footprint,
   * the building is made big enough for them; with one, a shortfall is reported.
   */
  palletPositions?: number;
  /** Floor to the underside of the roof at the eaves, in mm. The sprinkler deflectors are taken 300 mm below it. */
  clearHeightMm?: number;
  /** Dock doors, shared across dockFaces. 0 gives a level access roller shutter for deliveries instead. */
  dockDoors?: number;
  /** The faces the dock doors are on, the first holding goods in. */
  dockFaces?: BuildingFace[];
  /** Each temperature zone's share of the storage floor, from 0 to 1. Shares are scaled to add up to 1. */
  temperatureZones?: { zone: BriefTemperature; share: number }[];
  racking?: BriefRacking;
  /** The truck working the aisles, which sets the aisle width and the top level. */
  truck?: BriefTruck;
  yard?: YardSize;
  sprinklers?: boolean;
  /**
   * The building's exact size outside the walls, in mm: widthMm along the south face (x) and depthMm north to south
   * (y). Give both. They take the place of footprintM2, which is left out when they're given.
   */
  widthMm?: number;
  depthMm?: number;
  /** A column grid standing in the flues of back-to-back racking, clear of the aisles. Default on, off for a store. */
  columns?: boolean;
  /** Offices and a welfare area (canteen, lockers, toilets) at the end of the goods in face. Default on. */
  offices?: boolean;
  /** People working in the offices: sizes the offices at OFFICE_M2_PER_PERSON each. Default a size for the building. */
  officeStaff?: number;
  /** People on site on the busiest shift: sizes the welfare area at WELFARE_M2_PER_PERSON each. Default a size for the building. */
  shiftStaff?: number;
  /** A pick mezzanine of about this many m², with shelving on its deck and packing benches under it. */
  mezzanineM2?: number;
  /** A sliding shoe sorter along the dispatch floor with this many spurs on the door side. */
  sortDestinations?: number;
}

/** Brief fields that stay optional once the defaults are filled in. */
type OptionalBriefField = 'footprintM2' | 'palletPositions' | 'widthMm' | 'depthMm' | 'mezzanineM2' | 'sortDestinations' | 'officeStaff' | 'shiftStaff';

/** A brief with every default filled in. */
export type FullBrief = Required<Omit<SiteBrief, OptionalBriefField>> & Pick<SiteBrief, OptionalBriefField>;

export interface GeneratedSite {
  layout: Layout;
  brief: FullBrief;
  summary: {
    /** The building, along x and along y, in mm. */
    buildingMm: [number, number];
    footprintM2: number;
    positions: number;
    positionsWanted: number | null;
    dockDoors: number;
    levels: number;
    aisles: number;
    aisleWidthMm: number;
    racking: RackingType;
    bins: number;
    /** Columns in the grid. */
    columns: number;
    /** Shelf locations on the pick mezzanine (not counted in positions). */
    mezzanineLocations: number;
    /** Spurs on the sorter. */
    sortDestinations: number;
  };
  /** What it did and what it took as given, in plain words. */
  notes: string[];
  /** What the brief asked for that it couldn't fit. */
  unmet: string[];
  /** Everything the checks flagged on the result (none when it passes). */
  issues: Issue[];
}

/** Named briefs for the editor's dialog and for agents to start from. */
export interface SitePreset {
  id: string;
  name: string;
  description: string;
  brief: SiteBrief;
}

export const SITE_PRESETS: SitePreset[] = [
  {
    id: 'small-cold-chain-dc',
    name: 'Small cold chain DC',
    description: 'About 4,000 pallet positions, chilled, frozen and ambient stores behind cold room panels, 8 dock doors, reach trucks.',
    brief: {
      kind: 'warehouse', name: 'Small cold chain DC', region: 'uk', palletPositions: 4000, clearHeightMm: 11000, dockDoors: 8, dockFaces: ['south'],
      temperatureZones: [{ zone: 'chilled', share: 0.6 }, { zone: 'frozen', share: 0.2 }, { zone: 'ambient', share: 0.2 }],
      racking: 'selective_pallet', truck: 'reach', yard: 'small', sprinklers: true,
    },
  },
  {
    id: 'cross-dock',
    name: 'Cross dock',
    description: '24 doors on two faces, inbound and outbound, staging lanes behind each door and a little racking in the middle.',
    brief: {
      kind: 'cross_dock', name: 'Cross dock', region: 'uk', palletPositions: 400, clearHeightMm: 9000, dockDoors: 24, dockFaces: ['south', 'north'],
      temperatureZones: [{ zone: 'ambient', share: 1 }], racking: 'selective_pallet', truck: 'reach', yard: 'large', sprinklers: true,
    },
  },
  {
    id: 'large-ambient-rdc',
    name: 'Large ambient RDC',
    description: 'About 40,000 pallet positions, 40 dock doors on two faces (in on one, out on the other), 14 m clear, reach trucks.',
    brief: {
      kind: 'warehouse', name: 'Large ambient RDC', region: 'uk', palletPositions: 40000, clearHeightMm: 14000, dockDoors: 40, dockFaces: ['south', 'north'],
      temperatureZones: [{ zone: 'ambient', share: 1 }], racking: 'selective_pallet', truck: 'reach', yard: 'medium', sprinklers: true,
    },
  },
  {
    id: 'store-backroom',
    name: 'Store backroom',
    description: 'A 500 m² backroom with shelving, a cold room and a roller shutter for deliveries. No yard.',
    brief: {
      kind: 'store', name: 'Store backroom', region: 'uk', footprintM2: 500, clearHeightMm: 4500, dockDoors: 0, dockFaces: ['south'],
      temperatureZones: [{ zone: 'ambient', share: 0.8 }, { zone: 'chilled', share: 0.2 }], racking: 'shelving', truck: 'none', yard: 'none', sprinklers: false,
    },
  },
];

const KIND_DEFAULTS: Record<SiteKind, Omit<FullBrief, 'kind' | 'name' | 'region'>> = {
  warehouse: {
    footprintM2: undefined, palletPositions: undefined, clearHeightMm: 12000, dockDoors: 12, dockFaces: ['south'],
    temperatureZones: [{ zone: 'ambient', share: 1 }], racking: 'selective_pallet', truck: 'reach', yard: 'medium', sprinklers: true,
    columns: true, offices: true,
  },
  cross_dock: {
    footprintM2: undefined, palletPositions: 0, clearHeightMm: 9000, dockDoors: 24, dockFaces: ['south', 'north'],
    temperatureZones: [{ zone: 'ambient', share: 1 }], racking: 'selective_pallet', truck: 'reach', yard: 'large', sprinklers: true,
    columns: true, offices: true,
  },
  store: {
    footprintM2: undefined, palletPositions: undefined, clearHeightMm: 4500, dockDoors: 0, dockFaces: ['south'],
    temperatureZones: [{ zone: 'ambient', share: 1 }], racking: 'shelving', truck: 'none', yard: 'none', sprinklers: false,
    columns: false, offices: true,
  },
};

const KIND_NAMES: Record<SiteKind, string> = { warehouse: 'Warehouse', cross_dock: 'Cross dock', store: 'Store' };

/** The truck each racking type is usually worked with. */
const TRUCK_FOR: Record<BriefRacking, BriefTruck> = {
  selective_pallet: 'reach', very_narrow_aisle: 'vna', push_back: 'reach', drive_in: 'reach', pallet_shuttle: 'reach', shelving: 'none',
};

const TRUCK_COMPONENT: Record<Exclude<BriefTruck, 'none'>, string> = {
  reach: 'truck.reach-1.6t', counterbalance: 'truck.counterbalance-4w-2.5t', vna: 'truck.vna-turret', pallet_truck: 'truck.pallet-truck-2t',
};

/** Problems with a brief that stop it being laid out. */
export function briefProblems(brief: SiteBrief): string[] {
  const out: string[] = [];
  const positive = (v: number | undefined, what: string) => {
    if (v !== undefined && !(Number.isFinite(v) && v > 0)) out.push(`${what} must be a number above 0`);
  };
  if (!SITE_KINDS.includes(brief.kind)) out.push(`kind must be one of ${SITE_KINDS.join(', ')}`);
  positive(brief.footprintM2, 'footprintM2');
  if (brief.palletPositions !== undefined && !(Number.isFinite(brief.palletPositions) && brief.palletPositions >= 0)) out.push('palletPositions must be 0 or more');
  positive(brief.clearHeightMm, 'clearHeightMm');
  if (brief.clearHeightMm !== undefined && brief.clearHeightMm < 2500) out.push('clearHeightMm must be at least 2500');
  if (brief.dockDoors !== undefined && !(Number.isInteger(brief.dockDoors) && brief.dockDoors >= 0 && brief.dockDoors <= 400)) out.push('dockDoors must be a whole number from 0 to 400');
  if (brief.footprintM2 !== undefined && brief.footprintM2 > 1_000_000) out.push('footprintM2 can be at most 1,000,000');
  if (brief.palletPositions !== undefined && brief.palletPositions > 500_000) out.push('palletPositions can be at most 500,000');
  if (brief.dockFaces && !brief.dockFaces.length) out.push('dockFaces needs at least one face');
  for (const f of brief.dockFaces ?? []) if (!BUILDING_FACES.includes(f)) out.push(`${f} isn't a face: use ${BUILDING_FACES.join(', ')}`);
  for (const t of brief.temperatureZones ?? []) {
    if (!BRIEF_TEMPERATURES.includes(t.zone)) out.push(`${t.zone} isn't a temperature zone: use ${BRIEF_TEMPERATURES.join(', ')}`);
    if (!(Number.isFinite(t.share) && t.share >= 0)) out.push(`the ${t.zone} share must be 0 or more`);
  }
  if (brief.temperatureZones && !brief.temperatureZones.some((t) => t.share > 0)) out.push('at least one temperature zone needs a share above 0');
  if (brief.racking && !BRIEF_RACKING.includes(brief.racking)) out.push(`racking must be one of ${BRIEF_RACKING.join(', ')}`);
  if (brief.truck && !BRIEF_TRUCKS.includes(brief.truck)) out.push(`truck must be one of ${BRIEF_TRUCKS.join(', ')}`);
  if (brief.yard && !YARD_SIZES.includes(brief.yard)) out.push(`yard must be one of ${YARD_SIZES.join(', ')}`);
  if ((brief.widthMm === undefined) !== (brief.depthMm === undefined)) out.push('give widthMm and depthMm together');
  for (const [v, what] of [[brief.widthMm, 'widthMm'], [brief.depthMm, 'depthMm']] as const) {
    if (v !== undefined && !(Number.isFinite(v) && v >= 5000 && v <= 2_000_000)) out.push(`${what} must be from 5000 to 2,000,000 mm`);
  }
  if (brief.mezzanineM2 !== undefined && !(Number.isFinite(brief.mezzanineM2) && brief.mezzanineM2 >= 0 && brief.mezzanineM2 <= 20000)) out.push('mezzanineM2 must be from 0 to 20,000');
  if (brief.sortDestinations !== undefined && !(Number.isInteger(brief.sortDestinations) && brief.sortDestinations >= 0 && brief.sortDestinations <= 200)) out.push('sortDestinations must be a whole number from 0 to 200');
  for (const [v, what] of [[brief.officeStaff, 'officeStaff'], [brief.shiftStaff, 'shiftStaff']] as const) {
    if (v !== undefined && !(Number.isInteger(v) && v >= 0 && v <= 2000)) out.push(`${what} must be a whole number from 0 to 2,000`);
  }
  return out;
}

/** The brief with the kind's defaults filled in, faces and zones tidied, so equal briefs compare equal. */
export function normaliseBrief(brief: SiteBrief): FullBrief {
  const d = KIND_DEFAULTS[brief.kind];
  const racking = brief.racking ?? d.racking;
  const faces = [...new Set(brief.dockFaces?.length ? brief.dockFaces : d.dockFaces)];
  // Merge repeated zones and drop empty ones; the order given is kept.
  const shares = new Map<BriefTemperature, number>();
  for (const t of brief.temperatureZones?.length ? brief.temperatureZones : d.temperatureZones) {
    if (t.share > 0) shares.set(t.zone, (shares.get(t.zone) ?? 0) + t.share);
  }
  const total = [...shares.values()].reduce((a, b) => a + b, 0) || 1;
  const footprintM2 = brief.footprintM2 ?? d.footprintM2;
  const palletPositions = brief.palletPositions ?? d.palletPositions;
  const out: FullBrief = {
    kind: brief.kind,
    name: brief.name?.trim() || KIND_NAMES[brief.kind],
    region: brief.region ?? 'uk',
    clearHeightMm: Math.round(brief.clearHeightMm ?? d.clearHeightMm),
    dockDoors: brief.dockDoors ?? d.dockDoors,
    dockFaces: faces,
    temperatureZones: [...shares].map(([zone, share]) => ({ zone, share: Math.round((share / total) * 1000) / 1000 })),
    racking,
    truck: brief.truck ?? (brief.racking ? TRUCK_FOR[racking] : d.truck),
    yard: brief.yard ?? d.yard,
    sprinklers: brief.sprinklers ?? d.sprinklers,
    columns: brief.columns ?? d.columns,
    offices: brief.offices ?? d.offices,
  };
  const exact = brief.widthMm !== undefined && brief.depthMm !== undefined;
  if (exact) {
    out.widthMm = Math.round(brief.widthMm!);
    out.depthMm = Math.round(brief.depthMm!);
  }
  // A footprint is left out when the building's exact size is given. With neither, the kind's usual footprint.
  if (footprintM2 !== undefined && !exact) out.footprintM2 = Math.round(footprintM2);
  if (palletPositions !== undefined) out.palletPositions = Math.round(palletPositions);
  if (!exact && out.footprintM2 === undefined && !out.palletPositions) out.footprintM2 = brief.kind === 'store' ? 600 : brief.kind === 'cross_dock' ? undefined : 10000;
  if (brief.mezzanineM2) out.mezzanineM2 = Math.round(brief.mezzanineM2);
  if (brief.sortDestinations) out.sortDestinations = brief.sortDestinations;
  if (brief.officeStaff) out.officeStaff = brief.officeStaff;
  if (brief.shiftStaff) out.shiftStaff = brief.shiftStaff;
  return out;
}

// --- geometry helpers ----------------------------------------------------------------------

/** A rectangle on the plan, x0 < x1 and y0 < y1. */
interface Rect { x0: number; y0: number; x1: number; y1: number }
const rectPoly = (r: Rect): Point[] => [[r.x0, r.y0], [r.x1, r.y0], [r.x1, r.y1], [r.x0, r.y1]];
const up = (v: number, step: number) => Math.ceil(v / step - 1e-9) * step;

/**
 * A face of the rectangular building [0, L] x [0, W] as a frame: `along` runs the way the outline goes (door offsets
 * are measured along it from `start`), `out` points away from the building.
 */
interface FaceFrame { index: number; start: Point; along: Point; out: Point; length: number }
function faceFrame(face: BuildingFace, L: number, W: number): FaceFrame {
  switch (face) {
    case 'south': return { index: 0, start: [0, 0], along: [1, 0], out: [0, -1], length: L };
    case 'east': return { index: 1, start: [L, 0], along: [0, 1], out: [1, 0], length: W };
    case 'north': return { index: 2, start: [L, W], along: [-1, 0], out: [0, 1], length: L };
    case 'west': return { index: 3, start: [0, W], along: [0, -1], out: [-1, 0], length: W };
  }
}
/** A point s along a face from its start and d out from it (negative d is inside). */
const at = (f: FaceFrame, s: number, d: number): Point => [
  Math.round(f.start[0] + f.along[0] * s + f.out[0] * d), Math.round(f.start[1] + f.along[1] * s + f.out[1] * d),
];
/** The rotation that lays a row (trailer bays, parking, lanes) along -along with its bays running the way `back` points. */
const rowRotation = (back: Point) => Math.round((Math.atan2(-back[0], back[1]) * 180) / Math.PI);

// --- racking ------------------------------------------------------------------------------

/** The racking the brief asks for, worked out from its component, the truck and the clear height. */
interface RackSpec {
  componentId: string;
  rackingType: RackingType;
  depthMm: number;
  bayWidthMm: number;
  flueMm: number;
  perLevel: number;
  deep: number;
  levels: number[];
  uprightMm: number;
  aisleMm: number;
  truckComponentId?: string;
  truck?: TruckProfile;
}

function rackingComponent(racking: BriefRacking, region: SiteRegion): string {
  switch (racking) {
    case 'selective_pallet': return region === 'na' ? 'racking.selective-pallet.na' : 'racking.selective-pallet.eu';
    case 'very_narrow_aisle': return 'racking.very-narrow-aisle.eu';
    case 'push_back': return 'racking.push-back.global';
    case 'drive_in': return 'racking.drive-in.global';
    case 'pallet_shuttle': return 'racking.shuttle.global';
    case 'shelving': return 'racking.shelving-longspan.global';
  }
}

function rackSpec(b: FullBrief, lib: ComponentLibrary, notes: string[], unmet: string[]): RackSpec {
  const componentId = rackingComponent(b.racking, b.region);
  const comp = findComponent(lib, componentId);
  const scratch = createLayout();
  const proto = buildElement(scratch, { type: 'racking_run', componentId, position: [0, 0], rotationDeg: 0, bays: 1, configuration: 'back_to_back' }, lib) as RackingRun;
  const preset = rackingPreset(proto.rackingType);
  const truckComponentId = b.truck === 'none' ? undefined : TRUCK_COMPONENT[b.truck];
  const tc = findComponent(lib, truckComponentId);
  const truck = tc ? truckFrom(tc) : undefined;

  // Levels: the component's first level and pitch, as many as the clear height, sprinklers and truck allow.
  const base = proto.levels.map((l) => l.heightMm);
  const first = base[0] ?? 0;
  const pitch = base.length > 1 ? base[1] - base[0] : 1800;
  const load = proto.loadHeightMm ?? (hasDecks(proto) ? 300 : 1400);
  let levels = base;
  let uprightMm = proto.uprightHeightMm;
  if (b.racking !== 'shelving') {
    const deflector = b.clearHeightMm - 300;
    const clearance = b.sprinklers ? (figureFor('sprinklerClearance', b.region)?.value ?? 457) : 0;
    const byHeight = deflector - clearance - load;
    const byLift = truck?.maxLiftMm ?? (b.truck === 'pallet_truck' ? first : Infinity);
    const top = Math.min(byHeight, byLift);
    const n = top >= first ? Math.floor((top - first) / pitch) + 1 : 0;
    if (n < 1) unmet.push(`A ${b.clearHeightMm} mm clear height leaves no room for a level of racking under the sprinklers; one level is laid out and flagged`);
    levels = Array.from({ length: Math.max(1, n) }, (_, i) => first + i * pitch);
    uprightMm = Math.min(levels[levels.length - 1] + Math.max(1000, Math.min(load, pitch)), b.clearHeightMm - 300);
    const topLevel = levels[levels.length - 1];
    notes.push(`${levels.length} levels at ${pitch} mm, the top at ${topLevel} mm: ${byLift <= byHeight ? (byLift === first ? 'the truck only reaches the floor level' : `the ${byLift} mm lift of the ${truck?.name ?? 'truck'} sets it`) : `the clear height sets it, with ${load} mm loads${b.sprinklers ? ` ${clearance} mm below sprinkler deflectors taken 300 mm under the roof` : ' 300 mm under the roof'}`}`);
    if (b.truck === 'pallet_truck') notes.push('A pallet truck only works the floor level, so the racking has one level');
  } else {
    notes.push(`Shelving at the component's ${base.length} levels up to ${base[base.length - 1]} mm, for picking by hand`);
  }

  // Aisle: the component's, or wider when the truck needs it with the pallet the racking takes.
  const face = palletFaceMm(proto);
  const pal = proto.pallet;
  const loadSize = face !== null && pal
    ? { lengthMm: Math.max(pal.lengthMm, pal.widthMm) === face ? Math.min(pal.lengthMm, pal.widthMm) : Math.max(pal.lengthMm, pal.widthMm), widthMm: face }
    : { lengthMm: 1200, widthMm: 800 };
  const need = truck ? aisleNeeded(truck, loadSize) : null;
  const own = comp?.aisleWidthMm ?? preset.aisleWidthMm;
  const aisleMm = up(Math.max(own, need?.widthMm ?? 0), 50);
  notes.push(`Aisles ${aisleMm} mm wide${need && need.widthMm > own ? `, wider than the racking's usual ${own} mm because the ${truck?.name} needs ${need.widthMm} mm` : ''}${truck ? ` for the ${truck.name}` : ', worked on foot (no truck, so the aisle width isn\'t checked)'}`);
  return {
    componentId,
    rackingType: proto.rackingType,
    depthMm: proto.depthMm,
    bayWidthMm: proto.bayWidthMm,
    // Back-to-back rows keep the longitudinal flue in a sprinklered building, shelving included.
    flueMm: Math.max(proto.flueGapMm ?? preset.flueGapMm, b.sprinklers ? (figureFor('flueLongitudinal', b.region)?.value ?? 150) : 0),
    perLevel: Math.max(1, Math.floor(proto.positionsPerLevel)),
    deep: Math.max(1, proto.palletsDeep ?? preset.palletsDeep),
    levels,
    uprightMm,
    aisleMm,
    truckComponentId,
    truck,
  };
}

/** Clearance kept between racking and a wall beside it: at least 2% of the uprights (RMI), rounded up. */
const sideMargin = (spec: RackSpec) => Math.max(300, up(spec.uprightMm * 0.02 + 50, 50));
/** Clearance at the end of a run against a wall: at least 5% of the uprights, and room to walk. */
const endMargin = (spec: RackSpec) => Math.max(1500, up(spec.uprightMm * 0.05 + 100, 100));
/** The aisle across the ends of the runs on an open side, where trucks turn in and out (people need less). */
const crossAisle = (spec: RackSpec) => Math.max(spec.aisleMm, spec.truck ? 3500 : 1800);

/**
 * Columns in a block: they stand in the flue of every `every`th back-to-back run, widened to `flueMm` so each row
 * keeps its clearance from them, at `alongBays` bays apart along the run, so each one stands where an upright would.
 */
interface ColumnPlan { widthMm: number; flueMm: number; every: number; alongBays: number }
/** A line of columns along a flue: u across the aisles, the first at v0, `count` of them `spacing` apart along v. */
interface ColumnLine { u: number; v0: number; count: number; spacing: number }

/**
 * One block of racking: rows across u, runs and aisles along v. The block is a plan rectangle; `axis` is the plan
 * axis the aisles run along. u0..u1 and v0..v1 are the room the runs and aisles may take.
 */
interface BlockPlan { runs: ElementInput[]; aisles: ElementInput[]; positions: number; columns: ColumnLine[] }

function layBlock(spec: RackSpec, axis: 'x' | 'y', u0: number, u1: number, v0: number, v1: number, prefix: string, nextAisle: () => string, zoneId: string, cols?: ColumnPlan): BlockPlan {
  const out: BlockPlan = { runs: [], aisles: [], positions: 0, columns: [] };
  const d = spec.depthMm, f = spec.flueMm, A = spec.aisleMm, w = spec.bayWidthMm;
  const bays = Math.floor((v1 - v0) / w);
  const span = u1 - u0;
  if (bays < 1 || span < d + A) return out;
  const len = bays * w;
  const P = (u: number, v: number): Point => (axis === 'y' ? [Math.round(u), Math.round(v)] : [Math.round(v), Math.round(u)]);

  // Rows across u: a single run against the start and its aisle, then back-to-back runs each with an aisle after it,
  // ending with a single run facing back or with the last back-to-back run's aisle. The most rows that fit win, with
  // the flues the columns stand in widened.
  const M = 2 * d + f + A;
  const columnRows = (B: number): number[] => {
    if (!cols || B < 1) return [];
    const c = Math.floor((B - 1) / cols.every) + 1;
    const s0 = Math.floor((B - 1 - (c - 1) * cols.every) / 2);
    return Array.from({ length: c }, (_, j) => s0 + j * cols.every);
  };
  let pick: { B: number; down: boolean; colRows: number[] } | null = null;
  for (let r = 2 * Math.floor(span / M) + 3; r >= 1 && !pick; r--) {
    const down = r % 2 === 0;
    const B = down ? (r - 2) / 2 : (r - 1) / 2;
    const colRows = columnRows(B);
    const width = (down ? 2 * d : d) + A + B * M + colRows.length * ((cols?.flueMm ?? f) - f);
    if (width <= span) pick = { B, down, colRows };
  }
  if (!pick) return out;
  type Row = { kind: 'up' | 'b2b' | 'down' | 'aisle'; width: number; flue?: number; column?: boolean };
  const rows: Row[] = [{ kind: 'up', width: d }, { kind: 'aisle', width: A }];
  for (let i = 0; i < pick.B; i++) {
    const column = pick.colRows.includes(i);
    const flue = column ? cols!.flueMm : f;
    rows.push({ kind: 'b2b', width: 2 * d + flue, flue, column }, { kind: 'aisle', width: A });
  }
  if (pick.down) rows.push({ kind: 'down', width: d });
  const used = rows.reduce((s, r) => s + r.width, 0);
  let u = u0 + Math.floor((span - used) / 2);

  // Each aisle has a front face on its low-u side (odd bays) and a back face or a run facing down on the other (even).
  const odd = { start: 1, step: 2 }, even = { start: 2, step: 2 };
  const levels = spec.levels.map((h) => ({ heightMm: h }));
  const runBase = { type: 'racking_run' as const, componentId: spec.componentId, bays, levels, uprightHeightMm: spec.uprightMm, zoneId };
  let lastAisle: string | undefined;
  let pendingFront: ElementInput | undefined;
  let n = 0;
  const per = (rowsInRun: number) => rowsInRun * bays * spec.levels.length * spec.perLevel * spec.deep;
  for (const r of rows) {
    const lo = u, hi = u + r.width;
    u = hi;
    if (r.kind === 'aisle') {
      const code = nextAisle();
      const id = `ais_${code}`;
      const mid = (lo + hi) / 2;
      out.aisles.push({
        type: 'aisle', id, code, name: `Aisle ${code}`, start: P(mid, v0), end: P(mid, v0 + len), widthMm: A, zoneId,
        ...(spec.truckComponentId && { truckComponentId: spec.truckComponentId }),
      });
      if (pendingFront) pendingFront.aisleId = id;
      pendingFront = undefined;
      lastAisle = id;
      continue;
    }
    n++;
    const runId = `rk_${prefix}_${String(n).padStart(2, '0')}`;
    const name = `${prefix.toUpperCase()} run ${n}`;
    if (r.kind === 'down') {
      // Facing down u, its position is its low-u front edge; its bays run back along v.
      const run: ElementInput = {
        ...runBase, id: runId, name, configuration: 'single', rotationDeg: axis === 'y' ? -90 : 0,
        position: axis === 'y' ? P(lo, v0 + len) : P(lo, v0), bayNumbering: even, aisleId: lastAisle,
      };
      out.runs.push(run);
      out.positions += per(1);
      continue;
    }
    // Facing up u, its position is its high-u front edge.
    const run: ElementInput = {
      ...runBase, id: runId, name, configuration: r.kind === 'b2b' ? 'back_to_back' : 'single',
      rotationDeg: axis === 'y' ? 90 : 180, position: axis === 'y' ? P(hi, v0) : P(hi, v0 + len), bayNumbering: odd,
      ...(r.kind === 'b2b' && { backBayNumbering: even, backAisleId: lastAisle, flueGapMm: r.flue }),
    };
    out.runs.push(run);
    out.positions += per(r.kind === 'b2b' ? 2 : 1);
    pendingFront = run;
    if (r.column && cols) {
      const spacing = cols.alongBays * w;
      out.columns.push({ u: Math.round(lo + d + r.flue! / 2), v0: Math.round(v0), count: Math.floor(bays / cols.alongBays) + 1, spacing });
    }
  }
  return out;
}

// --- the site --------------------------------------------------------------------------------

const WALL = 300;
const ZONE_CODES: Record<BriefTemperature, string> = { ambient: 'AMB', chilled: 'CHL', frozen: 'FRZ' };

interface Plan {
  L: number;
  W: number;
  doors: Map<BuildingFace, number>;
  /** The dispatch face the sorter runs along, when the brief asks for one. */
  sortFace?: BuildingFace;
}

interface Built { layout: Layout; positions: number; aisles: number; dockDoors: number; columns: number; wallColumns: number; dockColumns: number; mezzanineLocations: number; sortDestinations: number; unmet: string[] }

/** Door centres for the region: a little over the minimum, so shelters fit. */
const doorCentres = (region: SiteRegion) => (region === 'na' ? 4267 : 4000);
/** How deep the floor inside each dock face is, by kind. */
function stripDepth(b: FullBrief): number {
  if (b.kind === 'store') return 6000;
  if (b.kind === 'cross_dock') return 4500 + laneLength(b.region) + 1500;
  return 15000;
}
const laneLength = (region: SiteRegion) => (region === 'na' ? 16200 : 13600);
const CHARGING_MM = 8000;

/**
 * Offices and welfare at the end of the goods in face: how far each goes along it (they're as deep as the dock floor).
 * Planning sizes: a store's, a small building's (under 3,000 m², or under 1,500 positions), and the rest.
 */
function officeSizes(b: FullBrief): { office: number; welfare: number } {
  const base = defaultOfficeSizes(b);
  // By headcount, as deep as the dock floor, in half metres along the face, at least 3 m.
  const D = stripDepth(b);
  const along = (people: number, m2: number) => Math.max(3000, up((people * m2 * 1e6) / D, 500));
  return {
    office: b.officeStaff ? along(b.officeStaff, OFFICE_M2_PER_PERSON) : base.office,
    welfare: b.shiftStaff ? along(b.shiftStaff, WELFARE_M2_PER_PERSON) : base.welfare,
  };
}

/**
 * Floor for each person, for sizing offices and welfare by headcount. FinnDraw's own planning figures, not from a
 * standard: check offices against the British Council for Offices' occupancy guide (about 8 to 13 m² a workstation)
 * and welfare against the Workplace (Health, Safety and Welfare) Regulations 1992 and the local equivalents.
 */
export const OFFICE_M2_PER_PERSON = 10;
export const WELFARE_M2_PER_PERSON = 2;

function defaultOfficeSizes(b: FullBrief): { office: number; welfare: number } {
  if (b.kind === 'store') return { office: 3000, welfare: 4000 };
  const area = b.widthMm && b.depthMm ? (b.widthMm * b.depthMm) / 1e6 : b.footprintM2;
  const small = area !== undefined ? area < 3000 : (b.palletPositions ?? 0) < 1500 && b.kind === 'warehouse';
  return small ? { office: 6000, welfare: 5000 } : { office: 12000, welfare: 9000 };
}
const officeLength = (b: FullBrief) => (b.offices ? officeSizes(b).office + officeSizes(b).welfare : 0);

/** Room along a face before and after its dock doors: the charging area before, the offices after on goods in. */
const doorEnds = (b: FullBrief, main: boolean) => ({
  before: main && b.truck !== 'none' && b.truck !== 'pallet_truck' ? CHARGING_MM + 3000 : 3000,
  after: 4000 + (main ? officeLength(b) : 0),
});

/**
 * The sorter's band, inside the dispatch floor: a 1.5 m walkway behind the sorter, the sorter, and its spurs reaching
 * towards the doors, so the floor in front of the doors stays as deep as it is without one.
 */
const SORTER_COMPONENT = 'conveyor.sorter-sliding-shoe.global';
const SORT_WALK = 1500;
function sortBand(lib: ComponentLibrary): { band: number; width: number; spur: number; spacing: number; spurWidth: number } {
  const c = findComponent(lib, SORTER_COMPONENT);
  const width = Number(c?.defaults.widthMm ?? 864);
  const s = (c?.defaults.sorter ?? {}) as { chuteLengthMm?: number; destinationSpacingMm?: number; chuteWidthMm?: number };
  const spur = s.chuteLengthMm ?? 3000;
  return { band: up(SORT_WALK + width + spur + 100, 500), width, spur, spacing: s.destinationSpacingMm ?? 2000, spurWidth: s.chuteWidthMm ?? 760 };
}

/** The depth of the floor inside a face: the dock floor, and the sorter's band on the sorter's face. */
const faceDepth = (b: FullBrief, plan: Pick<Plan, 'sortFace'>, f: BuildingFace, lib: ComponentLibrary) => stripDepth(b) + (f === plan.sortFace ? sortBand(lib).band : 0);

/** The column grid's columns and how far apart they go: about 24 m across the aisles, 12 m along them. */
const COLUMN_COMPONENT = 'structure.column-grid.global';
function columnPlan(b: FullBrief, spec: RackSpec, lib: ComponentLibrary): ColumnPlan | undefined {
  if (!b.columns) return undefined;
  const c = findComponent(lib, COLUMN_COMPONENT);
  const widthMm = Number(c?.defaults.widthMm ?? 400);
  // Each row of racking stays 2% of its uprights clear of the column, as the racking to columns check asks.
  const clear = up(spec.uprightMm * 0.02 + 50, 50);
  const M = 2 * spec.depthMm + spec.flueMm + spec.aisleMm;
  return { widthMm, flueMm: Math.max(spec.flueMm, widthMm + 2 * clear), every: Math.max(1, Math.round(24000 / M)), alongBays: Math.max(1, Math.round(12000 / spec.bayWidthMm)) };
}

/** The shelving on the pick mezzanine: light cartons, so the deck's rating holds with every location full. */
const MEZZANINE_COMPONENT = 'mezzanine.storage.eu';
const MEZZANINE_LOAD_KG = 40;

function build(b: FullBrief, spec: RackSpec, plan: Plan, lib: ComponentLibrary): Built {
  const { L, W } = plan;
  const layout = createLayout({ name: b.name, siteName: b.name });
  const add = (input: ElementInput) => addElement(layout, input, lib);
  const unmet: string[] = [];
  const region = b.region;
  const na = region === 'na';
  const faces = b.dockFaces;
  const main = faces[0];
  const dockFaces = faces.filter((f) => (plan.doors.get(f) ?? 0) > 0);
  const delivery: BuildingFace[] = dockFaces.length ? dockFaces : [main];
  const D = stripDepth(b);
  const has = (f: BuildingFace) => delivery.includes(f);
  const depth = (f: BuildingFace) => (has(f) ? faceDepth(b, plan, f, lib) : 0);

  add({
    type: 'building', id: 'bld_main', name: b.kind === 'store' ? 'Store' : b.kind === 'cross_dock' ? 'Cross dock' : 'Warehouse',
    outline: rectPoly({ x0: 0, y0: 0, x1: L, y1: W }), heightMm: b.clearHeightMm, wallThicknessMm: WALL,
    ...(b.sprinklers && { sprinklers: { deflectorHeightMm: b.clearHeightMm - 300 } }),
  });

  // The floor inside each delivery face. South and north run the full width; east and west fit between them.
  const sD = depth('south'), nD = depth('north'), eD = depth('east'), wD = depth('west');
  const strips: Partial<Record<BuildingFace, Rect>> = {};
  if (sD) strips.south = { x0: WALL, y0: WALL, x1: L - WALL, y1: WALL + sD };
  if (nD) strips.north = { x0: WALL, y0: W - WALL - nD, x1: L - WALL, y1: W - WALL };
  if (eD) strips.east = { x0: L - WALL - eD, y0: WALL + sD, x1: L - WALL, y1: W - WALL - nD };
  if (wD) strips.west = { x0: WALL, y0: WALL + sD, x1: WALL + wD, y1: W - WALL - nD };
  const inner: Rect = { x0: WALL + wD, y0: WALL + sD, x1: L - WALL - eD, y1: W - WALL - nD };

  /** The part of a face's strip between s0 and s1 along the face. */
  const stripPart = (face: BuildingFace, r: Rect, s0: number, s1: number): Rect => {
    const fr = faceFrame(face, L, W);
    const a = at(fr, s0, 0), c = at(fr, s1, 0);
    return face === 'south' || face === 'north'
      ? { ...r, x0: Math.max(r.x0, Math.min(a[0], c[0])), x1: Math.min(r.x1, Math.max(a[0], c[0])) }
      : { ...r, y0: Math.max(r.y0, Math.min(a[1], c[1])), y1: Math.min(r.y1, Math.max(a[1], c[1])) };
  };

  // Zones on the delivery faces: goods in on the first, dispatch on the rest; one face with doors is split in two.
  const inbound = delivery[0];
  const throughFlow = delivery.length > 1;
  let dockN = 0;
  let dockDoors = 0;
  let sortDestinations = 0;
  for (const face of delivery) {
    const r = strips[face]!;
    const fr = faceFrame(face, L, W);
    // The strip's extent along the face, in the face's own s.
    const sA = face === 'south' ? r.x0 : face === 'north' ? L - r.x1 : face === 'east' ? r.y0 : W - r.y1;
    const sB = face === 'south' ? r.x1 : face === 'north' ? L - r.x0 : face === 'east' ? r.y1 : W - r.y0;
    // The goods in face ends with the offices and welfare; the zones stop short of them.
    const office = face === main && b.offices ? officeSizes(b) : null;
    const sE = office ? sB - office.office - office.welfare : sB;
    const count = plan.doors.get(face) ?? 0;
    const s = doorCentres(region);
    const ends = doorEnds(b, face === main);
    const room = sB - sA - ends.before - ends.after;
    const first = sA + ends.before + Math.max(0, (room - (count - 1) * s) / 2);
    const isIn = face === inbound;
    const cross = b.kind === 'cross_dock';
    const zoneOf = (inSide: boolean) => (cross
      ? { zoneType: 'cross_dock', name: throughFlow ? (inSide ? 'Inbound dock' : 'Outbound dock') : 'Cross dock', code: throughFlow ? (inSide ? 'XIN' : 'XOUT') : 'XD' }
      : { zoneType: inSide ? 'receiving' : 'dispatch', name: inSide ? 'Goods in' : 'Dispatch', code: inSide ? 'GIN' : 'DSP' });
    const faceTag = face.slice(0, 1).toUpperCase();
    // Where dispatch starts along this face, for the sorter.
    let dispatchFrom = sA;
    if (!throughFlow && count > 1 && !cross) {
      // One face for both: goods in at the start of the doors, dispatch after.
      const split = first + (Math.ceil(count / 2) - 0.5) * s;
      dispatchFrom = split;
      add({ type: 'zone', id: 'zon_gin', ...zoneOf(true), polygon: rectPoly(stripPart(face, r, sA, split)) });
      add({ type: 'zone', id: 'zon_dsp', ...zoneOf(false), polygon: rectPoly(stripPart(face, r, split, sE)) });
    } else {
      const z = zoneOf(isIn || !throughFlow);
      const id = cross ? `zon_${z.code.toLowerCase()}` : (isIn || !throughFlow ? 'zon_gin' : `zon_dsp${faceTag === inbound.slice(0, 1).toUpperCase() ? '' : `_${face}`}`);
      const polygon = rectPoly(stripPart(face, r, sA, sE));
      if (!layout.elements.some((e) => e.id === id)) add({ type: 'zone', id, ...z, name: !throughFlow && !cross && count <= 1 ? 'Goods in and dispatch' : z.name, polygon });
      else add({ type: 'zone', id: `${id}_${face}`, ...z, name: `${z.name} (${face})`, polygon });
    }

    // Offices at the end of the face, by the staff entrance, and welfare beside them.
    if (office) {
      add({ type: 'area', id: 'are_welfare', name: 'Welfare (canteen, lockers, toilets)', componentId: 'area.office.global', areaType: 'welfare', polygon: rectPoly(stripPart(face, r, sE, sE + office.welfare)) });
      add({ type: 'area', id: 'are_office', name: 'Offices', componentId: 'area.office.global', areaType: 'office', polygon: rectPoly(stripPart(face, r, sB - office.office, sB)) });
    }

    if (count === 0) {
      // No dock doors: a level access roller shutter for deliveries.
      add({ type: 'door', id: 'dor_delivery', componentId: 'door.roller-shutter.global', name: 'Delivery door', buildingId: 'bld_main', edge: fr.index, offsetMm: Math.round((sA + sE) / 2) });
    }
    for (let i = 0; i < count; i++) {
      dockN++;
      const offsetMm = Math.round(first + i * s);
      const inSide = throughFlow ? isIn : !cross && count > 1 ? i < Math.ceil(count / 2) : true;
      const direction = throughFlow ? (isIn ? 'inbound' : 'outbound') : count > 1 && !cross ? (inSide ? 'inbound' : 'outbound') : 'both';
      const zoneId = layout.elements.filter((e) => e.type === 'zone' && pointInRect(at(fr, offsetMm, -1500), e.polygon)).map((e) => e.id)[0];
      add({
        type: 'door', id: `dor_dock_${String(dockN).padStart(2, '0')}`, componentId: na ? 'door.dock.na' : 'door.dock.eu', buildingId: 'bld_main', edge: fr.index,
        offsetMm, doorNumber: `D${String(dockN).padStart(2, '0')}`, direction, ...(zoneId && { opensOntoZoneId: zoneId }),
        shelterComponentId: na ? 'shelter.fixed.na' : 'shelter.fixed.eu', restraintComponentId: na ? 'restraint.rotating-hook.na' : 'restraint.wheel.eu',
      });
      dockDoors++;
    }

    // Cross docks stage loads in lanes behind each door: two lanes a door.
    if (cross && count > 0) {
      const back: Point = [-fr.out[0], -fr.out[1]];
      const laneW = s / 2;
      add({
        type: 'marshalling_lanes', id: `mar_${face}`, name: `${isIn && throughFlow ? 'Inbound' : throughFlow ? 'Outbound' : 'Staging'} lanes (${face})`,
        code: `${throughFlow ? (isIn ? 'IN' : 'OUT') : 'ML'}${throughFlow ? '' : faceTag}`, componentId: 'yard.marshalling-lanes.global',
        position: at(fr, first - s / 2, -(WALL + 4500)), rotationDeg: rowRotation(back), count: count * 2, laneWidthMm: laneW, laneLengthMm: laneLength(region),
      });
    }

    // The truck charging area at the start of the goods in face.
    if (face === main && ends.before > 3000) {
      const c0 = at(fr, sA + 500, -(WALL + 500)), c1 = at(fr, sA + 500 + CHARGING_MM, -(WALL + Math.min(D - 1000, 6000)));
      const rect: Rect = { x0: Math.min(c0[0], c1[0]), y0: Math.min(c0[1], c1[1]), x1: Math.max(c0[0], c1[0]), y1: Math.max(c0[1], c1[1]) };
      add({ type: 'area', id: 'are_charging', name: 'Truck charging', componentId: na ? 'area.mhe-charging.na' : 'area.mhe-charging.eu', polygon: rectPoly(rect), chargers: 4 });
    }

    // The sorter along the inner edge of the dispatch floor, its spurs reaching towards the doors.
    if (face === plan.sortFace && b.sortDestinations) {
      const sb = sortBand(lib);
      const s0 = dispatchFrom + 1000, s1 = sE - 1000;
      const lengthMm = s1 - s0;
      const first1 = 1500;
      const fit = lengthMm > first1 + sb.spurWidth / 2 ? Math.floor((lengthMm - first1 - sb.spurWidth / 2) / sb.spacing) + 1 : 0;
      sortDestinations = Math.min(b.sortDestinations, fit);
      if (sortDestinations < b.sortDestinations) unmet.push(`${sortDestinations} of the ${b.sortDestinations} sort destinations fit along the dispatch floor at ${sb.spacing} mm centres`);
      if (sortDestinations > 0) {
        const d = WALL + D + sb.band - SORT_WALK - sb.width / 2;
        const c = findComponent(lib, SORTER_COMPONENT);
        add({
          type: 'conveyor', id: 'cnv_sorter', name: 'Sorter', componentId: SORTER_COMPONENT, points: [at(fr, s0, -d), at(fr, s1, -d)],
          sorter: { ...(c?.defaults.sorter as object), code: 'SRT', destinations: sortDestinations, destinationSide: 'right', firstDestinationMm: first1 },
        });
      }
    }
  }
  if (b.sortDestinations && !plan.sortFace) unmet.push('No sorter: the brief has no dispatch floor to put it on');

  // A door for people, into the offices at the end of the goods in face, or near the end of it.
  {
    const fr = faceFrame(main, L, W);
    const r = strips[main];
    const sB = r ? (main === 'south' ? r.x1 : main === 'north' ? L - r.x0 : main === 'east' ? r.y1 : W - r.y0) : fr.length - WALL;
    add({ type: 'door', id: 'dor_staff', componentId: 'door.personnel.global', name: 'Staff entrance', buildingId: 'bld_main', edge: fr.index, offsetMm: Math.round(b.offices ? sB - 1500 : fr.length - 2000) });
  }

  // Storage: the floor between the delivery faces. A warehouse or store runs its aisles away from the goods in face;
  // a cross dock keeps a little racking in the middle with aisles along the lanes.
  let positions = 0, aisles = 0, columns = 0, mezzanineLocations = 0;
  const storageAxis: 'x' | 'y' = b.kind === 'cross_dock'
    ? (main === 'south' || main === 'north' ? 'x' : 'y')
    : (main === 'south' || main === 'north' ? 'y' : 'x');
  const wantRacking = b.kind !== 'cross_dock' || (b.palletPositions ?? 0) > 0;
  const cols = columnPlan(b, spec, lib);
  const gridLines: ColumnLine[] = [];
  if (b.mezzanineM2 && b.kind === 'cross_dock') unmet.push('No pick mezzanine: a cross dock has no storage floor to put it over');
  if (!wantRacking) {
    add({ type: 'zone', id: 'zon_floor', name: 'Cross dock floor', code: 'XFL', zoneType: 'staging', polygon: rectPoly(inner) });
  } else {
    // u runs across the aisles, v along them.
    const U0 = storageAxis === 'y' ? inner.x0 : inner.y0, U1 = storageAxis === 'y' ? inner.x1 : inner.y1;
    const V0 = storageAxis === 'y' ? inner.y0 : inner.x0, V1 = storageAxis === 'y' ? inner.y1 : inner.x1;
    // Whether the block's edges meet a delivery floor (open) or the building's wall.
    const lowU: BuildingFace = storageAxis === 'y' ? 'west' : 'south', highU: BuildingFace = storageAxis === 'y' ? 'east' : 'north';
    const lowV: BuildingFace = storageAxis === 'y' ? 'south' : 'west', highV: BuildingFace = storageAxis === 'y' ? 'north' : 'east';
    const crossA = crossAisle(spec);
    const vOpenLow = has(lowV) || b.kind === 'cross_dock', vOpenHigh = has(highV) || b.kind === 'cross_dock';
    const vStart = V0 + (vOpenLow ? crossA : endMargin(spec)), vEnd = V1 - (vOpenHigh ? crossA : endMargin(spec));
    const zones = b.temperatureZones;
    const total = U1 - U0;
    let cursor = U0;
    const PU = (u: number, v: number): Point => (storageAxis === 'y' ? [Math.round(u), Math.round(v)] : [Math.round(v), Math.round(u)]);
    const UV = (u0: number, u1: number, v0: number, v1: number): Point[] => rectPoly(storageAxis === 'y' ? { x0: u0, y0: v0, x1: u1, y1: v1 } : { x0: v0, y0: u0, x1: v1, y1: u1 });
    let aisleNo = 0;
    const nextAisle = () => String(++aisleNo).padStart(2, '0');
    const wallFor = (a: BriefTemperature | null, c: BriefTemperature | null) => (a === 'frozen' || c === 'frozen' ? 200 : 150);
    // The pick mezzanine goes in the first ambient zone, at the far end of its aisles.
    const mzIndex = b.mezzanineM2 && b.kind !== 'cross_dock' ? zones.findIndex((z) => z.zone === 'ambient') : -1;
    if (b.mezzanineM2 && b.kind !== 'cross_dock' && mzIndex < 0) unmet.push('No pick mezzanine: it goes over ambient storage and the brief has none');
    zones.forEach((z, i) => {
      const from = cursor;
      const to = i === zones.length - 1 ? U1 : Math.round(U0 + total * zones.slice(0, i + 1).reduce((s, t) => s + t.share, 0));
      cursor = to;
      const prev = i > 0 ? zones[i - 1].zone : null, next = i < zones.length - 1 ? zones[i + 1].zone : null;
      const code = ZONE_CODES[z.zone];
      const zoneId = `zon_${code.toLowerCase()}`;
      const cold = z.zone !== 'ambient';
      const label = z.zone === 'ambient' ? (b.kind === 'store' ? 'Ambient stock' : 'Ambient store') : z.zone === 'chilled' ? (b.kind === 'store' ? 'Cold room' : 'Chilled store') : 'Frozen store';
      const m = sideMargin(spec);
      const lo = from + (prev ? wallFor(prev, z.zone) / 2 : 0) + m + (i === 0 && cold && has(lowU) ? t2(z.zone) : 0);
      const hi = to - (next ? wallFor(z.zone, next) / 2 : 0) - m - (i === zones.length - 1 && cold && has(highU) ? t2(z.zone) : 0);

      // The pick mezzanine, if it fits: the racking stops a cross aisle short of it.
      let blockEnd = vEnd;
      let zoneEnd = V1;
      if (i === mzIndex) {
        const mz = pickMezzanine(b, lib, storageAxis, lo, hi, vStart, V1 - (vOpenHigh ? 1000 : 500), crossA, unmet);
        if (mz) {
          for (const e of mz.elements) add(e);
          mezzanineLocations = mz.locations;
          aisles += mz.aisles;
          blockEnd = mz.v0 - crossA;
          zoneEnd = mz.v0 - Math.round(crossA / 2);
          add({ type: 'zone', id: 'zon_pick', name: 'Pick and pack mezzanine', code: 'PIK', zoneType: 'pick', polygon: UV(from, to, zoneEnd, V1) });
        }
      }
      add({ type: 'zone', id: zoneId, name: label, code, zoneType: z.zone, polygon: UV(from, to, V0, zoneEnd) });

      // Cold room panels: between this zone and the next, and round a cold zone where it meets open floor.
      const panel = (t: number) => (t >= 200 ? 'cold-room.panel-200.global' : 'cold-room.panel-150.global');
      if (next) {
        const t = wallFor(z.zone, next);
        add({ type: 'wall', id: `wal_${code.toLowerCase()}_${ZONE_CODES[next].toLowerCase()}`, name: `${label} wall`, componentId: panel(t), start: PU(to, V0), end: PU(to, V1), thicknessMm: t, heightMm: b.clearHeightMm });
      }
      if (cold) {
        const t = wallFor(z.zone, null);
        const sides: [string, Point, Point, boolean][] = [
          ['low', PU(from, V0), PU(to, V0), has(lowV)],
          ['high', PU(to, V1), PU(from, V1), has(highV)],
        ];
        if (i === 0 && has(lowU)) sides.push(['start', PU(from, V1), PU(from, V0), true]);
        if (i === zones.length - 1 && has(highU)) sides.push(['end', PU(to, V0), PU(to, V1), true]);
        if (b.kind === 'cross_dock') sides.splice(0, 2, ['low', PU(from, V0), PU(to, V0), true], ['high', PU(to, V1), PU(from, V1), true]);
        for (const [side, a, c, open] of sides) {
          if (!open) continue;
          const wallId = `wal_${code.toLowerCase()}_${side}`;
          add({ type: 'wall', id: wallId, name: `${label} ${side === 'low' || side === 'high' ? 'front' : 'side'} wall`, componentId: panel(t), start: a, end: c, thicknessMm: t, heightMm: b.clearHeightMm });
        }
      }

      const block = layBlock(spec, storageAxis, lo, hi, vStart, blockEnd, code.toLowerCase(), nextAisle, zoneId, cols);
      if (!block.runs.length && hi - lo > 0) unmet.push(`${label} is too narrow for a run and its aisle.`);
      for (const a of block.aisles) add(a);
      for (const r of block.runs) add(r);
      positions += block.positions;
      aisles += block.aisles.length;
      gridLines.push(...block.columns);
      block.columns.forEach((line, k) => {
        add({
          type: 'column_grid', id: `col_${code.toLowerCase()}_${String(k + 1).padStart(2, '0')}`, name: `${label} columns ${k + 1}`, componentId: COLUMN_COMPONENT,
          origin: PU(line.u, line.v0), rotationDeg: 0, heightMm: b.clearHeightMm,
          countX: storageAxis === 'y' ? 1 : line.count, countY: storageAxis === 'y' ? line.count : 1,
          spacingXMm: line.spacing, spacingYMm: line.spacing,
        });
        columns += line.count;
      });

      // A door into each cold zone from the open floor at the aisles' ends: a high speed door for trucks, a hinged
      // cold room door for people.
      if (cold) {
        const firstAisle = block.aisles[0];
        const doorU = firstAisle ? (storageAxis === 'y' ? (firstAisle.start as Point)[0] : (firstAisle.start as Point)[1]) : (from + to) / 2;
        for (const side of ['low', 'high'] as const) {
          const wallId = `wal_${code.toLowerCase()}_${side}`;
          if (!layout.elements.some((e) => e.id === wallId)) continue;
          const offsetMm = Math.round(side === 'low' ? doorU - from : to - doorU);
          const forTrucks = b.truck !== 'none';
          add({
            type: 'door', id: `dor_${code.toLowerCase()}_${side}`, name: `${label} door`, wallId, offsetMm,
            componentId: forTrucks ? 'cold-room.door-high-speed.global' : 'cold-room.door-hinged.global',
          });
        }
      }
    });
  }

  // Columns in the outside walls and over the dock floor, in line with the grid in the flues.
  let wallColumns = 0, dockColumns = 0;
  if (b.columns) {
    const placed = outsideColumns(layout, b, L, W, storageAxis, gridLines, delivery);
    for (const c of placed) add(c);
    wallColumns = placed.filter((c) => (c.id as string).startsWith('col_wall')).length;
    dockColumns = placed.length - wallColumns;
  }

  // The yard.
  if (b.yard !== 'none') yard(layout, b, plan, delivery, lib);

  return { layout, positions, aisles, dockDoors, columns, wallColumns, dockColumns, mezzanineLocations, sortDestinations, unmet };
}

/** Columns in the outside walls keep this far from a door's opening, and from the corners. */
const COLUMN_DOOR_CLEAR = 150;
const COLUMN_CORNER_CLEAR = 1000;
/** Columns over the dock floor stand at least this far in from the dock wall, clear of the levellers and the trailers' doors. */
const DOCK_COLUMN_FROM_WALL = 6000;

/**
 * The building's columns in its outside walls and over its dock floor. In the walls they're as thick as the wall and
 * 400 mm along it, so they stand inside the wall's line: at each corner, where the grid in the racking's flues meets
 * the walls at the ends of the aisles, and at the grid's spacing along the walls beside them (about 12 m apart when
 * there's no grid). A column that would stand in a door's opening moves along the wall to the nearest gap, or is left
 * out. Over a dock floor (not a cross dock's, which is all staging lanes) the grid's lines carry on at its spacing,
 * DOCK_COLUMN_FROM_WALL or more from the dock wall and short of the sorter's band.
 */
function outsideColumns(layout: Layout, b: FullBrief, L: number, W: number, axis: 'x' | 'y', lines: ColumnLine[], delivery: BuildingFace[]): ElementInput[] {
  const out: ElementInput[] = [];
  const ALONG = 400;
  const openings = ofType(layout, 'door').filter((d) => d.buildingId === 'bld_main').map((d) => doorPlace(layout, d)).filter((p): p is NonNullable<ReturnType<typeof doorPlace>> => !!p);
  /** Is a wall column centred at p, along direction dir, clear of every door opening? */
  const clear = (p: Point, dir: Point) => openings.every((o) => {
    if (Math.abs(o.edge.dir[0] * dir[1] - o.edge.dir[1] * dir[0]) > 1e-6) return true;
    const off = Math.abs((p[0] - o.a[0]) * o.edge.inward[0] + (p[1] - o.a[1]) * o.edge.inward[1]);
    if (off > WALL * 2) return true;
    const s = (q: Point) => q[0] * dir[0] + q[1] * dir[1];
    const lo = Math.min(s(o.a), s(o.b)) - COLUMN_DOOR_CLEAR - ALONG / 2, hi = Math.max(s(o.a), s(o.b)) + COLUMN_DOOR_CLEAR + ALONG / 2;
    return s(p) <= lo || s(p) >= hi;
  });
  // u across the aisles, v along them; the walls at the ends of the aisles are at v = 0 and v = Vlen.
  const Ulen = axis === 'y' ? L : W, Vlen = axis === 'y' ? W : L;
  const P = (u: number, v: number): Point => (axis === 'y' ? [Math.round(u), Math.round(v)] : [Math.round(v), Math.round(u)]);
  const faceAt = (side: 'lowU' | 'highU' | 'lowV' | 'highV'): BuildingFace => {
    const y = axis === 'y';
    return { lowU: y ? 'west' : 'south', highU: y ? 'east' : 'north', lowV: y ? 'south' : 'west', highV: y ? 'north' : 'east' }[side] as BuildingFace;
  };
  const us = [...new Set(lines.map((l) => l.u))].sort((p, q) => p - q);
  const spacing = lines[0]?.spacing;
  const v0 = lines[0]?.v0 ?? 0;
  /** Grid positions along v from a to b: the grid's spacing carried on, or about 12 m apart without a grid. */
  const vGrid = (a: number, c: number): number[] => {
    if (spacing) {
      const out1: number[] = [];
      for (let k = Math.ceil((a - v0) / spacing); v0 + k * spacing <= c; k++) out1.push(v0 + k * spacing);
      return out1;
    }
    const n = Math.max(1, Math.round((c - a) / 12000));
    return Array.from({ length: n - 1 }, (_, i) => a + ((i + 1) * (c - a)) / n);
  };
  const uGrid = us.length ? us : (() => { const n = Math.max(1, Math.round(Ulen / 12000)); return Array.from({ length: n - 1 }, (_, i) => ((i + 1) * Ulen) / n); })();
  /** A wall column: centred in the wall, moved along it out of any door's way, or null. */
  const wallColumn = (side: 'lowU' | 'highU' | 'lowV' | 'highV', along: number): Point | null => {
    const len = side === 'lowU' || side === 'highU' ? Vlen : Ulen;
    const at1 = (t: number): Point => {
      if (side === 'lowU') return P(WALL / 2, t);
      if (side === 'highU') return P(Ulen - WALL / 2, t);
      if (side === 'lowV') return P(t, WALL / 2);
      return P(t, Vlen - WALL / 2);
    };
    const dir: Point = side === 'lowU' || side === 'highU' ? (axis === 'y' ? [0, 1] : [1, 0]) : (axis === 'y' ? [1, 0] : [0, 1]);
    for (let d = 0; d <= 2000; d += 100) {
      for (const t of d ? [along - d, along + d] : [along]) {
        if (t < COLUMN_CORNER_CLEAR + WALL || t > len - COLUMN_CORNER_CLEAR - WALL) continue;
        const p = at1(t);
        if (clear(p, dir)) return p;
      }
    }
    return null;
  };
  const tag: Record<BuildingFace, string> = { south: 's', east: 'e', north: 'n', west: 'w' };
  const wallSize = (side: 'lowU' | 'highU' | 'lowV' | 'highV') => {
    const alongX = (side === 'lowV' || side === 'highV') === (axis === 'y');
    return alongX ? { widthMm: ALONG, depthMm: WALL } : { widthMm: WALL, depthMm: ALONG };
  };
  // The corners.
  ([[WALL / 2, WALL / 2], [L - WALL / 2, WALL / 2], [L - WALL / 2, W - WALL / 2], [WALL / 2, W - WALL / 2]] as Point[]).forEach((p, i) => {
    out.push({ type: 'column', id: `col_wall_corner_${i + 1}`, name: `Corner column ${i + 1}`, position: p, widthMm: WALL, depthMm: WALL, heightMm: b.clearHeightMm });
  });
  for (const side of ['lowU', 'highU', 'lowV', 'highV'] as const) {
    const face = faceAt(side);
    const ts = side === 'lowU' || side === 'highU' ? vGrid(COLUMN_CORNER_CLEAR + WALL, Vlen - COLUMN_CORNER_CLEAR - WALL) : uGrid;
    const seen: Point[] = [];
    let n = 0;
    for (const t of ts) {
      const p = wallColumn(side, t);
      if (!p || seen.some((q) => Math.hypot(q[0] - p[0], q[1] - p[1]) < 2000)) continue;
      seen.push(p);
      n++;
      out.push({ type: 'column', id: `col_wall_${tag[face]}_${String(n).padStart(2, '0')}`, name: `Wall column ${face} ${n}`, position: p, ...wallSize(side), heightMm: b.clearHeightMm });
    }
  }
  // Over the dock floor at the ends of the aisles, in line with the grid.
  if (b.kind !== 'cross_dock' && us.length && spacing) {
    const D = stripDepth(b);
    for (const side of ['lowV', 'highV'] as const) {
      const face = faceAt(side);
      if (!delivery.includes(face)) continue;
      const [a, c] = side === 'lowV' ? [WALL + DOCK_COLUMN_FROM_WALL, WALL + D - 1500] : [Vlen - WALL - D + 1500, Vlen - WALL - DOCK_COLUMN_FROM_WALL];
      let n = 0;
      for (const v of vGrid(a, c)) {
        for (const u of us) {
          n++;
          out.push({ type: 'column', id: `col_dock_${tag[face]}_${String(n).padStart(2, '0')}`, name: `Dock floor column ${face} ${n}`, position: P(u, v), widthMm: ALONG, depthMm: ALONG, heightMm: b.clearHeightMm });
        }
      }
    }
  }
  return out;
}

/**
 * A pick mezzanine across a zone's racking floor (u from lo to hi) at the far end of its aisles, ending at vMax: a
 * deck from the library with a flight of stairs at its side, shelving on it worked on foot, and packing benches under
 * it. Returns its elements and where it starts along v, or null (saying why) when it doesn't fit.
 */
function pickMezzanine(b: FullBrief, lib: ComponentLibrary, axis: 'x' | 'y', lo: number, hi: number, vMin: number, vMax: number, crossA: number, unmet: string[]):
  { elements: ElementInput[]; v0: number; locations: number; aisles: number } | null {
  const comp = findComponent(lib, MEZZANINE_COMPONENT);
  const deckH = Number(comp?.defaults.deckHeightMm ?? 2900);
  const stairRun = Math.ceil(deckH / STAIR_RISE_MM) * STAIR_GOING_MM;
  const stairW = 1000;
  const shelf = rackSpec({ ...b, racking: 'shelving', truck: 'none' }, lib, [], []);
  // The top of the shelving's loads on the deck, under the sprinklers or the roof.
  const topLoad = deckH + shelf.levels[shelf.levels.length - 1] + 350;
  const room = b.clearHeightMm - 300 - (b.sprinklers ? (figureFor('sprinklerClearance', b.region)?.value ?? 457) : 0);
  if (topLoad > room) {
    unmet.push(`No pick mezzanine: a ${b.clearHeightMm} mm clear height is too low for shelving on a deck at ${deckH} mm`);
    return null;
  }
  const width = up(hi - lo - stairRun - 500, 100) - 100;
  const wantDepth = up(((b.mezzanineM2 ?? 0) * 1e6) / Math.max(width, 1), 500);
  const maxDepth = Math.floor((vMax - vMin - crossA - 3 * shelf.bayWidthMm) / 500) * 500;
  const depth = Math.min(Math.max(wantDepth, 6000), maxDepth);
  if (width < 6000 || depth < 6000) {
    unmet.push('No pick mezzanine: the ambient store is too small for one beside its racking');
    return null;
  }
  if (depth < wantDepth) unmet.push(`A ${(b.mezzanineM2 ?? 0).toLocaleString('en-GB')} m² pick mezzanine doesn't fit; it's laid out at ${Math.round((width * depth) / 1e6).toLocaleString('en-GB')} m²`);
  const v1 = vMax, v0 = vMax - depth;
  const P = (u: number, v: number): Point => (axis === 'y' ? [Math.round(u), Math.round(v)] : [Math.round(v), Math.round(u)]);
  // Local x runs along u and local y along v: turned 90° when the aisles run along x, from the deck's far end.
  const deck: ElementInput = {
    type: 'mezzanine', id: 'mez_pick', name: 'Pick mezzanine', componentId: MEZZANINE_COMPONENT,
    position: axis === 'y' ? P(lo, v0) : P(lo, v1), rotationDeg: axis === 'y' ? 0 : 90, widthMm: width, depthMm: depth,
    stairs: [{ side: 'right', offsetMm: axis === 'y' ? 500 : depth - 500 - stairW, widthMm: stairW }],
  };
  const elements: ElementInput[] = [deck];
  // Shelving on the deck, a metre in from its edges, its aisles along the deck's long side, coded M01, M02 and so on.
  let n = 0;
  const mzAisle = () => `M${String(++n).padStart(2, '0')}`;
  const block = width >= depth
    ? layBlock(shelf, axis === 'y' ? 'x' : 'y', v0 + 1000, v1 - 1000, lo + 1000, lo + width - 1000, 'mz', mzAisle, 'zon_pick')
    : layBlock(shelf, axis, lo + 1000, lo + width - 1000, v0 + 1000, v1 - 1000, 'mz', mzAisle, 'zon_pick');
  for (const a of block.aisles) elements.push(a);
  for (const r of block.runs) elements.push({ ...r, mezzanineId: 'mez_pick', loadWeightKg: MEZZANINE_LOAD_KG });
  // Packing benches under the deck, along the middle.
  const benches = Math.min(8, Math.floor((width - 1000) / 3000));
  for (let k = 0; k < benches; k++) {
    elements.push({
      type: 'equipment', id: `eqp_pack_${k + 1}`, name: `Packing bench ${k + 1}`, code: `PK${k + 1}`, componentId: b.region === 'na' ? 'equipment.packing-bench.na' : 'equipment.packing-bench.eu',
      position: P(lo + 2000 + k * 3000, (v0 + v1) / 2), rotationDeg: axis === 'y' ? 0 : 90,
    });
  }
  return { elements, v0, locations: block.positions, aisles: block.aisles.length };
}

/** Half the thickness of a cold zone's outer panel, kept clear of racking beside it. */
const t2 = (z: BriefTemperature) => (z === 'frozen' ? 100 : 75);

function pointInRect(p: Point, poly: Point[]): boolean {
  const xs = poly.map((q) => q[0]), ys = poly.map((q) => q[1]);
  return p[0] >= Math.min(...xs) && p[0] <= Math.max(...xs) && p[1] >= Math.min(...ys) && p[1] <= Math.max(...ys);
}

const YARD_FACTOR: Record<YardSize, { trailers: number; cars: number }> = {
  none: { trailers: 0, cars: 0 }, small: { trailers: 0.5, cars: 12 }, medium: { trailers: 1, cars: 40 }, large: { trailers: 1.5, cars: 100 },
};

/** How far a side road runs from the building's wall, and the room a face needs for one. */
const SIDE_ROAD_MM = 6000;
const SIDE_ROAD_ROOM = 11000;

/**
 * Aprons in front of the dock faces, trailer bays beyond the goods in apron, a car park, a gate, and roads: one along
 * the goods in apron from the gate, on round the corner to each other dock face's apron.
 */
function yard(layout: Layout, b: FullBrief, plan: Plan, delivery: BuildingFace[], lib: ComponentLibrary) {
  const { L, W } = plan;
  const add = (input: ElementInput) => addElement(layout, input, lib);
  const region = b.region;
  layout.site.region = region;
  const v = designVehicle(layout, lib, region);
  const docked = delivery.filter((f) => (plan.doors.get(f) ?? 0) > 0);
  const apron = v ? up(apronNeeded(v, region, doorCentres(region)).needMm + 1000, 1000) : 30000;
  const margin: Record<BuildingFace, number> = { south: 10000, east: 10000, north: 10000, west: 10000 };
  for (const f of docked) margin[f] = apron;
  // Service vans and deliveries to a store or a level door still need a yard in front of it.
  for (const f of delivery) if (!docked.includes(f)) margin[f] = Math.max(margin[f], 20000);

  const main = delivery[0];
  const fr = faceFrame(main, L, W);
  const faceAt = (k: number) => BUILDING_FACES[(fr.index + k) % 4];
  const endFace = faceAt(1), oppFace = faceAt(2), startFace = faceAt(3);
  const roadD = Math.max(8000, apron - 4000);
  // Where each face's road runs out from its wall: on an apron, or along a side.
  const roadOut = (f: BuildingFace) => (docked.includes(f) ? roadD : SIDE_ROAD_MM);
  // The road goes round the end of the building when the opposite face or the end face has dock doors.
  const viaEnd = docked.includes(oppFace) || docked.includes(endFace);
  if (viaEnd) margin[endFace] = Math.max(margin[endFace], docked.includes(endFace) ? apron : SIDE_ROAD_ROOM);

  const size = YARD_FACTOR[b.yard];
  const doors = [...plan.doors.values()].reduce((a, c) => a + c, 0);
  const trailers = Math.round(doors * size.trailers);
  const na = region === 'na';
  const bayW = na ? 3658 : 3500, bayD = na ? 22860 : 18000;
  let far = margin[main];
  if (trailers > 0) {
    const perRow = Math.max(1, Math.floor((fr.length - 4000) / bayW));
    const rowCount = Math.ceil(trailers / perRow);
    for (let r = 0; r < rowCount; r++) {
      const count = Math.min(perRow, trailers - r * perRow);
      const near = apron + r * (bayD + 20000);
      add({
        type: 'trailer_bays', id: `trb_${r + 1}`, name: `Trailer park ${r + 1}`, code: `TP${r + 1}`, componentId: na ? 'yard.trailer-bays.na' : 'yard.trailer-bays.eu',
        position: at(fr, 2000 + count * bayW, near), rotationDeg: rowRotation(fr.out), count, bayWidthMm: bayW, bayDepthMm: bayD,
      });
      far = near + bayD + 6000;
    }
  }
  margin[main] = Math.max(margin[main], far);

  // Cars on a face with no doors and no road along it, else beyond the trailers.
  const free = [oppFace, endFace, startFace].find((f) => !delivery.includes(f) && !(viaEnd && f === endFace));
  if (size.cars > 0) {
    const face = free ?? main;
    const cf = faceFrame(face, L, W);
    const perRow = Math.max(1, Math.floor((cf.length - 4000) / 2400));
    const rows = Math.ceil(size.cars / perRow);
    const startD = free ? 6000 : margin[main] + 2000;
    for (let r = 0; r < rows; r++) {
      const count = Math.min(perRow, size.cars - r * perRow);
      const near = startD + r * (4800 + 6000);
      add({
        type: 'parking', id: `prk_cars_${r + 1}`, name: `Car park ${r + 1}`, code: `C${r + 1}`, componentId: 'yard.parking-car.global',
        position: at(cf, 2000 + count * 2400, near), rotationDeg: rowRotation(cf.out), count,
      });
      margin[face] = Math.max(margin[face], near + 4800 + 3000);
    }
  }

  // The road: in through a gate on the boundary at the start of the goods in apron, along it, and round the end of the
  // building to the end face's and the opposite face's aprons when they have doors.
  const road = 'yard.road-two-way.global';
  const pts: Point[] = [at(fr, -margin[startFace], roadD)];
  if (!viaEnd) pts.push(at(fr, fr.length + margin[endFace] - 2000, roadD));
  else {
    const ef = faceFrame(endFace, L, W);
    const eOut = roadOut(endFace);
    pts.push(at(fr, fr.length + eOut, roadD));
    if (docked.includes(oppFace)) {
      const of = faceFrame(oppFace, L, W);
      pts.push(at(ef, ef.length + roadOut(oppFace), eOut), at(of, of.length + Math.min(margin[startFace] - 2000, 6000), roadOut(oppFace)));
    } else {
      pts.push(at(ef, ef.length + 2000, eOut));
    }
  }
  add({ type: 'road', id: 'rd_yard', name: 'Yard road', componentId: road, points: pts });
  // A branch along the start face's apron when it has doors.
  if (docked.includes(startFace) && startFace !== main) {
    const sf = faceFrame(startFace, L, W);
    add({ type: 'road', id: 'rd_yard_start', name: `Yard road (${startFace})`, componentId: road, points: [at(sf, sf.length + roadD, roadD), at(sf, -2000, roadD)] });
  }
  const gateAt = at(fr, -margin[startFace], roadD - 4000);
  add({ type: 'gate', id: 'gat_main', name: 'Main gate', code: 'G1', componentId: 'yard.gate.global', position: gateAt, rotationDeg: Math.round((Math.atan2(fr.out[1], fr.out[0]) * 180) / Math.PI), widthMm: 8000 });

  layout.site.boundary = rectPoly({ x0: -margin.west, y0: -margin.south, x1: L + margin.east, y1: W + margin.north });
}

/** FNV-1a over a string, as base 36: a stable id from the brief. */
function stableHash(s: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(36).padStart(7, '0');
}

/** How many doors go on each face: shared out in order, the first faces taking any left over. */
function shareDoors(b: FullBrief, cap?: Map<BuildingFace, number>): Map<BuildingFace, number> {
  const out = new Map<BuildingFace, number>();
  const n = b.dockFaces.length;
  b.dockFaces.forEach((f, i) => {
    const want = Math.floor(b.dockDoors / n) + (i < b.dockDoors % n ? 1 : 0);
    out.set(f, cap?.has(f) ? Math.min(want, cap.get(f)!) : want);
  });
  return out;
}

/** The length a face needs along it for its doors (0 with none). */
function faceNeed(b: FullBrief, face: BuildingFace, count: number): number {
  if (count <= 0) return 0;
  const e = doorEnds(b, face === b.dockFaces[0]);
  return (count - 1) * doorCentres(b.region) + 3500 + e.before + e.after;
}

/**
 * Lay out a site from a brief. The library supplies the components (racking, doors, trucks, yard). Deterministic:
 * the same brief and library give the same layout.
 */
export function generateSite(brief: SiteBrief, library: ComponentLibrary): GeneratedSite {
  const problems = briefProblems(brief);
  if (problems.length) throw new Error(`The brief can't be laid out: ${problems.join('; ')}`);
  const b = normaliseBrief(brief);
  const notes: string[] = [];
  const unmet: string[] = [];
  const spec = rackSpec(b, library, notes, unmet);
  const main = b.dockFaces[0];
  const mainAlongX = main === 'south' || main === 'north';
  let doors = shareDoors(b);
  const delivery = b.dockFaces.filter((f) => (doors.get(f) ?? 0) > 0);
  const deliveryFaces = delivery.length ? delivery : [main];
  // The sorter runs along the dispatch face: the second dock face, or the only one.
  const sortFace = b.sortDestinations ? (deliveryFaces[1] ?? deliveryFaces[0]) : undefined;
  const depthOf = (f: BuildingFace) => faceDepth(b, { sortFace }, f, library);
  const stripsOn = (horizontal: boolean) => deliveryFaces.filter((f) => (f === 'south' || f === 'north') === horizontal).reduce((s, f) => s + depthOf(f), 0);

  // What each axis needs for the doors along it, and the strips across it.
  // The sorter's face is long enough for its spurs, along the dispatch half when goods in shares the face.
  const sortNeed = (f: BuildingFace) => {
    if (f !== sortFace || !b.sortDestinations) return 0;
    const sb = sortBand(library);
    const run = 2000 + 1500 + (b.sortDestinations - 1) * sb.spacing + sb.spurWidth / 2;
    const shared = deliveryFaces.length === 1 && b.kind !== 'cross_dock' && (doors.get(f) ?? 0) > 1;
    const e = doorEnds(b, f === main);
    return e.before + e.after + (shared ? 2 * run : run) + 2000;
  };
  const faceNeeds = (horizontal: boolean) => Math.max(0, ...BUILDING_FACES
    .filter((f) => (f === 'south' || f === 'north') === horizontal).map((f) => Math.max(faceNeed(b, f, doors.get(f) ?? 0), sortNeed(f))));
  // The racking needs room for at least one run, its aisle and the cross aisles.
  const minStorage = spec.depthMm + spec.aisleMm + 2 * sideMargin(spec) + 2 * crossAisle(spec) + 2 * spec.bayWidthMm;
  const ASPECT = b.kind === 'store' ? 1.4 : 1.6;
  // The goods in face is the long side unless its doors want otherwise. x is consumed by the east and west strips,
  // y by the south and north ones.
  const shape = (areaMm2: number): [number, number] => {
    const minX = Math.max(faceNeeds(true) + stripsOn(false) + 2 * WALL, stripsOn(false) + 2 * WALL + minStorage);
    const minY = Math.max(faceNeeds(false) + stripsOn(true) + 2 * WALL, stripsOn(true) + 2 * WALL + minStorage);
    const [minAlong, minAcross] = mainAlongX ? [minX, minY] : [minY, minX];
    const along = Math.max(Math.sqrt(areaMm2 * ASPECT), minAlong);
    const across = Math.max(areaMm2 / along, minAcross);
    const a = up(along, 1000), c = up(across, 1000);
    return mainAlongX ? [a, c] : [c, a];
  };
  /** Doors each face can take when it's `faceLen` long. */
  const capTo = (faceLen: (f: BuildingFace) => number) => {
    const cap = new Map<BuildingFace, number>();
    for (const f of b.dockFaces) {
      const e = doorEnds(b, f === main);
      const strips = stripsOn(!(f === 'south' || f === 'north'));
      cap.set(f, Math.max(0, Math.floor((faceLen(f) - strips - 2 * WALL - 3500 - e.before - e.after) / doorCentres(b.region)) + 1));
    }
    doors = shareDoors(b, cap);
  };
  // With a footprint given, doors that would stretch the building past about four times as long as it is deep are
  // left off (1.6 times the usual 1.6 proportion along the face).
  const capDoors = (areaMm2: number) => {
    const limit = Math.sqrt(areaMm2 * ASPECT) * 1.6;
    capTo(() => limit);
  };

  const target = b.palletPositions && b.palletPositions > 0 ? b.palletPositions : null;
  let plan: Plan;
  let built: Built;
  if (b.widthMm && b.depthMm) {
    // The building's own size: doors as many as fit, racking as much as fits.
    const L = b.widthMm, W = b.depthMm;
    capTo((f) => (f === 'south' || f === 'north' ? L : W));
    plan = { L, W, doors, sortFace };
    built = build(b, spec, plan, library);
  } else if (b.kind === 'cross_dock') {
    // As long as its doors need (or the footprint), as deep as the lanes on each face and the middle.
    let middle = 8000;
    const make = (): Plan => {
      let along = up(mainAlongX ? faceNeeds(true) + stripsOn(false) + 2 * WALL : faceNeeds(false) + stripsOn(true) + 2 * WALL, 1000);
      const across = up(stripsOn(mainAlongX) + 2 * WALL + middle, 1000);
      if (b.footprintM2) along = Math.max(along, up((b.footprintM2 * 1e6) / across, 1000));
      return { L: mainAlongX ? along : across, W: mainAlongX ? across : along, doors, sortFace };
    };
    plan = make();
    built = build(b, spec, plan, library);
    const step = Math.max(1000, up((2 * spec.depthMm + spec.flueMm + spec.aisleMm) / 2, 1000));
    for (let i = 0; target && built.positions < target && i < 80; i++) {
      middle += step;
      plan = make();
      built = build(b, spec, plan, library);
    }
  } else if (b.footprintM2) {
    const areaMm2 = b.footprintM2 * 1e6;
    capDoors(areaMm2);
    const [L, W] = shape(areaMm2);
    plan = { L, W, doors, sortFace };
    built = build(b, spec, plan, library);
  } else {
    // Sized from the positions: estimate the area, then grow until they fit.
    const module = (2 * spec.depthMm + spec.flueMm + spec.aisleMm) * spec.bayWidthMm;
    const perModule = 2 * spec.levels.length * spec.perLevel * spec.deep;
    const storage = ((target ?? 0) / perModule) * module / 0.85 + (b.mezzanineM2 ?? 0) * 1e6;
    let areaMm2 = storage + (stripsOn(true) + stripsOn(false)) * Math.sqrt(storage * ASPECT);
    let [L, W] = shape(areaMm2);
    plan = { L, W, doors, sortFace };
    built = build(b, spec, plan, library);
    for (let i = 0; target && built.positions < target && i < 120; i++) {
      areaMm2 *= 1.03;
      [L, W] = shape(areaMm2);
      if (L === plan.L && W === plan.W) continue;
      plan = { L, W, doors, sortFace };
      built = build(b, spec, plan, library);
    }
  }

  const layout = built.layout;
  const placed = built.dockDoors;
  if (placed < b.dockDoors) {
    unmet.push(b.widthMm
      ? `${b.dockDoors - placed} of the ${b.dockDoors} dock doors didn't fit along the faces of a ${(b.widthMm / 1000).toLocaleString('en-GB')} by ${((b.depthMm ?? 0) / 1000).toLocaleString('en-GB')} m building`
      : `${b.dockDoors - placed} of the ${b.dockDoors} dock doors didn't fit on a ${b.footprintM2?.toLocaleString('en-GB')} m² footprint without making the building more than about four times as long as it is deep`);
  }
  if (target && built.positions < target) unmet.push(`${target.toLocaleString('en-GB')} positions were asked for; ${built.positions.toLocaleString('en-GB')} fit`);
  unmet.push(...built.unmet);
  if (b.footprintM2 && plan.L * plan.W > b.footprintM2 * 1e6 * 1.1) {
    unmet.push(`A ${b.footprintM2.toLocaleString('en-GB')} m² footprint is too small for the dock floor, a run of racking and its aisles; it's laid out at ${Math.round((plan.L * plan.W) / 1e6).toLocaleString('en-GB')} m²`);
  }
  const dock = ofType(layout, 'door').find((d) => d.doorType === 'dock');
  if (dock && (dock.sillHeightMm ?? 0) + dock.heightMm > b.clearHeightMm) {
    unmet.push(`A dock door ${dock.heightMm} mm high over a ${dock.sillHeightMm} mm dock needs more wall than the ${b.clearHeightMm} mm clear height, so the doors are flagged`);
  }
  if (b.kind !== 'cross_dock' || (b.palletPositions ?? 0) > 0) {
    if (built.positions === 0) unmet.push('No racking fitted: the storage floor is too small for a run and its aisle');
  }

  // Stable ids for the layout and site, the brief kept with it, and no times, so the same brief gives the same file.
  const hash = stableHash(JSON.stringify(b));
  layout.id = `lay_gen_${hash}`;
  layout.site.id = `site_gen_${hash}`;
  layout.site.region = b.region;
  layout.meta = {
    createdWith: 'FinnDraw site generator',
    notes: 'Laid out from a brief by FinnDraw. Sizes are planning figures, not a design: check them with the racking, dock and fire specialists.',
    generatedFrom: brief,
  };

  const { issues } = checkLayout(layout, library);
  const bins = deriveBins(layout).length;
  const footprintM2 = Math.round((plan.L * plan.W) / 1e6);
  notes.unshift(`A ${(plan.L / 1000).toLocaleString('en-GB')} by ${(plan.W / 1000).toLocaleString('en-GB')} m ${KIND_NAMES[b.kind].toLowerCase()} (${footprintM2.toLocaleString('en-GB')} m²), ${b.clearHeightMm} mm clear${b.widthMm ? ', the size the brief gave' : ''}`);
  if (b.temperatureZones.length > 1) notes.push(`Storage split across the aisles by share: ${b.temperatureZones.map((t) => `${ZONE_LABELS[t.zone].toLowerCase()} ${Math.round(t.share * 100)}%`).join(', ')}, with cold room panels between them`);
  if (b.offices) {
    const by = [b.officeStaff && `offices for ${b.officeStaff} people at ${OFFICE_M2_PER_PERSON} m² each`, b.shiftStaff && `welfare for ${b.shiftStaff} on the busiest shift at ${WELFARE_M2_PER_PERSON} m² each`].filter(Boolean);
    notes.push(`Offices (${officeSizes(b).office / 1000} m along the face) and welfare (${officeSizes(b).welfare / 1000} m) at the end of the goods in face, as deep as the dock floor, with the staff entrance into the offices${by.length ? `; sized by headcount, ${by.join(' and ')} (planning figures)` : ''}`);
  }
  if (b.yard !== 'none') notes.push('Aprons in front of the dock doors deep enough for the region\'s design vehicle, trailer bays beyond them, a car park, a gate, and a road along the goods in apron and on round the building to every other apron');
  const cp = columnPlan(b, spec, library);
  if (cp && built.columns) {
    notes.push(`${built.columns} columns in the flues of back-to-back runs, widened to ${cp.flueMm} mm so each row keeps 2% of its uprights clear: a line every ${cp.every} back-to-back ${cp.every === 1 ? 'run' : 'runs'} across the aisles and every ${cp.alongBays} bays (${(cp.alongBays * spec.bayWidthMm / 1000).toLocaleString('en-GB')} m) along them, so they miss the aisles`);
  } else if (b.columns) {
    notes.push('No columns in the storage floor: the racking has no back-to-back runs for them to stand in, so it is a clear span');
  }
  if (built.wallColumns) notes.push(`${built.wallColumns} columns in the outside walls, as thick as the wall: at the corners, in line with the grid${built.columns ? '' : ' (about 12 m apart, with no grid inside)'}, and moved along the wall out of any door's opening${built.dockColumns ? `; ${built.dockColumns} more over the dock floor, in line with the grid, at least ${DOCK_COLUMN_FROM_WALL / 1000} m in from the dock wall` : ''}`); else {
    notes.push('No columns: add the building\'s column grid and the checks will say where it meets racking or aisles');
  }
  if (built.mezzanineLocations) notes.push(`A pick mezzanine with ${built.mezzanineLocations.toLocaleString('en-GB')} shelf locations on its deck (each taken at ${MEZZANINE_LOAD_KG} kg, so the deck's rating holds), packing benches under it and its stairs at the side, a cross aisle from the racking`);
  if (built.sortDestinations) notes.push(`A sliding shoe sorter along the dispatch floor with ${built.sortDestinations} spurs towards the doors; each spur is a staging bin for FinnWMS`);
  return {
    layout,
    brief: b,
    summary: {
      buildingMm: [plan.L, plan.W],
      footprintM2,
      positions: built.positions,
      positionsWanted: target,
      dockDoors: placed,
      levels: spec.levels.length,
      aisles: built.aisles,
      aisleWidthMm: spec.aisleMm,
      racking: spec.rackingType,
      bins,
      columns: built.columns,
      mezzanineLocations: built.mezzanineLocations,
      sortDestinations: built.sortDestinations,
    },
    notes,
    unmet,
    issues,
  };
}

/** A short account of a generated site, for the editor and the MCP server. */
export function describeGenerated(g: GeneratedSite): string {
  const s = g.summary;
  const lines = [
    `${g.brief.name}: ${(s.buildingMm[0] / 1000).toLocaleString('en-GB')} by ${(s.buildingMm[1] / 1000).toLocaleString('en-GB')} m, ${s.footprintM2.toLocaleString('en-GB')} m²`,
    `${s.positions ? `${s.positions.toLocaleString('en-GB')} ${s.racking === 'shelving' ? 'shelf locations' : 'pallet positions'}${s.positionsWanted ? ` (${s.positionsWanted.toLocaleString('en-GB')} asked for)` : ''}, ${s.levels} ${s.levels === 1 ? 'level' : 'levels'}` : 'no racking'}, ${s.aisles} ${s.aisles === 1 ? 'aisle' : 'aisles'} ${s.aisleWidthMm} mm wide, ${s.dockDoors} dock ${s.dockDoors === 1 ? 'door' : 'doors'}, ${s.bins.toLocaleString('en-GB')} bins for FinnWMS`,
    g.issues.length ? `The checks flagged ${g.issues.length} things` : 'It passes its checks',
  ];
  return lines.join('. ');
}
