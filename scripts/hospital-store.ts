/**
 * The hospital store sample: a small made-up hospital stores building. Shelving worked on foot, a pharmacy cold
 * room behind cold room panels with a temperature mapping study, a controlled drugs cage of mesh walls with its
 * own door, quarantine and returns, a dock door for deliveries, packing benches and trolley bays for the wards,
 * and a small yard. Ids are fixed so the file only changes when this script does.
 */
import { type Layout, type Point, addElement, createLayout, findElement, mappingStudyInput } from '../src/model';
import type { ComponentLibrary } from '../src/model/components';

const rect = (x0: number, y0: number, x1: number, y1: number): Point[] => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
const odd = { start: 1, step: 2 }, even = { start: 2, step: 2 };

export function makeHospitalStore(lib: ComponentLibrary): Layout {
  const layout = createLayout({ name: 'Hospital store (sample)', siteName: 'Riverside hospital stores', facilityCode: 'RHS1' });
  layout.id = 'lay_sample_hospital_store';
  layout.site.id = 'site_sample_riverside';
  layout.site.region = 'uk';
  layout.site.boundary = [[-15000, -34000], [52000, -34000], [52000, 32000], [-15000, 32000]];
  layout.meta = { createdWith: 'FinnDraw sample script', notes: 'A made-up hospital stores building for trying FinnDraw out. Sizes are planning figures, not a design.' };
  const add = (input: Parameters<typeof addElement>[1]) => addElement(layout, input, lib);
  const shelving = 'racking.shelving-longspan.global';

  add({ type: 'building', id: 'bld_stores', name: 'Hospital stores', outline: rect(0, 0, 36000, 24000), heightMm: 4500, wallThicknessMm: 250 });

  // Zones
  add({ type: 'zone', id: 'zon_goods_in', name: 'Goods in', code: 'GIN', zoneType: 'receiving', polygon: rect(250, 250, 20000, 6250) });
  add({ type: 'zone', id: 'zon_wards', name: 'Ward dispatch', code: 'WRD', zoneType: 'dispatch', polygon: rect(20000, 250, 35750, 6250) });
  add({ type: 'zone', id: 'zon_stock', name: 'General stock', code: 'GEN', zoneType: 'ambient',
    polygon: [[250, 6250], [29000, 6250], [29000, 23750], [9000, 23750], [9000, 14000], [250, 14000]] });
  add({ type: 'zone', id: 'zon_cold', name: 'Pharmacy cold room 2 to 8°C', code: 'CLD', zoneType: 'chilled', polygon: rect(250, 14000, 9000, 23750),
    binRules: { singleLot: true, singleExpiry: true } });
  add({ type: 'zone', id: 'zon_cd', name: 'Controlled drugs cage', code: 'CD', zoneType: 'restricted', polygon: rect(29000, 6250, 35750, 12000),
    binRules: { singleLot: true, singleExpiry: true } });
  add({ type: 'zone', id: 'zon_quarantine', name: 'Recalled and quarantined stock', code: 'QUA', zoneType: 'quarantine', polygon: rect(29000, 12000, 35750, 17000) });
  add({ type: 'zone', id: 'zon_returns', name: 'Returns from wards', code: 'RET', zoneType: 'returns', polygon: rect(29000, 17000, 35750, 23750) });

  // Doors in the outside walls: one dock for deliveries, a door for people.
  add({ type: 'door', id: 'dor_dock_1', componentId: 'door.dock.eu', buildingId: 'bld_stores', edge: 0, offsetMm: 8000, doorNumber: 'D01',
    direction: 'both', opensOntoZoneId: 'zon_goods_in', shelterComponentId: 'shelter.fixed.eu', restraintComponentId: 'restraint.wheel.eu' });
  add({ type: 'door', id: 'dor_staff', componentId: 'door.personnel.global', name: 'Staff entrance', buildingId: 'bld_stores', edge: 1, offsetMm: 3000 });
  add({ type: 'door', id: 'dor_wards', componentId: 'door.roller-shutter.global', name: 'Door to the hospital corridor', buildingId: 'bld_stores', edge: 1, offsetMm: 20000, widthMm: 3000, heightMm: 3000 });
  // The van that takes ward and community deliveries loads at ground level, its tail lift at this door.
  add({ type: 'door', id: 'dor_ward_van', componentId: 'door.roller-shutter.global', name: 'Ward dispatch van door', buildingId: 'bld_stores', edge: 0, offsetMm: 33000, widthMm: 3000, heightMm: 3000 });

  // The pharmacy cold room: 100 mm panels, a hinged cold room door.
  add({ type: 'wall', id: 'wal_cold_s', name: 'Cold room front', componentId: 'cold-room.panel-100.global', start: [250, 14000], end: [9000, 14000], heightMm: 3000 });
  add({ type: 'wall', id: 'wal_cold_e', name: 'Cold room side', componentId: 'cold-room.panel-100.global', start: [9000, 14000], end: [9000, 23750], heightMm: 3000 });
  add({ type: 'door', id: 'dor_cold', name: 'Cold room door', componentId: 'cold-room.door-hinged.global', wallId: 'wal_cold_s', offsetMm: 6000 });

  // The controlled drugs cage: mesh on three sides, its own door.
  add({ type: 'wall', id: 'wal_cd_s', name: 'CD cage front', componentId: 'structure.wall-mesh.global', start: [29000, 6250], end: [35750, 6250] });
  add({ type: 'wall', id: 'wal_cd_w', name: 'CD cage side', componentId: 'structure.wall-mesh.global', start: [29000, 6250], end: [29000, 12000] });
  add({ type: 'wall', id: 'wal_cd_n', name: 'CD cage back', componentId: 'structure.wall-mesh.global', start: [29000, 12000], end: [35750, 12000] });
  add({ type: 'door', id: 'dor_cd', name: 'CD cage door', componentId: 'door.personnel.global', wallId: 'wal_cd_w', offsetMm: 1500 });

  // Shelving in the cold room: runs along x, aisles between, the first and last facing in.
  const aisle = (id: string, code: string, start: Point, end: Point, zoneId: string) => add({ type: 'aisle', id, code, start, end, widthMm: 1200, zoneId });
  aisle('ais_c1', 'C1', [800, 14900], [8000, 14900], 'zon_cold');
  aisle('ais_c2', 'C2', [800, 17300], [8000, 17300], 'zon_cold');
  aisle('ais_c3', 'C3', [800, 19700], [8000, 19700], 'zon_cold');
  aisle('ais_c4', 'C4', [800, 22100], [8000, 22100], 'zon_cold');
  const shelf = (id: string, name: string, position: Point, rotationDeg: number, bays: number, b2b: boolean, aisleId: string, backAisleId: string | undefined, numbering = odd) => add({
    type: 'racking_run', id, name, componentId: shelving, position, rotationDeg, bays, configuration: b2b ? 'back_to_back' : 'single',
    aisleId, ...(backAisleId && { backAisleId }), bayNumbering: numbering, ...(b2b && { backBayNumbering: even }),
  });
  shelf('rk_cold_1', 'Cold room shelves 1', [800, 15500], 0, 4, true, 'ais_c1', 'ais_c2');
  shelf('rk_cold_2', 'Cold room shelves 2', [800, 17900], 0, 4, true, 'ais_c2', 'ais_c3');
  shelf('rk_cold_3', 'Cold room shelves 3', [800, 20300], 0, 4, true, 'ais_c3', 'ais_c4');
  shelf('rk_cold_4', 'Cold room shelves 4', [800, 22700], 0, 4, false, 'ais_c4', undefined);

  // Shelving in the cage.
  aisle('ais_d1', 'D1', [29800, 7150], [35200, 7150], 'zon_cd');
  aisle('ais_d2', 'D2', [29800, 9550], [35200, 9550], 'zon_cd');
  shelf('rk_cd_1', 'CD shelves 1', [29800, 7750], 0, 3, true, 'ais_d1', 'ais_d2');
  shelf('rk_cd_2', 'CD shelves 2', [29800, 10150], 0, 3, false, 'ais_d2', undefined);

  // General stock: runs along y with aisles between, worked on foot.
  const y0 = 7800, bays = 8;
  let code = 1;
  const aisleAt = (x: number) => {
    const id = `ais_g${code}`;
    aisle(id, `G${code}`, [x, y0], [x, y0 + bays * 1800], 'zon_stock');
    code++;
    return id;
  };
  let prev = aisleAt(10800);
  shelf('rk_gen_01', 'General shelves 1', [10200, y0], 90, bays, false, prev, undefined);
  for (let i = 0; i < 7; i++) {
    const right = 12600 + i * 2400;
    const next = aisleAt(right + 600);
    shelf(`rk_gen_${String(i + 2).padStart(2, '0')}`, `General shelves ${i + 2}`, [right, y0], 90, bays, true, next, prev);
    prev = next;
  }
  shelf('rk_gen_09', 'General shelves 9', [28200, y0 + bays * 1800], -90, bays, false, prev, undefined, even);

  // Ward dispatch: packing benches and bays for ward trolleys.
  [22000, 24500, 27000].forEach((x, i) => add({ type: 'equipment', id: `eqp_pack_${i + 1}`, name: `Packing bench ${i + 1}`, componentId: 'equipment.packing-bench.eu', position: [x, 3000], code: `PK${i + 1}` }));
  add({ type: 'marshalling_lanes', id: 'mar_wards', name: 'Ward trolley bays', code: 'WT', componentId: 'yard.marshalling-lanes.global', position: [29000, 1000], count: 6, laneWidthMm: 1000, laneLengthMm: 2000 });

  // The yard: the approach to the dock, a road, a gate and vans.
  add({ type: 'road', id: 'rd_service', name: 'Service road', componentId: 'yard.road-two-way.global', points: [[-15000, -28000], [48000, -28000], [48000, 30000]] });
  add({ type: 'gate', id: 'gat_service', name: 'Service gate', code: 'G1', componentId: 'yard.gate.global', position: [-15000, -32000], rotationDeg: 90 });
  add({ type: 'parking', id: 'prk_vans', name: 'Van bays', code: 'V', componentId: 'yard.parking-car.global', vehicle: 'van', bayWidthMm: 3000, bayDepthMm: 6500, position: [14000, -18000], count: 4 });

  // The van's swept paths: in from the gate, past the dock and back onto it; and in, past the ward dispatch door and
  // back up to it. Reversing is worked out approximately.
  const van = 'vehicle.van-3.5t-lwb.global';
  add({ type: 'swept_path', id: 'swp_van_dock', name: 'Van to the dock', vehicleComponentId: van, points: [[-12000, -28000], [22000, -28000]], reversePoints: [[16159, -28000], [8000, -27000], [8000, -100]] });
  add({ type: 'swept_path', id: 'swp_van_wards', name: 'Van to ward dispatch', vehicleComponentId: van, points: [[-12000, -28000], [41000, -28000], [44000, -24000]], reversePoints: [[38000, -22000], [33000, -14000], [33000, -100]] });

  // A temperature mapping study of the cold room from the WHO grid. Fixed ids keep the file stable.
  const cold = findElement(layout, 'zon_cold', 'zone')!;
  const study = mappingStudyInput(layout, cold, { spacingMm: 5000, ceilingHeightMm: 3000, name: 'Cold room mapping' });
  study.loggers = study.loggers.map((l) => ({ ...l, id: `lg_cld_${l.label.replace('-', '_').toLowerCase()}` }));
  add({ id: 'map_cold', ...study });
  return layout;
}
