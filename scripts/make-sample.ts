/**
 * Builds the samples: samples/cold-chain-warehouse.finndraw.json, below, samples/sawley-rdc.finndraw.json from
 * scripts/sawley-rdc.ts, samples/cross-dock.finndraw.json from scripts/cross-dock.ts (the site generator's cross dock)
 * samples/hospital-store.finndraw.json from scripts/hospital-store.ts and samples/fulfilment-centre.finndraw.json from
 * scripts/fulfilment-centre.ts.
 *
 * The cold chain warehouse is a small one with dock doors,
 * chilled and ambient zones, a quarantine cage, an unknown goods area, selective racking, a pick
 * area and a yard. Ids are fixed so the file only changes when this script does.
 *
 * Run with: npm run sample
 */
import { writeFileSync } from 'node:fs';
import { writeDxfSamples } from './make-dxf';
import { loadLibrary } from '../mcp/src/library';
import { makeSawley } from './sawley-rdc';
import { makeCrossDock } from './cross-dock';
import { makeHospitalStore } from './hospital-store';
import { makeFulfilmentCentre } from './fulfilment-centre';
import { addAutoDimensions, addElement, checkLayout, createLayout, findElement, mappingStudyInput, SHEET_PRESETS } from '../src/model';
import type { Point } from '../src/model';

const lib = loadLibrary('components'); // run from the repo root
const layout = createLayout({ name: 'Cold chain warehouse (sample)', siteName: 'Northfield cold store', facilityCode: 'NFD1' });
layout.id = 'lay_sample_coldchain';
layout.site.id = 'site_sample_northfield';
layout.site.region = 'uk';
layout.site.boundary = [[-25000, -45000], [82000, -45000], [82000, 55000], [-25000, 55000]];
layout.meta = { createdWith: 'FinnDraw sample script', notes: 'A made-up site for trying FinnDraw out. Sizes are planning figures, not a design.' };

const rect = (x0: number, y0: number, x1: number, y1: number): Point[] => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
const add = (input: Parameters<typeof addElement>[1]) => addElement(layout, input, lib);

add({ type: 'building', id: 'bld_main', name: 'Main building', outline: rect(0, 0, 72000, 48000), heightMm: 12000, wallThicknessMm: 250,
  sprinklers: { deflectorHeightMm: 11500 } });

// Zones
add({ type: 'zone', id: 'zon_receiving', name: 'Goods in', code: 'GIN', zoneType: 'receiving', polygon: rect(250, 250, 36000, 12000) });
add({ type: 'zone', id: 'zon_dispatch', name: 'Dispatch', code: 'DSP', zoneType: 'dispatch', polygon: rect(36000, 250, 71750, 12000) });
add({ type: 'zone', id: 'zon_quarantine', name: 'Quarantine cage', code: 'QUA', zoneType: 'quarantine', polygon: rect(250, 12000, 8000, 24000),
  binRules: { singleOwner: true, singleLot: true } });
add({ type: 'zone', id: 'zon_unknown', name: 'Unknown goods', code: 'UNK', zoneType: 'unknown_goods', polygon: rect(250, 24000, 8000, 32000) });
add({ type: 'zone', id: 'zon_chilled', name: 'Chilled store 2 to 8°C', code: 'CHL', zoneType: 'chilled', polygon: rect(8000, 12000, 36000, 47750),
  binRules: { singleLot: true, singleExpiry: true } });
add({ type: 'zone', id: 'zon_ambient', name: 'Ambient store', code: 'AMB', zoneType: 'ambient', polygon: rect(36000, 12000, 71750, 40000) });
add({ type: 'zone', id: 'zon_pick', name: 'Ambient pick', code: 'PCK', zoneType: 'pick', polygon: rect(36000, 40000, 71750, 47750),
  temperatureZone: 'ambient' });

// Insulated walls round the chilled store, with an opening from goods in, and a mesh cage for quarantine.
add({ type: 'wall', id: 'wal_chill_e', name: 'Chilled store east wall', start: [36000, 12000], end: [36000, 47750], thicknessMm: 150, heightMm: 8000, wallType: 'insulated' });
add({ type: 'wall', id: 'wal_chill_s', name: 'Chilled store south wall', componentId: 'cold-room.panel-150.global', start: [8000, 12000], end: [36000, 12000], thicknessMm: 150, heightMm: 8000, wallType: 'insulated' });
// Into the chilled store from goods in: a high speed door with a strip curtain beside it, and a door for people.
add({ type: 'door', id: 'dor_chill_hs', name: 'Chilled store high speed door', componentId: 'cold-room.door-high-speed.global', wallId: 'wal_chill_s', offsetMm: 14000 });
add({ type: 'door', id: 'dor_chill_staff', name: 'Chilled store door', componentId: 'cold-room.door-hinged.global', wallId: 'wal_chill_s', offsetMm: 3000 });
add({ type: 'wall', id: 'wal_chill_w', name: 'Chilled store west wall', start: [8000, 12000], end: [8000, 47750], thicknessMm: 150, heightMm: 8000, wallType: 'insulated' });
add({ type: 'wall', id: 'wal_cage', name: 'Quarantine cage', start: [250, 24000], end: [6500, 24000], thicknessMm: 50, heightMm: 2400, wallType: 'mesh' });
add({ type: 'column_grid', id: 'cgr_main', name: 'Columns', componentId: 'structure.column-grid.global', origin: [24000, 12000], countX: 2, countY: 1, spacingXMm: 24000, heightMm: 12000 });

