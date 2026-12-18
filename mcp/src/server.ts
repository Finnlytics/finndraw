import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { basename, dirname, resolve } from 'node:path';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import {
  CHECKS, COMPONENT_FAMILIES, readLayoutFile, type ComponentLibrary, type Element, type ElementInput, type Issue, type Layout, type Point, RACKING_TYPES, SORTER_TYPES, rackingPreset,
  type ReadingsInput, ZONE_TYPES, addElement, checkLayout, createLayout, followDimensions, validateLayout, deriveWms, findComponent, findElement, mappingStudyInput,
  layoutText, matchLogger, maxOf, minOf, parseReadings, removeElement, setReadings, studySummary, updateElement, validateSchema,
  isoInZone, normaliseZone, readIn, studyIso,
  type LayerUse, CAD_UNITS, cadImport, checkScale, drawingUnits, readDxf, suggestLayerUse,
  BRIEF_RACKING, BRIEF_TEMPERATURES, BRIEF_TRUCKS, BUILDING_FACES, SITE_KINDS, SITE_PRESETS, SITE_REGIONS, type SiteBrief, YARD_SIZES, describeGenerated, generateSite,
  dimensionValues, addAutoDimensions, AUTO_DIMENSION_TYPES, billOfMaterials, bomCsv, compareLayouts, comparisonText, newSheet, runElevation, PAPER_SIZES,
  type ElementType, type RackingRun, finnWmsReadiness, type Dimension, type Sheet, type SheetPanel, faceElevation, panelMarks, panelTitle, sectionAcross, sectionView, detailWindow, sheetView,
  panelHeat, resultsView, resultsFitOn, parseStudyTime, studyInstant,
  type SweptPath, buildElement, pathLength, sweptHits, sweptPath, designVehicle, apronDepth, ofType, dockArrival, reverseSide, driverSeat, bayArrival, endsReversing, steeringLockDeg,
} from '../../src/model';
import { loadLibrary } from './library';

export interface ServerOptions {
  library?: ComponentLibrary;
  /** Folder that relative layout paths resolve against. Defaults to the working directory. */
  root?: string;
}

const point = z.tuple([z.number(), z.number()]).describe('Plan point [x, y] in millimetres; x is east, y is north');
const rect = z.object({ x: z.number(), y: z.number(), width: z.number().positive(), depth: z.number().positive() })
  .describe('An axis-aligned rectangle from corner (x, y), width along x and depth along y, in millimetres');
const pathArg = z.string().describe('Path to the layout file (.finndraw.json), absolute or relative to where the server runs');

const FORMAT_NOTES = `FinnDraw layout format, version 1.

Units and ids
- Every length is in millimetres. Plan x is east, y is north, z is up. Angles are degrees anticlockwise.
- Every element has a stable id. Keep ids when changing a design: FinnWMS matches on them when it re-imports.
- A reader skips element types and fields it doesn't know; fields starting x- are extensions, kept but not read.

Starting a site
- generate_site lays out a whole site from a brief (a warehouse, cross dock or store: footprint, exact width and depth
  or positions wanted, clear height, dock doors and their faces, temperature zones and their shares, racking, aisle
  truck, yard size, and optionally columns (in the racking's flues, the outside walls and over the dock floor),
  offices and welfare sized by headcount (officeStaff, shiftStaff), a pick mezzanine and a sorter),
  using the library and the checks, and says what it couldn't fit. Presets: ${SITE_PRESETS.map((p) => p.id).join(', ')}.
  It's often quicker to generate a site close to what's wanted and change it than to draw it element by element.
  The layout keeps its brief in meta.generatedFrom. Then use the tools below to change it.

The site
- site.region (na, eu, uk, apac, latam, mena) picks the regional figures for the dock and door checks.
- site.timeZone (an IANA name such as Europe/London) is the zone logger files are read in when they don't say theirs.
- addressing.pattern makes bin addresses: {aisle} {bay} {level} {levelLetter} {position} {positionLetter} {run};
  {bay:3} pads to three digits. Default {aisle}-{bay:2}-{levelLetter}{position}.

Structure
- building: an outline polygon (outside face of the walls), heightMm, wallThicknessMm. Edge i runs from outline[i]
  to outline[i+1]. sprinklers { deflectorHeightMm, inRack } turns on the sprinkler clearance and flue checks.
- wall: start to end, thicknessMm, heightMm, wallType partition, fire, insulated (cold room panels) or mesh (a cage).
- column (position is its middle, widthMm by depthMm, optional rotationDeg turning it about its middle) and
  column_grid (origin, countX by countY at spacingXMm and spacingYMm, each column and the grid turned by rotationDeg).
- door: on a building edge (buildingId, edge, centre offsetMm along it from the edge's start) or in a wall element
  (wallId, offsetMm from the wall's start). doorType dock (leveller, dock height sillHeightMm about 1200, doorNumber
  D01..., opensOntoZoneId, direction), roller_shutter, personnel, high_speed, strip_curtain or cold_room. Dock doors
  become dock_door bins in FinnWMS. A dock door's shelter is true when it has a shelter or seal; dockShelter says
  which ({ shelterType shelter, seal or inflatable, projectionMm out from the wall, widthMm }) and restraint what
  holds the vehicle ({ restraintType rotating_hook, wheel_restraint or wheel_chock }); bumpers (true or false) whether
  it has bumpers, on by default for a dock door with a dock height. add_door takes them as
  shelterComponentId and restraintComponentId from the library. export_wms gives each dock its dockShelter and
  restraint too, when the door has them.

Storage
- zone: a polygon with a zoneType (${ZONE_TYPES.join(', ')}). The type sets FinnWMS defaults (chilled is
  refrigerated at 2 to 8 °C, quarantine is held and not pickable); wmsZoneType, temperatureZone, temperatureRangeC,
  pickable, allocatable, quarantine, restrictedAccess, hazmatCertified and binRules override them.
- racking_run: position is the front left corner, standing in the aisle facing the racking. The front faces south
  (-y) at rotationDeg 0, east at 90, north at 180, west at -90. Bays run to the right of the position as you face
  the racking: east at 0, north at 90, west at 180, south at -90. Put the run's aisle on the side its front faces.
  configuration back_to_back adds a second row behind, across flueGapMm, facing the other way. Racking types:
  ${RACKING_TYPES.join(', ')}. levels are load surface heights (first usually 0). positionsPerLevel, palletsDeep,
  pallet, palletOrientation, loadHeightMm and loadWeightKg describe the loads; binRules and binOverrides set FinnWMS
  rules per run, level or bay. mezzanineId stands the run on a mezzanine: its levels are then measured from the top
  of the deck and its bins sit that much higher.
  What the types mean for drawing and bins: carton_flow is gravity lanes for cartons (each lane on a level is a
  shelf bin, palletsDeep is cartons deep and loadWeightKg a carton); drive_in, drive_through and pallet_shuttle are
  deep lanes (one pallet bin per lane and level, palletsDeep pallets); drive_through lanes are loaded from an aisle
  behind and picked from the front, so give it an aisle at each end; mobile is selective racking on bases (the first
  level at about 150 mm, on the base), its runs drawn close together with one working aisle, so give each run an
  aisleCode. Use the racking components (list_components family racking) for sensible figures. pickToLight
  ({ lightType pick_to_light or put_to_light, display none, digits or alphanumeric, levels }) puts a module on the
  front of each position on those levels (all when levels is left out); the FinnWMS export marks those bins with
  light. add_racking_run takes it as pickToLightComponentId. A reader that
  doesn't know a racking type draws it as the nearest it does (FinnWMS since open_tms #217).
- aisle: a centreline from start to end with widthMm and a code. Bin addresses use the code of the aisle in front of
  each row (linked with aisleId and backAisleId, or found just in front of the row). truck (a truck profile, or
  truckComponentId on add_aisle) turns on the aisle width and lift height checks.
- Bins come from racking, dock doors, marshalling lanes, packing benches and empty zones; export_wms shows them.

Equipment and areas
- mezzanine: position is the front left corner, widthMm along the front, depthMm back, deckHeightMm (top of the deck),
  deckThicknessMm, loadKgPerM2 (the deck's rated load), columnSpacingMm, stairs [{ side front|back|left|right,
  offsetMm along that side, widthMm }].
- conveyor: roller or belt along points (two or more) with widthMm, heightMm and endHeightMm for an incline, or a
  spiral at points[0] with diameterMm, rising from heightMm to endHeightMm. sorter makes it a sorter: { sorterType
  sliding_shoe, cross_belt, tilt_tray or pop_up_wheel, destinations (chutes or spurs, both sides together),
  destinationSide left, right or both (looking the way goods travel), destinationSpacingMm (centres on one side),
  chuteLengthMm, chuteWidthMm, firstDestinationMm, ratePerHour, code }. Draw a loop sorter with its last point on its
  first. Destinations that don't fit along the line are left out. Each destination is a staging bin in the FinnWMS
  export, labelled code-01, code-02 and so on (code defaults to SRT, SRT2 for a second sorter), with sortDestination
  { sorterId, number, side, sorterType } on the bin, so FinnWMS can direct goods to it.
- equipment: position is its centre, widthMm by depthMm by heightMm, shape box or cylinder, equipmentType
  packing_bench (becomes a pack_station bin, with code), charger, sprinkler_tank, plant, workstation, bollard,
  barrier or other. Bollards and barriers are obstacles in the yard checks like any equipment.
- area: a polygon of floor that isn't stock: areaType mhe_charging (chargers), ante_room (temperatureRangeC,
  heightMm), office, plant, welfare or other. FinnWMS doesn't get areas.

Yard
- gate, parking (car, van, hgv), trailer_bays and marshalling_lanes (rows laid out from position along +x, each bay
  or lane running back along +y), and road (points with a widthMm). trailer_bays withTractor: true for bays that take
  whole vehicles rather than dropped trailers.
- kerb: points with widthMm and heightMm; closed: true for a kerbed island.
- swept_path: points is the path of the middle of the vehicle's steering axle, driving forwards; corners are rounded
  to the vehicle's tightest turn (minTurningRadiusMm, or turnRadiusMm if larger). vehicle is a profile: vehicleType
  articulated or rigid, overallLengthMm, widthMm, frontOverhangMm, wheelbaseMm, rearOverhangMm, fifthWheelLeadMm,
  trailerLengthMm, trailerWidthMm, kingpinToFrontMm, kingpinToAxleMm, minTurningRadiusMm. check_swept_path works out
  where the body goes and what it hits; the library has vehicle.artic-16.5m.eu, vehicle.tractor-trailer-53ft.na and
  vehicle.van-3.5t-lwb.global (a rigid 3.5 t van).
  reversePoints (optional) is a reversing leg after points: the path the middle of the back of the vehicle (the
  trailer's back) backs along from where it stopped, usually ending at the outside face of a dock door. The trailer
  follows it exactly; the tractor's line is an approximation, so say so when you report a reversing manoeuvre. To
  back onto a dock, drive past the door and stop, then reverse: the back swings towards the door. Corners of the
  reversing leg are rounded no tighter than the trailer can hold. validate's yard.dock check says which door it
  backs onto, how square and centred it arrives, and whether it's a sight or blind side reverse. A van can back up
  to a level door (a roller shutter, high speed door or strip curtain in an outside wall) instead of a dock door;
  then there's no leveller to check.
  legs (optional) carry on after reversePoints, each from where the last stopped: [{ direction: forward|reverse,
  points }], forward the steering axle's path again, reverse the back's. A shunt forward to straighten up and back
  again is legs: [{ direction: forward, ... }, { direction: reverse, ... }]. A path that ends reversing into a
  trailer_bays bay (or HGV parking) is checked for whether the trailer (or the whole vehicle, for bays withTractor)
  ends inside the bay's lines.
- site.designVehicle (a vehicle profile) is the yard's largest vehicle, for the apron and trailer bay checks; when
  missing, the region's usual one is used.

Drawings for contractors and suppliers
- dimension: { dimensionType aligned|linear|running, points (two or more plan points), offsetMm, axis x|y, text,
  forId, measures }. Aligned measures along the line from the first point to the last, linear along plan x or y (axis), running
  from the first point to each of the others. Aligned and linear with more than two points are a chain, one figure
  between each pair. The dimension line stands offsetMm from the first point, square to the direction measured:
  positive to the left looking along it, negative to the right. Points are plan points. A dimension drawn by hand
  stays where it is; an automatic one (forId, the element it was made for, and measures, what of it: bays, length
  or depth for a run, width or length for an aisle, width, depth, edge:N or doors:N for a building, width, depth
  or edge:N for a zone or area, width and depth for a mezzanine or equipment, spacing-x and spacing-y (or span-x
  and span-y past 30 spacings) for a column grid, length and openings for a wall, segment:N and width for a
  conveyor or road, bays or length and depth for parking and
  trailer bays, lanes or width and length for marshalling lanes) moves with its
  element and follows it when it's resized, reshaped or turned, here as in the editor, keeping its offsetMm and
  text. One that no longer applies (a run's bay chain past 30 bays) goes. Drawing only: the checks and FinnWMS
  leave dimensions out, and the editor's 3D view draws them as lines on the floor. add_dimension adds one;
  auto_dimensions makes the usual ones for a racking run (bays, length, depth), an aisle (clear width between the
  racking faces, length), a building (overall width and depth, every edge of an outline that isn't a rectangle,
  dock door centres running along each face with two or more doors), a zone, area, mezzanine, column grid, wall
  (its length, and its openings chained end to end when doors are in it), piece of equipment, conveyor (each
  straight length and its width, away from a sorter's chutes; a spiral's diameter), road (each straight length and
  its width), parking, trailer bays or marshalling lanes, replacing the ones made for it before.
- racking_run accessories: { decking none|mesh|timber|steel, palletSupports, rowSpacers, endProtection,
  uprightGuards, loadNotices, downAisleBracing, framesInParts, anchorsPerBasePlate 0..8, shimsPerBasePlate 0..8 }, each optional
  with a default for the racking type (pallet supports when the pallet doesn't reach from beam to beam, row spacers
  on back-to-back runs, end barriers and upright guards on racking worked by trucks, guide rails instead of guards
  for very narrow aisle, load notices on all but shelving, down-aisle bracing on drive-in, drive-through and
  shuttle racking, two anchors and two shims a base plate, frames bought assembled). framesInParts lists racking
  with beams as uprights and frame braces instead of frames. They only change the bill of materials.
- bill_of_materials takes off racking and equipment from the layout: frames by height and depth, beam pairs by
  clear length and the load on a level, decking, pallet supports, row spacers, end-of-aisle barriers (only at run
  ends open to the floor), upright guards, base plates, floor anchors, shims, spine and plan bracing (a braced
  bay in every five, a planning figure), beam locks, load notices, lane parts for
  drive-in, shuttle and push-back, shelving bays and shelves, doors, levellers, shelters, restraints, conveyors by
  length, sorters and chutes, mezzanines, equipment and pick-to-light modules, with counts and no prices, and the
  sources of the bracing and shim figures on their lines (planning figures marked not confirmed). It can write
  CSV, with a sources column and an empty part number column for the supplier.
- revisions (top level, optional): [{ number, date YYYY-MM-DD, by, description }], oldest first. A printed sheet's
  title block shows the latest. add_revision adds one.
- sheets (top level, optional): printable sheets the editor keeps: { id, title, paper A4..A0 or ANSI_A..ANSI_E,
  orientation, scale (100 for 1:100, 0 to fit at a standard scale), colour, drawingNumber, drawnBy, hiddenTypes,
  center, legend, panels }. panels are up to three views beside the plan (below it on a portrait sheet):
  { kind elevation, runId, face front|back, title } for a racking run's elevation with its bays, level heights
  and height dimensioned; { kind section, from, to, depthMm, label, title } for a section along the line from
  one plan point to the other, looking to its left, drawing what it cuts through heavier and what's beyond up to
  depthMm (default 6000; walls always) fainter, with the cut walls' faces and the heights of the walls, racking
  and decks dimensioned, and marked on the plan with its letter (A, B, C by default) and arrows; { kind detail,
  center, widthMm, scale, shape, label, title } for the plan round a point at a larger scale (1:5 to 1:200, default the
  largest its width fits), marked on the plan with its number; shape circle draws it as drawings do, a circle
  round the area with a leader to a tag with its number (over the drawing number, when the sheet has one) and the
  view in a matching circle, widthMm being the diameter (default rectangle); { kind face, buildingId and edge, or wallId and
  face front|back, title } for a building face (a dock face) or wall seen square on from outside, with its door
  openings, doors, levellers' lips, shelters and restraints, the door centres, widths and length, and the
  heights of the sills (dock height), door heads, shelters and wall dimensioned; { kind 3d, yawDeg, pitchDeg,
  title } for a picture of the 3D view; or { kind results, studyId, heatMap max|mean|min|time|none, heatAt, heatHeight,
  heatScale range|readings, chart, title } for a mapping study's results: a heat map over its zone on the plan (default
  the highest at each position, every height, across the zone's range), a summary (range, time above and below, lowest
  and highest with the logger and when, in the study's time zone with offsets), a row per logger (label, height, place,
  what it's for, lowest, mean, highest, MKT, time outside, file and how its times were read) and a chart when there's
  room. It takes twice the room of the other views, and the plan half the sheet; heatAt is ISO 8601 with its offset.
  add_sheet adds one and list_sheets reads them back, with each detail's mark, shape, scale and size as drawn and how
  many of a study's loggers fit; update_sheet changes one by its id, its own settings, its details by their marks
  (move, resize, reshape, add, remove) and its study results by their studyId. Printing is in the editor (Drawings, then Print or save as PDF).
- titleBlock (top level, optional): the company's own title block on every sheet: { company, logo { dataUrl,
  widthPx, heightPx }, lines (up to four), fields [{ label, value }] (up to four), note }. set_title_block sets
  all but the logo, which is added in the editor.
- compare_layouts lists what changed between two layout files, matched on element ids: added, removed, moved
  (with how far), resized (with the sizes) and otherwise changed, and the site's own changes. In the editor the same
  comparison can be coloured on the plan (Drawings, Compare with a saved file, Show on the plan).
- A change through these tools that would leave the layout with an error it didn't have (an id that isn't there, a
  door on an edge the building hasn't got, a schema break) is refused and the file is left as it was.

Temperature mapping
- mapping_study: loggers for a zone (zoneId), each { id, label like L03-2, position, heightMm, purpose }, with
  gridSpacingMm, ceilingHeightMm and durationHours. plan_mapping_study makes one from the WHO guidance. Once run,
  results hold the readings: { start (ISO date and time in UTC), timeZone (the zone its times are shown in),
  series [{ loggerId, source, serial, timeZone (the zone the file was read in), zoneFromFile, t (seconds after start),
  c (°C) }] }. Results without timeZone are older ones, kept as the loggers wrote them. import_mapping_results reads
  logger CSV files into it, taking the zone from the file where it gives one and timeZone (the zone the loggers were
  set to, default site.timeZone) where it doesn't; mapping_results summarises them with times in the study's zone.

Pictures
- underlay: a picture to trace over in the editor (image with an optional base64 dataUrl, position, mmPerPx,
  rotationDeg, opacity, locked, hidden). It's drawing only: leave underlays as they are. get_element leaves out the
  picture's data.

CAD drawings
- cad_underlay: lines from a DXF file to trace over (import_dxf makes one). Geometry is in the drawing's own units
  from source.origin; that point sits at position, each unit is mmPerUnit millimetres, turned by rotationDeg. Layers,
  paths (flat x, y lists), circles and texts. Drawing only: the checks and FinnWMS leave it out. import_dxf can also
  make walls (from pairs of parallel wall faces) and columns (from blocks and outlines) on layers you name. Use the
  drawing's coordinates to place racking and doors: a drawing point q is at position + (q - origin) x mmPerUnit.

Checks
- validate lists the problems and what was checked, each with its figure's source and whether the figure is
  confirmed. describe_checks says what each check looks at. Nothing here says a layout complies with a standard:
  report what was checked and what was flagged.
- list_components has library parts with sensible defaults (racking, doors, levellers, dock shelters and seals,
  vehicle restraints, pick-to-light, pallets, trucks, vehicles, yard, walls, mezzanines, conveyors and sorters,
  cold room parts, equipment and areas): pass componentId when adding.

FinnWMS
- FinnWMS sets a facility up from export_wms's file (the FinnWMS export) and, optionally, the layout without
  pictures or readings, which it keeps to draw the site (up to 5 MB; 50,000 bins). The person uploads both in
  FinnWMS's "Set up from a FinnDraw design" screen. This server never calls FinnWMS.
- What FinnWMS's GET /api/v1/facilities/:id/layout answers ({ data: { importId, version, layoutId, layoutName,
  appliedAt, appliedBy, layout } }), saved to a file, can be used as path in any tool: it's read as its layout,
  and a change writes it back as a plain layout file.`;

