/**
 * The FinnDraw layout format, version 1: the contract between FinnDraw and FinnWMS.
 *
 * Every length is in millimetres. Plan coordinates are x (east) and y (north) with z up, so a
 * plan drawn with north at the top reads the right way round. Angles are degrees, anticlockwise.
 * Every element has an id that stays the same for its whole life, so a changed design re-imports
 * as an update rather than a new set of records.
 *
 * The JSON Schema in schema/layout.v1.schema.json describes the same shape; the tests check that
 * layouts built with these types pass it.
 */

export const LAYOUT_FORMAT = 'finndraw.layout';
export const LAYOUT_VERSION = 1;

/** A plan point in millimetres: [x, y]. */
export type Point = [number, number];

export interface Layout {
  format: typeof LAYOUT_FORMAT;
  version: typeof LAYOUT_VERSION;
  id: string;
  name: string;
  units: 'mm';
  site: Site;
  addressing: Addressing;
  elements: Element[];
  meta?: LayoutMeta;
  /** The drawing's revisions, oldest first. The title block of a printed sheet shows the latest. Added within v1. */
  revisions?: Revision[];
  /** Printable sheets of the plan, each with its paper, scale, title block and what it leaves out. Added within v1. */
  sheets?: Sheet[];
  /** A company's own title block for every printed sheet. Added within v1. */
  titleBlock?: TitleBlock;
}

/** A company's own title block on printed sheets: its name, logo, address and fields of its own. */
export interface TitleBlock {
  company?: string;
  /** The company's logo, read in the browser and kept in the layout as a data: URL, with its size in pixels. */
  logo?: { dataUrl: string; widthPx: number; heightPx: number };
  /** Lines under the name: address, phone, web. Up to four. */
  lines?: string[];
  /** Fields of its own, such as Checked by, Approved by, Project or Client. Up to four. */
  fields?: { label: string; value: string }[];
  /** In place of the note at the foot of the title block ("Check dimensions on site"). */
  note?: string;
}

/**
 * Another view on a sheet beside the plan: a racking run's elevation, seen from its front or back, a picture of the
 * 3D view from a direction, a section through the building, a detail of the plan at a larger scale, a building
 * face (a dock face) or wall seen square on, or a temperature mapping study's results. Added within v1; section,
 * detail, face and results were added later in v1.
 */
export interface SheetPanel {
  kind: 'elevation' | '3d' | 'section' | 'detail' | 'face' | 'results';
  /** For an elevation: the racking run. */
  runId?: string;
  /** For an elevation: the face it's seen from. For a wall's face elevation: its right (front) or left (back). Default front. */
  face?: 'front' | 'back';
  /** The view's title on the sheet. Default from what it shows. */
  title?: string;
  /** For 3D: the direction looked from, degrees anticlockwise from east (default -115), and how far down (default 35). */
  yawDeg?: number;
  pitchDeg?: number;
  /** For a section: the cut on the plan, from one point to the other, looking to its left. */
  from?: Point;
  to?: Point;
  /** For a section: how far beyond the cut it draws what's seen. Default 6000. */
  depthMm?: number;
  /** For a detail: the middle of the plan area it shows, and that area's width. Default 8000 wide. */
  center?: Point;
  widthMm?: number;
  /** For a detail: its scale's denominator, 20 for 1:20. Default the largest standard scale its width fits at. */
  scale?: number;
  /**
   * For a detail: drawn in a circle on the plan and on the sheet, or in a rectangle the shape of its view. Default
   * rectangle, so a file from before circles opens as it did. Added later in v1.
   */
  shape?: 'rectangle' | 'circle';
  /** For a face elevation: a building and the edge of its outline, or a wall element. */
  buildingId?: string;
  edge?: number;
  wallId?: string;
  /** For a section or detail: its mark on the plan (A for section A-A, 1 for detail 1). Default by order on the sheet. */
  label?: string;
  /** For a study's results: the mapping study. Added later in v1, as are the fields after it. */
  studyId?: string;
  /**
   * For a study's results: what the heat map over its zone on the plan shows: the study's highest reading at each
   * position (the default), its mean or lowest, the readings at `heatAt`, or no heat map.
   */
  heatMap?: 'max' | 'mean' | 'min' | 'time' | 'none';
  /** For a heat map at a time: the time, ISO 8601 with its offset or Z. */
  heatAt?: string;
  /** For a study's results: the heat map at one logger height, the nth from the bottom (1 is the lowest). Default every height. */
  heatHeight?: number;
  /** For a study's results: the heat map's colours across the zone's temperature range (the default) or the readings' own. */
  heatScale?: 'range' | 'readings';
  /** For a study's results: a chart of every logger's readings, when there's room for it. Default true. */
  chart?: boolean;
}

/** One revision of the drawing, as a revision list on a drawing has it. */
export interface Revision {
  /** As the drawing office numbers them: A, B, C or P01, P02, say. */
  number: string;
  /** ISO 8601 date, YYYY-MM-DD. */
  date: string;
  /** Who made the change, often initials. */
  by?: string;
  description: string;
}

