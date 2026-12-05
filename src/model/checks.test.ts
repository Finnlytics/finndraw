import { describe, expect, it } from 'vitest';
import { loadLibrary } from '../../mcp/src/library';
import {
  type Layout, type RackingRun, deriveWms, removeElement, runBase, sceneSolids, type MappingStudy, type Point, type TruckProfile, addElement, aisleNeeded, checkLayout, convexOverlap, createLayout,
  farthestFrom, findComponent, gridPoints, loggerPositions, mappingStudyInput, planLoggers, standardsChecks, truckFrom, whoLoggerHeights,
} from './index';

const lib = loadLibrary('components');
const rect = (x0: number, y0: number, x1: number, y1: number): Point[] => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];

function site(region?: Layout['site']['region']): Layout {
  const l = createLayout({ name: 'Checks' });
  if (region) l.site.region = region;
  addElement(l, { type: 'building', id: 'b', outline: rect(0, 0, 60000, 40000), heightMm: 10000 });
  return l;
}
const run = (l: Layout) => standardsChecks(l, lib);
const flagged = (l: Layout, check: string) => run(l).issues.filter((i) => i.check === check);
const summary = (l: Layout, check: string) => run(l).checked.find((c) => c.id === check)!;

describe('dock door centres', () => {
  it('flags doors closer than 12 ft in North America, citing MHI as confirmed', () => {
    const l = site('na');
    for (const [id, x] of [['d1', 5000], ['d2', 8400], ['d3', 12400]] as const) {
      addElement(l, { type: 'door', id, componentId: 'door.dock.na', buildingId: 'b', edge: 0, offsetMm: x }, lib);
    }
    const issues = flagged(l, 'dock.centres');
    expect(issues).toHaveLength(1);
    expect(issues[0].elementId).toBe('d2');
    expect(issues[0].ref).toMatchObject({ confirmed: true, figure: '3658 mm' });
    expect(issues[0].message).toContain('MHI');
    expect(summary(l, 'dock.centres')).toMatchObject({ checked: 2, flagged: 1 });
  });

  it('uses the unconfirmed European figure and says what to check it against', () => {
    const l = site('uk');
    addElement(l, { type: 'door', id: 'd1', componentId: 'door.dock.eu', buildingId: 'b', edge: 0, offsetMm: 5000 }, lib);
    addElement(l, { type: 'door', id: 'd2', componentId: 'door.dock.eu', buildingId: 'b', edge: 0, offsetMm: 8300 }, lib);
    const [i] = flagged(l, 'dock.centres');
    expect(i.ref?.confirmed).toBe(false);
    expect(i.message).toMatch(/Unconfirmed figure .* Check against/);
  });

  it('flags overlapping doors whatever the region', () => {
    const l = site();
    addElement(l, { type: 'door', id: 'd1', buildingId: 'b', edge: 0, offsetMm: 5000 });
    addElement(l, { type: 'door', id: 'd2', buildingId: 'b', edge: 0, offsetMm: 6000 });
    expect(flagged(l, 'dock.centres')[0].message).toContain('overlap');
  });

  it('takes the region from the door component when the site has none', () => {
    const l = site();
    addElement(l, { type: 'door', id: 'd1', componentId: 'door.dock.na', buildingId: 'b', edge: 0, offsetMm: 5000 }, lib);
    addElement(l, { type: 'door', id: 'd2', componentId: 'door.dock.na', buildingId: 'b', edge: 0, offsetMm: 8000 }, lib);
    expect(flagged(l, 'dock.centres')[0].ref?.figureId).toBe('dock.centres.na');
  });
});

