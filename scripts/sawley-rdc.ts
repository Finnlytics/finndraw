/**
 * The Sawley RDC sample: a large grocery regional distribution centre, laid out from aerial
 * imagery of a real one near Sawley, Derbyshire (52.8643, -1.3187). Nothing here was measured:
 * sizes come from counting dock doors (taken at 3.7 to 3.8 m centres, usual for UK docks) and
 * comparing with 13.6 m trailers in the images. The inside isn't visible, so the zones, racking and
 * door use are a plausible layout, not the real one.
 *
 * The plan is drawn square to the buildings: x runs along the main dock faces (about 20° south of
 * east on the ground) and y into the buildings, so true north is 20° anticlockwise from +y. The
 * ambient building's south west corner is 0,0. Ids are fixed so the file only changes when this
 * script does.
 */
import { addElement, createLayout, type Layout, type Point } from '../src/model';
import type { ComponentLibrary } from '../src/model/components';

const m = (v: number) => Math.round(v * 1000);
const rect = (x0: number, y0: number, x1: number, y1: number): Point[] => [[m(x0), m(y0)], [m(x1), m(y0)], [m(x1), m(y1)], [m(x0), m(y1)]];
const pad = (n: number) => String(n).padStart(2, '0');

export function makeSawley(lib: ComponentLibrary): Layout {
  const layout = createLayout({ name: 'Sawley RDC (based on a real grocery distribution centre)', siteName: 'Sawley regional distribution centre', facilityCode: 'SAW1' });
  layout.id = 'lay_sample_sawley_rdc';
  layout.site.id = 'site_sample_sawley';
  layout.site.region = 'uk';
  layout.site.origin = { latitude: 52.8642625, longitude: -1.318693 };
  layout.site.northDeg = 20;
  layout.site.boundary = [[m(-95), m(-100)], [m(335), m(-100)], [m(335), m(185)], [m(-95), m(185)]];
  layout.meta = {
    createdWith: 'FinnDraw sample script',
    notes: 'Based on a real grocery regional distribution centre near Sawley, Derbyshire. Dimensions are estimated from aerial imagery, '
      + 'from dock door centres of about 3.7 to 3.8 m and 13.6 m trailers; nothing was measured, and the origin is only roughly placed. '
      + 'The racking, zones and door use inside aren\'t visible: they are a plausible layout, not the real one.',
  };
  const add = (input: Parameters<typeof addElement>[1]) => addElement(layout, input, lib);

  // --- Buildings -------------------------------------------------------------------------------
  add({ type: 'building', id: 'bld_ambient', name: 'Ambient warehouse', outline: rect(0, 0, 140, 133.5), heightMm: m(14), wallThicknessMm: 300,
    sprinklers: { deflectorHeightMm: m(13.5) } });
  add({ type: 'building', id: 'bld_chilled', name: 'Temperature controlled warehouse', outline: rect(140, 0, 262, 101), heightMm: m(12), wallThicknessMm: 300,
    sprinklers: { deflectorHeightMm: m(11.5) } });
  add({ type: 'building', id: 'bld_office', name: 'Office block', outline: rect(-41, -16, 50, -2), heightMm: m(9), wallThicknessMm: 300 });
  add({ type: 'building', id: 'bld_plant', name: 'Plant room and sprinkler pump house', outline: rect(140, 101, 155, 137), heightMm: m(10), wallThicknessMm: 250 });
  add({ type: 'building', id: 'bld_gatehouse', name: 'Gatehouse and transport office', outline: rect(216, -62, 240, -44), heightMm: m(6), wallThicknessMm: 250 });

  // --- Dock doors ----------------------------------------------------------------------------------
  // Doors 1 to 32 on the ambient west face (inbound), numbered north to south.
  for (let k = 1; k <= 32; k++) {
    add({ type: 'door', id: `dor_${pad(k)}`, componentId: 'door.dock.eu', buildingId: 'bld_ambient', edge: 3, offsetMm: m(5.5 + (k - 1) * 3.8),
      doorNumber: String(k), direction: 'inbound', opensOntoZoneId: 'zon_goods_in' });
  }
  // Doors 33 to 55 on the ambient south face, east of the office block (ambient dispatch).
  for (let k = 33; k <= 55; k++) {
    add({ type: 'door', id: `dor_${pad(k)}`, componentId: 'door.dock.eu', buildingId: 'bld_ambient', edge: 0, offsetMm: m(56.5 + (k - 33) * 3.7),
      doorNumber: String(k), direction: 'outbound', opensOntoZoneId: 'zon_amb_dispatch' });
  }
  // Doors 56 to 80 on the temperature controlled building's south face, in and out.
  for (let k = 56; k <= 80; k++) {
    add({ type: 'door', id: `dor_${pad(k)}`, componentId: 'door.dock.eu', buildingId: 'bld_chilled', edge: 0, offsetMm: m(5 + (k - 56) * 3.8),
      doorNumber: String(k), direction: 'both', opensOntoZoneId: 'zon_tc_dock' });
  }
  add({ type: 'door', id: 'dor_office', componentId: 'door.personnel.global', name: 'Office entrance', buildingId: 'bld_office', edge: 0, offsetMm: m(45) });
  add({ type: 'door', id: 'dor_service', componentId: 'door.roller-shutter.global', name: 'Service yard door', buildingId: 'bld_chilled', edge: 2, offsetMm: m(40) });

  // --- Zones ------------------------------------------------------------------------------------
  add({ type: 'zone', id: 'zon_goods_in', name: 'Goods in', code: 'GIN', zoneType: 'receiving', polygon: rect(0.3, 25, 25, 133.2) });
  add({ type: 'zone', id: 'zon_amb_dispatch', name: 'Ambient dispatch', code: 'ADS', zoneType: 'dispatch', polygon: rect(25, 0.3, 139.7, 22) });
  add({ type: 'zone', id: 'zon_ambient', name: 'Ambient store', code: 'AMB', zoneType: 'ambient', polygon: rect(25, 22, 139.7, 133.2) });
  add({ type: 'zone', id: 'zon_returns', name: 'Returns and empties', code: 'RET', zoneType: 'returns', polygon: rect(0.3, 12, 25, 25) });
  add({ type: 'zone', id: 'zon_tc_dock', name: 'Chilled dock and marshalling', code: 'CDK', zoneType: 'cross_dock', polygon: rect(140.3, 0.3, 261.7, 22),
    temperatureZone: 'refrigerated' });
  add({ type: 'zone', id: 'zon_chilled', name: 'Chilled store 2 to 5°C', code: 'CHL', zoneType: 'chilled', polygon: rect(140.3, 22, 210, 100.7),
    temperatureRangeC: { minC: 2, maxC: 5 }, binRules: { singleLot: true, singleExpiry: true } });
  add({ type: 'zone', id: 'zon_frozen', name: 'Frozen store', code: 'FRZ', zoneType: 'frozen', polygon: rect(210, 22, 261.7, 100.7),
    binRules: { singleLot: true, singleExpiry: true } });

  add({ type: 'area', id: 'are_charging', name: 'Truck charging', componentId: 'area.mhe-charging.eu', polygon: rect(0.3, 0.3, 25, 12), chargers: 24 });
  add({ type: 'area', id: 'are_plant', name: 'Sprinkler tanks and plant', componentId: 'area.plant.global', polygon: rect(160, 130, 205, 165) });

  // Cold room panels between chilled and frozen, and round the frozen store's dock side.
  add({ type: 'wall', id: 'wal_frozen_w', name: 'Frozen store west wall', componentId: 'cold-room.panel-200.global', start: [m(210), m(22)], end: [m(210), m(100.7)], heightMm: m(11.5) });
  add({ type: 'wall', id: 'wal_frozen_s', name: 'Frozen store south wall', componentId: 'cold-room.panel-200.global', start: [m(210), m(22)], end: [m(261.7), m(22)], heightMm: m(11.5) });
  add({ type: 'door', id: 'dor_frozen_hs', name: 'Frozen store high speed door', componentId: 'cold-room.door-high-speed.global', wallId: 'wal_frozen_s', offsetMm: m(15) });
  add({ type: 'door', id: 'dor_frozen_hs2', name: 'Frozen store high speed door 2', componentId: 'cold-room.door-high-speed.global', wallId: 'wal_frozen_s', offsetMm: m(38) });
  add({ type: 'door', id: 'dor_frozen_staff', name: 'Frozen store door', componentId: 'cold-room.door-hinged.global', wallId: 'wal_frozen_s', offsetMm: m(26) });
  add({ type: 'door', id: 'dor_frozen_link', name: 'Chilled to frozen high speed door', componentId: 'cold-room.door-high-speed.global', wallId: 'wal_frozen_w', offsetMm: m(40) });

  // Marshalling lanes behind the dispatch doors, a trailer's length deep.
  add({ type: 'marshalling_lanes', id: 'mar_ambient', name: 'Ambient marshalling', code: 'AM', componentId: 'yard.marshalling-lanes.global',
    position: [m(55), m(4)], count: 58, laneWidthMm: 1400, laneLengthMm: 13600 });
  add({ type: 'marshalling_lanes', id: 'mar_chilled', name: 'Chilled marshalling', code: 'CM', componentId: 'yard.marshalling-lanes.global',
    position: [m(143), m(4)], count: 66, laneWidthMm: 1400, laneLengthMm: 13600 });

  // --- Racking ------------------------------------------------------------------------------------
  // Blocks of back-to-back selective racking for reach trucks, aisles running along x. The run north
  // of an aisle faces it (odd bays); the run south of it backs onto it (even bays).
  const levels = (n: number) => Array.from({ length: n }, (_, i) => ({ heightMm: i * 1800 }));
  function block(prefix: string, x0: number, bays: number, y0: number, runs: number, nLevels: number, uprightMm: number) {
    const aisle = 3200, depth = 1100, flue = 300, bay = 2800;
    let y = m(y0);
    let prev: string | undefined;
    for (let i = 0; i <= runs; i++) {
      const code = `${prefix.toUpperCase()}${pad(i + 1)}`;
      const aisleId = `ais_${prefix}_${pad(i + 1)}`;
      add({ type: 'aisle', id: aisleId, code, start: [m(x0) - 600, y + aisle / 2], end: [m(x0) + bays * bay + 600, y + aisle / 2], widthMm: aisle,
        truckComponentId: 'truck.reach-1.6t' });
      if (prev) {
        const run = layout.elements.find((e) => e.id === prev);
        if (run?.type === 'racking_run') run.backAisleId = aisleId;
      }
      if (i === runs) break;
      y += aisle;
      const runId = `rk_${prefix}_${pad(i + 1)}`;
      add({
        type: 'racking_run', id: runId, name: `${prefix.toUpperCase()} run ${i + 1}`, componentId: 'racking.selective-pallet.eu', position: [m(x0), y],
        rotationDeg: 0, bays, bayWidthMm: bay, configuration: 'back_to_back', flueGapMm: flue, levels: levels(nLevels), uprightHeightMm: uprightMm, aisleId,
        bayNumbering: { start: 1, step: 2 }, backBayNumbering: { start: 2, step: 2 },
      });
      prev = runId;
      y += depth * 2 + flue;
    }
  }
  // Ambient: two blocks with a cross aisle between, six levels to 9 m.
  block('a', 28, 19, 24, 18, 6, 10000);
  block('b', 84.5, 19, 24, 18, 6, 10000);
  // Chilled and frozen: five levels to 7.2 m.
  block('c', 142, 24, 24, 12, 5, 8500);
  block('f', 212.5, 17, 24, 12, 5, 8500);

  // --- Yard -------------------------------------------------------------------------------------------
  add({ type: 'area', id: 'are_south_yard', name: 'South yard', areaType: 'other', polygon: [[m(52), m(-75)], [m(262), m(-62)], [m(268), m(-2)], [m(52), m(-2)]] });
  add({ type: 'area', id: 'are_west_yard', name: 'West yard', areaType: 'other', polygon: rect(-85, 20, -2, 150) });
  add({ type: 'area', id: 'are_service_yard', name: 'Service yard', areaType: 'other', polygon: rect(155, 103, 262, 130) });

  // Trailer parking in the south yard, in three rows, and in the west yard in two.
  add({ type: 'trailer_bays', id: 'trb_south_1', name: 'South trailer park 1', code: 'S1', componentId: 'yard.trailer-bays.eu', position: [m(70), m(-58)], count: 18, bayDepthMm: 16500 });
  add({ type: 'trailer_bays', id: 'trb_south_2', name: 'South trailer park 2', code: 'S2', componentId: 'yard.trailer-bays.eu', position: [m(140), m(-56)], count: 20, bayDepthMm: 16500 });
  add({ type: 'trailer_bays', id: 'trb_west_1', name: 'West trailer park 1', code: 'W1', componentId: 'yard.trailer-bays.eu', position: [m(-45), m(38)], rotationDeg: 90, count: 22, bayDepthMm: 16500 });
  add({ type: 'trailer_bays', id: 'trb_west_2', name: 'West trailer park 2', code: 'W2', componentId: 'yard.trailer-bays.eu', position: [m(-64), m(38)], rotationDeg: 90, count: 22, bayDepthMm: 16500 });

  // The staff car park south of the office: three double rows.
  for (let r = 0; r < 6; r++) {
    const y = -72 + Math.floor(r / 2) * 16 + (r % 2) * 4.8;
    add({ type: 'parking', id: `prk_staff_${r + 1}`, name: `Car park row ${r + 1}`, code: `C${r + 1}`, componentId: 'yard.parking-car.global',
      position: [m(-46), m(y)], count: 38 });
  }

  // Sprinkler tanks and the pond-side plant area north of the temperature controlled building.
  add({ type: 'equipment', id: 'eqp_tank_1', name: 'Sprinkler tank 1', componentId: 'equipment.sprinkler-tank.global', position: [m(176), m(149)], widthMm: m(9), depthMm: m(9), heightMm: m(12) });
  add({ type: 'equipment', id: 'eqp_tank_2', name: 'Sprinkler tank 2', componentId: 'equipment.sprinkler-tank.global', position: [m(192), m(149)], widthMm: m(9), depthMm: m(9), heightMm: m(12) });

  // Roads: Netherfield Lane on the east, the entrance past the gatehouse, the perimeter road round to
  // the car park and the west yard, and the service road along the north side.
  add({ type: 'road', id: 'rd_lane', name: 'Netherfield Lane', componentId: 'yard.road-two-way.global', points: [[m(328), m(-95)], [m(270), m(110)], [m(232), m(182)]] });
  add({ type: 'road', id: 'rd_entrance', name: 'Entrance road', componentId: 'yard.road-two-way.global', points: [[m(318), m(-60)], [m(250), m(-70)]] });
  add({ type: 'road', id: 'rd_perimeter', name: 'Perimeter road', componentId: 'yard.road-two-way.global',
    points: [[m(250), m(-70)], [m(150), m(-82)], [m(55), m(-84)], [m(-55), m(-84)], [m(-88), m(-60)], [m(-88), m(155)], [m(-30), m(160)], [m(140), m(160)], [m(158), m(140)]] });
  add({ type: 'gate', id: 'gat_main', name: 'Main gate', code: 'G1', componentId: 'yard.gate.global', position: [m(246), m(-74)], rotationDeg: 95, gatehouse: false });
  return layout;
}