export const PAPER_SIZES = ['A4', 'A3', 'A2', 'A1', 'A0', 'ANSI_A', 'ANSI_B', 'ANSI_C', 'ANSI_D', 'ANSI_E'] as const;
export type PaperSize = (typeof PAPER_SIZES)[number];

/**
 * A printable sheet of the plan: the paper, its scale (1:scale, or 0 to fit the largest standard scale that does),
 * the title block's fields and the element types left off it.
 */
export interface Sheet {
  id: string;
  /** The drawing's title in the title block, e.g. "Racking layout". */
  title: string;
  paper: PaperSize;
  orientation: 'landscape' | 'portrait';
  /** The scale's denominator: 100 for 1:100. 0 fits the plan to the sheet at a standard scale. */
  scale: number;
  /** Colour, or black and white. */
  colour: boolean;
  /** The drawing number in the title block. */
  drawingNumber?: string;
  drawnBy?: string;
  /** Element types not drawn on this sheet (racking only, yard only). */
  hiddenTypes?: ElementType[];
  /** The plan point at the middle of the drawing area. Default the middle of what's drawn. */
  center?: Point;
  /** Show the legend. Default true. */
  legend?: boolean;
  /** More views beside the plan, up to three. */
  panels?: SheetPanel[];
}

export interface LayoutMeta {
  createdWith?: string;
  createdAt?: string;
  updatedAt?: string;
  notes?: string;
  /** The brief a generated site was laid out from (generateSite), so it can be laid out again. */
  generatedFrom?: unknown;
}

export interface Site {
  id: string;
  name: string;
  /** FinnWMS facility code, if the site already has one. */
  facilityCode?: string;
  /** Where the plan's 0,0 is on Earth, when known. */
  origin?: { latitude: number; longitude: number };
  /** Direction of true north on the plan, degrees anticlockwise from +y. */
  northDeg?: number;
  /** The site boundary, if drawn. */
  boundary?: Point[];
  /**
   * Where the site is, for checks whose figures differ by region (dock heights, door centres,
   * door widths). na is North America; eu and uk are Europe and the UK.
   */
  region?: SiteRegion;
  /**
   * The largest vehicle the yard is designed for, used by the apron depth and trailer bay checks.
   * When missing, the region's usual one: a 16.5 m articulated lorry in Europe and the UK, a 53 ft
   * tractor-trailer in North America.
   */
  designVehicle?: VehicleProfile;
  /**
   * The site's time zone, an IANA name such as Europe/London: the zone offered first for logger
   * files that don't say theirs, and the one a mapping study's times are shown in.
   */
  timeZone?: string;
}

export const SITE_REGIONS = ['na', 'eu', 'uk', 'apac', 'latam', 'mena'] as const;
export type SiteRegion = (typeof SITE_REGIONS)[number];

/**
 * How bins derived from racking are labelled. The pattern takes {aisle}, {bay}, {level},
 * {position}, {levelLetter}, {positionLetter} and {run}; `:n` pads a number to n digits,
 * so `{bay:3}` gives `007`.
 */
export interface Addressing {
  pattern: string;
}

export const DEFAULT_ADDRESS_PATTERN = '{aisle}-{bay:2}-{levelLetter}{position}';

export type Element =
  | Building
  | Wall
  | Column
  | ColumnGrid
  | Door
  | Zone
  | RackingRun
  | Aisle
  | Gate
  | Parking
  | TrailerBays
  | MarshallingLanes
  | Road
  | MappingStudy
  | Mezzanine
  | Conveyor
  | Equipment
  | Area
  | Underlay
  | CadUnderlay
  | Kerb
  | SweptPath
  | Dimension;

export type ElementType = Element['type'];

interface Base {
  id: string;
  name?: string;
  /** The library component this element was made from, if any (components/<family>/<id>.json). */
  componentId?: string;
  notes?: string;
}

export interface Building extends Base {
  type: 'building';
  /** Outline of the outside of the walls, anticlockwise or clockwise. Edges are numbered from 0, edge i runs from point i to point i+1. */
  outline: Point[];
  heightMm: number;
  wallThicknessMm: number;
  /** Present when the building has ceiling sprinklers; used to check the clearance above racking and the flue spaces. */
  sprinklers?: Sprinklers;
}

export interface Sprinklers {
  /** Height of the ceiling sprinkler deflectors above the floor. When missing, checks take 300 mm below the building height and say so. */
  deflectorHeightMm?: number;
  /** In-rack sprinklers are fitted. */
  inRack?: boolean;
}

/** A wall inside or alongside a building, from start to end. */
export interface Wall extends Base {
  type: 'wall';
  start: Point;
  end: Point;
  thicknessMm: number;
  heightMm: number;
  /** A fire wall, cold room wall or cage. Only used for the drawing. */
  wallType?: 'partition' | 'fire' | 'insulated' | 'mesh';
}

export interface Column extends Base {
  type: 'column';
  /** The middle of the column. */
  position: Point;
  /** Along the column's own x, which is turned by rotationDeg. */
  widthMm: number;
  depthMm: number;
  heightMm: number;
  /** Turned anticlockwise about its middle, degrees. Default 0, square to the plan. */
  rotationDeg?: number;
}