/** Read and write layout files, refusing to save one that breaks the schema. */
class Files {
  constructor(private root: string) {}
  resolve(p: string) {
    return resolve(this.root, p);
  }
  read(p: string): Layout {
    const file = this.resolve(p);
    if (!existsSync(file)) throw new Error(`No layout at ${file}. Make one with create_site.`);
    // A layout file, or FinnWMS's answer for a facility's layout saved as it came.
    const r = readLayoutFile(JSON.parse(readFileSync(file, 'utf8')));
    if (!r.ok) throw new Error(r.error);
    const { $schema: _s, ...layout } = r.layout as Layout & { $schema?: string };
    return layout as Layout;
  }
  write(p: string, layout: Layout) {
    const file = this.resolve(p);
    const problems = validateSchema(layout);
    if (problems.length) throw new Error(`Not saved, the layout would break the schema:\n${problems.map((i) => `- ${i.message}`).join('\n')}`);
    mkdirSync(dirname(file), { recursive: true });
    const tmp = `${file}.tmp`;
    writeFileSync(tmp, layoutText(layout));
    renameSync(tmp, file);
  }
}

const text = (data: unknown) => ({ content: [{ type: 'text' as const, text: typeof data === 'string' ? data : JSON.stringify(data, null, 2) }] });
const failure = (e: unknown) => ({ isError: true, content: [{ type: 'text' as const, text: e instanceof Error ? e.message : String(e) }] });

const rectPoints = (r: { x: number; y: number; width: number; depth: number }): Point[] =>
  [[r.x, r.y], [r.x + r.width, r.y], [r.x + r.width, r.y + r.depth], [r.x, r.y + r.depth]];

/** An element as get_element returns it: a picture's data and long readings are left out, with a note. */
export function forReply(el: Element): unknown {
  if (el.type === 'underlay' && el.image.dataUrl) {
    return { ...el, image: { ...el.image, dataUrl: `(picture left out, ${Math.round((el.image.dataUrl.length * 3) / 4 / 1024)} KB)` } };
  }
  if (el.type === 'cad_underlay') {
    const { paths, circles, texts, ...rest } = el;
    return { ...rest, paths: `(${paths.length} lines left out)`, circles: circles?.length ?? 0, texts: (texts ?? []).slice(0, 50).map((t) => ({ text: t.text, at: t.at, layer: el.layers[t.layer]?.name })) };
  }
  if (el.type === 'mapping_study' && el.results) {
    return { ...el, results: { start: el.results.start, timeZone: el.results.timeZone, series: el.results.series.map((s) => ({ loggerId: s.loggerId, source: s.source, serial: s.serial, timeZone: s.timeZone, zoneFromFile: s.zoneFromFile, readings: s.c.length, note: 'use mapping_results for the figures' })) } };
  }
  return el;
}

/** A one-line description of an element, for listings. */
export function summarise(el: Element): Record<string, unknown> {
  const base: Record<string, unknown> = { id: el.id, type: el.type, name: el.name };
  switch (el.type) {
    case 'building': return { ...base, outline: el.outline, heightMm: el.heightMm };
    case 'zone': return { ...base, zoneType: el.zoneType, code: el.code, polygon: el.polygon };
    case 'door': return { ...base, doorType: el.doorType, doorNumber: el.doorNumber, buildingId: el.buildingId, edge: el.edge, offsetMm: el.offsetMm };
    case 'racking_run': return { ...base, rackingType: el.rackingType, position: el.position, rotationDeg: el.rotationDeg, bays: el.bays, levels: el.levels.length, configuration: el.configuration, aisleId: el.aisleId, backAisleId: el.backAisleId, mezzanineId: el.mezzanineId };
    case 'aisle': return { ...base, code: el.code, start: el.start, end: el.end, widthMm: el.widthMm };
    case 'road': return { ...base, points: el.points, widthMm: el.widthMm };
    case 'wall': return { ...base, start: el.start, end: el.end };
    case 'column': return { ...base, position: el.position };
    case 'column_grid': return { ...base, origin: el.origin, countX: el.countX, countY: el.countY };
    case 'mapping_study': return { ...base, zoneId: el.zoneId, gridSpacingMm: el.gridSpacingMm, loggers: el.loggers.length, loggersWithReadings: el.results?.series.length ?? 0 };
    case 'area': return { ...base, areaType: el.areaType, polygon: el.polygon };
    case 'conveyor': return { ...base, conveyorType: el.conveyorType, points: el.points, widthMm: el.widthMm };
    case 'mezzanine': return { ...base, position: el.position, rotationDeg: el.rotationDeg, widthMm: el.widthMm, depthMm: el.depthMm, deckHeightMm: el.deckHeightMm };
    case 'equipment': return { ...base, equipmentType: el.equipmentType, position: el.position, rotationDeg: el.rotationDeg };
    case 'cad_underlay': return { ...base, fileName: el.source.fileName, units: el.source.units, position: el.position, mmPerUnit: el.mmPerUnit, rotationDeg: el.rotationDeg, layers: el.layers.length, lines: el.paths.length };
    case 'underlay': return { ...base, fileName: el.image.fileName, position: el.position, mmPerPx: el.mmPerPx, rotationDeg: el.rotationDeg, pictureInFile: !!el.image.dataUrl };
    case 'kerb': return { ...base, points: el.points, closed: el.closed };
    case 'swept_path': return { ...base, points: el.points, vehicle: el.vehicle.id };
    case 'dimension': return { ...base, dimensionType: el.dimensionType, points: el.points, offsetMm: el.offsetMm, valuesMm: dimensionValues(el).map((v) => Math.round(v)), ...(el.forId ? { forId: el.forId } : {}) };
    default: return { ...base, position: el.position, rotationDeg: el.rotationDeg };
  }
}

