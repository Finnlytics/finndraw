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
import { ofType } from './geometry';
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
}

/** A brief with every default filled in. */
export type FullBrief = Required<Omit<SiteBrief, 'footprintM2' | 'palletPositions'>> & Pick<SiteBrief, 'footprintM2' | 'palletPositions'>;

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
  },
  cross_dock: {
    footprintM2: undefined, palletPositions: 0, clearHeightMm: 9000, dockDoors: 24, dockFaces: ['south', 'north'],
    temperatureZones: [{ zone: 'ambient', share: 1 }], racking: 'selective_pallet', truck: 'reach', yard: 'large', sprinklers: true,
  },
  store: {
    footprintM2: undefined, palletPositions: undefined, clearHeightMm: 4500, dockDoors: 0, dockFaces: ['south'],
    temperatureZones: [{ zone: 'ambient', share: 1 }], racking: 'shelving', truck: 'none', yard: 'none', sprinklers: false,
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
  };
  // With neither size, the kind's usual footprint.
  if (footprintM2 !== undefined) out.footprintM2 = Math.round(footprintM2);
  if (palletPositions !== undefined) out.palletPositions = Math.round(palletPositions);
  if (out.footprintM2 === undefined && !out.palletPositions) out.footprintM2 = brief.kind === 'store' ? 600 : brief.kind === 'cross_dock' ? undefined : 10000;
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
const opposite = (f: BuildingFace): BuildingFace => BUILDING_FACES[(BUILDING_FACES.indexOf(f) + 2) % 4];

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
    flueMm: proto.flueGapMm ?? preset.flueGapMm,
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
 * One block of racking: rows across u, runs and aisles along v. The block is a plan rectangle; `axis` is the plan
 * axis the aisles run along. u0..u1 and v0..v1 are the room the runs and aisles may take.
 */
interface BlockPlan { runs: ElementInput[]; aisles: ElementInput[]; positions: number }

function layBlock(spec: RackSpec, axis: 'x' | 'y', u0: number, u1: number, v0: number, v1: number, prefix: string, nextAisle: () => string, zoneId: string): BlockPlan {
  const out: BlockPlan = { runs: [], aisles: [], positions: 0 };
  const d = spec.depthMm, f = spec.flueMm, A = spec.aisleMm, w = spec.bayWidthMm;
  const bays = Math.floor((v1 - v0) / w);
  const span = u1 - u0;
  if (bays < 1 || span < d + A) return out;
  const len = bays * w;
  const P = (u: number, v: number): Point => (axis === 'y' ? [Math.round(u), Math.round(v)] : [Math.round(v), Math.round(u)]);

  // Rows across u: a single run against the start, aisle, back-to-back runs with an aisle after each, and a single
  // run at the end; or, with room for more, a back-to-back run and its aisle in place of the last single run.
  type Row = { kind: 'up' | 'b2b' | 'down' | 'aisle'; width: number };
  const rows: Row[] = [];
  if (span < 2 * d + A) {
    rows.push({ kind: 'up', width: d }, { kind: 'aisle', width: A });
  } else {
    const k = Math.floor((span - 2 * d - A) / (2 * d + f + A));
    const left = span - (2 * d + A + k * (2 * d + f + A));
    rows.push({ kind: 'up', width: d }, { kind: 'aisle', width: A });
    for (let i = 0; i < k; i++) rows.push({ kind: 'b2b', width: 2 * d + f }, { kind: 'aisle', width: A });
    if (left >= d + f + A) rows.push({ kind: 'b2b', width: 2 * d + f }, { kind: 'aisle', width: A });
    else rows.push({ kind: 'down', width: d });
  }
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
      ...(r.kind === 'b2b' && { backBayNumbering: even, backAisleId: lastAisle, flueGapMm: f }),
    };
    out.runs.push(run);
    out.positions += per(r.kind === 'b2b' ? 2 : 1);
    pendingFront = run;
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
  /** Depth of the cross dock's middle, for the racking or the floor between the lanes. */
  middleMm?: number;
}