/** A regular grid of columns: countX by countY, spaced from the origin along the rotated axes. */
export interface ColumnGrid extends Base {
  type: 'column_grid';
  origin: Point;
  rotationDeg: number;
  countX: number;
  countY: number;
  spacingXMm: number;
  spacingYMm: number;
  widthMm: number;
  depthMm: number;
  heightMm: number;
}

export const DOOR_TYPES = ['dock', 'roller_shutter', 'personnel', 'high_speed', 'strip_curtain', 'cold_room'] as const;
export type DoorType = (typeof DOOR_TYPES)[number];

export const LEVELLER_TYPES = ['hydraulic_swing_lip', 'hydraulic_telescopic', 'mechanical', 'edge'] as const;
export type LevellerType = (typeof LEVELLER_TYPES)[number];

export const SHELTER_TYPES = ['shelter', 'seal', 'inflatable'] as const;
export type ShelterType = (typeof SHELTER_TYPES)[number];

/** A dock shelter or seal round a dock door's opening. */
export interface DockShelter {
  shelterType: ShelterType;
  /** How far it stands out from the wall's outside face. */
  projectionMm: number;
  /** Across the door. */
  widthMm: number;
  componentId?: string;
}

export const RESTRAINT_TYPES = ['rotating_hook', 'wheel_restraint', 'wheel_chock'] as const;
export type RestraintType = (typeof RESTRAINT_TYPES)[number];

/** What holds a vehicle at a dock door. */
export interface VehicleRestraint {
  restraintType: RestraintType;
  componentId?: string;
}

export interface Leveller {
  levellerType: LevellerType;
  lengthMm: number;
  widthMm: number;
  capacityKg?: number;
}

/**
 * A door in a building's outside wall, placed on edge `edge` of the outline with its centre
 * `offsetMm` along the edge from the edge's start point; or a door in a wall element (a cold
 * room's panels, say), with `wallId` and its centre `offsetMm` from the wall's start.
 */
export interface Door extends Base {
  type: 'door';
  buildingId?: string;
  edge?: number;
  /** The wall the door is in, for doors not in a building's outside wall. */
  wallId?: string;
  offsetMm: number;
  doorType: DoorType;
  widthMm: number;
  heightMm: number;
  /** FinnWMS door number, e.g. "D01". Dock doors become dock bins with this label. */
  doorNumber?: string;
  /** Height of the opening's sill above the yard; about 1200 for a dock door. */
  sillHeightMm?: number;
  /** Dock leveller inside a dock door, or null for none. */
  leveller?: Leveller | null;
  /** Dock shelter or seal around the opening. */
  shelter?: boolean;
  /** What the shelter or seal is, when known: its type, projection and width. Implies shelter. */
  dockShelter?: DockShelter;
  /** What holds the vehicle at the door, or null for nothing. */
  restraint?: VehicleRestraint | null;
  /** Bumpers either side of a dock door, their tops at the dock height. Default on for a dock door with a sill above the yard. */
  bumpers?: boolean;
  /** The zone the door opens onto inside the building (often a receiving, dispatch or cross dock zone). */
  opensOntoZoneId?: string;
  /** Whether goods come in, go out or both through this door. */
  direction?: 'inbound' | 'outbound' | 'both';
}

export const ZONE_TYPES = [
  'ambient',
  'chilled',
  'frozen',
  'quarantine',
  'returns',
  'unknown_goods',
  'restricted',
  'staging',
  'cross_dock',
  'hazardous',
  'pick',
  'bulk',
  'receiving',
  'packing',
  'dispatch',
] as const;
export type ZoneType = (typeof ZONE_TYPES)[number];

/** FinnWMS zone types (WmsVocabulary.ZoneTypes in FinnWMS). */
export const WMS_ZONE_TYPES = [
  'receiving',
  'bulk_storage',
  'pick_face',
  'staging',
  'packing',
  'shipping_dock',
  'quarantine',
  'inspection',
  'returns',
  'cross_dock',
  'unknown_goods',
] as const;
export type WmsZoneType = (typeof WMS_ZONE_TYPES)[number];

/** FinnWMS storage temperatures (WmsVocabulary.StorageTemperatures). */
export const TEMPERATURE_ZONES = ['ambient', 'refrigerated', 'frozen'] as const;
export type TemperatureZone = (typeof TEMPERATURE_ZONES)[number];

/** FinnWMS bin types (WmsVocabulary.BinTypes). */
export const BIN_TYPES = ['pallet', 'shelf', 'floor', 'dock_door', 'staging', 'pack_station'] as const;
export type BinType = (typeof BIN_TYPES)[number];

export interface TemperatureRange {
  minC: number;
  maxC: number;
}

/**
 * Rules FinnWMS keeps for a bin. Every field is optional: what's missing comes from the level,
 * then the run, then the zone's binRules, then the defaults.
 */
export interface BinRules {
  binType?: BinType;
  maxPalletPositions?: number;
  maxWeightKg?: number;
  maxVolumeCbm?: number;
  /** One owner's stock in the bin at a time. */
  singleOwner?: boolean;
  /** One lot in the bin at a time. */
  singleLot?: boolean;
  /** One expiry date in the bin at a time. */
  singleExpiry?: boolean;
  hazmatCertified?: boolean;
  /** Leave unset to inherit the zone's. */
  temperatureZone?: TemperatureZone;
}