describe('dock heights and door widths', () => {
  it('flags dock heights outside the region range', () => {
    const l = site('na');
    addElement(l, { type: 'door', id: 'ok', buildingId: 'b', edge: 0, offsetMm: 5000, sillHeightMm: 1219, widthMm: 2743 });
    addElement(l, { type: 'door', id: 'low', buildingId: 'b', edge: 0, offsetMm: 15000, sillHeightMm: 1000, widthMm: 2743 });
    expect(flagged(l, 'dock.height').map((i) => i.elementId)).toEqual(['low']);
  });

  it("doesn't check dock heights without a region, and says so", () => {
    const l = site();
    addElement(l, { type: 'door', id: 'd', buildingId: 'b', edge: 0, offsetMm: 5000, sillHeightMm: 500 });
    expect(flagged(l, 'dock.height')).toHaveLength(0);
    expect(summary(l, 'dock.height').note).toContain('no region');
  });

  it('flags narrow dock and personnel doors, and levellers wider than the door', () => {
    const l = site('na');
    addElement(l, { type: 'door', id: 'dock', buildingId: 'b', edge: 0, offsetMm: 5000, widthMm: 2400, sillHeightMm: 1219 });
    addElement(l, { type: 'door', id: 'staff', doorType: 'personnel', buildingId: 'b', edge: 1, offsetMm: 5000, widthMm: 760 });
    addElement(l, { type: 'door', id: 'wide', buildingId: 'b', edge: 2, offsetMm: 5000, widthMm: 2800, leveller: { levellerType: 'mechanical', lengthMm: 2400, widthMm: 3000 } });
    const ids = flagged(l, 'door.width').map((i) => i.elementId);
    expect(ids).toEqual(expect.arrayContaining(['dock', 'staff', 'wide']));
    expect(flagged(l, 'door.width').find((i) => i.elementId === 'staff')?.message).toContain('ADA');
  });
});

describe('sprinklers', () => {
  const rack = (l: Layout, extra: Record<string, unknown> = {}) => addElement(l, {
    type: 'racking_run', id: 'r', position: [5000, 10000], bays: 4, levels: [0, 2000, 4000, 6000], loadHeightMm: 1500, ...extra,
  });

  it('checks top of load against the deflectors only where the building has sprinklers', () => {
    const l = site('uk');
    rack(l);
    expect(flagged(l, 'sprinkler.clearance')).toHaveLength(0);
    expect(summary(l, 'sprinkler.clearance').note).toContain('No building is marked');
    l.elements[0] = { ...l.elements[0], sprinklers: { deflectorHeightMm: 7800 } } as Layout['elements'][number];
    const [i] = flagged(l, 'sprinkler.clearance');
    expect(i.message).toContain('300 mm below');
    expect(i.ref?.confirmed).toBe(false);
    expect(i.message).toContain('EN 12845');
  });

  it('cites NFPA 13 through the OSHA letter in North America, and takes the deflector height from the building when unset', () => {
    const l = site('na');
    rack(l, { levels: [0, 2000, 4000, 8000] });
    (l.elements[0] as { sprinklers?: object }).sprinklers = {};
    const [i] = flagged(l, 'sprinkler.clearance');
    expect(i.ref).toMatchObject({ confirmed: true, figure: '457 mm' });
    expect(summary(l, 'sprinkler.clearance').note).toContain('300 mm below the building height');
  });

  it('checks the longitudinal and transverse flues', () => {
    const l = site('na');
    (l.elements[0] as { sprinklers?: object }).sprinklers = { deflectorHeightMm: 9500 };
    rack(l, { configuration: 'back_to_back', flueGapMm: 100, bayWidthMm: 2700, positionsPerLevel: 2, pallet: { id: 'gma', lengthMm: 1219, widthMm: 1016 }, palletOrientation: 'long_side_to_aisle' });
    const msgs = flagged(l, 'sprinkler.flue').map((i) => i.message);
    expect(msgs.some((m) => m.includes('flue between its rows is 100 mm'))).toBe(true);
    expect(msgs.some((m) => m.includes('loads in a bay'))).toBe(true);
  });
});

