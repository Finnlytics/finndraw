import type { BinRules, BinType, DoorType, ElementType, RackingType, TemperatureRange, TemperatureZone, WmsZoneType, Zone, ZoneType } from './types';

/** What a zone type means for FinnWMS when the zone doesn't say otherwise. */
export interface ZoneSettings {
  wmsZoneType: WmsZoneType;
  temperatureZone?: TemperatureZone;
  temperatureRangeC?: TemperatureRange;
  pickable: boolean;
  allocatable: boolean;
  quarantine: boolean;
  restrictedAccess: boolean;
  hazmatCertified: boolean;
}

/**
 * FinnWMS holds ambient at 15 to 25°C, refrigerated at 2 to 8°C and frozen at -25 to -15°C until a
 * site maps its own (StorageConditions in FinnWMS). The ranges here match.
 */
export const TEMPERATURE_RANGES: Record<TemperatureZone, TemperatureRange> = {
  ambient: { minC: 15, maxC: 25 },
  refrigerated: { minC: 2, maxC: 8 },
  frozen: { minC: -25, maxC: -15 },
};

const storage = (temperatureZone?: TemperatureZone): ZoneSettings => ({
  wmsZoneType: 'bulk_storage',
  temperatureZone,
  temperatureRangeC: temperatureZone && TEMPERATURE_RANGES[temperatureZone],
  pickable: true,
  allocatable: true,
  quarantine: false,
  restrictedAccess: false,
  hazmatCertified: false,
});

const held = (wmsZoneType: WmsZoneType, quarantine: boolean): ZoneSettings => ({
  ...storage(),
  wmsZoneType,
  pickable: false,
  allocatable: false,
  quarantine,
});

export const ZONE_DEFAULTS: Record<ZoneType, ZoneSettings> = {
  ambient: storage('ambient'),
  chilled: storage('refrigerated'),
  frozen: storage('frozen'),
  quarantine: held('quarantine', true),
  returns: held('returns', false),
  // FinnWMS's own unknown goods zone: stock of a product it doesn't know yet goes there and isn't
  // allocatable until the product is known (open_tms #186).
  unknown_goods: held('unknown_goods', false),
  restricted: { ...storage(), restrictedAccess: true },
  staging: held('staging', false),
  cross_dock: held('cross_dock', false),
  hazardous: { ...storage(), restrictedAccess: true, hazmatCertified: true },
  pick: { ...storage(), wmsZoneType: 'pick_face' },
  bulk: storage(),
  receiving: held('receiving', false),
  packing: held('packing', false),
  dispatch: held('shipping_dock', false),
};

export const ZONE_LABELS: Record<ZoneType, string> = {
  ambient: 'Ambient',
  chilled: 'Chilled',
  frozen: 'Frozen',
  quarantine: 'Quarantine',
  returns: 'Returns',
  unknown_goods: 'Unknown goods',
  restricted: 'Restricted (cage or vault)',
  staging: 'Staging',
  cross_dock: 'Cross dock',
  hazardous: 'Hazardous',
  pick: 'Pick',
  bulk: 'Bulk storage',
  receiving: 'Receiving',
  packing: 'Packing',
  dispatch: 'Dispatch',
};

/** A zone's settings with the type's defaults filled in. */
export function zoneSettings(zone: Zone): ZoneSettings {
  const d = ZONE_DEFAULTS[zone.zoneType];
  const temperatureZone = zone.temperatureZone ?? d.temperatureZone;
  return {
    wmsZoneType: zone.wmsZoneType ?? d.wmsZoneType,
    temperatureZone,
    temperatureRangeC: zone.temperatureRangeC ?? (temperatureZone ? TEMPERATURE_RANGES[temperatureZone] : undefined),
    pickable: zone.pickable ?? d.pickable,
    allocatable: zone.allocatable ?? d.allocatable,
    quarantine: zone.quarantine ?? d.quarantine,
    restrictedAccess: zone.restrictedAccess ?? d.restrictedAccess,
    hazmatCertified: zone.hazmatCertified ?? d.hazmatCertified,
  };
}