/**
 * An area of floor with a purpose. The optional fields are what FinnWMS needs to set the zone up;
 * when they're missing they come from the zone type (see zoneDefaults).
 */
export interface Zone extends Base {
  type: 'zone';
  name: string;
  /** Short code for FinnWMS, e.g. "CH1". */
  code?: string;
  zoneType: ZoneType;
  polygon: Point[];
  /** FinnWMS zone type, if it should differ from the one the zone type implies. */
  wmsZoneType?: WmsZoneType;
  temperatureZone?: TemperatureZone;
  temperatureRangeC?: TemperatureRange;
  /** Stock here can be picked. */
  pickable?: boolean;
  /** Stock here can be allocated to orders. */
  allocatable?: boolean;
  /** A physical quarantine area: stock put here is held. */
  quarantine?: boolean;
  /** Only named people may go in (a cage or vault). */
  restrictedAccess?: boolean;
  hazmatCertified?: boolean;
  maxWeightKg?: number;
  maxVolumeCbm?: number;
  /** Defaults for the bins in this zone. */
  binRules?: BinRules;
}

export const RACKING_TYPES = [
  'selective_pallet',
  'drive_in',
  'push_back',
  'pallet_flow',
  'cantilever',
  'shelving',
  'very_narrow_aisle',
  'carton_flow',
  'pallet_shuttle',
  'drive_through',
  'mobile',
] as const;
export type RackingType = (typeof RACKING_TYPES)[number];

/** A pallet footprint. The id names the footprint (eur1, gma48x40); the name is a label. */
export interface PalletSpec {
  id: string;
  name?: string;
  lengthMm: number;
  widthMm: number;
  deckHeightMm?: number;
}

export interface RackLevel {
  /** Height of the load surface above the floor. The first level is usually 0, the floor. */
  heightMm: number;
  binRules?: BinRules;
}

export interface BinOverride {
  /** First and last bay, counted from 1. Leave out for every bay. */
  bays?: [number, number];
  /** Levels, counted from 1. Leave out for every level. */
  levels?: number[];
  /** Which face of a back-to-back run. Leave out for both. */
  face?: 'front' | 'back';
  rules: BinRules;
}

/**
 * A run of racking: `bays` bays side by side along the run, each `levels.length` levels high.
 *
 * `position` is the front left corner at floor level: standing in the aisle facing the racking,
 * bay 1 is on the left. The run goes along its local +x from there and back along local +y.
 * `rotationDeg` turns it about `position`. A back-to-back run has a second row behind the first,
 * across a flue gap, facing the other way.
 */
export interface RackingRun extends Base {
  type: 'racking_run';
  rackingType: RackingType;
  position: Point;
  rotationDeg: number;
  bays: number;
  bayWidthMm: number;
  depthMm: number;
  uprightHeightMm: number;
  levels: RackLevel[];
  configuration: 'single' | 'back_to_back';
  flueGapMm?: number;
  /** Positions side by side in a bay on each level: pallets for pallet racking, locations for shelving. */
  positionsPerLevel: number;
  /**
   * Pallets deep in each position: 1 for selective, more for drive-in, drive-through, shuttle, push-back and pallet
   * flow lanes. For carton flow, cartons deep in a lane.
   */
  palletsDeep?: number;
  /** The pallet the run is designed for. The bay width can be fitted to it (see fitBayWidth). */
  pallet?: PalletSpec;
  /** Which side of the pallet faces the aisle. */
  palletOrientation?: 'long_side_to_aisle' | 'short_side_to_aisle';
  /** Height of a loaded pallet, pallet included. Used to draw loads and to check the level gaps. */
  loadHeightMm?: number;
  /** Weight of one loaded pallet (a carton, for carton flow). A parameter of the load, not of the pallet type. */
  loadWeightKg?: number;
  /** The aisle the front faces. Its code goes into the bin addresses. */
  aisleId?: string;
  /** The aisle the back row faces, for back-to-back runs. */
  backAisleId?: string;
  /** Aisle code to use when no aisle is linked. */
  aisleCode?: string;
  backAisleCode?: string;
  /** Bay numbering for the front: first number and step (2 for odd or even numbering). */
  bayNumbering?: { start: number; step: number };
  backBayNumbering?: { start: number; step: number };
  /** The zone the bins belong to, if not the zone the run stands in. */
  zoneId?: string;
  /**
   * The mezzanine the run stands on. Its level heights are then measured from the top of the deck,
   * and its bins sit that much higher.
   */
  mezzanineId?: string;
  binRules?: BinRules;
  binOverrides?: BinOverride[];
  /** Lights on the pick face (or put face), one for each position on the levels that have them. */
  pickToLight?: PickToLight;
  /** What's fitted to the run besides frames and beams, for the bill of materials. Each has a default; see rackAccessories. */
  accessories?: RackAccessories;
}

export const DECKING_TYPES = ['none', 'mesh', 'timber', 'steel'] as const;
export type DeckingType = (typeof DECKING_TYPES)[number];

/**
 * Parts fitted to a racking run besides its frames and beams, for the bill of materials. Leave a field out for its
 * default (rackAccessories in bom.ts says what that is for each racking type).
 */
