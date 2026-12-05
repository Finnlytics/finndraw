/**
 * Figures FinnDraw checks a layout against, each with where it came from and whether anyone has
 * checked it against that source. The research behind them is in the platform repo
 * (platform/finndraw/research). The standards themselves (EN 15620, ANSI MH16.1, NFPA 13,
 * EN 12845) are paywalled, so most racking and fire figures are unconfirmed: a check using one
 * says what to check it against rather than claiming the layout meets the standard.
 */
import type { SiteRegion, TruckProfile, TruckType } from './types';

export interface Figure {
  id: string;
  /** What the figure is, in a few words. */
  name: string;
  /** The figure, in millimetres. For a range, the lowest. */
  value: number;
  /** The top of a range, when the figure is one. */
  max?: number;
  /** Regions it applies to. Leave out for every region. */
  regions?: SiteRegion[];
  source: string;
  url?: string;
  /** True when the figure has been read in the source named. */
  confirmed: boolean;
  /** What a designer should check the layout against before relying on it. */
  checkAgainst: string;
  /** How to show the figure when it isn't a plain length. */
  shown?: string;
}

const MHI = 'MHI LODEM, Dock Planning 101 (2023)';
const MHI_URL = 'https://mhi.org/downloads/industrygroups/lodem/dock_planning_101.pdf';
const WHO = 'WHO TRS 992 Annex 5, Supplement 8: Temperature mapping of storage areas (2015)';
const WHO_URL = 'https://log.logcluster.org/sites/default/files/2024-08/WHO%20-%20Supplement%2008%20-%20Temperature%20Mapping%20of%20Storage%20Areas%20-%20May%202015.pdf';

