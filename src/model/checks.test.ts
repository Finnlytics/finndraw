import { describe, expect, it } from 'vitest';
import { loadLibrary } from '../../mcp/src/library';
import {
  type Layout, type RackingRun, deriveWms, removeElement, runBase, sceneSolids, type MappingStudy, type Point, type TruckProfile, addElement, aisleNeeded, checkLayout, convexOverlap, createLayout,
  apronDepth, apronExtraNa, validateSchema, endGap, farthestFrom, findComponent, gridPoints, loggerPositions, mappingStudyInput, planLoggers, standardsChecks, truckFrom, whoLoggerHeights,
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
      'dock.centres', 'dock.height', 'door.width', 'dock.shelter', 'sprinkler.clearance', 'sprinkler.flue', 'aisle.width', 'aisle.lift',
      'racking.overlap', 'racking.wall', 'racking.column', 'aisle.column', 'mezzanine.load', 'mapping.grid', 'mapping.heights', 'mapping.results',
      'yard.swept', 'yard.dock', 'yard.apron', 'yard.bays',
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

describe('the yard', () => {
  const yard = (region: Layout['site']['region'] | null = 'uk') => {
    const l = site(region ?? undefined);
    for (const [id, x] of [['d1', 10000], ['d2', 14000], ['d3', 18000]] as const) {
      addElement(l, { type: 'door', id, componentId: 'door.dock.eu', buildingId: 'b', edge: 0, offsetMm: x }, lib);
    }
    return l;
  };

  it('measures the apron straight out from each dock door to what\'s in front, against the vehicle and ARMO\'s figure', () => {
    const l = yard();
    // The docks face south (edge 0 runs east along y = 0). A kerb 20 m out is too close for a 16.5 m artic.
    addElement(l, { type: 'kerb', id: 'k', name: 'Kerb', points: [[0, -20075], [60000, -20075]] }, lib);
    const issues = flagged(l, 'yard.apron');
    expect(issues).toHaveLength(3);
    expect(issues[0].message).toMatch(/20 m clear in front of it to Kerb.*needs about 25 m/);
    expect(issues[0].ref).toMatchObject({ confirmed: true, figureId: 'yard.apron.eu' });
    expect(summary(l, 'yard.apron')).toMatchObject({ checked: 3, flagged: 3 });
    const d = l.elements.find((e) => e.id === 'd1')!;
    expect(apronDepth(l, d as never)?.depthMm).toBe(20000);
  });

  it('leaves trailer bays at the dock out of the apron, but not bays across the yard', () => {
    const l = yard();
    addElement(l, { type: 'trailer_bays', id: 'at', position: [8000, -17000], rotationDeg: 0, count: 4, bayWidthMm: 3500, bayDepthMm: 17000 }, lib);
    expect(flagged(l, 'yard.apron')).toEqual([]);
    addElement(l, { type: 'trailer_bays', id: 'far', position: [8000, -40000], rotationDeg: 0, count: 4, bayWidthMm: 3500, bayDepthMm: 17000 }, lib);
    expect(flagged(l, 'yard.apron')[0].message).toMatch(/23 m clear .* Trailer bays/);
  });

  it('wants twice the vehicle plus 5 to 15 ft in North America, by door centres', () => {
    expect(apronExtraNa(3658)).toBe(4572);
    expect(apronExtraNa(4267)).toBe(1524);
    expect(apronExtraNa(3962)).toBeCloseTo(3048, -1);
    const l = site('na');
    addElement(l, { type: 'door', id: 'd1', componentId: 'door.dock.na', buildingId: 'b', edge: 0, offsetMm: 10000 }, lib);
    addElement(l, { type: 'kerb', points: [[0, -45075], [60000, -45075]] }, lib);
    const [i] = flagged(l, 'yard.apron');
    // 2 x 22.4 m plus 1.5 m for a door on its own.
    expect(i.message).toMatch(/45 m clear.*needs about 46.3 m/);
    expect(i.ref?.figureId).toBe('yard.apron.na');
  });

  it('says it can\'t check the apron or bays without a region, and uses the site\'s own design vehicle', () => {
    const l = yard(null);
    addElement(l, { type: 'trailer_bays', position: [0, -60000], rotationDeg: 0, count: 2, bayWidthMm: 3000, bayDepthMm: 12000 }, lib);
    expect(summary(l, 'yard.apron').note).toMatch(/no region/);
    expect(summary(l, 'yard.bays').note).toMatch(/no region/);
    l.site.designVehicle = { id: 'rigid-10m', vehicleType: 'rigid', overallLengthMm: 10000, widthMm: 2500, frontOverhangMm: 1300, wheelbaseMm: 5500, rearOverhangMm: 3200, minTurningRadiusMm: 9000 };
    l.site.region = 'uk';
    expect(flagged(l, 'yard.bays').map((i) => i.message)).toEqual([expect.stringMatching(/3 m wide, under the lorry bay width, minimum of 3.5 m/)]);
  });

  it('checks trailer bays against the trailer, and bays with tractors against the whole vehicle', () => {
    const l = yard();
    addElement(l, { type: 'trailer_bays', id: 'short', position: [0, -60000], rotationDeg: 0, count: 2, bayWidthMm: 3500, bayDepthMm: 13000 }, lib);
    addElement(l, { type: 'trailer_bays', id: 'ok', position: [10000, -60000], rotationDeg: 0, count: 2, bayWidthMm: 3500, bayDepthMm: 14000 }, lib);
    addElement(l, { type: 'trailer_bays', id: 'whole', withTractor: true, position: [20000, -60000], rotationDeg: 0, count: 2, bayWidthMm: 3500, bayDepthMm: 16600 }, lib);
    const issues = flagged(l, 'yard.bays');
    expect(issues.map((i) => i.elementId)).toEqual(['short', 'whole']);
    expect(issues[0].message).toMatch(/shorter than the trailer of the Articulated lorry, 16.5 m at 13.6 m/);
    expect(issues[1].ref).toMatchObject({ figureId: 'yard.bay-length.eu', confirmed: true });
  });

  it('flags a swept path that hits something, turns too tight or jackknifes, and lists what it checked', () => {
    const l = yard();
    addElement(l, { type: 'parking', id: 'cars', name: 'Car park', position: [20000, -14000], rotationDeg: 0, count: 5, bayWidthMm: 2400, bayDepthMm: 4800 }, lib);
    addElement(l, { type: 'swept_path', id: 'p', name: 'Gate to dock', points: [[-20000, -12000], [70000, -12000]] }, lib);
    const issues = flagged(l, 'yard.swept');
    expect(issues).toHaveLength(1);
    expect(issues[0].message).toMatch(/Gate to dock: the tractor of the Articulated lorry, 16.5 m hits Car park, bay 1 and 4 more of its bays, \d+(\.\d)? m along the path/);
    expect(summary(l, 'yard.swept')).toMatchObject({ checked: 1, flagged: 1 });
    l.elements = l.elements.filter((e) => e.id !== 'cars');
    (l.elements.find((e) => e.id === 'p') as never as { points: Point[] }).points = [[-20000, -30000], [-14000, -30000], [-14000, -24000]];
    expect(flagged(l, 'yard.swept')[0].message).toMatch(/rounded to 6 m, tighter than the Articulated lorry, 16.5 m can turn \(10.8 m\)/);
  });
});

describe('dock shelters and seals', () => {
  it('takes a door\'s shelter and restraint from the library, and flags shelters that overlap at the door centres', () => {
    const l = site('na');
    for (const [id, x] of [['d1', 10000], ['d2', 13300], ['d3', 17300]] as const) {
      addElement(l, { type: 'door', id, componentId: 'door.dock.na', buildingId: 'b', edge: 0, offsetMm: x, shelterComponentId: 'shelter.fixed.na', restraintComponentId: 'restraint.rotating-hook.na' }, lib);
    }
    const d1 = l.elements.find((e) => e.id === 'd1') as never as { shelter: boolean; dockShelter: object; restraint: object };
    expect(d1).toMatchObject({ shelter: true, dockShelter: { shelterType: 'shelter', projectionMm: 610, widthMm: 3404, componentId: 'shelter.fixed.na' }, restraint: { restraintType: 'rotating_hook' } });
    expect(JSON.stringify(d1)).not.toContain('ComponentId');
    const [i] = flagged(l, 'dock.shelter');
    expect(i.message).toMatch(/Dock doors D01 and D02: their shelters are 3404 mm and 3404 mm wide, so at 3300 mm centres they overlap by 104 mm/);
    expect(summary(l, 'dock.shelter')).toMatchObject({ checked: 3, flagged: 1 });
  });

  it('flags a seal too shallow for an edge-of-dock leveller, with its unconfirmed figure', () => {
    const l = site('na');
    addElement(l, { type: 'door', id: 'd', componentId: 'door.dock.na', buildingId: 'b', edge: 0, offsetMm: 10000, shelterComponentId: 'shelter.seal.na' }, lib);
    const d = l.elements.find((e) => e.id === 'd') as never as { leveller: { levellerType: string } };
    d.leveller.levellerType = 'edge';
    const [i] = flagged(l, 'dock.shelter');
    expect(i.message).toMatch(/Dock door D01: its seal stands 254 mm out, too shallow for its edge-of-dock leveller/);
    expect(i.ref).toMatchObject({ figureId: 'dock.seal-eod', confirmed: false });
    (l.elements.find((e) => e.id === 'd') as never as { dockShelter: unknown }).dockShelter = { shelterType: 'seal', projectionMm: 508, widthMm: 3250, componentId: 'shelter.seal-edge-of-dock.na' };
    expect(flagged(l, 'dock.shelter')).toEqual([]);
    expect(validateSchema(l)).toEqual([]);
  });
});

describe('reversing onto dock doors', () => {
  const docked = (region: Layout['site']['region'] = 'uk') => {
    const l = site(region);
    addElement(l, { type: 'door', id: 'd', componentId: 'door.dock.eu', buildingId: 'b', edge: 0, offsetMm: 30000 }, lib);
    addElement(l, { type: 'swept_path', id: 'p', name: 'Onto D01', points: [[0, -25000], [60000, -25000]], reversePoints: [[30000, -25000], [30000, -100]] }, lib);
    return l;
  };
  const path = (l: Layout) => l.elements.find((e) => e.id === 'p') as never as { reversePoints: Point[] };

  it('finds the door a reversing path backs onto, square and centred, and says which side the driver backs', () => {
    const l = docked();
    expect(flagged(l, 'yard.dock')).toEqual([]);
    expect(flagged(l, 'yard.swept')).toEqual([]);
    const s = summary(l, 'yard.dock');
    expect(s).toMatchObject({ checked: 1, flagged: 0, ref: { figureId: 'dock.lip', confirmed: true } });
    expect(s.note).toMatch(/Onto D01 backs onto dock door D01, blind side\. Sight and blind side are for a right-hand drive cab\. Reversing is worked out approximately/);
    expect(summary(docked('eu'), 'yard.dock').note).toMatch(/sight side/);
  });

  it('flags a trailer that arrives off square, off centre or short of the dock', () => {
    const l = docked();
    // Backing in along a slant leaves the trailer at an angle to the door.
    path(l).reversePoints = [[27000, -25000], [30000, -100]];
    expect(flagged(l, 'yard.dock').map((i) => i.message)).toEqual(expect.arrayContaining([expect.stringMatching(/arrives at dock door D01 [\d.]+° off square.*more than the 203 mm the leveller's lip allows/)]));
    path(l).reversePoints = [[30400, -25000], [30400, -100]];
    expect(flagged(l, 'yard.dock')[0].message).toMatch(/400 mm off the centre of dock door D01, so the 2000 mm leveller wouldn't land wholly on its 2550 mm bed \(it allows 275 mm\)/);
    path(l).reversePoints = [[30000, -25000], [30000, -1000]];
    expect(flagged(l, 'yard.dock')[0].message).toMatch(/stops 1000 mm out from dock door D01/);
  });

  it('takes a van backing up to a level door, with no leveller to check', () => {
    const l = site('uk');
    addElement(l, { type: 'door', id: 'v', name: 'Van door', componentId: 'door.roller-shutter.global', buildingId: 'b', edge: 0, offsetMm: 30000, widthMm: 3000 }, lib);
    addElement(l, { type: 'swept_path', id: 'p', name: 'Van', vehicleComponentId: 'vehicle.van-3.5t-lwb.global', points: [[0, -20000], [40000, -20000]], reversePoints: [[34159, -20000], [30000, -16000], [30000, -100]] }, lib);
    expect(flagged(l, 'yard.dock')).toEqual([]);
    expect(flagged(l, 'yard.swept')).toEqual([]);
    expect(summary(l, 'yard.dock').note).toMatch(/Van backs onto Van door \(a level door\)/);
    // A personnel door doesn't count.
    (l.elements.find((e) => e.id === 'v') as never as { doorType: string }).doorType = 'personnel';
    expect(flagged(l, 'yard.dock')[0].message).toMatch(/doesn't end at a dock door, a level door or in a trailer bay/);
  });

  it('flags a reversing leg that ends away from any dock door, and one that starts across the trailer', () => {
    const l = docked();
    path(l).reversePoints = [[45000, -25000], [45000, -10000]];
    expect(flagged(l, 'yard.dock')[0].message).toMatch(/doesn't end at a dock door, a level door or in a trailer bay \(the nearest dock door is 18 m from the back of the vehicle\)/);
    path(l).reversePoints = [[40000, -10000]];
    expect(flagged(l, 'yard.swept').map((i) => i.message)).toEqual(expect.arrayContaining([expect.stringMatching(/to start reversing, the tractor would have to swing \d+° from where it stopped/)]));
  });

  it('judges a short apron against a clear reversing path onto the door', () => {
    const l = docked();
    addElement(l, { type: 'kerb', id: 'k2', name: 'Kerb', points: [[0, -22000], [25000, -22000]] }, lib);
    addElement(l, { type: 'kerb', id: 'k3', name: 'Island', points: [[29000, -22000], [31000, -22000]] }, lib);
    const msgs = flagged(l, 'yard.apron').map((x) => x.message);
    expect(msgs[0]).toMatch(/21.9 m clear in front of it to Island.*the reversing swept path Onto D01 onto it has problems/);
    l.elements = l.elements.filter((e) => e.id !== 'k3');
    addElement(l, { type: 'kerb', id: 'k4', name: 'Far kerb', points: [[25000, -23000], [35000, -23000]] }, lib);
    path(l).reversePoints = [[30000, -16000], [30000, -100]];
    (l.elements.find((e) => e.id === 'p') as never as { points: Point[] }).points = [[0, -16000], [60000, -16000]];
    expect(flagged(l, 'yard.apron')[0].message).toMatch(/backs onto it clear, so it may work for that approach/);
  });
});

describe('more than one leg, and reversing into trailer bays', () => {
  // A trailer bay row along y = -30 m to -16.4 m, its bays 3.5 m wide running north to south.
  const yard = () => {
    const l = site('uk');
    addElement(l, { type: 'door', id: 'd', componentId: 'door.dock.eu', buildingId: 'b', edge: 0, offsetMm: 30000 }, lib);
    addElement(l, { type: 'trailer_bays', id: 'tb', name: 'Trailer park', position: [40000, -50000], rotationDeg: 0, count: 6, bayWidthMm: 3500, bayDepthMm: 17000 }, lib);
    return l;
  };

  it('backs a trailer into a trailer bay and says which bay, flagging one left outside its lines', () => {
    const l = yard();
    // Drive west past the bays, then back the trailer straight down into bay 3 (x 47 to 50.5 m).
    addElement(l, { type: 'swept_path', id: 'p', name: 'Into bay 3', points: [[75000, -25000], [20000, -25000]], reversePoints: [[48750, -25000], [48750, -48000]] }, lib);
    const s = summary(l, 'yard.dock');
    expect(s.note).toMatch(/Into bay 3 backs into bay 3 of Trailer park/);
    expect(s.note).toMatch(/whether the trailer .* ends inside the bay/);
    expect(flagged(l, 'yard.dock').filter((i) => /outside bay/.test(i.message))).toEqual([]);
    // Stopping short leaves the trailer's front standing out of the bay.
    (l.elements.find((e) => e.id === 'p') as never as { reversePoints: Point[] }).reversePoints = [[48750, -25000], [48750, -38000]];
    expect(flagged(l, 'yard.dock')[0].message).toMatch(/Into bay 3: the trailer ends [\d.]+ m outside bay 3 of Trailer park/);
  });

  it('drives a shunt forward and back again, checking each leg and the arrival at the end', () => {
    const l = yard();
    addElement(l, {
      type: 'swept_path', id: 'p', name: 'Shunt onto D01', points: [[0, -35000], [60000, -35000]],
      reversePoints: [[30000, -35000], [30000, -5000]],
      legs: [{ direction: 'forward', points: [[30000, -30000]] }, { direction: 'reverse', points: [[30000, -100]] }],
    }, lib);
    expect(validateSchema(l)).toEqual([]);
    expect(summary(l, 'yard.dock').note).toMatch(/Shunt onto D01 backs onto dock door D01/);
    expect(flagged(l, 'yard.dock')).toEqual([]);
    // Driving off forwards at the end means it isn't checked at a dock.
    const p = l.elements.find((e) => e.id === 'p') as never as { legs: { direction: string; points: Point[] }[] };
    p.legs = [{ direction: 'forward', points: [[30000, -40000]] }];
    expect(summary(l, 'yard.dock').checked).toBe(0);
  });

  it('flags a forward leg that sets off further round than the steering can turn', () => {
    const l = yard();
    addElement(l, {
      type: 'swept_path', id: 'p', name: 'Sharp', points: [[0, -25000], [40000, -25000]],
      reversePoints: [[25000, -25000]], legs: [{ direction: 'forward', points: [[25000, -40000]] }],
    }, lib);
    expect(flagged(l, 'yard.swept').map((i) => i.message)).toEqual(expect.arrayContaining([expect.stringMatching(/Sharp: driving forwards again, the steering axle sets off \d+° from the way the tractor points, more than its steering lock \(about \d+°\)/)]));
  });
});

describe('columns and racking', () => {
  it('uses a column\'s turn: a turned column reaches further across an aisle', () => {
    const l = site('uk');
    addElement(l, { type: 'aisle', id: 'a', code: '01', start: [5000, 10000], end: [40000, 10000], widthMm: 3000 });
    // A 1000 by 200 column whose middle is 1.6 m off the aisle's centreline: square, it stays outside the aisle (to 1.5 m).
    addElement(l, { type: 'column', id: 'c', name: 'C1', position: [20000, 11700], widthMm: 1000, depthMm: 200, heightMm: 10000 });
    expect(flagged(l, 'aisle.column')).toEqual([]);
    // Turned a quarter, it's 1000 mm deep across the aisle and stands in it.
    (l.elements.find((e) => e.id === 'c') as never as { rotationDeg: number }).rotationDeg = 90;
    expect(flagged(l, 'aisle.column')[0].message).toMatch(/Aisle 01: a column of C1 stands in it, leaving \d+ mm of its 3000 mm/);
  });

  it('flags racking too close to a column, from 2% across the aisle and 5% at the end of a run', () => {
    const l = site('uk');
    addElement(l, { type: 'racking_run', id: 'r', position: [10000, 20000], rotationDeg: 0, bays: 4 });
    // Its back is at y 21100; a 400 mm column 100 mm behind it.
    addElement(l, { type: 'column', id: 'c', name: 'Column A', position: [12000, 21400], widthMm: 400, depthMm: 400, heightMm: 10000 });
    const [i] = flagged(l, 'racking.column');
    expect(i.message).toMatch(/its side is 100 mm from a column of Column A; 2% of the racking height of its 8000 mm uprights is 160 mm/);
    expect(i.ref).toMatchObject({ figureId: 'rack.wall.cross-aisle', confirmed: false });
    (l.elements.find((e) => e.id === 'c') as never as { position: Point }).position = [9500, 20500];
    expect(flagged(l, 'racking.column')[0].message).toMatch(/its end is 300 mm from .* 5% .* is 400 mm/);
    expect(summary(l, 'racking.column')).toMatchObject({ checked: 1, flagged: 1 });
  });

  it('leaves columns well clear, and overlaps to the overlap check', () => {
    const l = site('uk');
    addElement(l, { type: 'racking_run', id: 'r', position: [10000, 20000], rotationDeg: 0, bays: 4 });
    addElement(l, { type: 'column_grid', origin: [6000, 6000], countX: 5, countY: 3, spacingXMm: 12000, spacingYMm: 12000 });
    expect(flagged(l, 'racking.column')).toEqual([]);
    addElement(l, { type: 'column', position: [12000, 20500], widthMm: 400, depthMm: 400, heightMm: 10000 });
    expect(flagged(l, 'racking.column')).toEqual([]);
    expect(flagged(l, 'racking.overlap')).toHaveLength(1);
  });

  it('measures a column in the flue of a back-to-back run to each row beside it', () => {
    const l = site('uk');
    // Rows from y 20000 to 21100 and from 21700 to 22800: a 600 mm flue round a 400 mm column leaves 100 mm a side.
    addElement(l, { type: 'racking_run', id: 'r', position: [10000, 20000], rotationDeg: 0, bays: 4, configuration: 'back_to_back', flueGapMm: 600 });
    addElement(l, { type: 'column', id: 'c', name: 'Column F', position: [12000, 21400], widthMm: 400, depthMm: 400, heightMm: 10000 });
    expect(flagged(l, 'racking.overlap')).toEqual([]);
    expect(flagged(l, 'racking.column')[0].message).toMatch(/its side is 100 mm from a column of Column F; 2% .* is 160 mm/);
    // Widened so each row keeps its 2%, it passes.
    (l.elements.find((e) => e.id === 'r') as never as { flueGapMm: number }).flueGapMm = 800;
    (l.elements.find((e) => e.id === 'c') as never as { position: Point }).position = [12000, 21500];
    expect(flagged(l, 'racking.column')).toEqual([]);
    expect(summary(l, 'racking.column')).toMatchObject({ checked: 1, flagged: 0 });
  });

  it('flags a column standing in an aisle, with the width left beside it against the truck', () => {
    const l = site('uk');
    addElement(l, { type: 'aisle', id: 'a', code: '07', start: [0, 15000], end: [40000, 15000], widthMm: 3200, truckComponentId: 'truck.reach-1.6t' }, lib);
    addElement(l, { type: 'column', name: 'Column B', position: [20000, 15800], widthMm: 400, depthMm: 400, heightMm: 10000 });
    const [i] = flagged(l, 'aisle.column');
    expect(i.message).toMatch(/^Aisle 07: a column of Column B stands in it, leaving 2200 mm of its 3200 mm; Reach truck, 1.6 t needs \d+ mm/);
    expect(i.ref?.figureId).toBe('aisle.ast');
    expect(summary(l, 'aisle.column')).toMatchObject({ checked: 1, flagged: 1 });
  });
});

describe('transverse flues between runs end to end', () => {
  const line = (gap: number, pallet?: { id: string; lengthMm: number; widthMm: number }) => {
    const l = site('uk');
    l.elements[0] = { ...l.elements[0], sprinklers: { deflectorHeightMm: 9500 } } as Layout['elements'][number];
    const a = addElement(l, { type: 'racking_run', id: 'r1', position: [5000, 10000], rotationDeg: 0, bays: 4, uprightHeightMm: 6000, pallet }) as RackingRun;
    addElement(l, { type: 'racking_run', id: 'r2', position: [5000 + a.bays * a.bayWidthMm + gap, 10000], rotationDeg: 0, bays: 4, uprightHeightMm: 6000, pallet });
    return l;
  };

  it('finds runs in line end to end, and not runs side by side or overlapping', () => {
    const l = line(50);
    const [a, b] = l.elements.filter((e) => e.type === 'racking_run') as RackingRun[];
    expect(endGap(a, b)).toBeCloseTo(50);
    expect(endGap(b, a)).toBeCloseTo(50);
    b.position = [a.position[0], a.position[1] + 3000];
    expect(endGap(a, b)).toBeNull();
    expect(summary(line(50), 'sprinkler.flue').note).toContain('1 pairs of runs end to end');
    expect(summary(line(2000), 'sprinkler.flue').note).toContain('0 pairs of runs end to end');
  });

  it('counts the uprights and the space to the first load in each end bay, and flags loads that leave too little', () => {
    expect(flagged(line(0), 'sprinkler.flue').filter((i) => i.message.includes('end to end'))).toEqual([]);
    // Pallets 960 wide, three to a 2700 mm bay: 70 mm too wide, so the loads reach past the uprights.
    const tight = line(0, { id: 'wide', lengthMm: 1200, widthMm: 960 });
    for (const r of tight.elements) if (r.type === 'racking_run') Object.assign(r, { bayWidthMm: 2700, positionsPerLevel: 3, palletOrientation: 'short_side_to_aisle' });
    const [i] = flagged(tight, 'sprinkler.flue').filter((x) => x.message.includes('end to end'));
    expect(i.message).toMatch(/Run 1 and Run 2 stand end to end with about 60 mm between their loads/);
    expect(i.ref?.figureId).toBe('flue.transverse.eu');
  });
});