/** What each element type is called, for the properties, a sheet's legend and lists of changes. */
export const ELEMENT_LABELS: Record<ElementType, string> = {
  building: 'Building', wall: 'Wall', column: 'Column', column_grid: 'Column grid', door: 'Door', zone: 'Zone',
  racking_run: 'Racking run', aisle: 'Aisle', gate: 'Gate', parking: 'Parking', trailer_bays: 'Trailer bays',
  marshalling_lanes: 'Marshalling lanes', road: 'Road', mapping_study: 'Temperature mapping study', mezzanine: 'Mezzanine',
  conveyor: 'Conveyor', equipment: 'Equipment', area: 'Area', underlay: 'Picture to trace over', cad_underlay: 'Drawing to trace over',
  kerb: 'Kerb', swept_path: 'Swept path', dimension: 'Dimension',
};

export const DOOR_TYPE_LABELS: Record<DoorType, string> = {
  dock: 'Dock door', roller_shutter: 'Roller shutter door', personnel: 'Personnel door', high_speed: 'High speed door',
  strip_curtain: 'Strip curtain', cold_room: 'Cold room door',
};

export const RACKING_LABELS: Record<RackingType, string> = {
  selective_pallet: 'Selective pallet racking',
  drive_in: 'Drive-in racking',
  push_back: 'Push-back racking',
  pallet_flow: 'Pallet flow racking',
  cantilever: 'Cantilever racking',
  shelving: 'Shelving',
  very_narrow_aisle: 'Very narrow aisle racking',
  carton_flow: 'Carton flow racking',
  pallet_shuttle: 'Pallet shuttle racking',
  drive_through: 'Drive-through racking',
  mobile: 'Mobile racking',
};

/** Typical sizes for each racking type, used when a run isn't made from a library component. */
export interface RackingPreset {
  bayWidthMm: number;
  depthMm: number;
  uprightHeightMm: number;
  levelHeightsMm: number[];
  positionsPerLevel: number;
  palletsDeep: number;
  flueGapMm: number;
  /** Aisle width the type is normally worked with. */
  aisleWidthMm: number;
  binType: BinType;
  maxWeightKg: number;
}