export interface RackAccessories {
  /** Decking panels on the beam levels, one for each position. Default none. */
  decking?: DeckingType;
  /** Two pallet supports (cross bars) on each position of each beam level. Default when the pallet doesn't reach from beam to beam. */
  palletSupports?: boolean;
  /** Row spacers joining the two rows of a back-to-back run. Default on for back-to-back runs. */
  rowSpacers?: boolean;
  /** A barrier at each end of the run that's open to the floor. Default on for racking worked by trucks. */
  endProtection?: boolean;
  /** A guard on each upright along a face worked by trucks. Default on for racking worked by trucks, except very narrow aisle racking, which has guide rails. */
  uprightGuards?: boolean;
  /** Floor anchors on each base plate. Default 2, a planning figure; 0 leaves anchors off the list. */
  anchorsPerBasePlate?: number;
  /** A load notice on each row's front, as EN 15635 asks for. Default on for racking with beams, rails or arms. */
  loadNotices?: boolean;
  /** Shims (packing plates) allowed for each base plate. Default 2, a planning allowance; 0 leaves them off the list. */
  shimsPerBasePlate?: number;
  /** Spine bracing at the back and plan bracing across the top, in a braced bay every few bays. Default on for drive-in, drive-through and shuttle racking. */
  downAisleBracing?: boolean;
  /** Frames bought in parts (two uprights and their bracing members) rather than assembled, for racking with beams. Default off. */
  framesInParts?: boolean;
}

export const PICK_LIGHT_TYPES = ['pick_to_light', 'put_to_light'] as const;
export type PickLightType = (typeof PICK_LIGHT_TYPES)[number];

/** Pick-to-light or put-to-light modules along a run's front: a light, button and display for each position. */
export interface PickToLight {
  lightType: PickLightType;
  /** What the module shows: just a light and button, digits (a quantity) or letters and digits. */
  display: 'none' | 'digits' | 'alphanumeric';
  /** The levels with lights, from 1. Leave out for every level. */
  levels?: number[];
  componentId?: string;
}

/** An aisle: a strip of floor along its centreline from start to end. */
export interface Aisle extends Base {
  type: 'aisle';
  /** The code in bin addresses, e.g. "01" or "A". */
  code: string;
  start: Point;
  end: Point;
  widthMm: number;
  /** The zone the aisle belongs to in FinnWMS, if not the zone it lies in. */
  zoneId?: string;
  /** The truck that works the aisle, used to check its width against the truck's turning space. */
  truck?: TruckProfile;
}

export const TRUCK_TYPES = [
  'counterbalance_3_wheel', 'counterbalance_4_wheel', 'reach', 'pallet_truck', 'stacker', 'order_picker_low',
  'order_picker_high', 'vna_turret',
] as const;
export type TruckType = (typeof TRUCK_TYPES)[number];

/**
 * A lift truck, as the inputs makers publish on their data sheets. Makers don't publish aisle
 * widths; FinnDraw works the right-angle stacking aisle out from these (see aisleNeeded).
 */
export interface TruckProfile {
  /** Names the profile, e.g. "reach-1.6t" or a maker's model. */
  id: string;
  name?: string;
  truckType: TruckType;
  /** Wa, the outer turning radius. */
  turningRadiusMm: number;
  /** x, the load distance: front axle centre to the fork face. */
  loadDistanceMm: number;
  /** b13, the inner turning radius, for four-wheel counterbalance trucks. */
  innerTurningRadiusMm?: number;
  truckWidthMm: number;
  /** Highest fork height. */
  maxLiftMm?: number;
  /** a, the clearance added to the turning space. Toyota uses 200 mm. */
  safetyClearanceMm?: number;
  /** The working aisle the maker gives, for guided trucks (very narrow aisle) where there's no formula. */
  workingAisleMm?: number;
}

export interface Gate extends Base {
  type: 'gate';
  position: Point;
  rotationDeg: number;
  widthMm: number;
  direction: 'in' | 'out' | 'both';
  code?: string;
  /** A gatehouse beside the gate. */
  gatehouse?: boolean;
}

/** A row of parking bays from position along local +x, each bay running back along +y. */
export interface Parking extends Base {
  type: 'parking';
  position: Point;
  rotationDeg: number;
  count: number;
  bayWidthMm: number;
  bayDepthMm: number;
  vehicle: 'car' | 'van' | 'hgv';
  code?: string;
}

/** A row of trailer bays in the yard, laid out like parking. */
export interface TrailerBays extends Base {
  type: 'trailer_bays';
  position: Point;
  rotationDeg: number;
  count: number;
  bayWidthMm: number;
  bayDepthMm: number;
  code?: string;
  /** The bays take whole vehicles, tractor and all, rather than trailers dropped on their own. */
  withTractor?: boolean;
}

/** Marshalling lanes where loads are assembled before loading, side by side along local +x. */
export interface MarshallingLanes extends Base {
  type: 'marshalling_lanes';
  position: Point;
  rotationDeg: number;
  count: number;
  laneWidthMm: number;
  laneLengthMm: number;
  code?: string;
  /** The dock door these lanes load through, if any. */
  doorId?: string;
}