interface Built { layout: Layout; positions: number; aisles: number; dockDoors: number }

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
/** Room along a face before and after its dock doors. */
const doorEnds = (b: FullBrief, main: boolean) => ({ before: main && b.truck !== 'none' && b.truck !== 'pallet_truck' ? CHARGING_MM + 3000 : 3000, after: 4000 });

function build(b: FullBrief, spec: RackSpec, plan: Plan, lib: ComponentLibrary): Built {
  const { L, W } = plan;
  const layout = createLayout({ name: b.name, siteName: b.name });
  const add = (input: ElementInput) => addElement(layout, input, lib);
  const region = b.region;
  const na = region === 'na';
  const faces = b.dockFaces;
  const main = faces[0];
  const dockFaces = faces.filter((f) => (plan.doors.get(f) ?? 0) > 0);
  const delivery: BuildingFace[] = dockFaces.length ? dockFaces : [main];
  const D = stripDepth(b);
  const has = (f: BuildingFace) => delivery.includes(f);

  add({
    type: 'building', id: 'bld_main', name: b.kind === 'store' ? 'Store' : b.kind === 'cross_dock' ? 'Cross dock' : 'Warehouse',
    outline: rectPoly({ x0: 0, y0: 0, x1: L, y1: W }), heightMm: b.clearHeightMm, wallThicknessMm: WALL,
    ...(b.sprinklers && { sprinklers: { deflectorHeightMm: b.clearHeightMm - 300 } }),
  });

  // The floor inside each delivery face. South and north run the full width; east and west fit between them.
  const sD = has('south') ? D : 0, nD = has('north') ? D : 0, eD = has('east') ? D : 0, wD = has('west') ? D : 0;
  const strips: Partial<Record<BuildingFace, Rect>> = {};
  if (sD) strips.south = { x0: WALL, y0: WALL, x1: L - WALL, y1: WALL + sD };
  if (nD) strips.north = { x0: WALL, y0: W - WALL - nD, x1: L - WALL, y1: W - WALL };
  if (eD) strips.east = { x0: L - WALL - eD, y0: WALL + sD, x1: L - WALL, y1: W - WALL - nD };
  if (wD) strips.west = { x0: WALL, y0: WALL + sD, x1: WALL + wD, y1: W - WALL - nD };
  const inner: Rect = { x0: WALL + wD, y0: WALL + sD, x1: L - WALL - eD, y1: W - WALL - nD };

  // Zones on the delivery faces: goods in on the first, dispatch on the rest; one face with doors is split in two.
  const inbound = delivery[0];
  const throughFlow = delivery.length > 1;
  let dockN = 0;
  let dockDoors = 0;
  for (const face of delivery) {
    const r = strips[face]!;
    const fr = faceFrame(face, L, W);
    // The strip's extent along the face, in the face's own s.
    const sA = face === 'south' ? r.x0 : face === 'north' ? L - r.x1 : face === 'east' ? r.y0 : W - r.y1;
    const sB = face === 'south' ? r.x1 : face === 'north' ? L - r.x0 : face === 'east' ? r.y1 : W - r.y0;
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
    if (!throughFlow && count > 1 && !cross) {
      // One face for both: goods in at the start of the doors, dispatch after.
      const split = first + (Math.ceil(count / 2) - 0.5) * s;
      const pt = (sv: number) => at(fr, sv, 0);
      const a = pt(split);
      const cut: [Rect, Rect] = face === 'south' || face === 'north'
        ? [{ ...r, x1: a[0] }, { ...r, x0: a[0] }] : [{ ...r, y1: a[1] }, { ...r, y0: a[1] }];
      // In the face's own direction, the start side is goods in.
      const [startSide, endSide] = face === 'south' || face === 'east' ? cut : [cut[1], cut[0]];
      add({ type: 'zone', id: 'zon_gin', ...zoneOf(true), polygon: rectPoly(startSide) });
      add({ type: 'zone', id: 'zon_dsp', ...zoneOf(false), polygon: rectPoly(endSide) });
    } else {
      const z = zoneOf(isIn || !throughFlow);
      const id = cross ? `zon_${z.code.toLowerCase()}` : (isIn || !throughFlow ? 'zon_gin' : `zon_dsp${faceTag === inbound.slice(0, 1).toUpperCase() ? '' : `_${face}`}`);
      if (!layout.elements.some((e) => e.id === id)) add({ type: 'zone', id, ...z, name: !throughFlow && !cross && count <= 1 ? 'Goods in and dispatch' : z.name, polygon: rectPoly(r) });
      else add({ type: 'zone', id: `${id}_${face}`, ...z, name: `${z.name} (${face})`, polygon: rectPoly(r) });
    }

    if (count === 0) {
      // No dock doors: a level access roller shutter for deliveries.
      add({ type: 'door', id: 'dor_delivery', componentId: 'door.roller-shutter.global', name: 'Delivery door', buildingId: 'bld_main', edge: fr.index, offsetMm: Math.round((sA + sB) / 2) });
      continue;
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
    if (cross) {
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
  }

  // A door for people, near the end of the goods in face.
  {
    const fr = faceFrame(main, L, W);
    add({ type: 'door', id: 'dor_staff', componentId: 'door.personnel.global', name: 'Staff entrance', buildingId: 'bld_main', edge: fr.index, offsetMm: fr.length - 2000 });
  }

  // Storage: the floor between the delivery faces. A warehouse or store runs its aisles away from the goods in face;
  // a cross dock keeps a little racking in the middle with aisles along the lanes.
  let positions = 0, aisles = 0;
  const storageAxis: 'x' | 'y' = b.kind === 'cross_dock'
    ? (main === 'south' || main === 'north' ? 'x' : 'y')
    : (main === 'south' || main === 'north' ? 'y' : 'x');
  const wantRacking = b.kind !== 'cross_dock' || (b.palletPositions ?? 0) > 0;
  if (!wantRacking) {
    add({ type: 'zone', id: 'zon_floor', name: 'Cross dock floor', code: 'XFL', zoneType: 'staging', polygon: rectPoly(inner) });
  } else {
    // u runs across the aisles, v along them.
    const U0 = storageAxis === 'y' ? inner.x0 : inner.y0, U1 = storageAxis === 'y' ? inner.x1 : inner.y1;
    const V0 = storageAxis === 'y' ? inner.y0 : inner.x0, V1 = storageAxis === 'y' ? inner.y1 : inner.x1;
    // Whether the block's edges meet a delivery floor (open) or the building's wall.
    const lowU: BuildingFace = storageAxis === 'y' ? 'west' : 'south', highU: BuildingFace = storageAxis === 'y' ? 'east' : 'north';
    const lowV: BuildingFace = storageAxis === 'y' ? 'south' : 'west', highV: BuildingFace = storageAxis === 'y' ? 'north' : 'east';
    const cross = crossAisle(spec);
    const vOpenLow = has(lowV) || b.kind === 'cross_dock', vOpenHigh = has(highV) || b.kind === 'cross_dock';
    const vStart = V0 + (vOpenLow ? cross : endMargin(spec)), vEnd = V1 - (vOpenHigh ? cross : endMargin(spec));
    const zones = b.temperatureZones;
    const total = U1 - U0;
    let cursor = U0;
    const PU = (u: number, v: number): Point => (storageAxis === 'y' ? [Math.round(u), Math.round(v)] : [Math.round(v), Math.round(u)]);
    let aisleNo = 0;
    const nextAisle = () => String(++aisleNo).padStart(2, '0');
    const wallFor = (a: BriefTemperature | null, c: BriefTemperature | null) => (a === 'frozen' || c === 'frozen' ? 200 : 150);
    zones.forEach((z, i) => {
      const from = cursor;
      const to = i === zones.length - 1 ? U1 : Math.round(U0 + total * zones.slice(0, i + 1).reduce((s, t) => s + t.share, 0));
      cursor = to;
      const prev = i > 0 ? zones[i - 1].zone : null, next = i < zones.length - 1 ? zones[i + 1].zone : null;
      const code = ZONE_CODES[z.zone];
      const zoneId = `zon_${code.toLowerCase()}`;
      const cold = z.zone !== 'ambient';
      const label = z.zone === 'ambient' ? (b.kind === 'store' ? 'Ambient stock' : 'Ambient store') : z.zone === 'chilled' ? (b.kind === 'store' ? 'Cold room' : 'Chilled store') : 'Frozen store';
      add({ type: 'zone', id: zoneId, name: label, code, zoneType: z.zone, polygon: rectPoly(storageAxis === 'y' ? { x0: from, y0: V0, x1: to, y1: V1 } : { x0: V0, y0: from, x1: V1, y1: to }) });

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

      const m = sideMargin(spec);
      const lo = from + (prev ? wallFor(prev, z.zone) / 2 : 0) + m + (i === 0 && cold && has(lowU) ? t2(z.zone) : 0);
      const hi = to - (next ? wallFor(z.zone, next) / 2 : 0) - m - (i === zones.length - 1 && cold && has(highU) ? t2(z.zone) : 0);
      const block = layBlock(spec, storageAxis, lo, hi, vStart, vEnd, code.toLowerCase(), nextAisle, zoneId);
      if (!block.runs.length && hi - lo > 0) {
        // Reported by the caller from the positions, but say which zone.
        layout.meta = { ...layout.meta, notes: `${layout.meta?.notes ? `${layout.meta.notes} ` : ''}${label} is too narrow for a run and its aisle.` };
      }
      for (const a of block.aisles) add(a);
      for (const r of block.runs) add(r);
      positions += block.positions;
      aisles += block.aisles.length;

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

  // The yard.
  if (b.yard !== 'none') yard(layout, b, plan, delivery, lib);

  return { layout, positions, aisles, dockDoors };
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

/** Aprons in front of the dock faces, trailer bays beyond the goods in apron, a car park, a road and a gate. */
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

  // Cars on a face with no doors, else beyond the trailers.
  const free = [opposite(main), BUILDING_FACES[(fr.index + 1) % 4], BUILDING_FACES[(fr.index + 3) % 4]].find((f) => !delivery.includes(f));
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

  // A road along the outer part of the goods in apron, in through a gate on the boundary at its start side.
  const startFace = BUILDING_FACES[(fr.index + 3) % 4], endFace = BUILDING_FACES[(fr.index + 1) % 4];
  const roadD = Math.max(8000, apron - 4000);
  add({
    type: 'road', id: 'rd_yard', name: 'Yard road', componentId: 'yard.road-two-way.global',
    points: [at(fr, -margin[startFace], roadD), at(fr, fr.length + margin[endFace] - 2000, roadD)],
  });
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
  const D = stripDepth(b);
  const main = b.dockFaces[0];
  const mainAlongX = main === 'south' || main === 'north';
  let doors = shareDoors(b);
  const delivery = b.dockFaces.filter((f) => (doors.get(f) ?? 0) > 0);
  const deliveryFaces = delivery.length ? delivery : [main];
  const stripsOn = (horizontal: boolean) => deliveryFaces.filter((f) => (f === 'south' || f === 'north') === horizontal).length * D;

  // What each axis needs for the doors along it, and the strips across it.
  const faceNeeds = (horizontal: boolean) => Math.max(0, ...BUILDING_FACES
    .filter((f) => (f === 'south' || f === 'north') === horizontal).map((f) => faceNeed(b, f, doors.get(f) ?? 0)));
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
  // With a footprint given, doors that would stretch the building past about four times as long as it is deep are
  // left off (1.6 times the usual 1.6 proportion along the face).
  const capDoors = (areaMm2: number) => {
    const limit = Math.sqrt(areaMm2 * ASPECT) * 1.6;
    const cap = new Map<BuildingFace, number>();
    for (const f of b.dockFaces) {
      const e = doorEnds(b, f === main);
      const strips = stripsOn(!(f === 'south' || f === 'north'));
      cap.set(f, Math.max(0, Math.floor((limit - strips - 2 * WALL - 3500 - e.before - e.after) / doorCentres(b.region)) + 1));
    }
    doors = shareDoors(b, cap);
  };

  const target = b.palletPositions && b.palletPositions > 0 ? b.palletPositions : null;
  let plan: Plan;
  let built: Built;
  if (b.kind === 'cross_dock') {
    // As long as its doors need (or the footprint), as deep as the lanes on each face and the middle.
    let middle = 8000;
    const make = (): Plan => {
      let along = up(mainAlongX ? faceNeeds(true) + stripsOn(false) + 2 * WALL : faceNeeds(false) + stripsOn(true) + 2 * WALL, 1000);
      const across = up(stripsOn(mainAlongX) + 2 * WALL + middle, 1000);
      if (b.footprintM2) along = Math.max(along, up((b.footprintM2 * 1e6) / across, 1000));
      return { L: mainAlongX ? along : across, W: mainAlongX ? across : along, doors, middleMm: middle };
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
    plan = { L, W, doors };
    built = build(b, spec, plan, library);
  } else {
    // Sized from the positions: estimate the area, then grow until they fit.
    const module = (2 * spec.depthMm + spec.flueMm + spec.aisleMm) * spec.bayWidthMm;
    const perModule = 2 * spec.levels.length * spec.perLevel * spec.deep;
    const storage = ((target ?? 0) / perModule) * module / 0.85;
    let areaMm2 = storage + (stripsOn(true) + stripsOn(false)) * Math.sqrt(storage * ASPECT);
    let [L, W] = shape(areaMm2);
    plan = { L, W, doors };
    built = build(b, spec, plan, library);
    for (let i = 0; target && built.positions < target && i < 120; i++) {
      areaMm2 *= 1.03;
      [L, W] = shape(areaMm2);
      if (L === plan.L && W === plan.W) continue;
      plan = { L, W, doors };
      built = build(b, spec, plan, library);
    }
  }

  const layout = built.layout;
  const placed = built.dockDoors;
  if (placed < b.dockDoors) unmet.push(`${b.dockDoors - placed} of the ${b.dockDoors} dock doors didn't fit on a ${b.footprintM2?.toLocaleString('en-GB')} m² footprint without making the building more than about four times as long as it is deep`);
  if (target && built.positions < target) unmet.push(`${target.toLocaleString('en-GB')} positions were asked for; ${built.positions.toLocaleString('en-GB')} fit`);
  if (layout.meta?.notes) unmet.push(layout.meta.notes);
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
  notes.unshift(`A ${(plan.L / 1000).toLocaleString('en-GB')} by ${(plan.W / 1000).toLocaleString('en-GB')} m ${KIND_NAMES[b.kind].toLowerCase()} (${footprintM2.toLocaleString('en-GB')} m²), ${b.clearHeightMm} mm clear`);
  if (b.temperatureZones.length > 1) notes.push(`Storage split across the aisles by share: ${b.temperatureZones.map((t) => `${ZONE_LABELS[t.zone].toLowerCase()} ${Math.round(t.share * 100)}%`).join(', ')}, with cold room panels between them`);
  if (b.yard !== 'none') notes.push('Aprons in front of the dock doors deep enough for the region\'s design vehicle, trailer bays beyond them, a car park, a road and a gate');
  notes.push('No columns: add the building\'s column grid and the checks will say where it meets racking or aisles');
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