/** A drawing's dimensions as the replies give them: each one's name and figures to a whole millimetre. */
const figures = (dims: Dimension[]) => dims.map((d) => ({ name: d.name, valuesMm: dimensionValues(d).map((v) => Math.round(v)) }));

/**
 * A sheet's views as they will be drawn, as add_sheet and list_sheets return them: each one's title, what an
 * elevation, section or face dimensions, and a detail's mark, shape, centre, scale and how much of the plan it shows.
 */
export function sheetViews(l: Layout, sheet: Sheet): Record<string, unknown>[] {
  const marks = panelMarks(sheet);
  const areas = sheetView(l, sheet).layout.panels;
  return (sheet.panels ?? []).map((p, i) => {
    const title = panelTitle(l, p, marks[i]);
    if (p.kind === 'elevation') {
      const run = l.elements.find((e) => e.id === p.runId && e.type === 'racking_run') as RackingRun | undefined;
      return { kind: p.kind, title, ...(run && { dimensions: figures(runElevation(run, p.face ?? 'front', { loads: false }).dimensions) }) };
    }
    if (p.kind === 'section' && p.from && p.to) return { kind: p.kind, title, from: p.from, to: p.to, dimensions: figures(sectionView(l, p.from, p.to, { depthMm: p.depthMm }).dimensions) };
    if (p.kind === 'face') {
      const face = faceElevation(l, p);
      return { kind: p.kind, title, ...(face && { dimensions: figures(face.dimensions) }) };
    }
    if (p.kind === 'results') {
      // What the sheet prints of the study: its heat map, how many loggers fit, the chart, and the paper they'd all fit on.
      const rv = resultsView(l, sheet, i, 'metric');
      if (!rv) return { kind: p.kind, title, studyId: p.studyId ?? null, note: 'No such mapping study in the layout' };
      const h = panelHeat(l, p);
      return {
        kind: p.kind, title, studyId: rv.study.id, readings: !!rv.study.results,
        heatMap: h ? { shows: h.text, ...(h.timeMs !== undefined ? { at: studyInstant(rv.study.results, h.timeMs) } : {}), coloursAcross: h.across, lowC: Math.round(h.lo * 10) / 10, highC: Math.round(h.hi * 10) / 10 } : null,
        summary: rv.report.summary.map((x) => `${x.label}: ${x.value}`),
        loggers: rv.layout.total, loggersShown: rv.layout.shown, columns: rv.layout.columns.map((c) => c.head), chart: !!rv.layout.chart, textMm: rv.layout.font,
        ...(rv.layout.shown < rv.layout.total ? { allFitOn: resultsFitOn(l, sheet, i, 'metric') ?? null } : {}),
      };
    }
    if (p.kind === 'detail' && p.center && areas[i]) {
      // Its scale, and how much of the plan it shows: a circle's diameter, or the view's width and height.
      const w = detailWindow(p, areas[i].view.w, areas[i].view.h);
      return {
        kind: p.kind, title, mark: marks[i], shape: w.shape, center: w.center, scale: w.scale,
        ...(w.r !== undefined ? { diameterMm: Math.round(w.r * 2) } : { widthMm: Math.round(w.w), heightMm: Math.round(w.h) }),
      };
    }
    return { kind: p.kind, title };
  });
}

/**
 * A detail with changes made to it as update_sheet takes them: a scale of 0 goes back to the largest standard scale its
 * width fits, a rectangle is kept without a shape (as the editor keeps it), and an empty label or title goes back to
 * the one from its place.
 */
function detailWith(panel: SheetPanel, fields: Partial<SheetPanel>): SheetPanel {
  const next: SheetPanel = { ...panel, ...fields };
  if (next.scale === 0) delete next.scale;
  if (next.shape === 'rectangle') delete next.shape;
  if (next.label === '') delete next.label;
  if (next.title === '') delete next.title;
  return next;
}

/** A results view's settings as add_sheet and update_sheet take them. */
const resultsFields = {
  studyId: z.string().optional().describe('For study results: the mapping_study'),
  heatMap: z.enum(['max', 'mean', 'min', 'time', 'none']).optional().describe('For study results: the heat map over the zone on the plan, the study\'s highest at each position (the default), mean or lowest, the readings at heatAt, or none'),
  heatAt: z.string().optional().describe('For heatMap time: ISO 8601, with an offset or Z, or without one for a time in the study\'s zone'),
  heatHeight: z.number().int().min(1).optional().describe('For study results: the heat map at the nth logger from the bottom (1 the lowest); default every height'),
  heatScale: z.enum(['range', 'readings']).optional().describe('For study results: colours across the zone\'s range (the default) or the readings'),
  chart: z.boolean().optional().describe('For study results: false leaves the chart of the readings off; it\'s drawn when there\'s room'),
};

/**
 * A results view with changes made to it: the study checked, a time read in the study's zone when it has no offset and
 * kept with the offset, and defaults (the highest, every height, the zone's range, the chart) kept by leaving them out.
 */
function resultsWith(l: Layout, panel: SheetPanel, fields: Partial<SheetPanel> & { heatAt?: string; heatHeight?: number }): SheetPanel {
  const given = Object.fromEntries(Object.entries(fields).filter(([, v]) => v !== undefined)) as Partial<SheetPanel>;
  const next: SheetPanel = { ...panel, ...given, kind: 'results' };
  const st = findElement(l, next.studyId, 'mapping_study');
  if (!st) throw new Error(`Study results need a mapping study's id: ${next.studyId ?? 'none given'} isn't one`);
  if (next.heatAt === '' || (given.heatMap && given.heatMap !== 'time' && given.heatAt === undefined)) delete next.heatAt;
  if (next.heatAt !== undefined) {
    const ms = parseStudyTime(st.results, next.heatAt);
    if (ms === null) throw new Error(`heatAt ${next.heatAt} isn't a date and time: give it as 2026-10-25T01:30, with an offset or Z if it isn't in the study's zone`);
    next.heatAt = studyInstant(st.results, ms);
  }
  if (next.heatMap === 'time' && !next.heatAt) throw new Error('A heat map at a time needs heatAt');
  if (next.heatMap === 'max') delete next.heatMap;
  if (next.heatHeight === 0) delete next.heatHeight;
  if (next.heatScale === 'range') delete next.heatScale;
  if (next.chart === true) delete next.chart;
  if (next.title === '') delete next.title;
  return next;
}