describe('aisle width against a truck', () => {
  const reach = truckFrom(findComponent(lib, 'truck.reach-1.6t')!);

  it('works Ast out by the Toyota formulas', () => {
    const load = { lengthMm: 1200, widthMm: 800 };
    expect(aisleNeeded(reach, load)!.widthMm).toBe(Math.round(1650 + Math.hypot(1200 - 380, 400) + 200));
    const cb3 = truckFrom(findComponent(lib, 'truck.counterbalance-3w-1.6t')!);
    expect(aisleNeeded(cb3, load)!.widthMm).toBe(Math.round(1600 + Math.hypot(1200 + 380, 400) + 200));
    const cb4 = truckFrom(findComponent(lib, 'truck.counterbalance-4w-2.5t')!);
    expect(aisleNeeded(cb4, load)).toEqual({ widthMm: 2250 + 480 + 1200 + 200, formula: 'Wa + x + l6 + a' });
    // A wide load on a four-wheel truck uses the square root form.
    expect(aisleNeeded(cb4, { lengthMm: 1000, widthMm: 1400 })!.formula).toContain('l6 + x');
    const vna = truckFrom(findComponent(lib, 'truck.vna-turret')!);
    expect(aisleNeeded(vna, load)!.widthMm).toBe(1750);
    expect(aisleNeeded({ ...vna, workingAisleMm: undefined } as TruckProfile, load)).toBeNull();
  });

  it('flags an aisle narrower than its truck needs, using the pallet of the racking facing it', () => {
    const l = site('uk');
    addElement(l, { type: 'aisle', id: 'a', code: '01', start: [5000, 8600], end: [20000, 8600], widthMm: 2600, truckComponentId: 'truck.reach-1.6t' }, lib);
    addElement(l, { type: 'racking_run', id: 'r', componentId: 'racking.selective-pallet.eu', position: [5000, 10000], bays: 4, aisleId: 'a' }, lib);
    const [i] = flagged(l, 'aisle.width');
    expect(i.elementId).toBe('a');
    expect(i.message).toContain('EUR');
    expect(summary(l, 'aisle.width')).toMatchObject({ checked: 1, flagged: 1 });
  });

  it("flags racking taller than the truck's lift", () => {
    const l = site('uk');
    addElement(l, { type: 'aisle', id: 'a', code: '01', start: [5000, 8000], end: [20000, 8000], widthMm: 3200, truckComponentId: 'truck.counterbalance-3w-1.6t' }, lib);
    addElement(l, { type: 'racking_run', id: 'r', position: [5000, 10000], bays: 4, levels: [0, 2000, 4000, 6000], aisleId: 'a' });
    expect(flagged(l, 'aisle.lift').map((i) => i.elementId)).toEqual(['r']);
  });

  it('only checks aisles with a truck, and says how many', () => {
    const l = site('uk');
    addElement(l, { type: 'aisle', id: 'a', code: '01', start: [0, 5000], end: [9000, 5000], widthMm: 1000 });
    expect(flagged(l, 'aisle.width')).toHaveLength(0);
    expect(summary(l, 'aisle.width').note).toContain('0 of 1 aisles');
  });
});

