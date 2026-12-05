import Ajv2020 from 'ajv/dist/2020.js';
import { describe, expect, it } from 'vitest';
import { loadLibrary } from '../../mcp/src/library';
import schema from '../../schema/wms-export.v1.schema.json';
import {
  type Door, type Layout, type Point, RACKING_TYPES, type RackingRun, addElement, createLayout, deckThickness, deriveWms,
  rackingPreset, rackingShape, sceneSolids, SHELF_DECK_MM, validateSchema, validateWmsExport,
} from './index';

const lib = loadLibrary('components');
const rect = (x0: number, y0: number, x1: number, y1: number): Point[] => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];

/** A building with a zone, an aisle along y = 5 m and a run from a library component standing behind it. */
function withRun(componentId: string, extra: Record<string, unknown> = {}): { l: Layout; run: RackingRun } {
  const l = createLayout({ name: 'Racking types' });
  addElement(l, { type: 'building', id: 'b', outline: rect(0, 0, 60000, 40000), heightMm: 12000 });
  addElement(l, { type: 'zone', id: 'z', name: 'Ambient', zoneType: 'ambient', polygon: rect(0, 0, 60000, 40000) });
  addElement(l, { type: 'aisle', id: 'a', code: '01', start: [0, 5000], end: [50000, 5000], widthMm: 3000 });
  const run = addElement(l, { type: 'racking_run', id: 'r', componentId, position: [2000, 6500], rotationDeg: 0, bays: 4, ...extra }, lib) as RackingRun;
  return { l, run };
}

const solidsOf = (l: Layout, material: string) => sceneSolids(l).filter((s) => s.elementId === 'r' && s.material === material);