export const RACKING_PRESETS: Record<RackingType, RackingPreset> = {
  selective_pallet: {
    bayWidthMm: 2700, depthMm: 1100, uprightHeightMm: 8000, levelHeightsMm: [0, 1800, 3600, 5400],
    positionsPerLevel: 3, palletsDeep: 1, flueGapMm: 300, aisleWidthMm: 3200, binType: 'pallet', maxWeightKg: 1000,
  },
  very_narrow_aisle: {
    bayWidthMm: 2700, depthMm: 1100, uprightHeightMm: 12000, levelHeightsMm: [0, 1900, 3800, 5700, 7600, 9500],
    positionsPerLevel: 3, palletsDeep: 1, flueGapMm: 300, aisleWidthMm: 1800, binType: 'pallet', maxWeightKg: 1000,
  },
  drive_in: {
    bayWidthMm: 1500, depthMm: 6000, uprightHeightMm: 7000, levelHeightsMm: [0, 1800, 3600, 5400],
    positionsPerLevel: 1, palletsDeep: 5, flueGapMm: 300, aisleWidthMm: 3500, binType: 'pallet', maxWeightKg: 1000,
  },
  push_back: {
    bayWidthMm: 1500, depthMm: 3700, uprightHeightMm: 7000, levelHeightsMm: [0, 1800, 3600, 5400],
    positionsPerLevel: 1, palletsDeep: 3, flueGapMm: 300, aisleWidthMm: 3200, binType: 'pallet', maxWeightKg: 1000,
  },
  pallet_flow: {
    bayWidthMm: 1500, depthMm: 8000, uprightHeightMm: 6000, levelHeightsMm: [0, 1900, 3800],
    positionsPerLevel: 1, palletsDeep: 6, flueGapMm: 0, aisleWidthMm: 3200, binType: 'pallet', maxWeightKg: 1000,
  },
  cantilever: {
    bayWidthMm: 2000, depthMm: 1200, uprightHeightMm: 5000, levelHeightsMm: [0, 1600, 3200],
    positionsPerLevel: 1, palletsDeep: 1, flueGapMm: 300, aisleWidthMm: 3500, binType: 'shelf', maxWeightKg: 1500,
  },
  shelving: {
    bayWidthMm: 1000, depthMm: 500, uprightHeightMm: 2400, levelHeightsMm: [100, 500, 900, 1300, 1700, 2100],
    positionsPerLevel: 2, palletsDeep: 1, flueGapMm: 0, aisleWidthMm: 1200, binType: 'shelf', maxWeightKg: 100,
  },
  // The four below are planning values from the research backlog (components/racking), not makers' figures.
  // Carton flow: each lane on a level is a shelf location, cartons deep; maxWeightKg is a carton.
  carton_flow: {
    bayWidthMm: 2400, depthMm: 2400, uprightHeightMm: 2100, levelHeightsMm: [300, 700, 1100, 1500],
    positionsPerLevel: 6, palletsDeep: 6, flueGapMm: 0, aisleWidthMm: 1200, binType: 'shelf', maxWeightKg: 15,
  },
  pallet_shuttle: {
    bayWidthMm: 1450, depthMm: 12400, uprightHeightMm: 9000, levelHeightsMm: [0, 1800, 3600, 5400, 7200],
    positionsPerLevel: 1, palletsDeep: 10, flueGapMm: 300, aisleWidthMm: 3200, binType: 'pallet', maxWeightKg: 1000,
  },
  drive_through: {
    bayWidthMm: 1500, depthMm: 7400, uprightHeightMm: 7000, levelHeightsMm: [0, 1800, 3600, 5400],
    positionsPerLevel: 1, palletsDeep: 6, flueGapMm: 300, aisleWidthMm: 3500, binType: 'pallet', maxWeightKg: 1000,
  },
  // Selective racking on bases: the first level stands on the base, MOBILE_BASE_MM up.
  mobile: {
    bayWidthMm: 2800, depthMm: 1100, uprightHeightMm: 8000, levelHeightsMm: [150, 1950, 3750, 5550],
    positionsPerLevel: 3, palletsDeep: 1, flueGapMm: 200, aisleWidthMm: 3200, binType: 'pallet', maxWeightKg: 1000,
  },
};

/**
 * The racking type each type is drawn as by a reader that doesn't know it, nearest first. FinnWMS's copy of this code
 * (open_tms #217) has the same table for the types it doesn't know yet; anything else falls back to selective.
 */
export const RACKING_FALLBACKS: Partial<Record<string, RackingType>> = {
  carton_flow: 'shelving',
  pallet_shuttle: 'drive_in',
  drive_through: 'drive_in',
  mobile: 'selective_pallet',
};

/** The racking type a run is drawn as: its own when it's known, else the nearest, else selective. */
export function rackingShape(type: string): RackingType {
  const own = (o: object) => Object.prototype.hasOwnProperty.call(o, type);
  if (own(RACKING_PRESETS)) return type as RackingType;
  return (own(RACKING_FALLBACKS) && RACKING_FALLBACKS[type]) || 'selective_pallet';
}

/** Typical sizes for a racking type, through rackingShape for one this version doesn't know (a newer file). */
export const rackingPreset = (type: string): RackingPreset => RACKING_PRESETS[rackingShape(type)];

/** The rules every bin starts from, before the zone, run, level and overrides change them. */
export const BASE_BIN_RULES: Required<Omit<BinRules, 'temperatureZone' | 'maxVolumeCbm' | 'maxWeightKg' | 'maxPalletPositions'>> = {
  binType: 'pallet',
  singleOwner: false,
  singleLot: false,
  singleExpiry: false,
  hazmatCertified: false,
};
