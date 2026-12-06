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

/**
 * Dock bumpers, as a dock face elevation draws them and the bill of materials counts them: two to a dock door,
 * either side of the leveller with their tops at the dock height. The projection was read in its source; the face
 * size is a planning figure.
 */
export const DOCK_BUMPER = {
  widthMm: 250,
  heightMm: 500,
  projectionMm: 102,
  /** Between the leveller's side and a bumper. */
  gapMm: 50,
  sources: [
    { title: `${MHI}: bumpers are 4 in (102 mm) deep, and a standard 16 in lip projects 12 in beyond them`, url: MHI_URL, confirmed: true },
    { title: 'Planning figure: a laminated rubber bumper 250 mm wide and 500 mm high (about 10 by 20 in), either side of the leveller, its top at the dock height; check against the leveller maker\'s drawings', confirmed: false },
  ],
};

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
  dockLip: {
    id: 'dock.lip', name: 'leveller lip past the bumpers', value: 305,
    shown: 'The lip reaches 12 in (305 mm) past the 4 in (102 mm) bumpers and must rest at least 4 in (102 mm) inside the trailer',
    source: `${MHI}: a standard 16 in lip projects 12 in beyond the bumpers, and must reach at least 4 in into the truck (ANSI MH30.1); bumpers are 4 in. FinnDraw takes the 8 in (203 mm) between as the most one back corner of a trailer can stand further out than the other, and 12 in from the wall face as the furthest the back can stop`, url: MHI_URL, confirmed: true,
    checkAgainst: 'your leveller maker\'s lip and bumper dimensions',
  },
  sealEdgeOfDock: {
    id: 'dock.seal-eod', name: 'seal projection for an edge-of-dock leveller, minimum', value: 508,
    source: 'MHI LODEM, Dock Seals and Shelters 101: edge-of-dock levellers need a 20 in seal, read in a search summary of the guide, not the guide itself', url: 'https://og.mhi.org/downloads/industrygroups/lodem/dock_seals_and_shelters_101.pdf', confirmed: false,
    checkAgainst: 'the seal and leveller makers\' drawings',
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
  apronNa: {
    id: 'yard.apron.na', name: 'apron in front of dock doors', value: 2, regions: ['na'],
    shown: 'Twice the longest vehicle, plus 5 to 15 ft (1.5 to 4.6 m) by door centres',
    source: 'Rite-Hite, Loading Dock Design part 1 (2012), quoting the American Trucking Associations: the drive approach is twice the longest tractor-trailer plus 5 to 15 ft depending on door centres (a 75 ft rig on 12 ft centres needs 165 ft). FinnDraw takes 15 ft at 12 ft centres or less and 5 ft at 14 ft or more, in a straight line between',
    url: 'https://www.ritehite.com/en/AM/News/2012/Blog/Loading-Dock-Design-Pt1', confirmed: true,
    checkAgainst: 'swept path software for your vehicles, door centres and approach, and MHI\'s Dock Planning 101',
  },
  apronEu: {
    id: 'yard.apron.eu', name: 'apron in front of dock doors', value: 25000, regions: ['eu', 'uk', 'apac', 'latam', 'mena'],
    shown: '25 m for a 16.5 m articulated lorry: its length plus 8.5 m',
    source: 'ARMO, Industrial Loading Bay Planning Manual (MdP-2017), p.7, articulated lorry: 18 m from the dock wall to the front of a parked vehicle and 25 m to the circulation lane. FinnDraw scales it to other vehicles as their length plus 8.5 m',
    url: 'https://www.armoweb.it/wp-content/uploads/2018/03/Guida-al-punto-di-carico_MdP2017-ING.pdf', confirmed: true,
    checkAgainst: 'swept path software for your vehicles and approach, and the dock maker\'s planning guide',
  },
  bayWidthNa: {
    id: 'yard.bay-width.na', name: 'truck stall width, minimum', value: 3658, regions: ['na'],
    source: 'FHWA Truck Parking Development Handbook (2022), table 6, from the California Highway Design Manual: long vehicle stalls at least 12 ft wide; back-in slots at warehouses are often 15 to 20 ft',
    url: 'https://www.governmentattic.org/51docs/FHWATrkPkgHdbk2022.pdf', confirmed: true,
    checkAgainst: 'the local zoning or parking code',
  },
  bayWidthEu: {
    id: 'yard.bay-width.eu', name: 'lorry bay width, minimum', value: 3500, regions: ['eu', 'uk', 'apac', 'latam', 'mena'],
    source: 'Thurrock Council, Parking Design and Development Standards (2022), table 1: an articulated lorry bay is 17.0 by 3.5 m. A UK council\'s standard; no EU-wide figure was found',
    url: 'https://www.thurrock.gov.uk/sites/default/files/assets/documents/parking-strategy-standards-2022-v02.pdf', confirmed: true,
    checkAgainst: 'the local authority\'s parking standards',
  },
  bayLengthNa: {
    id: 'yard.bay-length.na', name: 'stall length for a tractor-trailer, minimum', value: 22555, regions: ['na'],
    source: 'FHWA Truck Parking Development Handbook (2022), table 7: a straight back-in stall for a WB-67 is 74 ft deep',
    url: 'https://www.governmentattic.org/51docs/FHWATrkPkgHdbk2022.pdf', confirmed: true,
    checkAgainst: 'the local zoning or parking code',
  },
  bayLengthEu: {
    id: 'yard.bay-length.eu', name: 'lorry bay length, minimum', value: 17000, regions: ['eu', 'uk', 'apac', 'latam', 'mena'],
    source: 'Thurrock Council, Parking Design and Development Standards (2022), table 1: an articulated lorry bay is 17.0 by 3.5 m',
    url: 'https://www.thurrock.gov.uk/sites/default/files/assets/documents/parking-strategy-standards-2022-v02.pdf', confirmed: true,
    checkAgainst: 'the local authority\'s parking standards',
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
  // A logger 0.6 m below the ceiling when the last is further down than the mapping check's 1.2 m.
  if (hs[hs.length - 1] < ceilingMm - 1200) hs.push(top);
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