describe('racking overlaps', () => {
  it('measures convex overlap', () => {
    expect(convexOverlap(rect(0, 0, 10, 10), rect(5, 5, 20, 20))).toBe(5);
    expect(convexOverlap(rect(0, 0, 10, 10), rect(10, 0, 20, 10))).toBe(0);
  });

  it('flags racking into walls, columns, doors and other racking, but not a run on its own', () => {
    const l = site();
    addElement(l, { type: 'racking_run', id: 'ok', position: [10000, 20000], bays: 3, bayWidthMm: 2700, depthMm: 1100 });
    expect(flagged(l, 'racking.overlap')).toHaveLength(0);
    addElement(l, { type: 'racking_run', id: 'wall', position: [100, 30000], bays: 3 });
    addElement(l, { type: 'column', id: 'c', position: [11000, 20500] });
    addElement(l, { type: 'racking_run', id: 'twin', position: [12000, 20500], bays: 2 });
    addElement(l, { type: 'door', id: 'd', buildingId: 'b', edge: 0, offsetMm: 40000 });
    addElement(l, { type: 'racking_run', id: 'dock', position: [39000, 1000], bays: 2 });
    addElement(l, { type: 'wall', id: 'w', start: [30000, 15000], end: [30000, 25000], thicknessMm: 200 });
    addElement(l, { type: 'racking_run', id: 'part', position: [29000, 18000], bays: 2 });
    const msgs = flagged(l, 'racking.overlap').map((i) => `${i.elementId}: ${i.message}`);
    expect(msgs.some((m) => m.startsWith('wall:') && m.includes('the wall of'))).toBe(true);
    expect(msgs.some((m) => m.startsWith('ok:') && m.includes('a column'))).toBe(true);
    expect(msgs.some((m) => m.includes('overlaps'))).toBe(true);
    expect(msgs.some((m) => m.startsWith('dock:') && m.includes('door'))).toBe(true);
    expect(msgs.some((m) => m.startsWith('part:') && m.includes('Wall'))).toBe(true);
  });

  it("doesn't count the flue of a back-to-back run as racking", () => {
    const l = site();
    addElement(l, { type: 'racking_run', id: 'r', position: [10000, 20000], bays: 3, configuration: 'back_to_back', flueGapMm: 300 });
    addElement(l, { type: 'column', id: 'c', position: [11000, 21250], widthMm: 200, depthMm: 200 });
    expect(flagged(l, 'racking.overlap')).toHaveLength(0);
  });
});

describe('WHO temperature mapping', () => {
  it('gives floor, 1.2 m and 3.0 m up to a 3.6 m ceiling, and a vertical array above', () => {
    expect(whoLoggerHeights(3600)).toEqual([0, 1200, 3000]);
    expect(whoLoggerHeights(3000)).toEqual([0, 1200, 2700]);
    expect(whoLoggerHeights(6000)).toEqual([300, 1800, 3600, 5400]);
    expect(whoLoggerHeights(4000)).toEqual([300, 1800, 3400]);
    expect(whoLoggerHeights(12000)).toEqual([300, 1800, 3600, 5400, 7200, 9000, 10800]);
  });

  it('lays a grid no coarser than the spacing, inside the zone', () => {
    const pts = gridPoints(rect(0, 0, 25000, 12000), 10000);
    expect(pts).toHaveLength(3 * 2);
    expect(pts[0]).toEqual([4166.7, 3000]);
    // An L-shaped zone loses the cells outside it.
    const L: Point[] = [[0, 0], [20000, 0], [20000, 10000], [10000, 10000], [10000, 20000], [0, 20000]];
    expect(gridPoints(L, 10000)).toHaveLength(3);
    expect(farthestFrom(rect(0, 0, 20000, 20000), gridPoints(rect(0, 0, 20000, 20000), 10000)).d).toBeCloseTo(Math.hypot(5000, 5000), -2);
  });

  function study(spacing = 10000, height = 6000) {
    const l = site();
    l.elements[0] = { ...l.elements[0], heightMm: height } as Layout['elements'][number];
    const zone = addElement(l, { type: 'zone', id: 'z', name: 'Chilled', zoneType: 'chilled', polygon: rect(250, 250, 30250, 20250) });
    addElement(l, { type: 'door', id: 'd', buildingId: 'b', edge: 0, offsetMm: 10000 });
    const s = addElement(l, mappingStudyInput(l, zone as never, { spacingMm: spacing })) as MappingStudy;
    return { l, s };
  }

  it('plans loggers for a zone from the guidance, with a position inside each door', () => {
    const { l, s } = study();
    const groups = loggerPositions(s);
    expect(groups.filter((g) => g.prefix.startsWith('L'))).toHaveLength(3 * 2);
    expect(groups.filter((g) => g.prefix.startsWith('D'))).toHaveLength(1);
    expect(groups[0].loggers.map((x) => x.heightMm)).toEqual([300, 1800, 3600, 5400]);
    expect(s.loggers[0].label).toBe('L01-1');
    expect(s.durationHours).toBe(72);
    expect(new Set(s.loggers.map((x) => x.id)).size).toBe(s.loggers.length);
    expect(checkLayout(l, lib).issues.filter((i) => i.check?.startsWith('mapping'))).toEqual([]);
    expect(planLoggers(l, l.elements.find((e) => e.id === 'z') as never, { doors: false })).toHaveLength(6 * 4);
  });

  it('flags a grid too coarse for the zone, citing WHO', () => {
    const { l } = study(20000);
    const [i] = run(l).issues.filter((x) => x.check === 'mapping.grid');
    expect(i.message).toContain('from the nearest logger');
    expect(i.ref).toMatchObject({ confirmed: true, figureId: 'who.grid' });
  });

  it('flags missing heights and loggers moved out of the zone', () => {
    const { l, s } = study();
    s.loggers = s.loggers.filter((x) => !(x.label.startsWith('L01') && x.heightMm > 3000));
    s.loggers = s.loggers.map((x) => (x.label.startsWith('L02') ? { ...x, position: [40000, 30000] } : x));
    const msgs = run(l).issues.filter((x) => x.check?.startsWith('mapping')).map((x) => x.message);
    expect(msgs.some((m) => m.includes('L01 has no logger at the top'))).toBe(true);
    expect(msgs.some((m) => m.includes('L02 is outside'))).toBe(true);
  });

  it('notes temperature controlled zones with no study', () => {
    const l = site();
    addElement(l, { type: 'zone', name: 'Frozen', zoneType: 'frozen', polygon: rect(0, 0, 9000, 9000) });
    expect(summary(l, 'mapping.grid').note).toContain('1 temperature controlled zone has no study (Frozen)');
  });
});