// Dock doors on the south wall: four in for goods in, four out for dispatch.
const docks = [6000, 10500, 15000, 19500, 42000, 46500, 51000, 55500];
docks.forEach((offset, i) => add({
  type: 'door', id: `dor_dock_${i + 1}`, componentId: 'door.dock.eu', buildingId: 'bld_main', edge: 0, offsetMm: offset,
  doorNumber: `D${String(i + 1).padStart(2, '0')}`,
  direction: i < 4 ? 'inbound' : 'outbound', opensOntoZoneId: i < 4 ? 'zon_receiving' : 'zon_dispatch',
  shelterComponentId: 'shelter.fixed.eu', restraintComponentId: 'restraint.wheel.eu',
}));
add({ type: 'door', id: 'dor_shutter_e', componentId: 'door.roller-shutter.global', name: 'East roller shutter', buildingId: 'bld_main', edge: 1, offsetMm: 6000 });
add({ type: 'door', id: 'dor_staff_w', componentId: 'door.personnel.global', name: 'Staff entrance', buildingId: 'bld_main', edge: 3, offsetMm: 42000 });

// A packing area under an office mezzanine at the east end of dispatch, and a charging area for the trucks.
add({ type: 'mezzanine', id: 'mez_office', name: 'Office mezzanine', componentId: 'mezzanine.storage.eu', position: [58000, 3500], widthMm: 13000, depthMm: 6000,
  deckHeightMm: 2600, loadKgPerM2: 350, stairs: [{ side: 'back', offsetMm: 11000, widthMm: 1000 }] });
[59500, 62000, 64500].forEach((x, i) => add({ type: 'equipment', id: `eqp_pack_${i + 1}`, name: `Packing bench ${i + 1}`, componentId: 'equipment.packing-bench.eu',
  position: [x, 6000], code: `PK${i + 1}` }));
add({ type: 'area', id: 'are_charging', name: 'Truck charging', componentId: 'area.mhe-charging.eu', polygon: rect(500, 33000, 7500, 40000), chargers: 6 });
add({ type: 'marshalling_lanes', id: 'mar_dispatch', name: 'Dispatch lanes', code: 'ML', componentId: 'yard.marshalling-lanes.global',
  position: [40500, 3500], count: 10, laneWidthMm: 1400, laneLengthMm: 7500 });

function setBackAisle(runId: string, aisleId: string) {
  const run = layout.elements.find((e) => e.id === runId);
  if (run?.type === 'racking_run') run.backAisleId = aisleId;
}

// Racking. Runs face south at their front; aisles run east to west between them.
// Odd bays on the north side of an aisle (front faces), even on the south side (back faces).
function rackBlock(prefix: string, x0: number, bays: number, componentId: string, aisleCodes: string[], y0: number, rows: ('b2b' | 'single')[], aisleWidth: number, depth: number, flue: number) {
  let y = y0;
  let prevRun: string | undefined;
  rows.forEach((kind, i) => {
    const code = aisleCodes[i];
    const aisleId = `ais_${prefix}_${code}`;
    add({ type: 'aisle', id: aisleId, code, start: [x0 - 500, y + aisleWidth / 2], end: [x0 + bays * 2800 + 500, y + aisleWidth / 2], widthMm: aisleWidth, truckComponentId: 'truck.reach-1.6t' });
    if (prevRun) setBackAisle(prevRun, aisleId);
    y += aisleWidth;
    const runId = `rk_${prefix}_${i + 1}`;
    add({
      type: 'racking_run', id: runId, name: `${prefix.toUpperCase()} run ${i + 1}`, componentId, position: [x0, y], rotationDeg: 0, bays,
      configuration: kind === 'b2b' ? 'back_to_back' : 'single', aisleId,
      bayNumbering: { start: 1, step: 2 }, backBayNumbering: { start: 2, step: 2 },
    });
    prevRun = kind === 'b2b' ? runId : undefined;
    y += kind === 'b2b' ? depth * 2 + flue : depth;
  });
  // The last back-to-back run's back row faces one more aisle.
  if (prevRun) {
    const code = aisleCodes[rows.length];
    const aisleId = `ais_${prefix}_${code}`;
    add({ type: 'aisle', id: aisleId, code, start: [x0 - 500, y + aisleWidth / 2], end: [x0 + bays * 2800 + 500, y + aisleWidth / 2], widthMm: aisleWidth, truckComponentId: 'truck.reach-1.6t' });
    setBackAisle(prevRun, aisleId);
  }
}