export interface Road extends Base {
  type: 'road';
  points: Point[];
  widthMm: number;
  oneWay?: boolean;
}

export const LOGGER_PURPOSES = ['grid', 'door', 'cooling_unit', 'control_sensor', 'product', 'other'] as const;
export type LoggerPurpose = (typeof LOGGER_PURPOSES)[number];

/** One temperature logger in a mapping study: where it stands on the plan and how high. */
export interface MappingLogger {
  /** Stable, so results can be matched to the logger later. */
  id: string;
  /** What's written on the logger and the plan, e.g. "L03-2". Loggers at one position share the part before the dash. */
  label: string;
  position: Point;
  heightMm: number;
  /** Why it's there: the grid, or near a door, cooling unit or control sensor, as WHO asks. Default grid. */
  purpose?: LoggerPurpose;
}

/**
 * The plan for a temperature mapping study of a zone: where the loggers go and at what heights.
 * FinnDraw generates the grid from the WHO guidance (TRS 992 Annex 5, Supplement 8) and the
 * loggers can then be moved by hand. Results come later.
 */
export interface MappingStudy extends Base {
  type: 'mapping_study';
  name: string;
  /** The zone being mapped. */
  zoneId?: string;
  /** Spacing the grid was made with, 5000 to 10000 by the WHO guidance. */
  gridSpacingMm: number;
  /** Ceiling height used for the logger heights; when missing, the height of the building the zone is in. */
  ceilingHeightMm?: number;
  /** Planned length of the study: WHO gives 7 days for ambient stores and 24 to 72 hours for cold rooms. */
  durationHours?: number;
  loggers: MappingLogger[];
  /** Readings from the study's loggers, once it has been run. Kept in the layout file. */
  results?: MappingResults;
}

/**
 * Logger readings for a mapping study, each reading in seconds after `start`, so a week of readings
 * every few minutes stays compact. With `timeZone`, the readings are instants: `start` is in UTC and
 * the study shows its times in that zone. Without it (results kept before FinnDraw read time zones),
 * times are as the loggers wrote them, with no zone.
 */
export interface MappingResults {
  /** The time of the first reading of any logger: ISO 8601 date and time without a zone, in UTC when `timeZone` is set. */
  start: string;
  /** The zone the study's times are shown in: an IANA name such as Europe/London, UTC, or an offset such as +01:00. */
  timeZone?: string;
  series: LoggerReadings[];
}

export interface LoggerReadings {
  /** The MappingLogger these are from. */
  loggerId: string;
  /** Where they came from, such as the file name. */
  source?: string;
  /** The logger's serial number, when the file gave it. */
  serial?: string;
  /**
   * The zone the file's times were read in: an IANA name, UTC or an offset such as +01:00 (the
   * offsets found, comma separated, when each time carried its own).
   */
  timeZone?: string;
  /** True when the file said its zone; false when the person chose the zone the logger was set to. */
  zoneFromFile?: boolean;
  /** Seconds after the results' start, one per reading, in order. */
  t: number[];
  /** Temperature in °C, one per reading. */
  c: number[];
}

/** A side of a rectangular element, standing at its front (local -y) looking in. */
export type Side = 'front' | 'back' | 'left' | 'right';

/**
 * A flight of stairs up to a mezzanine, on one side, running out from the deck. `offsetMm` is along
 * the side from its end nearest the mezzanine's position (local x = 0 for front and back, y = 0 for
 * left and right) to the near edge of the flight.
 */
export interface Stair {
  side: Side;
  offsetMm: number;
  widthMm: number;
}

/**
 * A raised floor: a deck `widthMm` along local +x by `depthMm` along local +y from `position` (its
 * front left corner), with its top at `deckHeightMm`. Columns hold it up at `columnSpacingMm`.
 */
export interface Mezzanine extends Base {
  type: 'mezzanine';
  position: Point;
  rotationDeg: number;
  widthMm: number;
  depthMm: number;
  /** Height of the top of the deck above the floor. */
  deckHeightMm: number;
  deckThicknessMm?: number;
  /** Uniformly distributed load the deck is rated for. */
  loadKgPerM2?: number;
  columnSpacingMm?: number;
  stairs?: Stair[];
}

export const CONVEYOR_TYPES = ['roller', 'belt', 'spiral'] as const;
export type ConveyorType = (typeof CONVEYOR_TYPES)[number];

/**
 * A conveyor. Roller and belt conveyors run along `points` (two or more), with their bed at
 * `heightMm` at the start and `endHeightMm` at the end. A spiral conveyor stands at `points[0]`, its
 * centre, rising from `heightMm` to `endHeightMm` within `diameterMm`.
 */
export interface Conveyor extends Base {
  type: 'conveyor';
  conveyorType: ConveyorType;
  points: Point[];
  widthMm: number;
  heightMm: number;
  endHeightMm?: number;
  diameterMm?: number;
  /** Which way goods travel: along the points (forward) or back. */
  direction?: 'forward' | 'reverse';
  /** A sorter: the conveyor sorts onto chutes or spurs along it. */
  sorter?: Sorter;
}

export const SORTER_TYPES = ['sliding_shoe', 'cross_belt', 'tilt_tray', 'pop_up_wheel'] as const;
export type SorterType = (typeof SORTER_TYPES)[number];