describe('checkLayout', () => {
  it('lists what was checked and never says the layout complies', async () => {
    const l = site('uk');
    const r = checkLayout(l, lib);
    expect(r.checked.map((c) => c.id)).toEqual([
      'dock.centres', 'dock.height', 'door.width', 'sprinkler.clearance', 'sprinkler.flue', 'aisle.width', 'aisle.lift',
      'racking.overlap', 'racking.wall', 'mezzanine.load', 'mapping.grid', 'mapping.heights', 'mapping.results',
    ]);
    const { CHECKS } = await import('./checks');
    expect(CHECKS.map((c) => c.id)).toEqual(r.checked.map((c) => c.id));
    const text = JSON.stringify(r).toLowerCase();
    expect(text).not.toContain('complian');
    expect(text).not.toContain('complies');
  });
});

describe('editing a mapping study', () => {
  it('changes heights at a position, keeping ids, and adds and removes positions', async () => {
    const { setPositionHeights, addLoggerPosition, removeLoggerPosition, setPositionPurpose } = await import('./mapping');
    const l = site();
    const zone = addElement(l, { type: 'zone', id: 'z', name: 'Chilled', zoneType: 'chilled', polygon: rect(0, 0, 10000, 10000) });
    const s = addElement(l, mappingStudyInput(l, zone as never, { doors: false })) as MappingStudy;
    const p = s.loggers[0].position;
    const keep = s.loggers.find((x) => x.heightMm === 1800)!.id;
    setPositionHeights(s, p, [5400, 1800, 300]);
    const here = s.loggers.filter((x) => x.position === p || (x.position[0] === p[0] && x.position[1] === p[1]));
    expect(here.map((x) => [x.label, x.heightMm])).toEqual([['L01-1', 300], ['L01-2', 1800], ['L01-3', 5400]]);
    expect(here[1].id).toBe(keep);
    expect(addLoggerPosition(s, [2000, 2000], [1200], 'door')).toBe('D01');
    expect(addLoggerPosition(s, [3000, 3000], [1200])).toBe('L02');
    setPositionPurpose(s, [3000, 3000], 'cooling_unit');
    expect(s.loggers.find((x) => x.label === 'L02-1')?.purpose).toBe('cooling_unit');
    removeLoggerPosition(s, [2000, 2000]);
    expect(s.loggers.some((x) => x.label.startsWith('D01'))).toBe(false);
    expect(checkLayout(l, lib).issues.filter((i) => i.level === 'error')).toEqual([]);
  });
});

