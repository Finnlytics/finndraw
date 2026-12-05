import type { BinRules, BinType, RackingType, TemperatureRange, TemperatureZone, WmsZoneType, Zone, ZoneType } from './types';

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

export const RACKING_LABELS: Record<RackingType, string> = {
  selective_pallet: 'Selective pallet racking',
  drive_in: 'Drive-in racking',
  push_back: 'Push-back racking',
  pallet_flow: 'Pallet flow racking',
  cantilever: 'Cantilever racking',
  shelving: 'Shelving',
  very_narrow_aisle: 'Very narrow aisle racking',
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
};

/** The rules every bin starts from, before the zone, run, level and overrides change them. */
export const BASE_BIN_RULES: Required<Omit<BinRules, 'temperatureZone' | 'maxVolumeCbm' | 'maxWeightKg' | 'maxPalletPositions'>> = {
  binType: 'pallet',
  singleOwner: false,
  singleLot: false,
  singleExpiry: false,
  hazmatCertified: false,
};