describe('racking types', () => {
  it('has a label and a preset for every type, and draws a type it doesn\'t know as the nearest it does', () => {
    for (const t of RACKING_TYPES) expect(rackingPreset(t)).toBeDefined();
    expect(rackingShape('carton_flow')).toBe('carton_flow');
    expect(rackingShape('mezzanine_shelving_of_the_future')).toBe('selective_pallet');
    expect(rackingShape('constructor')).toBe('selective_pallet');
  });

  it('makes carton flow from its component: a shelf bin for each lane, cartons deep, on decks falling to the pick face', () => {
    const { l, run } = withRun('racking.carton-flow.global');
    expect(run.rackingType).toBe('carton_flow');
    expect(validateSchema(l)).toEqual([]);
    expect(deckThickness(run)).toBe(SHELF_DECK_MM);
    const bins = deriveWms(l).bins.filter((b) => b.source.elementId === 'r');
    // Four bays of four levels of six lanes.
    expect(bins).toHaveLength(4 * 4 * 6);
    expect(bins[0]).toMatchObject({ binType: 'shelf', maxPalletPositions: null, maxWeightKg: 15 * 6 });
    expect(bins[0].size[1]).toBe(2400);
    // Three steps a deck, the back one highest, and lane guides between the six lanes.
    const decks = solidsOf(l, 'rack_deck').filter((s) => s.kind === 'box');
    expect(decks).toHaveLength(4 * 4 * 3);
    const firstBay = decks.slice(0, 3).map((s) => (s.kind === 'box' ? [s.center[1], s.center[2]] : [0, 0]));
    expect(firstBay[0][0]).toBeLessThan(firstBay[2][0]);
    expect(firstBay[0][1]).toBeLessThan(firstBay[2][1]);
    expect(solidsOf(l, 'rack_beam')).toHaveLength(4 * 4 * 5);
  });

  it('makes pallet shuttle lanes: one pallet bin a lane and level, ten deep, on rails with the shuttle at the mouth', () => {
    const { l, run } = withRun('racking.shuttle.global');
    expect(run.rackingType).toBe('pallet_shuttle');
    const bins = deriveWms(l).bins.filter((b) => b.source.elementId === 'r');
    expect(bins).toHaveLength(4 * 5);
    expect(bins[0]).toMatchObject({ binType: 'pallet', maxPalletPositions: 10, maxWeightKg: 10000 });
    // A rail each side of each lane at the four levels above the floor, and two tie beams over the top.
    expect(solidsOf(l, 'rack_beam')).toHaveLength(4 * 4 * 2 + 2);
    // Frames along the 12.4 m lanes have posts between the ends.
    expect(solidsOf(l, 'rack_upright').length).toBeGreaterThan(5 * 2);
    expect(solidsOf(l, 'equipment')).toHaveLength(1);
    expect(solidsOf(l, 'pallet')).toHaveLength(4 * 5 * 10);
  });

  it('closes drive-in lanes at the back and leaves drive-through lanes open, warning when nothing loads them from behind', () => {
    const through = withRun('racking.drive-through.global');
    const driveIn = withRun('racking.drive-in.global');
    expect(through.run.rackingType).toBe('drive_through');
    const beams = (x: { l: Layout }) => solidsOf(x.l, 'rack_beam').length;
    // Drive-in has a back beam at each of its three levels above the floor.
    expect(beams(driveIn) - beams(through)).toBe(3);
    expect(deriveWms(through.l).warnings).toEqual(expect.arrayContaining([expect.stringMatching(/drive-through lanes are loaded from behind, but there's no aisle behind it/)]));
    expect(deriveWms(driveIn.l).warnings.some((w) => /drive-through/.test(w))).toBe(false);
    // An aisle behind the 7.4 m lanes is enough.
    addElement(through.l, { type: 'aisle', id: 'a2', code: '02', start: [0, 15500], end: [50000, 15500], widthMm: 3000 });
    expect(deriveWms(through.l).warnings.some((w) => /drive-through/.test(w))).toBe(false);
    const bins = deriveWms(through.l).bins.filter((b) => b.source.elementId === 'r');
    expect(bins[0]).toMatchObject({ binType: 'pallet', maxPalletPositions: 6, aisleId: 'a' });
  });

  it('stands mobile racking on a base, its first level on the base, and asks for an aisle code', () => {
    const { l, run } = withRun('racking.mobile.eu', { position: [2000, 20000] });
    expect(run.rackingType).toBe('mobile');
    const bases = solidsOf(l, 'rack_beam').filter((s) => s.kind === 'box' && s.size[0] === 4 * run.bayWidthMm);
    expect(bases).toHaveLength(2);
    const uprights = solidsOf(l, 'rack_upright');
    expect(uprights.every((s) => s.kind === 'box' && s.center[2] - s.size[2] / 2 === 150)).toBe(true);
    const exp = deriveWms(l);
    expect(exp.warnings).toEqual(expect.arrayContaining([expect.stringMatching(/mobile racking's aisle moves, so give the run an aisle code/)]));
    const bins = exp.bins.filter((b) => b.source.elementId === 'r');
    expect(bins).toHaveLength(2 * 4 * 4 * 3);
    expect(bins[0]).toMatchObject({ binType: 'pallet', maxPalletPositions: 1, level: 1 });
    expect(bins[0].position[2]).toBe(150);
  });
});

describe('dock shelters and restraints in the FinnWMS export', () => {
  const closed = (s: unknown): unknown => {
    if (Array.isArray(s)) return s.map(closed);
    if (!s || typeof s !== 'object') return s;
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(s)) out[k] = closed(v);
    if (out.properties && out.additionalProperties === undefined) out.additionalProperties = false;
    return out;
  };
  const strict = new Ajv2020({ allErrors: true, strict: false }).compile(closed(schema) as object);

  it('gives a dock its shelter or seal and its restraint when the door has them, and leaves them out when not', () => {
    const l = createLayout({ name: 'Docks' });
    addElement(l, { type: 'building', id: 'b', outline: rect(0, 0, 60000, 40000), heightMm: 12000 });
    addElement(l, { type: 'zone', id: 'z', name: 'Dispatch', zoneType: 'dispatch', polygon: rect(0, 0, 60000, 40000) });
    addElement(l, { type: 'door', id: 'd1', componentId: 'door.dock.eu', buildingId: 'b', edge: 0, offsetMm: 10000, shelterComponentId: 'shelter.fixed.eu', restraintComponentId: 'restraint.wheel.eu' }, lib);
    addElement(l, { type: 'door', id: 'd2', componentId: 'door.dock.eu', buildingId: 'b', edge: 0, offsetMm: 20000 }, lib);
    (l.elements.find((e) => e.id === 'd2') as Door).shelter = false;
    const exp = JSON.parse(JSON.stringify(deriveWms(l)));
    const [d1, d2] = exp.docks;
    expect(d1).toMatchObject({
      shelter: true,
      dockShelter: { shelterType: 'shelter', projectionMm: 600, widthMm: 3400, componentId: 'shelter.fixed.eu' },
      restraint: { restraintType: 'wheel_restraint', componentId: 'restraint.wheel.eu' },
    });
    expect(d2).not.toHaveProperty('dockShelter');
    expect(d2).not.toHaveProperty('restraint');
    expect(d2.shelter).toBe(false);
    expect(validateWmsExport(exp)).toEqual([]);
    strict(exp);
    expect(strict.errors ?? []).toEqual([]);
  });
});