rackBlock('chl', 9500, 9, 'racking.selective-pallet.eu', ['01', '02', '03', '04', '05', '06'], 13000, ['b2b', 'b2b', 'b2b', 'b2b', 'b2b', 'single'], 3200, 1100, 300);
rackBlock('amb', 37500, 12, 'racking.selective-pallet.eu', ['11', '12', '13', '14', '15'], 13000, ['b2b', 'b2b', 'b2b', 'b2b'], 3200, 1100, 300);

// Shelving in the pick area.
for (let i = 0; i < 2; i++) {
  const y = 41500 + i * 3000;
  const aisleId = `ais_pick_${i + 1}`;
  add({ type: 'aisle', id: aisleId, code: `P${i + 1}`, start: [37000, y - 600], end: [70000, y - 600], widthMm: 1200 });
  add({ type: 'racking_run', id: `rk_pick_${i + 1}`, name: `Pick shelving ${i + 1}`, componentId: 'racking.shelving-longspan.global',
    position: [37500, y], rotationDeg: 0, bays: 17, configuration: 'single', aisleId, zoneId: 'zon_pick' });
}

// Yard
add({ type: 'road', id: 'rd_main', name: 'Yard road', componentId: 'yard.road-two-way.global', points: [[-25000, -16000], [78000, -16000], [78000, 50000]] });
add({ type: 'gate', id: 'gat_main', name: 'Main gate', componentId: 'yard.gate.global', code: 'G1', position: [-20000, -19650], rotationDeg: 90 });
add({ type: 'trailer_bays', id: 'trb_south', name: 'Trailer park', code: 'TP', componentId: 'yard.trailer-bays.eu', position: [2000, -46000], count: 8 });
add({ type: 'parking', id: 'prk_staff', name: 'Staff car park', code: 'C', componentId: 'yard.parking-car.global', position: [44000, -32000], count: 12 });
add({ type: 'kerb', id: 'krb_island', name: 'Gate island', componentId: 'yard.kerb.global', closed: true, points: [[-23000, -26000], [-21000, -26000], [-21000, -20500], [-23000, -20500]] });
add({ type: 'swept_path', id: 'swp_gate_east', name: 'Gate to the east yard', vehicleComponentId: 'vehicle.artic-16.5m.eu', points: [[-30000, -16000], [78000, -16000], [78000, 45000]] });
add({ type: 'parking', id: 'prk_visitors', name: 'HGV waiting', code: 'H', componentId: 'yard.parking-hgv.global', position: [-18000, 0], rotationDeg: -90, count: 3 });

// A temperature mapping study of the chilled store, from the WHO grid. Fixed ids keep the file stable.
const chilled = findElement(layout, 'zon_chilled', 'zone')!;
const study = mappingStudyInput(layout, chilled, { spacingMm: 10000, ceilingHeightMm: 8000, name: 'Chilled store mapping' });
study.loggers = study.loggers.map((l) => ({ ...l, id: `lg_chl_${l.label.replace('-', '_').toLowerCase()}` }));
add({ id: 'map_chilled', ...study });

// Drawings: dimensions for the building and the first chilled run, two sheets and the first revision. Fixed ids
// keep the file stable.
for (const id of ['bld_main', 'rk_chl_1', 'ais_chl_01']) {
  addAutoDimensions(layout, id).forEach((d, i) => { d.id = `dim_${id.replace(/^[a-z]+_/, '')}_${i + 1}`; });
}
layout.sheets = [
  { id: 'sht_ga', title: 'General arrangement', paper: 'A3', orientation: 'landscape', scale: 0, colour: true, drawingNumber: 'NCS-GA-001', drawnBy: 'FinnDraw sample' },
  {
    id: 'sht_racking', title: 'Chilled store racking', paper: 'A3', orientation: 'landscape', scale: 200, colour: false, drawingNumber: 'NCS-RK-001',
    drawnBy: 'FinnDraw sample', hiddenTypes: SHEET_PRESETS.find((p) => p.id === 'racking')!.hiddenTypes, center: [22000, 26000],
  },
];
layout.revisions = [{ number: 'A', date: '2026-12-05', by: 'Sample', description: 'First issue' }];

function write(l: typeof layout, file: string) {
  const { issues, checked } = checkLayout(l, lib);
  console.log(`${file}:`);
  for (const c of checked) console.log(`  checked: ${c.title}: ${c.flagged} of ${c.checked} flagged`);
  for (const i of issues) console.log(`  ${i.level}: ${i.message}`);
  // A sample passes its own checks: no errors and no warnings.
  if (issues.length) process.exit(1);
  writeFileSync(file, `${JSON.stringify({ $schema: '../schema/layout.v1.schema.json', ...l }, null, 2)}\n`);
  console.log(`  wrote ${l.elements.length} elements`);
}

write(layout, 'samples/cold-chain-warehouse.finndraw.json');
write(makeSawley(lib), 'samples/sawley-rdc.finndraw.json');
write(makeCrossDock(lib), 'samples/cross-dock.finndraw.json');
write(makeHospitalStore(lib), 'samples/hospital-store.finndraw.json');
write(makeFulfilmentCentre(lib), 'samples/fulfilment-centre.finndraw.json');
writeDxfSamples();