export function createServer(o: ServerOptions = {}): McpServer {
  const library = o.library ?? loadLibrary();
  const files = new Files(o.root ?? process.cwd());
  const server = new McpServer({ name: 'finndraw', version: '0.1.0' }, { instructions: FORMAT_NOTES });

  /** Load, change, check and save a layout; return what changed with any issues about it. */
  const change = (path: string, fn: (layout: Layout) => Element | Element[] | string[]) => {
    const layout = files.read(path);
    // Errors the file already has don't stop a change; a change that adds one (an id that isn't
    // there, a door on an edge the building hasn't got) is refused and the file left as it was.
    const errors = (l: Layout) => validateLayout(l).filter((i) => i.level === 'error').map((i) => i.message);
    const before = new Set(errors(layout));
    const result = fn(layout);
    // Automatic dimensions follow what they measure, as in the editor.
    followDimensions(layout);
    const added = errors(layout).filter((m) => !before.has(m));
    if (added.length) throw new Error(`Not saved, the change would leave the layout with errors:\n${added.map((m) => `- ${m}`).join('\n')}`);
    files.write(path, layout);
    const ids = new Set((Array.isArray(result) ? result : [result]).map((r) => (typeof r === 'string' ? r : r.id)));
    const issues = checkLayout(layout, library).issues.filter((i: Issue) => !i.elementId || ids.has(i.elementId));
    return { result, issues };
  };

  const add = (path: string, input: ElementInput) => {
    if (input.componentId && !findComponent(library, input.componentId as string)) {
      throw new Error(`No component ${input.componentId}. Use list_components to see what there is.`);
    }
    const { result, issues } = change(path, (l) => addElement(l, input, library));
    return text({ added: forReply(result as Element), issues });
  };

  const wrap = <A>(fn: (args: A) => ReturnType<typeof text>) => async (args: A) => {
    try {
      return fn(args);
    } catch (e) {
      return failure(e);
    }
  };

  server.registerTool('describe_format', {
    description: 'Explain the FinnDraw layout format: units, coordinates, element types and how racking faces its aisle. Read this first.',
    inputSchema: {},
  }, wrap(() => text(FORMAT_NOTES)));

  server.registerTool('create_site', {
    description: 'Start a new, empty layout file for a site.',
    inputSchema: {
      path: pathArg,
      name: z.string().describe('Name of the layout, e.g. "Leeds DC ground floor"'),
      siteName: z.string().optional(),
      facilityCode: z.string().optional().describe('FinnWMS facility code, if the site has one'),
      timeZone: z.string().optional().describe('The site\'s time zone, an IANA name such as Europe/London: logger files that don\'t say their zone are read in it'),
      addressPattern: z.string().optional().describe('Bin address pattern, default {aisle}-{bay:2}-{levelLetter}{position}'),
      overwrite: z.boolean().optional().describe('Replace a file that already exists'),
    },
  }, wrap(({ path, overwrite, timeZone, ...o }) => {
    if (existsSync(files.resolve(path)) && !overwrite) throw new Error(`${files.resolve(path)} already exists. Pass overwrite: true to replace it.`);
    const zone = timeZone === undefined ? undefined : normaliseZone(timeZone);
    if (zone === null) throw new Error(`${timeZone} isn't a time zone. Use an IANA name such as Europe/London, UTC, or an offset such as +01:00`);
    const layout = createLayout(o);
    if (zone) layout.site.timeZone = zone;
    files.write(path, layout);
    return text({ created: files.resolve(path), id: layout.id, siteId: layout.site.id });
  }));

  server.registerTool('generate_site', {
    description: 'Lay out a whole site from a short brief and write it to a new layout file: the building sized from a footprint, its exact width and depth, or the storage positions wanted, dock doors on the faces asked for, receiving and dispatch floor, offices and welfare, temperature zones behind cold room panels, racking with aisles the truck can work, columns in the racking\'s flues, the outside walls and over the dock floor, a pick mezzanine or a sorter if asked, and a yard with a road to every apron. It runs the checks on the result and says what it couldn\'t fit. The same brief always gives the same site. Start from a preset (presetId) and change what differs, then edit the file with the other tools.',
    inputSchema: {
      path: pathArg,
      overwrite: z.boolean().optional().describe('Replace a file that already exists'),
      presetId: z.enum(SITE_PRESETS.map((p) => p.id) as [string, ...string[]]).optional()
        .describe(`Start from a named brief: ${SITE_PRESETS.map((p) => `${p.id} (${p.description})`).join('; ')}. Fields given here change it`),
      kind: z.enum(SITE_KINDS).optional().describe('warehouse, cross_dock (doors on two faces, staging lanes, little storage) or store (shelving worked on foot). Needed without a presetId'),
      name: z.string().optional(),
      region: z.enum(SITE_REGIONS).optional().describe('Picks the regional components and figures; default uk'),
      footprintM2: z.number().positive().optional().describe('The building\'s floor area in m². Give this or palletPositions, or both'),
      palletPositions: z.number().min(0).optional().describe('Storage positions wanted: pallet positions for pallet racking, shelf locations for shelving. Without a footprint the building is sized for them'),
      clearHeightMm: z.number().min(2500).optional().describe('Floor to the underside of the roof at the eaves; sets the racking levels with the sprinklers and the truck\'s lift'),
      dockDoors: z.number().int().min(0).optional().describe('Dock doors, shared across dockFaces; 0 gives a level roller shutter for deliveries'),
      dockFaces: z.array(z.enum(BUILDING_FACES)).min(1).optional().describe('Faces with dock doors, goods in on the first: south is the plan\'s bottom edge (edge 0), then east, north, west'),
      temperatureZones: z.array(z.object({ zone: z.enum(BRIEF_TEMPERATURES), share: z.number().min(0) })).optional()
        .describe('Each zone\'s share of the storage floor (scaled to add up to 1), laid side by side across the aisles in the order given, with cold room panels between them'),
      racking: z.enum(BRIEF_RACKING).optional(),
      truck: z.enum(BRIEF_TRUCKS).optional().describe('The aisle truck: sets the aisle width and the top level. Default the racking\'s usual one'),
      yard: z.enum(YARD_SIZES).optional().describe('none, or a yard with aprons, trailer bays and a car park in three sizes'),
      sprinklers: z.boolean().optional(),
      widthMm: z.number().min(5000).optional().describe('The building\'s exact width along the south face (x), outside the walls. Give with depthMm; together they take the place of footprintM2'),
      depthMm: z.number().min(5000).optional().describe('The building\'s exact depth, south to north (y). Give with widthMm'),
      columns: z.boolean().optional().describe('Columns: a grid standing in the flues of back-to-back racking (widened to keep the racking clear), spaced in whole bays so it misses the aisles, with columns in the outside walls in line with it (moved clear of door openings) and over the dock floor. Default on, off for a store'),
      offices: z.boolean().optional().describe('Offices and a welfare area at the end of the goods in face, with the staff entrance into the offices. Default on'),
      officeStaff: z.number().int().min(0).max(2000).optional().describe('People working in the offices: sizes them at 10 m² a person (a planning figure). Default a size that suits the building'),
      shiftStaff: z.number().int().min(0).max(2000).optional().describe('People on site on the busiest shift: sizes the welfare area at 2 m² a person (a planning figure). Default a size that suits the building'),
      mezzanineM2: z.number().min(0).optional().describe('A pick mezzanine of about this many m² over the ambient store at the far end of its aisles: shelving on its deck, packing benches under it, stairs at its side'),
      sortDestinations: z.number().int().min(0).optional().describe('A sliding shoe sorter along the dispatch floor with this many spurs towards the doors, each a staging bin for FinnWMS. The face is made long enough for them'),
    },
  }, wrap(({ path, overwrite, presetId, ...given }) => {
    if (existsSync(files.resolve(path)) && !overwrite) throw new Error(`${files.resolve(path)} already exists. Pass overwrite: true to replace it.`);
    const base = presetId ? SITE_PRESETS.find((p) => p.id === presetId)!.brief : undefined;
    const fields = Object.fromEntries(Object.entries(given).filter(([, v]) => v !== undefined));
    if (!base && !fields.kind) throw new Error('Give a kind (warehouse, cross_dock or store) or a presetId');
    const brief = { ...base, ...fields } as SiteBrief;
    const g = generateSite(brief, library);
    files.write(path, g.layout);
    return text({
      created: files.resolve(path),
      summary: describeGenerated(g),
      figures: g.summary,
      brief: g.brief,
      notes: g.notes,
      couldNotFit: g.unmet,
      issues: g.issues,
      passesChecks: g.issues.length === 0,
    });
  }));

  server.registerTool('add_building', {
    description: 'Add a building from its outline (outside face of the walls). Give outline points or a rect.',
    inputSchema: {
      path: pathArg,
      name: z.string().optional(),
      outline: z.array(point).min(3).optional(),
      rect: rect.optional(),
      heightMm: z.number().positive().optional().describe('Eaves height, default 10000'),
      wallThicknessMm: z.number().positive().optional().describe('Default 250'),
    },
  }, wrap(({ path, rect: r, outline, ...rest }) => {
    const pts = outline ?? (r && rectPoints(r));
    if (!pts) throw new Error('Give an outline or a rect');
    return add(path, { type: 'building', outline: pts, ...rest });
  }));

  server.registerTool('add_door', {
    description: 'Add a door on a building edge (buildingId and edge), or in a wall element such as a cold room panel wall (wallId). Dock doors get a leveller and a door number (D01, D02...) and become dock bins in FinnWMS.',
    inputSchema: {
      path: pathArg,
      buildingId: z.string().optional(),
      edge: z.number().int().min(0).optional().describe('Outline edge index; edge i runs from outline[i] to outline[i+1]'),
      wallId: z.string().optional().describe('The wall element the door is in, instead of a building edge'),
      offsetMm: z.number().describe('Distance along the edge (or the wall, from its start) to the door centre'),
      doorType: z.enum(['dock', 'roller_shutter', 'personnel', 'high_speed', 'strip_curtain', 'cold_room']).optional(),
      componentId: z.string().optional().describe('e.g. door.dock.eu, door.dock.na or cold-room.door-high-speed.global; see list_components'),
      doorNumber: z.string().optional(),
      widthMm: z.number().positive().optional(),
      heightMm: z.number().positive().optional(),
      sillHeightMm: z.number().min(0).optional().describe('Dock height above the yard'),
      opensOntoZoneId: z.string().optional(),
      direction: z.enum(['inbound', 'outbound', 'both']).optional(),
      shelterComponentId: z.string().optional().describe('A dock shelter or seal: shelter.fixed.na, shelter.seal.na, shelter.seal-edge-of-dock.na, shelter.fixed.eu or shelter.inflatable.global; see list_components family shelter'),
      restraintComponentId: z.string().optional().describe('A vehicle restraint: restraint.rotating-hook.na, restraint.wheel.eu or restraint.wheel-chock.global; see list_components family restraint'),
      bumpers: z.boolean().optional().describe('Bumpers either side of a dock door; on by default for a dock door with a dock height'),
      name: z.string().optional(),
    },
  }, wrap(({ path, ...rest }) => {
    for (const [k, fam] of [['shelterComponentId', 'shelter'], ['restraintComponentId', 'restraint']] as const) {
      const id = rest[k];
      if (id && findComponent(library, id)?.family !== fam) throw new Error(`No ${fam} component ${id}. Use list_components with family ${fam}.`);
    }
    if (!rest.wallId && (rest.buildingId === undefined || rest.edge === undefined)) throw new Error('Give a buildingId and edge, or a wallId');
    const comp = findComponent(library, rest.componentId);
    const doorType = rest.doorType ?? (comp?.defaults.doorType as string | undefined) ?? 'dock';
    return add(path, { type: 'door', ...rest, doorType });
  }));

  server.registerTool('add_racking_run', {
    description: 'Add a run of racking. position is the front left corner; rotationDeg 0 runs east with the front facing south, 180 faces north, 90 faces east, -90 faces west. Give bays, or lengthMm to fit as many bays as will go.',
    inputSchema: {
      path: pathArg,
      position: point,
      rotationDeg: z.number().optional(),
      componentId: z.string().optional().describe('e.g. racking.selective-pallet.eu; see list_components'),
      rackingType: z.enum(RACKING_TYPES).optional(),
      bays: z.number().int().positive().optional(),
      lengthMm: z.number().positive().optional().describe('Run length to fill with whole bays, instead of bays'),
      bayWidthMm: z.number().positive().optional(),
      depthMm: z.number().positive().optional(),
      uprightHeightMm: z.number().positive().optional(),
      levelHeightsMm: z.array(z.number().min(0)).optional().describe('Load surface height of each level, lowest first'),
      configuration: z.enum(['single', 'back_to_back']).optional(),
      positionsPerLevel: z.number().int().positive().optional().describe('Pallets (or locations) per bay on each level'),
      palletsDeep: z.number().int().positive().optional(),
      aisleId: z.string().optional().describe('Aisle the front faces'),
      backAisleId: z.string().optional().describe('Aisle the back row faces, for back-to-back runs'),
      zoneId: z.string().optional(),
      mezzanineId: z.string().optional().describe('The mezzanine the run stands on; its levels are then measured from the deck'),
      bayNumbering: z.object({ start: z.number().int(), step: z.number().int().positive() }).optional().describe('e.g. {start:1, step:2} for odd numbers'),
      backBayNumbering: z.object({ start: z.number().int(), step: z.number().int().positive() }).optional(),
      loadWeightKg: z.number().positive().optional(),
      pickToLightComponentId: z.string().optional().describe('Pick-to-light or put-to-light modules on the front: picking.pick-to-light.global or picking.put-to-light.global'),
      name: z.string().optional(),
    },
  }, wrap(({ path, lengthMm, levelHeightsMm, ...rest }) => {
    const comp = findComponent(library, rest.componentId);
    const rackingType = rest.rackingType ?? (comp?.defaults.rackingType as typeof rest.rackingType) ?? 'selective_pallet';
    const bayWidth = rest.bayWidthMm ?? (comp?.defaults.bayWidthMm as number | undefined) ?? rackingPreset(rackingType).bayWidthMm;
    const bays = rest.bays ?? (lengthMm ? Math.max(1, Math.floor(lengthMm / bayWidth)) : undefined);
    return add(path, { type: 'racking_run', ...rest, rackingType, bays, levels: levelHeightsMm?.map((heightMm) => ({ heightMm })) });
  }));

  server.registerTool('add_aisle', {
    description: 'Add an aisle along a centreline. Its code goes into the addresses of the bins facing it.',
    inputSchema: {
      path: pathArg,
      start: point,
      end: point,
      widthMm: z.number().positive().optional().describe('Default 3200'),
      code: z.string().optional().describe('Default the next free number, 01, 02...'),
      truckComponentId: z.string().optional().describe('The truck that works the aisle, e.g. truck.reach-1.6t; its width is then checked against the truck'),
      zoneId: z.string().optional(),
      name: z.string().optional(),
    },
  }, wrap(({ path, ...rest }) => add(path, { type: 'aisle', ...rest })));

  server.registerTool('add_zone', {
    description: 'Mark out a zone. The zone type sets FinnWMS defaults (a chilled zone is refrigerated, 2 to 8°C; quarantine is not pickable); the optional fields override them.',
    inputSchema: {
      path: pathArg,
      name: z.string(),
      zoneType: z.enum(ZONE_TYPES),
      polygon: z.array(point).min(3).optional(),
      rect: rect.optional(),
      code: z.string().optional(),
      temperatureZone: z.enum(['ambient', 'refrigerated', 'frozen']).optional(),
      temperatureRangeC: z.object({ minC: z.number(), maxC: z.number() }).optional(),
      pickable: z.boolean().optional(),
      allocatable: z.boolean().optional(),
      quarantine: z.boolean().optional(),
      restrictedAccess: z.boolean().optional(),
      hazmatCertified: z.boolean().optional(),
      binRules: z.object({
        maxPalletPositions: z.number().int().min(0).optional(),
        maxWeightKg: z.number().min(0).optional(),
        maxVolumeCbm: z.number().min(0).optional(),
        singleOwner: z.boolean().optional(),
        singleLot: z.boolean().optional(),
        singleExpiry: z.boolean().optional(),
      }).optional().describe('Defaults for the bins in this zone'),
    },
  }, wrap(({ path, rect: r, polygon, ...rest }) => {
    const pts = polygon ?? (r && rectPoints(r));
    if (!pts) throw new Error('Give a polygon or a rect');
    return add(path, { type: 'zone', polygon: pts, ...rest });
  }));

  server.registerTool('add_yard_element', {
    description: 'Add a yard element: gate, parking (car, van or hgv), trailer_bays, marshalling_lanes (rows from position along +x, running back along +y), road (points with a width) or kerb (points, closed for an island).',
    inputSchema: {
      path: pathArg,
      type: z.enum(['gate', 'parking', 'trailer_bays', 'marshalling_lanes', 'road', 'kerb']),
      position: point.optional().describe('Not for roads'),
      rotationDeg: z.number().optional(),
      points: z.array(point).min(2).optional().describe('Roads and kerbs'),
      closed: z.boolean().optional().describe('Kerbs: an island'),
      withTractor: z.boolean().optional().describe('Trailer bays for whole vehicles rather than dropped trailers'),
      count: z.number().int().positive().optional(),
      widthMm: z.number().positive().optional().describe('Gates and roads'),
      vehicle: z.enum(['car', 'van', 'hgv']).optional().describe('Parking only'),
      bayWidthMm: z.number().positive().optional(),
      bayDepthMm: z.number().positive().optional(),
      laneWidthMm: z.number().positive().optional(),
      laneLengthMm: z.number().positive().optional(),
      direction: z.enum(['in', 'out', 'both']).optional().describe('Gates only'),
      gatehouse: z.boolean().optional(),
      doorId: z.string().optional().describe('Marshalling lanes: the dock door they load through'),
      code: z.string().optional(),
      componentId: z.string().optional(),
      name: z.string().optional(),
    },
  }, wrap(({ path, type, ...rest }) => {
    if ((type === 'road' || type === 'kerb') && !rest.points) throw new Error(`A ${type} needs points`);
    if (type !== 'road' && type !== 'kerb' && !rest.position) throw new Error(`A ${type} needs a position`);
    return add(path, { type, ...(type === 'kerb' ? { componentId: 'yard.kerb.global' } : {}), ...rest });
  }));

  server.registerTool('add_element', {
    description: 'Add any element as raw JSON in the layout format, for fields the other tools do not take. Missing fields get defaults.',
    inputSchema: {
      path: pathArg,
      element: z.record(z.string(), z.unknown()).describe('The element, with at least a type'),
    },
  }, wrap(({ path, element }) => {
    if (typeof element.type !== 'string') throw new Error('The element needs a type');
    return add(path, element as ElementInput);
  }));

  server.registerTool('update_element', {
    description: 'Change fields on an element. Its id and type stay the same. Set a field to null to remove it.',
    inputSchema: {
      path: pathArg,
      id: z.string(),
      changes: z.record(z.string(), z.unknown()),
    },
  }, wrap(({ path, id, changes }) => {
    const { result, issues } = change(path, (l) => updateElement(l, id, changes));
    return text({ updated: forReply(result as Element), issues });
  }));

  server.registerTool('remove_element', {
    description: 'Remove an element. Removing a building removes its doors; links to removed elements are cleared.',
    inputSchema: { path: pathArg, id: z.string() },
  }, wrap(({ path, id }) => {
    const { result } = change(path, (l) => removeElement(l, id));
    return text({ removed: result });
  }));

  server.registerTool('list_elements', {
    description: 'List the elements in a layout, optionally of one type.',
    inputSchema: { path: pathArg, type: z.string().optional() },
  }, wrap(({ path, type }) => {
    const l = files.read(path);
    const els = l.elements.filter((e) => !type || e.type === type);
    return text({ name: l.name, site: l.site, addressing: l.addressing, count: els.length, elements: els.map(summarise) });
  }));

  server.registerTool('get_element', {
    description: 'Get one element in full.',
    inputSchema: { path: pathArg, id: z.string() },
  }, wrap(({ path, id }) => {
    const el = files.read(path).elements.find((e) => e.id === id);
    if (!el) throw new Error(`No element with id ${id}`);
    return text(forReply(el));
  }));

  server.registerTool('validate', {
    description: 'Check a layout: the schema, problems the schema cannot see (doors off their wall, missing links, clashing bin labels, bins outside zones), and checks against published figures (dock door centres and heights, door widths, sprinkler clearance and flues, aisle width and lift for a truck, racking overlaps and clearance to walls and columns, columns in aisles, racking on mezzanines, temperature mapping grids and results, swept paths, the apron in front of dock doors and trailer bay sizes; describe_checks has the detail). Each problem from a standards check carries its figure, source and whether the figure is confirmed; `checked` says what each check looked at. Report what was checked, never that the layout complies.',
    inputSchema: { path: pathArg },
  }, wrap(({ path }) => {
    const { issues, checked } = checkLayout(files.read(path), library);
    return text({
      ok: !issues.some((i) => i.level === 'error'),
      issues,
      checked,
      note: 'These checks compare the plan with the figures named. Unconfirmed figures say what to check them against. None of this means the layout complies with a standard.',
    });
  }));

  server.registerTool('plan_mapping_study', {
    description: 'Plan a temperature mapping study for a zone from the WHO guidance (TRS 992 Annex 5, Supplement 8): loggers in a grid one every gridSpacingMm (5000 to 10000), at floor, 1.2 m and 3.0 m under a ceiling up to 3.6 m or in a vertical array above, plus a position inside each door into the zone. Move loggers afterwards with update_element.',
    inputSchema: {
      path: pathArg,
      zoneId: z.string(),
      gridSpacingMm: z.number().positive().optional().describe('Default 10000'),
      ceilingHeightMm: z.number().positive().optional().describe('Default the height of the building the zone is in'),
      doors: z.boolean().optional().describe('Add a position inside each door into the zone, default true'),
      name: z.string().optional(),
    },
  }, wrap(({ path, zoneId, gridSpacingMm, ceilingHeightMm, doors, name }) => {
    const { result, issues } = change(path, (l) => {
      const zone = findElement(l, zoneId, 'zone');
      if (!zone) throw new Error(`No zone with id ${zoneId}`);
      return addElement(l, mappingStudyInput(l, zone, { spacingMm: gridSpacingMm, ceilingHeightMm, doors, name }), library);
    });
    return text({ added: result, issues });
  }));

  server.registerTool('add_wall', {
    description: 'Add a wall from start to end: a partition, a fire wall, cold room panels (insulated) or a mesh cage. Doors can then go in it with add_door and wallId.',
    inputSchema: {
      path: pathArg,
      start: point,
      end: point,
      wallType: z.enum(['partition', 'fire', 'insulated', 'mesh']).optional(),
      componentId: z.string().optional().describe('e.g. structure.wall-partition.global or a cold room panel; see list_components family structure and cold_room'),
      thicknessMm: z.number().positive().optional(),
      heightMm: z.number().positive().optional(),
      name: z.string().optional(),
    },
  }, wrap(({ path, ...rest }) => add(path, { type: 'wall', ...rest })));

  server.registerTool('add_columns', {
    description: 'Add building columns: one column at position (its middle), turned about it by rotationDeg, or a grid of countX by countY from origin at spacingXMm and spacingYMm, turned by rotationDeg.',
    inputSchema: {
      path: pathArg,
      position: point.optional().describe('A single column'),
      origin: point.optional().describe('The first column of a grid'),
      countX: z.number().int().positive().optional(),
      countY: z.number().int().positive().optional(),
      spacingXMm: z.number().positive().optional(),
      spacingYMm: z.number().positive().optional(),
      rotationDeg: z.number().optional(),
      widthMm: z.number().positive().optional().describe('Default 400'),
      depthMm: z.number().positive().optional(),
      heightMm: z.number().positive().optional(),
      name: z.string().optional(),
    },
  }, wrap(({ path, position, origin, ...rest }) => {
    if (position) return add(path, { type: 'column', position, widthMm: rest.widthMm, depthMm: rest.depthMm, heightMm: rest.heightMm, name: rest.name, ...(rest.rotationDeg ? { rotationDeg: rest.rotationDeg } : {}) });
    if (!origin) throw new Error('Give a position for one column, or an origin for a grid');
    return add(path, { type: 'column_grid', origin, ...rest });
  }));

  server.registerTool('add_mezzanine', {
    description: 'Add a mezzanine: a raised deck from position (its front left corner), widthMm along the front and depthMm back, turned by rotationDeg, with its deck height, rated load and stairs. Racking can stand on it (add_racking_run with mezzanineId).',
    inputSchema: {
      path: pathArg,
      position: point,
      widthMm: z.number().positive(),
      depthMm: z.number().positive(),
      rotationDeg: z.number().optional(),
      deckHeightMm: z.number().positive().optional().describe('Top of the deck above the floor, default 3000'),
      deckThicknessMm: z.number().positive().optional(),
      loadKgPerM2: z.number().positive().optional().describe('Uniformly distributed load the deck is rated for; from the structural engineer'),
      columnSpacingMm: z.number().positive().optional(),
      stairs: z.array(z.object({ side: z.enum(['front', 'back', 'left', 'right']), offsetMm: z.number().min(0), widthMm: z.number().positive() })).optional(),
      componentId: z.string().optional().describe('e.g. mezzanine.storage.eu; see list_components family mezzanine'),
      name: z.string().optional(),
    },
  }, wrap(({ path, ...rest }) => add(path, { type: 'mezzanine', ...rest })));

  server.registerTool('add_conveyor', {
    description: 'Add a conveyor: roller or belt along points, rising from heightMm to endHeightMm for an incline, or a spiral standing at points[0] with diameterMm. A sorter is a conveyor with sorter set: use componentId conveyor.sorter-sliding-shoe.global, conveyor.sorter-cross-belt.global or conveyor.sorter-tilt-tray.global, or give sorter yourself.',
    inputSchema: {
      path: pathArg,
      conveyorType: z.enum(['roller', 'belt', 'spiral']).optional(),
      points: z.array(point).min(1),
      widthMm: z.number().positive().optional(),
      heightMm: z.number().min(0).optional(),
      endHeightMm: z.number().min(0).optional(),
      diameterMm: z.number().positive().optional(),
      direction: z.enum(['forward', 'reverse']).optional(),
      sorter: z.object({
        sorterType: z.enum(SORTER_TYPES), destinations: z.number().int().min(0), destinationSide: z.enum(['left', 'right', 'both']),
        destinationSpacingMm: z.number().positive(), chuteLengthMm: z.number().positive(), chuteWidthMm: z.number().positive(),
        firstDestinationMm: z.number().min(0).optional(), ratePerHour: z.number().min(0).optional(),
      }).optional().describe('Sort destinations (chutes or spurs) along the line, on the side or sides given looking the way goods travel'),
      componentId: z.string().optional(),
      name: z.string().optional(),
    },
  }, wrap(({ path, ...rest }) => {
    if ((rest.conveyorType ?? 'roller') !== 'spiral' && rest.points.length < 2) throw new Error('A roller or belt conveyor needs two or more points');
    return add(path, { type: 'conveyor', ...rest });
  }));

  server.registerTool('add_equipment', {
    description: 'Place equipment by its centre: a packing bench (becomes a pack_station bin in FinnWMS), battery charger, sprinkler tank, plant or workstation.',
    inputSchema: {
      path: pathArg,
      position: point.describe('The centre'),
      equipmentType: z.enum(['packing_bench', 'charger', 'sprinkler_tank', 'plant', 'workstation', 'other']).optional(),
      rotationDeg: z.number().optional(),
      widthMm: z.number().positive().optional(),
      depthMm: z.number().positive().optional(),
      heightMm: z.number().positive().optional(),
      shape: z.enum(['box', 'cylinder']).optional(),
      code: z.string().optional().describe('Bin label for a packing bench'),
      componentId: z.string().optional().describe('e.g. equipment.packing-bench.eu; see list_components family equipment'),
      name: z.string().optional(),
    },
  }, wrap(({ path, ...rest }) => add(path, { type: 'equipment', ...rest })));

  server.registerTool('add_area', {
    description: 'Mark out floor that is not for stock: an MHE charging area, ante room, office, plant room or welfare. FinnWMS does not get areas as zones.',
    inputSchema: {
      path: pathArg,
      areaType: z.enum(['mhe_charging', 'ante_room', 'office', 'plant', 'welfare', 'other']),
      polygon: z.array(point).min(3).optional(),
      rect: rect.optional(),
      heightMm: z.number().positive().optional(),
      temperatureRangeC: z.object({ minC: z.number(), maxC: z.number() }).optional().describe('For an ante room'),
      chargers: z.number().int().min(0).optional().describe('For a charging area'),
      componentId: z.string().optional(),
      name: z.string().optional(),
    },
  }, wrap(({ path, rect: r, polygon, ...rest }) => {
    const pts = polygon ?? (r && rectPoints(r));
    if (!pts) throw new Error('Give a polygon or a rect');
    return add(path, { type: 'area', polygon: pts, ...rest });
  }));

  server.registerTool('describe_checks', {
    description: 'Describe the checks validate runs: what each looks at, and each figure it uses with its source, whether it is confirmed and what to check it against.',
    inputSchema: {},
  }, wrap(() => text({
    checks: CHECKS,
    note: 'Unconfirmed figures are planning figures: they say what to check them against. The checks compare the plan with these figures; they never mean a layout complies with a standard.',
  })));

  server.registerTool('import_mapping_results', {
    description: 'Read temperature logger files into a mapping study: CSV files with a time (or date and time) column and a temperature column, one logger per file or one column per logger headed with its label, and HOBOware CSV exports. Each file or column is matched to a logger by its label (L03-2) in the file name or heading, or by the loggerLabel you give. Times are read in the zone the file gives, or the timeZone the loggers were set to, so loggers in different zones and files written in local time across a clock change line up. Readings already on those loggers are replaced.',
    inputSchema: {
      path: pathArg,
      studyId: z.string(),
      files: z.array(z.object({
        path: z.string().describe('The logger file, absolute or relative to where the server runs'),
        loggerLabel: z.string().optional().describe('The logger this file is for, when its name does not say (one temperature column only)'),
      })).min(1),
      dayFirst: z.boolean().optional().describe('For dates like 03/04/2026 when no day in the file is over 12: true reads 3 April. Default day first, month first for HOBOware'),
      timeZone: z.string().optional().describe('The zone the loggers were set to, for files that don\'t say theirs (an offset on each time, GMT+01:00 or UTC in the time heading): an IANA name such as Europe/London, whose clock changes are followed, or an offset such as +01:00 for a logger whose clock never changes. The study shows its times in it. Default the site\'s time zone, then the study\'s, then UTC'),
    },
  }, wrap(({ path, studyId, files: list, dayFirst, timeZone }) => {
    const report: Record<string, unknown>[] = [];
    let zone = '';
    const { result, issues } = change(path, (l) => {
      const st = findElement(l, studyId, 'mapping_study');
      if (!st) throw new Error(`No mapping study with id ${studyId}`);
      const given = timeZone === undefined ? undefined : normaliseZone(timeZone);
      if (given === null) throw new Error(`${timeZone} isn't a time zone. Use an IANA name such as Europe/London, UTC, or an offset such as +01:00`);
      zone = given ?? normaliseZone(l.site.timeZone) ?? st.results?.timeZone ?? 'UTC';
      const items: ReadingsInput[] = [];
      for (const f of list) {
        const file = files.resolve(f.path);
        const parsed = parseReadings(readFileSync(file, 'utf8'), basename(file), { dayFirst, timeZone: zone });
        if (!parsed.columns.length) { report.push({ file: f.path, error: 'No times and temperatures found' }); continue; }
        for (const col of parsed.columns) {
          const given = f.loggerLabel && parsed.columns.length === 1 ? st.loggers.find((x) => x.label === f.loggerLabel)?.id : undefined;
          const id = given ?? matchLogger(st.loggers, col.label, basename(file).replace(/\.[a-z0-9]+$/i, ''), col.serial);
          const logger = st.loggers.find((x) => x.id === id);
          report.push({
            file: f.path, column: parsed.columns.length > 1 ? col.label : undefined, logger: logger?.label ?? null, readings: col.c.length,
            from: isoInZone(col.times[0], zone), to: isoInZone(col.times[col.times.length - 1], zone),
            lowestC: minOf(col.c), highestC: maxOf(col.c), format: parsed.format, dayFirst: parsed.dayFirst, datesAmbiguous: parsed.datesAmbiguous || undefined,
            timeZone: parsed.timeZone, zoneFrom: parsed.zoneFrom === 'chosen' ? 'given (the file says none)' : parsed.zoneFrom === 'times' ? 'the file, on each time' : 'the file, in the time heading',
            ...(parsed.repeatedHour ? { repeatedHour: `${parsed.repeatedHour} readings in the hour that comes twice when the clocks go back, placed in file order` } : {}),
            ...(parsed.missingHour ? { missingHour: `${parsed.missingHour} times fall in the hour ${parsed.timeZone} skips when the clocks go forward: the logger was probably set to a zone without clock changes` } : {}),
          });
          if (logger) items.push({ loggerId: logger.id, source: basename(file) + (parsed.columns.length > 1 ? ` (${col.label})` : ''), serial: col.serial, timeZone: parsed.timeZone, zoneFromFile: parsed.zoneFrom !== 'chosen', times: col.times, c: col.c });
        }
      }
      if (!items.length) throw new Error(`No file matched a logger in ${st.name}:\n${JSON.stringify(report, null, 2)}`);
      setReadings(st, items, { timeZone: zone });
      return st;
    });
    return text({ imported: report, study: (result as Element).id, timesIn: zone, issues: issues.filter((i) => i.check === 'mapping.results') });
  }));

  server.registerTool('mapping_results', {
    description: 'Summarise a mapping study\'s readings: per logger the number of readings, lowest, mean and highest, mean kinetic temperature, readings and time outside the zone\'s range, when the lowest, highest and first reading outside it were (ISO 8601 with the offset in the study\'s time zone), and how each file\'s times were read; and for the whole study.',
    inputSchema: { path: pathArg, studyId: z.string() },
  }, wrap(({ path, studyId }) => {
    const l = files.read(path);
    const st = findElement(l, studyId, 'mapping_study');
    if (!st) throw new Error(`No mapping study with id ${studyId}`);
    const sum = studySummary(l, st);
    const r1 = (v: number | undefined) => (v === undefined ? null : Math.round(v * 100) / 100);
    const iso = (v: number | undefined) => (v === undefined ? null : studyIso(st.results, v));
    return text({
      study: st.name,
      timesIn: st.results?.timeZone ?? 'as the loggers wrote them (no time zone)',
      readIn: readIn(st.results),
      rangeC: sum.range ?? null,
      from: iso(sum.first), to: iso(sum.last),
      lowestC: r1(sum.minC), meanC: r1(sum.meanC), highestC: r1(sum.maxC), readingsOutside: sum.outside,
      loggersWithReadings: sum.withReadings, loggers: sum.rows.length,
      perLogger: sum.rows.map(({ logger, stats: x, source }) => ({
        label: logger.label, heightMm: logger.heightMm, position: logger.position, source,
        ...(x ? { readings: x.n, everySeconds: x.stepS, lowestC: r1(x.minC), lowestAt: iso(x.minAt), meanC: r1(x.meanC), highestC: r1(x.maxC), highestAt: iso(x.maxAt), meanKineticC: r1(x.mktC), below: x.below, above: x.above, minutesOutside: Math.round(x.outsideS / 60), longestMinutesOutside: Math.round(x.longestOutsideS / 60), ...(x.firstOutside !== undefined ? { firstOutsideAt: iso(x.firstOutside) } : {}) } : { readings: 0 }),
      })),
      issues: checkLayout(l, library).issues.filter((i) => i.elementId === st.id && i.check === 'mapping.results'),
      note: `${st.results?.timeZone ? `Times are ISO 8601 with the offset in ${st.results.timeZone} at the time.` : 'Times are as the loggers wrote them, with no zone: import the readings again with timeZone to read them in one.'} The range is the zone's own, or FinnWMS's default for its type.`,
    });
  }));

  server.registerTool('import_dxf', {
    description: 'Read a DXF drawing (the file CAD tools export; DWG is not readable) into the layout as lines to trace over, and optionally as walls and columns from the layers you name. Units come from the file header or a guess from its size; give units to override. With dryRun it only reports the layers, units and the scale check, so you can choose layers first.',
    inputSchema: {
      path: pathArg,
      dxfPath: z.string().describe('The DXF file, absolute or relative to where the server runs'),
      units: z.enum(CAD_UNITS.map((u) => u.name) as [string, ...string[]]).optional().describe('The drawing units, when the file is wrong or silent'),
      layers: z.record(z.string(), z.enum(['lines', 'walls', 'columns', 'skip'])).optional().describe('What each layer becomes; unnamed layers follow their names (wall layers make walls, column layers columns)'),
      position: point.optional().describe('Where the drawing\'s bottom left corner goes on the plan; default 0,0'),
      dryRun: z.boolean().optional(),
    },
  }, wrap(({ path, dxfPath, units, layers, position, dryRun }) => {
    const file = files.resolve(dxfPath);
    const d = readDxf(readFileSync(file, 'utf8'));
    const guess = drawingUnits(d);
    const chosen = units ? CAD_UNITS.find((u) => u.name === units)! : null;
    const mmPerUnit = chosen?.mm ?? guess.mmPerUnit;
    const scaleCheck = checkScale(d, mmPerUnit);
    const counts = new Map<string, number>();
    for (const p of d.prims) counts.set(p.layer, (counts.get(p.layer) ?? 0) + 1);
    const use = (name: string): LayerUse => (layers?.[name] as LayerUse | undefined) ?? suggestLayerUse(name, d.layers.find((l) => l.name === name)?.off);
    const info = {
      units: chosen ? { name: chosen.name, mmPerUnit, from: 'person' } : guess,
      scaleCheck: scaleCheck.notes,
      sizeMm: scaleCheck.sizeMm.map(Math.round),
      layers: d.layers.filter((l) => counts.get(l.name)).map((l) => ({ name: l.name, things: counts.get(l.name), becomes: use(l.name), off: l.off || undefined })),
      skipped: d.skipped,
    };
    if (dryRun) return text(info);
    const out = cadImport(d, {
      fileName: basename(file), mmPerUnit, unitsName: chosen?.name ?? guess.name, unitsFrom: chosen ? 'person' : guess.from,
      layerUse: Object.fromEntries(info.layers.map((l) => [l.name, l.becomes])), position: position ?? [0, 0],
    });
    const { result, issues } = change(path, (l) => [
      ...(out.underlay ? [addElement(l, out.underlay, library)] : []),
      ...out.walls.map((x) => addElement(l, x, library)),
      ...out.columns.map((x) => addElement(l, x, library)),
    ]);
    const els = result as Element[];
    return text({ ...info, made: out.report, underlay: els.find((e) => e.type === 'cad_underlay') && summarise(els.find((e) => e.type === 'cad_underlay')!), walls: out.walls.length, columns: out.columns.length, issues });
  }));

  server.registerTool('check_swept_path', {
    description: 'Drive a vehicle along a path through the yard, forwards and then optionally reversing (and forwards and back again), and say what its body hits (buildings, walls, columns, kerbs, parking and trailer bays, gate posts, equipment), where, any turn tighter than it can make, and when it ends reversing the dock door it backs onto or the trailer bay it backs into. Give the id of a swept_path in the layout, or points (the path of the middle of the steering axle) and a vehicle; reversePoints adds a reversing leg (the path of the back of the vehicle) and legs more after it; add: true saves a new one as a swept_path element.',
    inputSchema: {
      path: pathArg,
      id: z.string().optional().describe('A swept_path already in the layout'),
      points: z.array(point).min(2).optional(),
      reversePoints: z.array(point).min(1).optional().describe('A reversing leg after points: where the middle of the back of the vehicle backs to, from where it stopped'),
      legs: z.array(z.object({ direction: z.enum(['forward', 'reverse']), points: z.array(point).min(1) })).optional()
        .describe('Legs after reversePoints, each from where the last stopped: forward (the steering axle\'s path) or reverse (the back\'s)'),
      vehicleComponentId: z.string().optional().describe('vehicle.artic-16.5m.eu (default) or vehicle.tractor-trailer-53ft.na; see list_components family vehicle'),
      turnRadiusMm: z.number().positive().optional().describe('Round corners to at least this radius'),
      clearanceMm: z.number().min(0).optional().describe('A margin kept clear round the body'),
      add: z.boolean().optional(),
      name: z.string().optional(),
    },
  }, wrap(({ path, id, points, reversePoints, legs, vehicleComponentId, turnRadiusMm, clearanceMm, add: save, name }) => {
    if (vehicleComponentId && !findComponent(library, vehicleComponentId)) throw new Error(`No vehicle ${vehicleComponentId}. Use list_components with family vehicle.`);
    let l = files.read(path);
    let el: SweptPath;
    if (id) {
      const found = findElement(l, id, 'swept_path');
      if (!found) throw new Error(`No swept path with id ${id}`);
      el = found;
    } else {
      if (!points) throw new Error('Give the id of a swept path, or points');
      if (legs?.length && !reversePoints) throw new Error('legs come after reversePoints: give the first reversing leg as reversePoints');
      const input = { type: 'swept_path' as const, points, reversePoints, legs, vehicleComponentId, turnRadiusMm, clearanceMm, name };
      if (save) {
        const { result } = change(path, (x) => addElement(x, input, library));
        el = result as SweptPath;
        l = files.read(path);
      } else el = buildElement(l, input, library) as SweptPath;
    }
    const r = sweptPath(el);
    const last = r.poses[r.poses.length - 1];
    const round = (p: Point): Point => [Math.round(p[0]), Math.round(p[1])];
    return text({
      saved: save && !id ? el.id : undefined,
      vehicle: el.vehicle.name ?? el.vehicle.id,
      pathLengthMm: Math.round(pathLength(r.path)),
      maxArticulationDeg: Math.round(r.maxArticulationDeg),
      tightTurns: r.tight.map((t) => ({ point: t.index, at: t.at, radiusMm: t.radiusMm, vehicleNeedsMm: Math.max(el.turnRadiusMm ?? 0, el.vehicle.minTurningRadiusMm) })),
      hits: sweptHits(l, el).map((h) => ({ what: h.what, id: h.id, part: h.part, alongMm: Math.round(h.atMm), vehicleFrontAxleAt: round(h.pose.front) })),
      endsWith: last && { frontAxle: round(last.front), back: round(last.rear), tractor: last.tractor.map(round), trailer: last.trailer?.map(round) },
      reversing: r.reverse && (() => {
        // The last reversing leg, the one that arrives; legs has every leg.
        const a = dockArrival(l, el, r);
        return {
          fromMm: Math.round(r.reverse.fromMm),
          turnRadiusMm: r.reverse.turnRadiusMm,
          tightTurns: r.reverse.tight.map((t) => ({ point: t.index, at: t.at, radiusMm: t.radiusMm })),
          startSwingDeg: r.reverse.startSwingDeg,
          backSwings: r.reverse.turn,
          side: reverseSide(r.reverse.turn, driverSeat(l.site.region)),
          dock: a ? { door: a.door.doorNumber ?? a.door.id, ...(a.level && { level: true }), offsetMm: a.offsetMm, skewDeg: a.skewDeg, gapMm: a.gapMm } : null,
        };
      })(),
      legs: r.legs.length ? r.legs.map((leg) => ('turn' in leg
        ? {
          direction: 'reverse', fromMm: Math.round(leg.fromMm), turnRadiusMm: leg.turnRadiusMm,
          tightTurns: leg.tight.map((t) => ({ point: t.index, at: t.at, radiusMm: t.radiusMm })),
          startSwingDeg: leg.startSwingDeg, backSwings: leg.turn, side: reverseSide(leg.turn, driverSeat(l.site.region)),
        }
        : {
          direction: 'forward', fromMm: Math.round(leg.fromMm), tightTurns: leg.tight.map((t) => ({ point: t.index, at: t.at, radiusMm: t.radiusMm })),
          startSwingDeg: leg.startSwingDeg, steeringLockDeg: Math.round(steeringLockDeg(el.vehicle)),
        })) : undefined,
      arrives: endsReversing(el) ? (() => {
        const a = dockArrival(l, el, r);
        if (a) return { dock: a.door.doorNumber ?? a.door.id, ...(a.level && { levelDoor: true }), offsetMm: a.offsetMm, skewDeg: a.skewDeg, gapMm: a.gapMm };
        const b = bayArrival(l, el, r);
        if (b) return { trailerBays: b.bays.id, bay: b.bay, wholeVehicle: b.whole, outsideBayMm: b.outMm, skewDeg: b.skewDeg };
        return { nowhere: 'The last reversing leg ends at no dock door, level door or bay' };
      })() : undefined,
      note: r.reverse
        ? 'Forwards with the steering axle on the path, then each leg in turn: reversing with the back of the vehicle on the leg\'s points, forwards with the steering axle on them. The trailer\'s line reversing is exact for the model; the tractor\'s is an approximation and its steering isn\'t checked. Confirm reversing manoeuvres with swept path software.'
        : 'Driving forwards at low speed, with the steering axle on the path. Add reversePoints for a reversing leg. Check important manoeuvres with swept path software.',
    });
  }));

  server.registerTool('yard_report', {
    description: 'The yard against its design vehicle: the clear apron in front of each dock door and what limits it, the vehicle used, and the yard checks (swept paths, apron, trailer bays) from validate.',
    inputSchema: { path: pathArg },
  }, wrap(({ path }) => {
    const l = files.read(path);
    const v = designVehicle(l, library);
    const docks = ofType(l, 'door').filter((d) => d.doorType === 'dock' && d.buildingId);
    const { issues, checked } = checkLayout(l, library);
    return text({
      region: l.site.region ?? null,
      designVehicle: v,
      aprons: docks.map((d) => ({ door: d.doorNumber ?? d.id, ...apronDepth(l, d) })),
      issues: issues.filter((i) => i.check?.startsWith('yard.')),
      checked: checked.filter((c) => c.id.startsWith('yard.')),
    });
  }));

  server.registerTool('add_dimension', {
    description: 'Add a dimension to the plan, for drawings handed to contractors: aligned (along the line from the first point to the last), linear (along plan x or y) or running (from the first point to each of the others). More than two points on an aligned or linear dimension make a chain. Returns the figures it measures.',
    inputSchema: {
      path: pathArg,
      dimensionType: z.enum(['aligned', 'linear', 'running']).optional().describe('Default aligned'),
      points: z.array(point).min(2).describe('The points measured, in order'),
      offsetMm: z.number().optional().describe('How far the dimension line stands from the first point, square to the direction measured: positive to the left looking along it, negative to the right. Default 1000'),
      axis: z.enum(['x', 'y']).optional().describe('For linear: x measures across the plan (east), y up it (north). Default the larger'),
      text: z.string().optional().describe('Shown instead of the figure, for a single dimension'),
      forId: z.string().optional().describe('The element it dimensions, so the editor moves it with that element. Use auto_dimensions for dimensions that also follow an element when it is resized'),
      name: z.string().optional(),
    },
  }, wrap(({ path, ...rest }) => {
    const { result, issues } = change(path, (l) => addElement(l, { type: 'dimension', ...rest }, library));
    const d = result as Element;
    return text({ added: forReply(d), valuesMm: d.type === 'dimension' ? dimensionValues(d).map((v) => Math.round(v)) : [], issues });
  }));

  server.registerTool('auto_dimensions', {
    description: 'Dimension a racking run (its bays, length and depth), an aisle (its clear width between the racking faces either side, and its length), a building (overall width and depth, each edge of an outline that is not a rectangle, and the dock door centres running along each face with two or more doors), a zone or area (overall width and depth, and each edge when it is not a rectangle), a mezzanine (width and depth), a column grid (its spacings along the first row and up the first column), a wall (its length, and its openings chained from end to end when doors are in it), equipment (width and depth, or a tank\'s diameter), a conveyor (each straight length and its width, on the side away from a sorter\'s chutes; a spiral\'s diameter), a road (each straight length and its width), parking, trailer bays or marshalling lanes (the bays or lanes along the front, and their depth or length). Replaces the dimensions made for that element before; hand-drawn ones are left alone. Pass several ids to do them all.',
    inputSchema: {
      path: pathArg,
      ids: z.array(z.string()).min(1).describe('Elements of the types listed'),
    },
  }, wrap(({ path, ids }) => {
    const { result } = change(path, (l) => ids.flatMap((id) => {
      const el = l.elements.find((e) => e.id === id);
      if (!el) throw new Error(`No element with id ${id}`);
      if (!(AUTO_DIMENSION_TYPES as readonly string[]).includes(el.type)) throw new Error(`${id} is a ${el.type}: automatic dimensions are for ${AUTO_DIMENSION_TYPES.join(', ').replace(/_/g, ' ')}`);
      return addAutoDimensions(l, id);
    }));
    const dims = (result as Element[]).filter((e): e is Extract<Element, { type: 'dimension' }> => e.type === 'dimension');
    return text({ added: dims.map((d) => ({ id: d.id, name: d.name, forId: d.forId, dimensionType: d.dimensionType, valuesMm: dimensionValues(d).map((v) => Math.round(v)) })) });
  }));

  server.registerTool('bill_of_materials', {
    description: 'Take off racking and equipment from the layout, counted from the model: upright frames by height and depth, beam pairs by clear length and the load on a level, decking, pallet supports, row spacers, end-of-aisle barriers, upright guards, base plates, anchors and shims, spine and plan bracing, lane parts (drive-in, shuttle, push-back carts, pallet flow lanes), shelving bays and shelves, doors, dock levellers, shelters and seals, vehicle restraints, conveyors by length, sorters and chutes, mezzanines, equipment and pick-to-light modules. No prices. Lines counted with planning figures carry their sources. Optionally writes CSV.',
    inputSchema: {
      path: pathArg,
      csvPath: z.string().optional().describe('Where to write the bill of materials as CSV'),
    },
  }, wrap(({ path, csvPath }) => {
    const layout = files.read(path);
    const bom = billOfMaterials(layout);
    if (csvPath) {
      const file = files.resolve(csvPath);
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, bomCsv(layout, bom));
    }
    return text({ written: csvPath ? files.resolve(csvPath) : undefined, lines: bom.lines, notes: bom.notes });
  }));

  server.registerTool('compare_layouts', {
    description: 'Compare two layout files, such as two saved revisions of a design: which elements were added or removed, and which were moved (and how far), resized (which sizes, from what to what) or otherwise changed, plus changes to the site and new revisions. Elements are matched on their ids.',
    inputSchema: {
      before: z.string().describe('The earlier layout file'),
      after: z.string().describe('The later layout file'),
      units: z.enum(['metric', 'imperial']).optional().describe('How lengths are written in the details. Default metric'),
    },
  }, wrap(({ before, after, units }) => {
    const c = compareLayouts(files.read(before), files.read(after), units ?? 'metric');
    return text({ counts: c.counts, site: c.site, changes: c.changes, summary: comparisonText(c) });
  }));

  server.registerTool('add_revision', {
    description: 'Add a revision to the layout\'s revision list (number, date, by, description). A printed sheet\'s title block shows the latest.',
    inputSchema: {
      path: pathArg,
      number: z.string().min(1).describe('As the drawing office numbers them: A, B, C or P01, P02'),
      date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().describe('YYYY-MM-DD, default today'),
      by: z.string().optional(),
      description: z.string().min(1),
    },
  }, wrap(({ path, number, date, by, description }) => {
    const layout = files.read(path);
    const r = { number, date: date ?? new Date().toISOString().slice(0, 10), description, ...(by ? { by } : {}) };
    layout.revisions = [...(layout.revisions ?? []), r];
    files.write(path, layout);
    return text({ added: r, revisions: layout.revisions });
  }));

  server.registerTool('add_sheet', {
    description: 'Add a printable sheet to the layout, which the editor prints (Drawings, then Print or save as PDF): its title, paper, orientation, scale and what it leaves out, and up to three views beside the plan: a racking run\'s elevation from its front or back, a section through the building along a line (marked A-A on the plan), a detail of the plan at a larger scale in a rectangle or a circle (marked 1), a building face (a dock face) or a wall seen square on with its doors, levellers, shelters and their heights, a picture of the 3D view, or a temperature mapping study\'s results (kind results, studyId): its heat map over the zone on the plan (the study\'s highest by default, its mean or lowest, or at a time), its summary (range, time above and below, lowest and highest with when, in the study\'s time zone), every logger\'s place, figures and how its file was read, and a chart when there\'s room. Returns the sheet, for each elevation, section and face what it dimensions, as it will be drawn, for each detail its scale and how much of the plan it shows, and for study results how many loggers fit and on which paper they all would.',
    inputSchema: {
      path: pathArg,
      title: z.string().optional().describe('Default General arrangement'),
      paper: z.enum(PAPER_SIZES).optional().describe('Default A3'),
      orientation: z.enum(['landscape', 'portrait']).optional(),
      scale: z.number().min(0).optional().describe('The denominator, 200 for 1:200, or 0 (the default) to fit at a standard scale'),
      colour: z.boolean().optional().describe('False for black and white'),
      drawingNumber: z.string().optional(),
      drawnBy: z.string().optional(),
      hiddenTypes: z.array(z.string()).optional().describe('Element types left off the sheet'),
      panels: z.array(z.object({
        kind: z.enum(['elevation', '3d', 'section', 'detail', 'face', 'results']),
        runId: z.string().optional().describe('For an elevation: the racking run'),
        face: z.enum(['front', 'back']).optional().describe('For an elevation: the run\'s face. For a wall\'s face elevation: front is its right side looking from start to end, back its left'),
        title: z.string().optional(),
        yawDeg: z.number().optional().describe('For 3D: looking from, degrees anticlockwise from east, default -115'),
        pitchDeg: z.number().min(2).max(89).optional().describe('For 3D: looking down, default 35'),
        from: point.optional().describe('For a section: one end of the cut on the plan; it looks to the left of from to to'),
        to: point.optional(),
        looking: z.enum(['north', 'south', 'east', 'west']).optional().describe('For a section instead of from and to: a cut square to the plan, right across the building, looking this way'),
        at: z.number().optional().describe('With looking: where the cut is, y for north or south, x for east or west'),
        depthMm: z.number().min(0).optional().describe('For a section: how far beyond the cut it draws, default 6000 (walls always)'),
        center: point.optional().describe('For a detail: the middle of the plan area it shows'),
        widthMm: z.number().positive().optional().describe('For a detail: the width of the plan area, default 8000'),
        scale: z.number().min(0).optional().describe('For a detail: 20 for 1:20; default the largest standard scale its width fits'),
        shape: z.enum(['rectangle', 'circle']).optional().describe('For a detail: circle draws a circle round the area on the plan, with a leader to a tag holding its number (and the drawing number, if the sheet has one), and the view inside a matching circle; widthMm is then its diameter. Default rectangle'),
        buildingId: z.string().optional().describe('For a face elevation: the building, with edge (the outline edge from 0)'),
        edge: z.number().int().min(0).optional(),
        wallId: z.string().optional().describe('For a face elevation: a wall element instead of a building face'),
        label: z.string().max(4).optional().describe('For a section or detail: its mark, default A, B, C or 1, 2, 3 in order'),
        ...resultsFields,
      })).max(3).optional(),
    },
  }, wrap(({ path, panels, hiddenTypes, ...rest }) => {
    let out: unknown = null;
    change(path, (l) => {
      const given: SheetPanel[] = (panels ?? []).map(({ looking, at, ...p }) => {
        if (p.kind === 'elevation' && !l.elements.some((e) => e.id === p.runId && e.type === 'racking_run')) throw new Error(`An elevation needs a racking run's id: ${p.runId ?? 'none given'} isn't one`);
        if (p.kind === 'section' && !(p.from && p.to)) {
          if (!looking || at === undefined) throw new Error('A section needs from and to, or looking and at');
          return { ...p, ...sectionAcross(l, looking, at) };
        }
        if (p.kind === 'detail' && !p.center) throw new Error('A detail needs its center');
        if (p.kind === 'face' && !faceElevation(l, p)) throw new Error('A face elevation needs a building and an edge of it, or a wall, that the layout has');
        if (p.kind === 'results') {
          const { heatHeight, heatAt, ...q } = p;
          return resultsWith(l, { kind: 'results' }, { ...q, ...(heatHeight !== undefined ? { heatHeight } : {}), ...(heatAt !== undefined ? { heatAt } : {}) });
        }
        return p;
      });
      const sheet = newSheet({ ...rest, ...(hiddenTypes?.length ? { hiddenTypes: hiddenTypes as ElementType[] } : {}), ...(given.length ? { panels: given } : {}) });
      l.sheets = [...(l.sheets ?? []), sheet];
      // elevations as before, for callers that read them; views for every view.
      const elevations = given.filter((p) => p.kind === 'elevation').map((p) => {
        const run = l.elements.find((e) => e.id === p.runId) as RackingRun;
        return { runId: run.id, face: p.face ?? 'front', dimensions: figures(runElevation(run, p.face ?? 'front', { loads: false }).dimensions) };
      });
      out = { sheet, elevations, views: sheetViews(l, sheet) };
      return [];
    });
    return text(out);
  }));

  server.registerTool('list_sheets', {
    description: 'Read the layout\'s printable sheets back: each sheet as kept, and for each of its views what add_sheet returns, as it will be drawn: for an elevation, section and face what it dimensions, and for a detail its mark, shape (rectangle or circle), centre, scale and how much of the plan it shows (a circle\'s diameter, or a rectangle\'s width and height). Give id for one sheet.',
    inputSchema: {
      path: pathArg,
      id: z.string().optional().describe('One sheet\'s id; default every sheet'),
    },
  }, wrap(({ path, id }) => {
    const l = files.read(path);
    const sheets = (l.sheets ?? []).filter((s) => !id || s.id === id);
    if (id && !sheets.length) throw new Error(`No sheet ${id}: the layout has ${(l.sheets ?? []).map((s) => s.id).join(', ') || 'none'}`);
    return text({ sheets: sheets.map((sheet) => ({ sheet, views: sheetViews(l, sheet) })) });
  }));

  server.registerTool('update_sheet', {
    description: 'Change a printable sheet, by its id: its own settings as add_sheet takes them (title, paper, orientation, scale, colour, drawing number, drawn by, what it leaves out), and its details, each by its mark as list_sheets gives it (1, 2, 3, or its own label): move one (center), resize it (widthMm, or a scale of its own; scale 0 goes back to the largest standard scale its width fits), change its shape, label or title, or remove it; a detail without a mark is added, as add_sheet adds one. A mapping study\'s results view is changed by its studyId in results (its heat map, time, height, colours, chart or title), added when the sheet hasn\'t one for that study, or removed. Marks are read as the sheet stands before the change, and a detail without a label of its own takes its number from its place, so removing one can renumber those after it. Returns the sheet and its views as list_sheets does.',
    inputSchema: {
      path: pathArg,
      id: z.string().describe('The sheet\'s id, as add_sheet or list_sheets gives it'),
      title: z.string().min(1).optional(),
      paper: z.enum(PAPER_SIZES).optional(),
      orientation: z.enum(['landscape', 'portrait']).optional(),
      scale: z.number().min(0).optional().describe('The sheet\'s scale: 200 for 1:200, or 0 to fit at a standard scale'),
      colour: z.boolean().optional().describe('False for black and white'),
      drawingNumber: z.string().optional().describe('An empty string takes it off'),
      drawnBy: z.string().optional().describe('An empty string takes it off'),
      hiddenTypes: z.array(z.string()).optional().describe('Element types left off the sheet, in place of those now; an empty list shows everything'),
      details: z.array(z.object({
        mark: z.string().optional().describe('The detail to change or remove, by its mark as list_sheets gives it; left out adds a detail'),
        remove: z.boolean().optional().describe('Remove the detail'),
        center: point.optional().describe('The middle of the plan area it shows; a new detail needs one'),
        widthMm: z.number().positive().optional().describe('The width of the plan area, a circle\'s diameter'),
        scale: z.number().min(0).optional().describe('20 for 1:20, or 0 for the largest standard scale its width fits'),
        shape: z.enum(['rectangle', 'circle']).optional(),
        label: z.string().max(4).optional().describe('Its mark; an empty string goes back to its number in order'),
        title: z.string().optional().describe('Its title on the sheet; an empty string goes back to Detail and its mark'),
      })).max(3).optional(),
      results: z.array(z.object({
        ...resultsFields,
        studyId: z.string().describe('The mapping study: its results view on the sheet is changed, or added when there isn\'t one'),
        remove: z.boolean().optional().describe('Remove the study\'s results view'),
        heatHeight: z.number().int().min(0).optional().describe('The heat map at the nth logger from the bottom (1 the lowest), or 0 for every height'),
        heatAt: z.string().optional().describe('For heatMap time: ISO 8601, with an offset or Z, or without one for a time in the study\'s zone; an empty string takes it off'),
        title: z.string().optional().describe('Its title on the sheet; an empty string goes back to Mapping results and the study\'s name'),
      })).max(3).optional(),
    },
  }, wrap(({ path, id, details, results, hiddenTypes, drawingNumber, drawnBy, ...rest }) => {
    let out: unknown = null;
    change(path, (l) => {
      const sheet = (l.sheets ?? []).find((s) => s.id === id);
      if (!sheet) throw new Error(`No sheet ${id}: the layout has ${(l.sheets ?? []).map((s) => s.id).join(', ') || 'none'}`);
      Object.assign(sheet, Object.fromEntries(Object.entries(rest).filter(([, v]) => v !== undefined)));
      const setOrDrop = (key: 'drawingNumber' | 'drawnBy', v: string | undefined) => {
        if (v === undefined) return;
        if (v) sheet[key] = v;
        else delete sheet[key];
      };
      setOrDrop('drawingNumber', drawingNumber);
      setOrDrop('drawnBy', drawnBy);
      if (hiddenTypes) {
        if (hiddenTypes.length) sheet.hiddenTypes = hiddenTypes as ElementType[];
        else delete sheet.hiddenTypes;
      }
      const panels = [...(sheet.panels ?? [])];
      // Marks as the sheet stands before any of this change, so several changes in one call find what they mean.
      const marks = panelMarks(sheet);
      const removed = new Set<number>();
      const added: SheetPanel[] = [];
      for (const { mark, remove, ...d } of details ?? []) {
        const fields: Partial<SheetPanel> = Object.fromEntries(Object.entries(d).filter(([, v]) => v !== undefined));
        if (mark === undefined) {
          if (remove) throw new Error('Removing a detail needs its mark');
          if (!fields.center) throw new Error('A new detail needs its center');
          added.push(detailWith({ kind: 'detail' }, fields));
          continue;
        }
        const i = panels.findIndex((p, k) => p.kind === 'detail' && marks[k] === mark);
        if (i < 0) {
          const has = panels.map((p, k) => (p.kind === 'detail' ? marks[k] : null)).filter((m) => m !== null);
          throw new Error(`Sheet ${id} has no detail ${mark}: its details are ${has.join(', ') || 'none'}`);
        }
        if (remove) removed.add(i);
        else panels[i] = detailWith(panels[i], fields);
      }
      for (const { studyId, remove, ...fields } of results ?? []) {
        const i = panels.findIndex((p, k) => !removed.has(k) && p.kind === 'results' && p.studyId === studyId);
        if (remove) {
          if (i < 0) throw new Error(`Sheet ${id} has no results view of study ${studyId}`);
          removed.add(i);
        } else if (i < 0) added.push(resultsWith(l, { kind: 'results' }, { studyId, ...fields }));
        else panels[i] = resultsWith(l, panels[i], fields);
      }
      const next = [...panels.filter((_, k) => !removed.has(k)), ...added];
      if (next.length > 3) throw new Error(`A sheet has up to three views beside the plan: this would give it ${next.length}`);
      if (next.length) sheet.panels = next;
      else delete sheet.panels;
      out = { sheet, views: sheetViews(l, sheet) };
      return [];
    });
    return text(out);
  }));

  server.registerTool('set_title_block', {
    description: 'Set the company\'s own title block for every printed sheet of the layout: company name, address lines, fields of its own (Checked by, Approved by, Project, Client) and the note at its foot. A logo is added in the editor. Fields left out are kept; pass clear to start again.',
    inputSchema: {
      path: pathArg,
      company: z.string().optional(),
      lines: z.array(z.string()).max(4).optional().describe('Address, phone, web: up to four lines'),
      fields: z.array(z.object({ label: z.string(), value: z.string() })).max(4).optional(),
      note: z.string().optional().describe('In place of "Check dimensions on site"'),
      clear: z.boolean().optional(),
    },
  }, wrap(({ path, clear, ...rest }) => {
    let tb: Layout['titleBlock'] = undefined;
    change(path, (l) => {
      const next = { ...(clear ? {} : l.titleBlock ?? {}), ...Object.fromEntries(Object.entries(rest).filter(([, v]) => v !== undefined)) };
      if (Object.keys(next).length) l.titleBlock = next;
      else delete l.titleBlock;
      tb = l.titleBlock;
      return [];
    });
    const shown = tb as Layout['titleBlock'];
    return text({ titleBlock: shown?.logo ? { ...shown, logo: '(a picture)' } : shown ?? null });
  }));

  server.registerTool('list_components', {
    description: 'List library components with their defaults: racking (selective, drive-in and drive-through, push-back on carts and rollers, pallet flow, carton flow, shuttle, mobile, cantilever, shelving, VNA), doors, levellers, dock shelters and seals, vehicle restraints, pallets, trucks, vehicles, yard, structure and walls, mezzanines, conveyors and sorters (sliding shoe, cross-belt, tilt-tray), pick-to-light and put-to-light modules (family picking), cold room panels and doors, equipment (benches, chargers, tanks, bollards, barriers) and areas. Pass a componentId when adding elements.',
    inputSchema: {
      family: z.enum(COMPONENT_FAMILIES).optional(),
      region: z.string().optional().describe('global, na, eu, uk...'),
    },
  }, wrap(({ family, region }) => {
    const list = library.filter((c) => (!family || c.family === family) && (!region || c.regions.includes(region as never) || c.regions.includes('global')));
    return text(list.map((c) => ({ id: c.id, family: c.family, name: c.name, regions: c.regions, elementType: c.elementType, description: c.description, defaults: c.defaults, aisleWidthMm: c.aisleWidthMm, clearances: c.clearances })));
  }));

  server.registerTool('export_wms', {
    description: 'Work out what FinnWMS would import: zones, aisles, bins with addresses and rules, docks and yard slots. Writes the full export to outPath if given and returns a summary, with anything FinnWMS\'s import would refuse (finnWmsRefuses: FinnWMS refuses the whole upload for any one of them) and what it takes but handles in its own way (finnWmsNotes).',
    inputSchema: {
      path: pathArg,
      outPath: z.string().optional().describe('Where to write the export JSON'),
      binSample: z.number().int().min(0).optional().describe('How many bins to include in the reply, default 20'),
    },
  }, wrap(({ path, outPath, binSample }) => {
    const layout = files.read(path);
    const exp = deriveWms(layout);
    const ready = finnWmsReadiness(layout, exp);
    if (outPath) {
      const file = files.resolve(outPath);
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, `${JSON.stringify(exp, null, 2)}\n`);
    }
    return text({
      written: outPath ? files.resolve(outPath) : undefined,
      zones: exp.zones.map(({ polygon: _p, ...z }) => z),
      aisles: exp.aisles.map(({ id, code, zoneId }) => ({ id, code, zoneId })),
      binCount: exp.bins.length,
      binsByType: exp.bins.reduce<Record<string, number>>((acc, b) => ({ ...acc, [b.binType]: (acc[b.binType] ?? 0) + 1 }), {}),
      bins: exp.bins.slice(0, binSample ?? 20),
      docks: exp.docks,
      yardSlotCount: exp.yardSlots.length,
      warnings: exp.warnings,
      finnWmsRefuses: ready.problems,
      finnWmsNotes: ready.notes,
    });
  }));

  return server;
}