/**
 * A sorter along a conveyor's points, with its sort destinations (chutes or spurs) set out at a spacing along the line,
 * on one side or both. Draw a loop sorter (cross-belt, tilt-tray) with its last point on its first.
 */
export interface Sorter {
  sorterType: SorterType;
  /** How many sort destinations, on both sides together. */
  destinations: number;
  /** Which side of the line they're on, looking the way goods travel along the points. */
  destinationSide: 'left' | 'right' | 'both';
  /** Centre to centre along the line, between destinations on the same side. */
  destinationSpacingMm: number;
  /** How far each chute or spur reaches out from the sorter's edge. */
  chuteLengthMm: number;
  chuteWidthMm: number;
  /** The first destination's centre, along the line from its first point. Default one spacing in. */
  firstDestinationMm?: number;
  /** A planned rate in items an hour, for reference: FinnDraw doesn't check it. */
  ratePerHour?: number;
  /** Starts the labels of its destinations' bins in FinnWMS (SRT-01, SRT-02...). Default SRT, then SRT2 for a second sorter. */
  code?: string;
  componentId?: string;
}

export const EQUIPMENT_TYPES = ['packing_bench', 'charger', 'sprinkler_tank', 'plant', 'workstation', 'bollard', 'barrier', 'other'] as const;
export type EquipmentType = (typeof EQUIPMENT_TYPES)[number];

/**
 * A piece of equipment standing on the floor: a packing bench, a battery charger, a sprinkler
 * tank. `position` is its centre; it is `widthMm` along local x and `depthMm` along local y, or
 * round (`shape: cylinder`, `widthMm` across). Packing benches become pack station bins in FinnWMS.
 */
export interface Equipment extends Base {
  type: 'equipment';
  equipmentType: EquipmentType;
  position: Point;
  rotationDeg: number;
  widthMm: number;
  depthMm: number;
  heightMm: number;
  shape?: 'box' | 'cylinder';
  /** Code for FinnWMS, for equipment that becomes a bin (a packing bench). */
  code?: string;
}

export const AREA_TYPES = ['mhe_charging', 'ante_room', 'office', 'plant', 'welfare', 'other'] as const;
export type AreaType = (typeof AREA_TYPES)[number];

/**
 * An area of floor that isn't for stock: an MHE charging area, an ante room, an office or plant.
 * FinnWMS doesn't get these as zones.
 */
export interface Area extends Base {
  type: 'area';
  areaType: AreaType;
  polygon: Point[];
  /** Height of the room, for areas that are rooms (an ante room). */
  heightMm?: number;
  /** For an ante room or other conditioned area. */
  temperatureRangeC?: TemperatureRange;
  /** Battery chargers, for a charging area. */
  chargers?: number;
}

/**
 * A picture laid under the plan to trace over: a floor plan, a drawing or an aerial screenshot. It's
 * for drawing only; the checks, FinnWMS and the 3D view leave it out. The picture's bottom left
 * corner sits at `position`, each of its pixels is `mmPerPx` millimetres across, and it turns by
 * `rotationDeg` about `position`.
 */
export interface Underlay extends Base {
  type: 'underlay';
  image: UnderlayImage;
  position: Point;
  rotationDeg: number;
  mmPerPx: number;
  /** How solid it's drawn, 0 to 1. Default 0.5. */
  opacity?: number;
  /** Can't be picked or moved on the plan, so it stays put while you draw over it. */
  locked?: boolean;
  /** Not drawn. */
  hidden?: boolean;
}

export interface UnderlayImage {
  /** The name of the file it came from. */
  fileName?: string;
  /** image/png, image/jpeg or image/webp. */
  mediaType: string;
  widthPx: number;
  heightPx: number;
  /**
   * The picture itself, as a base64 data: URL. Left out when the picture is kept out of the file,
   * and the editor then asks for the file again.
   */
  dataUrl?: string;
}

/**
 * Lines from a CAD drawing (a DXF file) laid under the plan to trace over. Like a picture it's for
 * drawing only: the checks, FinnWMS and the 3D view's model leave it out. Geometry is kept in the
 * drawing's own units, measured from `source.origin` (a corner of the drawing in its own
 * coordinates), so the scale can be changed without touching it. The point `source.origin` sits at
 * plan `position`, each drawing unit is `mmPerUnit` millimetres, and it turns by `rotationDeg`
 * about `position`.
 */
export interface CadUnderlay extends Base {
  type: 'cad_underlay';
  source: CadSource;
  position: Point;
  rotationDeg: number;
  mmPerUnit: number;
  /** The drawing's layers, in the order paths refer to them. */
  layers: CadLayer[];
  /** Lines and polylines, with arcs and curves already turned into short straight pieces. */
  paths: CadPath[];
  circles?: CadCircle[];
  texts?: CadText[];
  /** How solid it's drawn, 0 to 1. Default 0.7. */
  opacity?: number;
  locked?: boolean;
  hidden?: boolean;
}