describe('flues between separate runs', () => {
  const pair = (gap: number) => {
    const l = site('uk');
    l.elements[0] = { ...l.elements[0], sprinklers: { deflectorHeightMm: 9500 } } as Layout['elements'][number];
    addElement(l, { type: 'racking_run', id: 'r1', position: [10000, 10000], rotationDeg: 0, bays: 10, uprightHeightMm: 6000 });
    // Facing north, its back towards a's back, `gap` away.
    addElement(l, { type: 'racking_run', id: 'r2', position: [37000, 11100 + gap + 1100], rotationDeg: 180, bays: 10, uprightHeightMm: 6000 });
    return l;
  };

  it('flags two runs standing back to back closer than the longitudinal flue', () => {
    const issues = flagged(pair(100), 'sprinkler.flue').filter((i) => i.message.includes('stand back to back'));
    expect(issues).toHaveLength(1);
    expect(issues[0].message).toContain('100 mm between them');
    expect(issues[0].ref).toMatchObject({ figureId: 'flue.longitudinal.eu', confirmed: false });
  });

  it('counts runs with a wide enough flue, and leaves runs facing each other across an aisle alone', () => {
    const l = pair(200);
    expect(flagged(l, 'sprinkler.flue')).toEqual([]);
    expect(summary(l, 'sprinkler.flue').note).toContain('1 pairs of separate runs');
    // Turn b round so its front faces a's back: not a flue.
    const r2 = l.elements.find((e) => e.id === 'r2') as RackingRun;
    r2.rotationDeg = 0;
    r2.position = [10000, 11300];
    expect(summary(l, 'sprinkler.flue').note).toContain('0 pairs of separate runs');
  });
});

describe('racking to walls', () => {
  it('flags the back of a run too close to a wall, from 2% of the upright height', () => {
    const l = site('uk');
    // The north wall's inside face is at 39750; the run's back is 100 mm short of it.
    addElement(l, { type: 'racking_run', id: 'r', position: [10000, 38550], rotationDeg: 0, bays: 4 });
    const [i] = flagged(l, 'racking.wall');
    expect(i.message).toMatch(/its side is 100 mm from the wall of .*2% of the racking height of its 8000 mm uprights is 160 mm/);
    expect(i.ref).toMatchObject({ figureId: 'rack.wall.cross-aisle', confirmed: false });
  });

  it('wants 5% at the end of a run, and nothing for runs well clear', () => {
    const l = site('uk');
    addElement(l, { type: 'racking_run', id: 'r', position: [550, 20000], rotationDeg: 0, bays: 4 });
    const [i] = flagged(l, 'racking.wall');
    expect(i.message).toContain('its end is 300 mm from');
    expect(i.ref?.figureId).toBe('rack.wall.down-aisle');
    const clear = site('uk');
    addElement(clear, { type: 'racking_run', id: 'r', position: [5000, 20000], rotationDeg: 0, bays: 4 });
    expect(flagged(clear, 'racking.wall')).toEqual([]);
    expect(summary(clear, 'racking.wall').checked).toBe(0);
  });

  it('checks wall elements too', () => {
    const l = site('uk');
    addElement(l, { type: 'wall', id: 'w', start: [5000, 25000], end: [30000, 25000], thicknessMm: 100 });
    addElement(l, { type: 'racking_run', id: 'r', position: [10000, 23800], rotationDeg: 0, bays: 4 });
    expect(flagged(l, 'racking.wall')[0].message).toContain('from Wall 1');
  });
});