export const FIGURES = {
  dockCentresNa: {
    id: 'dock.centres.na', name: 'dock door centres, minimum', value: 3658, regions: ['na'],
    source: `${MHI}: 12 ft minimum, allowing a 10 ft truck with mirrors; 14 ft or more is common with shelters`, url: MHI_URL, confirmed: true,
    checkAgainst: 'the dock shelter and leveller maker\'s drawings',
  },
  dockCentresEu: {
    id: 'dock.centres.eu', name: 'dock door centres, minimum', value: 3500, regions: ['eu', 'uk'],
    source: '3500 to 4500 mm is common in Europe; no standard or maker\'s figure was found', confirmed: false,
    checkAgainst: 'the dock door, shelter and leveller maker\'s drawings',
  },
  dockHeightNa: {
    id: 'dock.height.na', name: 'dock height', value: 1168, max: 1321, regions: ['na'],
    source: `${MHI}: most trucks need 46 to 52 in; WBDG quotes 55 in as typical`, url: MHI_URL, confirmed: true,
    checkAgainst: 'the bed heights of the trailers you serve',
  },
  dockHeightEu: {
    id: 'dock.height.eu', name: 'dock height', value: 1100, max: 1300, regions: ['eu', 'uk'],
    source: '1100 to 1300 mm is common for European trailers; not confirmed against a standard', confirmed: false,
    checkAgainst: 'the bed heights of the vehicles you serve and the leveller maker\'s working range',
  },
  dockDoorWidthNa: {
    id: 'dock.door-width.na', name: 'dock door clear width, minimum', value: 2743, regions: ['na'],
    source: 'Modern Materials Handling, loading dock best practices: 9 ft minimum overhead door (9 x 10 ft); Rite-Hite gives 9 to 10 ft',
    url: 'https://www.mmh.com/article/loading_dock_best_practices_make_their_mark', confirmed: true,
    checkAgainst: 'the trailers you serve, with their mirrors and any side loading',
  },
  dockDoorWidthEu: {
    id: 'dock.door-width.eu', name: 'dock door clear width, minimum', value: 2400, regions: ['eu', 'uk'],
    source: 'European dock doors are commonly 2400 to 3000 mm wide; not confirmed against a standard', confirmed: false,
    checkAgainst: 'the dock door maker\'s sizes and the vehicles you serve',
  },
  doorClearWidthNa: {
    id: 'door.clear-width.na', name: 'personnel door clear width, minimum', value: 815, regions: ['na'],
    source: '2010 ADA Standards for Accessible Design, 404.2.3: 32 in (815 mm) clear', url: 'https://www.access-board.gov/ada/', confirmed: true,
    checkAgainst: 'the building code and the fire strategy for exit widths',
  },
  doorClearWidthUk: {
    id: 'door.clear-width.uk', name: 'personnel door effective clear width, minimum', value: 800, regions: ['uk'],
    source: 'Approved Document M, volume 2, table 2 (800 mm straight on); not read for this check', confirmed: false,
    checkAgainst: 'Approved Document M and the fire strategy for exit widths',
  },
  doorClearWidthEu: {
    id: 'door.clear-width.eu', name: 'personnel door clear width, minimum', value: 800, regions: ['eu'],
    source: '800 mm is a common accessible door width in Europe; national rules differ', confirmed: false,
    checkAgainst: 'the national building regulations and the fire strategy',
  },
  sprinklerClearanceNa: {
    id: 'sprinkler.clearance.na', name: 'top of storage to ceiling sprinkler deflectors, minimum', value: 457, regions: ['na'],
    source: 'NFPA 13 (2007) 8.5.6.4, 18 in, as quoted in OSHA standard interpretation of 29 September 2008; the clause is edition dependent',
    url: 'https://www.osha.gov/laws-regs/standardinterpretations/2008-09-29', confirmed: true,
    checkAgainst: 'the current edition of NFPA 13 or FM Global DS 8-9, and the fire authority',
  },
  sprinklerClearanceEu: {
    id: 'sprinkler.clearance.eu', name: 'top of storage to ceiling sprinkler deflectors, minimum', value: 457, regions: ['eu', 'uk', 'apac', 'latam', 'mena'],
    source: 'The NFPA 13 figure (18 in), used here as a placeholder; EN 12845 sets its own and wasn\'t read', confirmed: false,
    checkAgainst: 'EN 12845 or the sprinkler standard that applies, and the fire authority',
  },
  flueLongitudinalNa: {
    id: 'flue.longitudinal.na', name: 'longitudinal flue between back-to-back rows, minimum', value: 152, regions: ['na'],
    source: '6 in, NFPA guidance as cited by Cisco-Eagle (a reseller, not the standard)', confirmed: false,
    checkAgainst: 'NFPA 13 and the fire authority',
  },
  flueLongitudinalEu: {
    id: 'flue.longitudinal.eu', name: 'longitudinal flue between back-to-back rows, minimum', value: 150, regions: ['eu', 'uk', 'apac', 'latam', 'mena'],
    source: '150 mm is commonly quoted for EN 12845; not confirmed', confirmed: false,
    checkAgainst: 'EN 12845 and the fire authority',
  },
  flueTransverseNa: {
    id: 'flue.transverse.na', name: 'transverse flue between loads, minimum', value: 76, regions: ['na'],
    source: 'The New York City fire code table gives 3 to 6 in by rack type; NFPA 13 sets it by commodity and height', confirmed: false,
    checkAgainst: 'NFPA 13 and the fire authority',
  },
  flueTransverseEu: {
    id: 'flue.transverse.eu', name: 'transverse flue between loads, minimum', value: 75, regions: ['eu', 'uk', 'apac', 'latam', 'mena'],
    source: 'Planning figure; EN 12845 sets transverse flues and wasn\'t read', confirmed: false,
    checkAgainst: 'EN 12845 and the fire authority',
  },
  rackWallCross: {
    id: 'rack.wall.cross-aisle', name: 'racking to wall or structure across the aisle, minimum', value: 2, shown: '2% of the racking height',
    source: 'RMI and ANSI guidance on seismic separation, as cited by Damotech (a racking safety company, not the standard): 2% of the racking height across the aisle and 5% along it, unless a seismic analysis gives the movement',
    url: 'https://www.damotech.com/blog/recommended-clearances-between-pallet-racks-and-building-components', confirmed: false,
    checkAgainst: 'ANSI MH16.1 or EN 15620 and EN 16681 (seismic), and the racking maker\'s drawings',
  },
  rackWallDown: {
    id: 'rack.wall.down-aisle', name: 'racking to wall or structure along the aisle (at the end of a run), minimum', value: 5, shown: '5% of the racking height',
    source: 'RMI and ANSI guidance on seismic separation, as cited by Damotech (a racking safety company, not the standard)',
    url: 'https://www.damotech.com/blog/recommended-clearances-between-pallet-racks-and-building-components', confirmed: false,
    checkAgainst: 'ANSI MH16.1 or EN 15620 and EN 16681 (seismic), and the racking maker\'s drawings',
  },
  aisleFormula: {
    id: 'aisle.ast', name: 'right-angle stacking aisle (Ast)', value: 200, shown: 'Ast from the truck and load, plus 200 mm',
    source: 'Toyota Material Handling, aisle width guide: Ast from Wa, x, b13 and the load, plus a 200 mm safety clearance',
    url: 'https://baltic.toyota-forklifts.eu/guides/aisle-width-guide/', confirmed: true,
    checkAgainst: 'the truck maker\'s data sheet and BITA guidance (UK) or the maker\'s own aisle figure',
  },
  whoGrid: {
    id: 'who.grid', name: 'logger grid spacing', value: 5000, max: 10000,
    source: `${WHO}: loggers in a grid across length and width, one every 5 to 10 m (up to 20 or 30 m in very large stores)`, url: WHO_URL, confirmed: true,
    checkAgainst: 'your mapping protocol, which should justify the grid',
  },
  whoHeights: {
    id: 'who.heights', name: 'logger heights', value: 3600, shown: 'Floor, 1.2 m and 3.0 m; a vertical array above a 3.6 m ceiling',
    source: `${WHO}: at floor level, 1.2 m and 3.0 m where the ceiling is 3.6 m or lower; vertical arrays at the bottom, middle and top above that (0.3, 1.8, 3.6 and 5.4 m for 6 m)`,
    url: WHO_URL, confirmed: true,
    checkAgainst: 'your mapping protocol',
  },
} satisfies Record<string, Figure>;

