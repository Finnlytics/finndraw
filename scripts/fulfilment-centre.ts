/**
 * The fulfilment centre sample: a small made-up parcel fulfilment centre. Pallet racking for reserve stock, a pick
 * module of carton flow and shelving with pick-to-light, a put wall with put-to-light beside the packing benches, a
 * conveyor from packing to a sliding shoe sorter, and the sorter's spurs reaching towards the dispatch doors, each
 * spur a staging bin for FinnWMS. Ids are fixed so the file only changes when this script does.
 */
import { type Layout, type Point, addElement, createLayout } from '../src/model';
import type { ComponentLibrary } from '../src/model/components';

const rect = (x0: number, y0: number, x1: number, y1: number): Point[] => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
const odd = { start: 1, step: 2 }, even = { start: 2, step: 2 };

export function makeFulfilmentCentre(lib: ComponentLibrary): Layout {
  const layout = createLayout({ name: 'Fulfilment centre (sample)', siteName: 'Westbrook fulfilment centre', facilityCode: 'WFC1' });
  layout.id = 'lay_sample_fulfilment';
  layout.site.id = 'site_sample_westbrook';
  layout.site.region = 'uk';
  layout.site.boundary = [[-25000, -50000], [72000, -50000], [72000, 42000], [-25000, 42000]];
  layout.meta = { createdWith: 'FinnDraw sample script', notes: 'A made-up parcel fulfilment centre for trying FinnDraw out. Sizes are planning figures, not a design.' };
  const add = (input: Parameters<typeof addElement>[1]) => addElement(layout, input, lib);

  add({ type: 'building', id: 'bld_fc', name: 'Fulfilment centre', outline: rect(0, 0, 64000, 36000), heightMm: 10000, wallThicknessMm: 250 });

  // Zones: goods in and dispatch along the dock wall, reserve racking at the west end, the pick module and packing
  // to the east.
  add({ type: 'zone', id: 'zon_goods_in', name: 'Goods in', code: 'GIN', zoneType: 'receiving', polygon: rect(250, 250, 18000, 10000) });
  add({ type: 'zone', id: 'zon_reserve', name: 'Reserve', code: 'RES', zoneType: 'bulk', polygon: rect(250, 10000, 18000, 35750) });
  add({ type: 'zone', id: 'zon_dispatch', name: 'Sortation and dispatch', code: 'DSP', zoneType: 'dispatch', polygon: rect(18000, 250, 63750, 12000) });
  add({ type: 'zone', id: 'zon_packing', name: 'Packing', code: 'PAK', zoneType: 'packing', polygon: rect(18000, 12000, 63750, 18000) });
  add({ type: 'zone', id: 'zon_pick', name: 'Pick module', code: 'PCK', zoneType: 'pick', polygon: rect(18000, 18000, 63750, 35750), temperatureZone: 'ambient' });

  // Dock doors on the south wall: three in for goods in, nine out for dispatch, one for each pair of sorter spurs.
  const docks = [4000, 8500, 13000, 21500, 26500, 31500, 36500, 41500, 46500, 51500, 56500, 61000];
  docks.forEach((offset, i) => add({
    type: 'door', id: `dor_dock_${i + 1}`, componentId: 'door.dock.eu', buildingId: 'bld_fc', edge: 0, offsetMm: offset,
    doorNumber: `D${String(i + 1).padStart(2, '0')}`,
    direction: i < 3 ? 'inbound' : 'outbound', opensOntoZoneId: i < 3 ? 'zon_goods_in' : 'zon_dispatch',
    shelterComponentId: 'shelter.fixed.eu', restraintComponentId: 'restraint.wheel.eu',
  }));
  add({ type: 'door', id: 'dor_staff', componentId: 'door.personnel.global', name: 'Staff entrance', buildingId: 'bld_fc', edge: 1, offsetMm: 30000 });
  add({ type: 'door', id: 'dor_shutter_w', componentId: 'door.roller-shutter.global', name: 'West roller shutter', buildingId: 'bld_fc', edge: 3, offsetMm: 30000 });

  // Reserve: selective pallet racking worked by reach trucks, aisles east to west. Odd bays on the north side of an
  // aisle (front faces), even on the south side (back faces).
  const reach = 'truck.reach-1.6t', pallet = 'racking.selective-pallet.eu';
  const reserveAisle = (id: string, code: string, y: number) => add({ type: 'aisle', id, code, start: [1500, y], end: [16500, y], widthMm: 3200, truckComponentId: reach });
  reserveAisle('ais_r01', 'R01', 13100);
  reserveAisle('ais_r02', 'R02', 18800);
  reserveAisle('ais_r03', 'R03', 24500);
  reserveAisle('ais_r04', 'R04', 30200);
  [['rk_res_1', 14700, 'ais_r01', 'ais_r02'], ['rk_res_2', 20400, 'ais_r02', 'ais_r03'], ['rk_res_3', 26100, 'ais_r03', 'ais_r04']].forEach(([id, y, front, back], i) => add({
    type: 'racking_run', id: id as string, name: `Reserve run ${i + 1}`, componentId: pallet, position: [2000, y as number], rotationDeg: 0, bays: 5,
    configuration: 'back_to_back', aisleId: front as string, backAisleId: back as string, bayNumbering: odd, backBayNumbering: even,
  }));

  // The pick module: carton flow for the fast lines, lit on every level and replenished from behind, then shelving
  // for the slower lines, lit on the three levels between knee and shoulder.
  const pickAisle = (id: string, code: string, x0: number, x1: number, y: number) => add({ type: 'aisle', id, code, start: [x0, y], end: [x1, y], widthMm: 1200 });
  pickAisle('ais_f1', 'F1', 21500, 41700, 19400);
  pickAisle('ais_f2', 'F2', 21500, 41700, 26000);
  [['rk_flow_1', 20000, 'ais_f1'], ['rk_flow_2', 26600, 'ais_f2']].forEach(([id, y, aisleId], i) => add({
    type: 'racking_run', id: id as string, name: `Carton flow ${i + 1}`, componentId: 'racking.carton-flow.global', position: [22000, y as number], rotationDeg: 0,
    bays: 8, configuration: 'single', aisleId: aisleId as string, bayNumbering: { start: 1, step: 1 }, pickToLightComponentId: 'picking.pick-to-light.global',
  }));
  pickAisle('ais_s1', 'S1', 43500, 62500, 19400);
  pickAisle('ais_s2', 'S2', 43500, 62500, 21800);
  pickAisle('ais_s3', 'S3', 43500, 62500, 24200);
  pickAisle('ais_s4', 'S4', 43500, 62500, 26600);
  [['rk_shelf_1', 20000, 'ais_s1', 'ais_s2'], ['rk_shelf_2', 22400, 'ais_s2', 'ais_s3'], ['rk_shelf_3', 24800, 'ais_s3', 'ais_s4']].forEach(([id, y, front, back], i) => {
    const run = add({
      type: 'racking_run', id: id as string, name: `Pick shelving ${i + 1}`, componentId: 'racking.shelving-longspan.global', position: [44000, y as number], rotationDeg: 0,
      bays: 10, configuration: 'back_to_back', aisleId: front as string, backAisleId: back as string, bayNumbering: odd, backBayNumbering: even,
      pickToLightComponentId: 'picking.pick-to-light.global',
    });
    if (run.type === 'racking_run' && run.pickToLight) run.pickToLight.levels = [2, 3, 4];
  });

  // Packing: a put wall where items picked in batches are put to their order's cubby under put-to-light, packing
  // benches, and the conveyor that takes packed parcels west and down to the sorter.
  add({ type: 'aisle', id: 'ais_put', code: 'PW', start: [43500, 15900], end: [62500, 15900], widthMm: 1200 });
  add({
    type: 'racking_run', id: 'rk_put_wall', name: 'Put wall', componentId: 'racking.shelving-longspan.global', position: [44000, 16500], rotationDeg: 0,
    bays: 10, configuration: 'single', positionsPerLevel: 4, aisleId: 'ais_put', bayNumbering: { start: 1, step: 1 }, pickToLightComponentId: 'picking.put-to-light.global',
  });
  [22000, 25000, 28000, 31000, 34000, 37000].forEach((x, i) => add({ type: 'equipment', id: `eqp_pack_${i + 1}`, name: `Packing bench ${i + 1}`, componentId: 'equipment.packing-bench.eu',
    position: [x, 15500], code: `PK${i + 1}` }));
  add({ type: 'conveyor', id: 'cnv_induct', name: 'Packed parcels to the sorter', conveyorType: 'belt', points: [[40000, 14000], [19500, 14000], [19500, 9932]], widthMm: 600, heightMm: 800 });

  // The sorter: a sliding shoe sorter along the dispatch floor, its 18 spurs reaching towards the doors.
  add({
    type: 'conveyor', id: 'cnv_sorter', name: 'Parcel sorter', componentId: 'conveyor.sorter-sliding-shoe.global', points: [[19500, 9500], [62500, 9500]],
    sorter: { sorterType: 'sliding_shoe', destinations: 18, destinationSide: 'right', destinationSpacingMm: 2300, chuteLengthMm: 3000, chuteWidthMm: 760, firstDestinationMm: 2500, ratePerHour: 12000, code: 'SRT' },
  });

  // The yard: a road along the dock wall's apron, a gate, a trailer park and staff parking.
  add({ type: 'road', id: 'rd_main', name: 'Yard road', componentId: 'yard.road-two-way.global', points: [[-25000, -16000], [68000, -16000], [68000, 40000]] });
  add({ type: 'gate', id: 'gat_main', name: 'Main gate', componentId: 'yard.gate.global', code: 'G1', position: [-20000, -19650], rotationDeg: 90 });
  add({ type: 'trailer_bays', id: 'trb_south', name: 'Trailer park', code: 'TP', componentId: 'yard.trailer-bays.eu', position: [2000, -46000], count: 10 });
  add({ type: 'parking', id: 'prk_staff', name: 'Staff car park', code: 'C', componentId: 'yard.parking-car.global', position: [44000, -32000], count: 12 });
  return layout;
}