describe('racking on a mezzanine', () => {
  const deck = () => {
    const l = site('uk');
    addElement(l, { type: 'mezzanine', id: 'm', position: [20000, 20000], widthMm: 10000, depthMm: 6000, deckHeightMm: 3000, loadKgPerM2: 500 });
    return l;
  };

  it('stands the run on the deck: bins and 3D are lifted by the deck height', () => {
    const l = deck();
    addElement(l, { type: 'racking_run', id: 'r', rackingType: 'shelving', position: [21000, 22000], rotationDeg: 0, bays: 3, mezzanineId: 'm', loadWeightKg: 20 });
    expect(runBase(l, l.elements.find((e) => e.id === 'r') as RackingRun)).toBe(3000);
    const bins = deriveWms(l).bins.filter((b) => b.source.elementId === 'r');
    const run = l.elements.find((e) => e.id === 'r') as RackingRun;
    expect(Math.min(...bins.map((b) => b.position[2]))).toBe(3000 + run.levels[0].heightMm);
    const solids = sceneSolids(l).filter((s) => s.elementId === 'r' && s.kind === 'box');
    expect(Math.min(...solids.map((s) => (s.kind === 'box' ? s.center[2] - s.size[2] / 2 : 0)))).toBeGreaterThanOrEqual(3000);
    expect(flagged(l, 'mezzanine.load')).toEqual([]);
    expect(summary(l, 'mezzanine.load').checked).toBe(1);
  });

  it("flags racking whose full load is over the deck's rating, or that runs off the deck", () => {
    const l = deck();
    addElement(l, { type: 'racking_run', id: 'r', position: [21000, 22000], rotationDeg: 0, bays: 2, mezzanineId: 'm' });
    const [i] = flagged(l, 'mezzanine.load');
    expect(i.message).toMatch(/about 4,040 kg\/m² on its footprint \(24,000 kg over 5\.9 m²\), over the deck's 500 kg\/m² rating/);
    addElement(l, { type: 'racking_run', id: 'off', rackingType: 'shelving', position: [29000, 22000], rotationDeg: 0, bays: 2, mezzanineId: 'm', loadWeightKg: 10 });
    expect(flagged(l, 'mezzanine.load').some((x) => x.elementId === 'off' && x.message.includes('runs off the edge'))).toBe(true);
  });

  it('flags floor racking that reaches into the deck above, and lets low racking stand under it', () => {
    const l = deck();
    addElement(l, { type: 'racking_run', id: 'tall', position: [21000, 21000], rotationDeg: 0, bays: 2 });
    addElement(l, { type: 'racking_run', id: 'low', rackingType: 'shelving', position: [21000, 24000], rotationDeg: 0, bays: 2, uprightHeightMm: 2400 });
    addElement(l, { type: 'racking_run', id: 'top', rackingType: 'shelving', position: [21000, 24000], rotationDeg: 0, bays: 2, mezzanineId: 'm', loadWeightKg: 10 });
    const issues = flagged(l, 'mezzanine.load');
    expect(issues.map((x) => x.elementId)).toEqual(['tall']);
    expect(issues[0].message).toContain('2850 mm underside');
    // The run on the deck and the one under it don't overlap each other, and a bench under the
    // deck only meets the run on the floor.
    addElement(l, { type: 'equipment', id: 'bench', position: [22000, 24500], widthMm: 2000, depthMm: 800, heightMm: 900 });
    expect(flagged(l, 'racking.overlap').map((x) => x.elementId)).toEqual(['low']);
  });

  it('says when the deck has no rating, and clears the link when the mezzanine goes', () => {
    const l = deck();
    (l.elements.find((e) => e.id === 'm') as { loadKgPerM2?: number }).loadKgPerM2 = undefined;
    addElement(l, { type: 'racking_run', id: 'r', rackingType: 'shelving', position: [21000, 22000], rotationDeg: 0, bays: 2, mezzanineId: 'm' });
    expect(flagged(l, 'mezzanine.load')[0].message).toContain('no load rating');
    removeElement(l, 'm');
    expect((l.elements.find((e) => e.id === 'r') as RackingRun).mezzanineId).toBeUndefined();
  });
});