export interface CadSource {
  /** The name of the file it came from. */
  fileName?: string;
  /** The units the drawing was read in, such as "millimetres" or "feet". */
  units: string;
  /** Where the units came from: the file's header, a guess from the drawing's size, or the person. */
  unitsFrom: 'file' | 'guess' | 'person';
  /** The drawing's own coordinates of the point placed at the element's position. */
  origin: Point;
}

export interface CadLayer {
  name: string;
  hidden?: boolean;
}

export interface CadPath {
  /** Index into the element's layers. */
  layer: number;
  closed?: boolean;
  /** x and y pairs one after another, in drawing units from the origin. */
  points: number[];
}

export interface CadCircle {
  layer: number;
  center: Point;
  radius: number;
}

export interface CadText {
  layer: number;
  at: Point;
  text: string;
  /** Text height in drawing units. */
  height: number;
  rotationDeg?: number;
  align?: 'start' | 'middle' | 'end';
}

export const VEHICLE_TYPES = ['articulated', 'rigid'] as const;
export type VehicleType = (typeof VEHICLE_TYPES)[number];

/**
 * A road vehicle for swept paths and yard checks: an articulated vehicle (a tractor pulling a
 * semi-trailer on its fifth wheel) or a rigid one. Lengths are along the vehicle.
 */
export interface VehicleProfile {
  /** Names the profile, e.g. "artic-16.5m" or "wb-67". */
  id: string;
  name?: string;
  vehicleType: VehicleType;
  overallLengthMm: number;
  /** Width of the tractor or rigid vehicle, mirrors left out. */
  widthMm: number;
  /** Front of the cab to the steering axle. */
  frontOverhangMm: number;
  /** Steering axle to the drive axle (the middle of a drive bogie). */
  wheelbaseMm: number;
  /** Drive axle to the back of the tractor or rigid vehicle. */
  rearOverhangMm: number;
  /** How far the fifth wheel (the kingpin) is ahead of the drive axle. */
  fifthWheelLeadMm?: number;
  trailerLengthMm?: number;
  trailerWidthMm?: number;
  /** Kingpin to the front of the semi-trailer. */
  kingpinToFrontMm?: number;
  /** Kingpin to the middle of the semi-trailer's axle bogie. */
  kingpinToAxleMm?: number;
  /** The tightest path the middle of the steering axle can follow, as a radius. */
  minTurningRadiusMm: number;
}

/** A kerb in the yard, or a kerbed island when closed. Swept paths must stay off it. */
export interface Kerb extends Base {
  type: 'kerb';
  points: Point[];
  /** An island: the points go round it. */
  closed?: boolean;
  widthMm: number;
  heightMm: number;
}

/**
 * The path a vehicle drives through the yard, driving forwards, and the vehicle. `points` is the
 * path of the middle of its steering axle as sketched; corners are rounded to at least the
 * vehicle's tightest turn (or `turnRadiusMm` if larger) before its swept path is worked out.
 */
export interface SweptPath extends Base {
  type: 'swept_path';
  points: Point[];
  vehicle: VehicleProfile;
  /** Radius to round the sketched corners to. Default the vehicle's minimum. */
  turnRadiusMm?: number;
  /** A margin kept clear round the vehicle's body for the check. Default 0. */
  clearanceMm?: number;
  /**
   * A reversing leg after `points`: the path the middle of the back of the vehicle (the trailer's
   * back, for an articulated vehicle) backs along, from where it stopped. Usually ends at a dock door.
   */
  reversePoints?: Point[];
  /**
   * Legs after the reversing leg, in order, each from where the last stopped: forwards, the path of the middle of the
   * steering axle again, or reversing, the path of the middle of the back. A shunt forward and back again, say.
   */
  legs?: SweptLeg[];
}

/** A leg of a swept path after `reversePoints`. */
export interface SweptLeg {
  direction: 'forward' | 'reverse';
  points: Point[];
}

export const DIMENSION_TYPES = ['aligned', 'linear', 'running'] as const;
export type DimensionType = (typeof DIMENSION_TYPES)[number];

/**
 * A dimension on the plan, for drawings handed to contractors and suppliers. It measures between `points` along one
 * direction: `aligned` along the line from the first point to the last, `linear` along plan x or y (`axis`), and
 * `running` from the first point to each of the others, as running (ordinate) dimensions do. Aligned and linear
 * dimensions with more than two points are a chain, one figure between each pair. The dimension line stands
 * `offsetMm` from the first point, square to the direction it measures along, to the left looking along it (negative
 * to the right). The points are plan points; moving what was measured doesn't move them. Drawing only: the checks,
 * the 3D view and FinnWMS leave dimensions out.
 */
export interface Dimension extends Base {
  type: 'dimension';
  dimensionType: DimensionType;
  points: Point[];
  offsetMm: number;
  /** For linear dimensions: x measures across the plan (east), y up it (north). */
  axis?: 'x' | 'y';
  /** Shown in place of the measured figure, for a single dimension. */
  text?: string;
  /** The element the dimension was made for, when made automatically. */
  forId?: string;
  /**
   * For an automatic dimension, what of its element it measures, so it follows the element when
   * that's resized: `bays`, `length` or `depth` for a racking run; `width` or `length` for an aisle;
   * `width`, `depth`, `edge:N` or `doors:N` (N from 0) for a building.
   */
  measures?: string;
}