export type FigureKey = keyof typeof FIGURES;

/** The figure of a family (dockCentres, dockHeight...) that applies in a region, or null. */
export function figureFor(family: string, region: SiteRegion | null | undefined): Figure | null {
  if (!region) return null;
  for (const [k, f] of Object.entries(FIGURES) as [string, Figure][]) {
    if (!k.startsWith(family)) continue;
    if (!f.regions || f.regions.includes(region)) return f;
  }
  return null;
}

/** How a check names a figure's standing: the source when confirmed, what to check against when not. */
export function figureNote(f: Figure): string {
  return f.confirmed
    ? `Source: ${f.source}. Check against ${f.checkAgainst}.`
    : `Unconfirmed figure (${f.source}). Check against ${f.checkAgainst}.`;
}

/** The load a truck carries, as the aisle formula needs it: l6 along the forks, b12 across them. */
export interface TruckLoad {
  lengthMm: number;
  widthMm: number;
}

/** Truck families that turn about a point inside the load (they reach or straddle), so x is taken off. */
const REACHING: TruckType[] = ['reach', 'pallet_truck', 'stacker', 'order_picker_low'];

/**
 * The right-angle stacking aisle a truck needs with a load, by Toyota's aisle width guide:
 *
 * - pallet trucks, stackers, reach trucks, low-level order pickers: Wa + √((l6 - x)² + (b12/2)²) + a
 * - three-wheel counterbalance, high-level order pickers, and four-wheel counterbalance when
 *   b12 > 2·b13: Wa + √((l6 + x)² + (b12/2)²) + a
 * - four-wheel counterbalance when b12 ≤ 2·b13: Wa + x + l6 + a
 *
 * Very narrow aisle trucks have no formula; the maker's working aisle is used when the profile has one.
 * Returns null when there's nothing to work it out from.
 */
export function aisleNeeded(truck: TruckProfile, load: TruckLoad): { widthMm: number; formula: string } | null {
  const a = truck.safetyClearanceMm ?? 200;
  const { turningRadiusMm: wa, loadDistanceMm: x } = truck;
  const l6 = load.lengthMm, b12 = load.widthMm;
  if (truck.workingAisleMm) return { widthMm: truck.workingAisleMm, formula: 'the maker\'s working aisle' };
  if (truck.truckType === 'vna_turret') return null;
  const r = (v: number) => Math.round(v);
  if (REACHING.includes(truck.truckType)) {
    return { widthMm: r(wa + Math.hypot(l6 - x, b12 / 2) + a), formula: 'Wa + √((l6 - x)² + (b12/2)²) + a' };
  }
  if (truck.truckType === 'counterbalance_4_wheel' && truck.innerTurningRadiusMm !== undefined && b12 <= 2 * truck.innerTurningRadiusMm) {
    return { widthMm: r(wa + x + l6 + a), formula: 'Wa + x + l6 + a' };
  }
  return { widthMm: r(wa + Math.hypot(l6 + x, b12 / 2) + a), formula: 'Wa + √((l6 + x)² + (b12/2)²) + a' };
}

/** WHO heights for a logger position under a ceiling: floor, 1.2 m and 3.0 m up to 3.6 m, a vertical array above. */
export function whoLoggerHeights(ceilingMm: number): number[] {
  if (ceilingMm <= 3600) {
    const hs = [0, 1200, Math.min(3000, ceilingMm - 300)].filter((h) => h >= 0);
    return [...new Set(hs)].sort((p, q) => p - q);
  }
  // As WHO's 6 m example: 0.3 m, then every 1.8 m, finishing 0.6 m below the ceiling.
  const top = ceilingMm - 600;
  const hs = [300];
  for (let h = 1800; h <= top; h += 1800) hs.push(h);
  if (hs[hs.length - 1] < top - 900) hs.push(top);
  return hs;
}

/** Where a check's figure came from, carried on each problem it finds. */
export interface CheckRef {
  figureId: string;
  figure: string;
  source: string;
  url?: string;
  confirmed: boolean;
  checkAgainst: string;
}

export const refOf = (f: Figure): CheckRef => ({
  figureId: f.id,
  figure: f.shown ?? (f.max !== undefined ? `${f.value} to ${f.max} mm` : `${f.value} mm`),
  source: f.source,
  url: f.url,
  confirmed: f.confirmed,
  checkAgainst: f.checkAgainst,
});
