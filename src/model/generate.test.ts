import { describe, expect, it } from 'vitest';
import { loadLibrary } from '../../mcp/src/library';
import {
  type SiteBrief, SITE_PRESETS, briefProblems, deriveWms, elementTopMm, generateSite, normaliseBrief, ofType, runFootprint, validateSchema, validateWmsExport,
} from './index';

const lib = loadLibrary('components');

describe('laying out a site from a brief', () => {
  it.each(SITE_PRESETS.map((p) => [p.id, p] as const))('lays out the %s preset so it passes its checks', (_id, preset) => {
    const g = generateSite(preset.brief, lib);
    expect(validateSchema(g.layout)).toEqual([]);
    expect(g.issues).toEqual([]);
    expect(g.unmet).toEqual([]);
    if (preset.brief.palletPositions) expect(g.summary.positions).toBeGreaterThanOrEqual(preset.brief.palletPositions);
    expect(g.summary.dockDoors).toBe(preset.brief.dockDoors);
    const exp = deriveWms(g.layout);
    expect(exp.warnings).toEqual([]);
    expect(validateWmsExport(JSON.parse(JSON.stringify(exp)))).toEqual([]);
  });

  it('gives the same site for the same brief, and a different one for a different brief', () => {
    const brief: SiteBrief = { kind: 'warehouse', palletPositions: 6000, dockDoors: 10, dockFaces: ['south', 'north'], temperatureZones: [{ zone: 'ambient', share: 1 }, { zone: 'chilled', share: 1 }] };
    const a = JSON.stringify(generateSite(brief, lib).layout);
    const b = JSON.stringify(generateSite(JSON.parse(JSON.stringify(brief)), lib).layout);
    expect(a).toBe(b);
    // Defaults filled in, so a brief that says them gives the same site.
    expect(JSON.stringify(generateSite({ ...brief, region: 'uk', racking: 'selective_pallet', truck: 'reach' }, lib).layout.elements)).toBe(JSON.stringify(JSON.parse(a).elements));
    expect(JSON.stringify(generateSite({ ...brief, dockDoors: 12 }, lib).layout)).not.toBe(a);
    expect(JSON.parse(a).meta.generatedFrom).toEqual(brief);
  });

  it('sizes the building to the positions asked for, from pallet racking with aisles the truck can work', () => {
    const g = generateSite({ kind: 'warehouse', palletPositions: 12000, clearHeightMm: 12000, dockDoors: 12 }, lib);
    expect(g.summary.positions).toBeGreaterThanOrEqual(12000);
    // Not much bigger than needed.
    expect(g.summary.positions).toBeLessThan(12000 * 1.15);
    const runs = ofType(g.layout, 'racking_run');
    expect(runs.every((r) => r.levels.length === g.summary.levels)).toBe(true);
    // Every aisle has a truck and is wide enough for it (the checks say so), every run faces an aisle.
    expect(ofType(g.layout, 'aisle').every((a) => a.truck)).toBe(true);
    expect(runs.every((r) => r.aisleId)).toBe(true);
    expect(g.issues).toEqual([]);
    // Runs sit inside the building.
    for (const r of runs) for (const p of runFootprint(r)) {
      expect(p[0]).toBeGreaterThan(0);
      expect(p[1]).toBeGreaterThan(0);
      expect(p[0]).toBeLessThan(g.summary.buildingMm[0]);
      expect(p[1]).toBeLessThan(g.summary.buildingMm[1]);
    }
    // Every bin label is unique.
    const labels = deriveWms(g.layout).bins.map((b) => b.label);
    expect(new Set(labels).size).toBe(labels.length);
  });

  it('puts dock doors on the faces asked for, in on the first and out on the next', () => {
    const g = generateSite({ kind: 'warehouse', footprintM2: 12000, dockDoors: 9, dockFaces: ['west', 'east'] }, lib);
    const docks = ofType(g.layout, 'door').filter((d) => d.doorType === 'dock');
    expect(docks).toHaveLength(9);
    expect(docks.filter((d) => d.edge === 3 && d.direction === 'inbound')).toHaveLength(5);
    expect(docks.filter((d) => d.edge === 1 && d.direction === 'outbound')).toHaveLength(4);
    expect(g.issues).toEqual([]);
  });

  it('puts temperature zones behind cold room panels with a door in, at their share of the floor', () => {
    const g = generateSite({ kind: 'warehouse', footprintM2: 10000, temperatureZones: [{ zone: 'ambient', share: 0.5 }, { zone: 'chilled', share: 0.3 }, { zone: 'frozen', share: 0.2 }] }, lib);
    const zones = ofType(g.layout, 'zone');
    expect(zones.map((z) => z.zoneType)).toEqual(expect.arrayContaining(['ambient', 'chilled', 'frozen', 'receiving', 'dispatch']));
    const walls = ofType(g.layout, 'wall');
    expect(walls.every((w) => w.wallType === 'insulated')).toBe(true);
    expect(walls.some((w) => w.thicknessMm === 200)).toBe(true);
    expect(ofType(g.layout, 'door').filter((d) => d.wallId).map((d) => d.doorType)).toEqual(['high_speed', 'high_speed']);
    const width = (id: string) => { const p = zones.find((z) => z.id === id)!.polygon; return Math.max(...p.map((q) => q[0])) - Math.min(...p.map((q) => q[0])); };
    expect(width('zon_amb') / width('zon_frz')).toBeCloseTo(2.5, 1);
    expect(g.issues).toEqual([]);
  });

  it('says what it could not fit rather than failing', () => {
    const g = generateSite({ kind: 'warehouse', footprintM2: 6000, dockDoors: 60 }, lib);
    expect(g.summary.dockDoors).toBeLessThan(60);
    expect(g.unmet.join(' ')).toMatch(/dock doors didn't fit/);
    const short = generateSite({ kind: 'warehouse', footprintM2: 5000, palletPositions: 50000 }, lib);
    expect(short.unmet.join(' ')).toMatch(/50,000 positions were asked for/);
    const tiny = generateSite({ kind: 'warehouse', footprintM2: 300, dockDoors: 2, clearHeightMm: 3000 }, lib);
    expect(tiny.unmet.join(' ')).toMatch(/too small/);
    expect(tiny.unmet.join(' ')).toMatch(/clear height/);
  });

  it('lays out a cross dock with staging lanes behind its doors and a little storage', () => {
    const g = generateSite({ kind: 'cross_dock', dockDoors: 20, palletPositions: 300 }, lib);
    const lanes = ofType(g.layout, 'marshalling_lanes');
    expect(lanes).toHaveLength(2);
    expect(lanes.reduce((n, m) => n + m.count, 0)).toBe(40);
    expect(g.summary.positions).toBeGreaterThanOrEqual(300);
    expect(g.issues).toEqual([]);
    const none = generateSite({ kind: 'cross_dock', dockDoors: 10 }, lib);
    expect(ofType(none.layout, 'racking_run')).toHaveLength(0);
    expect(none.issues).toEqual([]);
  });

  it('lays out a store with shelving worked on foot and a cold room with a door for people', () => {
    const g = generateSite({ kind: 'store', footprintM2: 600, temperatureZones: [{ zone: 'ambient', share: 0.75 }, { zone: 'chilled', share: 0.25 }] }, lib);
    expect(ofType(g.layout, 'racking_run').every((r) => r.rackingType === 'shelving')).toBe(true);
    expect(ofType(g.layout, 'aisle').every((a) => !a.truck)).toBe(true);
    expect(ofType(g.layout, 'door').some((d) => d.doorType === 'roller_shutter')).toBe(true);
    expect(ofType(g.layout, 'door').some((d) => d.doorType === 'cold_room')).toBe(true);
    expect(g.layout.site.boundary).toBeUndefined();
    expect(g.issues).toEqual([]);
  });

  it('works through every racking type, truck, region and face it offers', () => {
    const briefs: SiteBrief[] = [
      { kind: 'warehouse', region: 'na', palletPositions: 8000, dockDoors: 10 },
      { kind: 'warehouse', palletPositions: 10000, racking: 'very_narrow_aisle', clearHeightMm: 14000 },
      { kind: 'warehouse', palletPositions: 5000, racking: 'drive_in', temperatureZones: [{ zone: 'frozen', share: 1 }] },
      { kind: 'warehouse', palletPositions: 3000, racking: 'push_back', dockFaces: ['north'] },
      { kind: 'warehouse', palletPositions: 3000, racking: 'pallet_shuttle', dockFaces: ['west', 'east'] },
      { kind: 'warehouse', footprintM2: 2000, truck: 'pallet_truck', dockDoors: 2 },
      { kind: 'warehouse', footprintM2: 3000, truck: 'counterbalance', clearHeightMm: 7000 },
      { kind: 'warehouse', footprintM2: 8000, dockDoors: 12, dockFaces: ['south', 'east'], temperatureZones: [{ zone: 'frozen', share: 1 }] },
      { kind: 'cross_dock', dockDoors: 30, dockFaces: ['east', 'west'], palletPositions: 1000, region: 'na' },
      { kind: 'store', footprintM2: 400, dockDoors: 1, yard: 'small' },
    ];
    for (const b of briefs) {
      const g = generateSite(b, lib);
      expect(g.issues.map((i) => i.message), JSON.stringify(b)).toEqual([]);
      expect(g.unmet, JSON.stringify(b)).toEqual([]);
    }
  });

  it('stands a column grid in the flues of back-to-back runs, bay-aligned, clear of the aisles', () => {
    const g = generateSite(SITE_PRESETS.find((p) => p.id === 'large-ambient-rdc')!.brief, lib);
    const grids = ofType(g.layout, 'column_grid');
    expect(grids.length).toBeGreaterThan(1);
    expect(g.summary.columns).toBe(grids.reduce((n, c) => n + c.countX * c.countY, 0));
    const runs = ofType(g.layout, 'racking_run');
    const bay = runs[0].bayWidthMm;
    for (const c of grids) {
      // Spaced a whole number of bays along the runs, and each line in a widened flue.
      expect((c.spacingYMm / bay) % 1).toBe(0);
      const host = runs.find((r) => r.configuration === 'back_to_back' && Math.abs(r.position[0] - r.depthMm - (r.flueGapMm ?? 0) / 2 - c.origin[0]) < 1);
      expect(host?.flueGapMm).toBeGreaterThanOrEqual(c.widthMm + 2 * runs[0].uprightHeightMm * 0.02);
    }
    expect(g.issues).toEqual([]);
    expect(g.notes.join(' ')).toMatch(/columns in the flues/);
    // Off when asked, and off by default in a store.
    expect(ofType(generateSite({ ...SITE_PRESETS[0].brief, columns: false }, lib).layout, 'column_grid')).toHaveLength(0);
    expect(normaliseBrief({ kind: 'store' }).columns).toBe(false);
  });

  it('puts offices and welfare at the end of the goods in face, with the staff entrance into the offices', () => {
    const g = generateSite(SITE_PRESETS[0].brief, lib);
    const areas = ofType(g.layout, 'area');
    const office = areas.find((a) => a.areaType === 'office')!, welfare = areas.find((a) => a.areaType === 'welfare')!;
    expect(office).toBeTruthy();
    expect(welfare).toBeTruthy();
    const staff = ofType(g.layout, 'door').find((d) => d.id === 'dor_staff')!;
    const xs = office.polygon.map((p) => p[0]);
    expect(staff.offsetMm).toBeGreaterThan(Math.min(...xs));
    expect(staff.offsetMm).toBeLessThan(Math.max(...xs));
    // No zone takes the office floor.
    const dsp = ofType(g.layout, 'zone').find((z) => z.id === 'zon_dsp')!;
    expect(Math.max(...dsp.polygon.map((p) => p[0]))).toBeLessThanOrEqual(Math.min(...welfare.polygon.map((p) => p[0])));
    expect(ofType(generateSite({ ...SITE_PRESETS[0].brief, offices: false }, lib).layout, 'area').some((a) => a.areaType === 'office')).toBe(false);
  });

  it('stands columns in the outside walls, clear of the doors, and over the dock floor in line with the grid', () => {
    const g = generateSite(SITE_PRESETS.find((p) => p.id === 'large-ambient-rdc')!.brief, lib);
    const [L, W] = g.summary.buildingMm;
    const cols = ofType(g.layout, 'column');
    const wall = cols.filter((c) => c.id.startsWith('col_wall'));
    const dock = cols.filter((c) => c.id.startsWith('col_dock'));
    expect(wall.length).toBeGreaterThan(20);
    // Each wall column is within the wall's thickness of the outline.
    for (const c of wall) {
      const fromEdge = Math.min(c.position[0], L - c.position[0], c.position[1], W - c.position[1]);
      expect(fromEdge + Math.min(c.widthMm, c.depthMm) / 2).toBeLessThanOrEqual(300);
    }
    // None stands in a door's opening.
    const doors = ofType(g.layout, 'door').filter((d) => d.buildingId === 'bld_main' && d.edge === 0);
    for (const c of wall.filter((x) => x.position[1] < 300)) {
      for (const d of doors) expect(Math.abs(c.position[0] - d.offsetMm), `${c.id} and ${d.doorNumber ?? d.id}`).toBeGreaterThanOrEqual(d.widthMm / 2 + 200);
    }
    // Over the dock floor: in line with the grid's columns, at least 6 m in from the dock wall.
    const gridXs = new Set(ofType(g.layout, 'column_grid').map((c) => c.origin[0]));
    expect(dock.length).toBeGreaterThan(0);
    for (const c of dock) {
      expect(gridXs.has(c.position[0])).toBe(true);
      expect(Math.min(c.position[1], W - c.position[1])).toBeGreaterThanOrEqual(6000 + 300);
    }
    expect(g.issues).toEqual([]);
    expect(g.notes.join(' ')).toMatch(/columns in the outside walls/);
    // A cross dock's floor is staging lanes: wall columns only.
    const x = generateSite(SITE_PRESETS.find((p) => p.id === 'cross-dock')!.brief, lib);
    expect(ofType(x.layout, 'column').some((c) => c.id.startsWith('col_dock'))).toBe(false);
    expect(ofType(x.layout, 'column').some((c) => c.id.startsWith('col_wall'))).toBe(true);
  });

  it('sizes offices and welfare by headcount when the brief gives it', () => {
    const base = SITE_PRESETS[0].brief;
    const g = generateSite({ ...base, officeStaff: 30, shiftStaff: 120 }, lib);
    const along = (t: string) => { const a = ofType(g.layout, 'area').find((x) => x.areaType === t)!; const xs = a.polygon.map((p) => p[0]); return Math.max(...xs) - Math.min(...xs); };
    // 30 people at 10 m² over a 15 m deep dock floor is 20 m along the face; 120 at 2 m² is 16 m.
    expect(along('office')).toBe(20000);
    expect(along('welfare')).toBe(16000);
    expect(g.issues).toEqual([]);
    expect(g.unmet).toEqual([]);
    expect(g.notes.join(' ')).toMatch(/sized by headcount/);
    expect(briefProblems({ ...base, officeStaff: -1 })).toContain('officeStaff must be a whole number from 0 to 2,000');
  });

  it('runs a road to every apron: a cross dock\'s outbound too, and a face beside goods in', () => {
    const x = generateSite(SITE_PRESETS.find((p) => p.id === 'cross-dock')!.brief, lib);
    const [road] = ofType(x.layout, 'road');
    const [, W] = x.summary.buildingMm;
    // Along the inbound apron (south, y below 0), round the end and along the outbound apron (north, y above W).
    expect(road.points.some((p) => p[1] < 0)).toBe(true);
    expect(road.points.some((p) => p[1] > W)).toBe(true);
    expect(x.issues).toEqual([]);
    const w = generateSite({ kind: 'warehouse', palletPositions: 5000, dockFaces: ['south', 'west'], dockDoors: 10 }, lib);
    const roads = ofType(w.layout, 'road');
    expect(roads).toHaveLength(2);
    expect(roads[1].points.every((p) => p[0] < 0)).toBe(true);
    expect(w.issues).toEqual([]);
  });

  it('lays a pick mezzanine with shelving on its deck and packing benches under it when asked', () => {
    const g = generateSite({ kind: 'warehouse', palletPositions: 8000, mezzanineM2: 800, dockFaces: ['south', 'north'], dockDoors: 12 }, lib);
    const [m] = ofType(g.layout, 'mezzanine');
    expect(m.widthMm * m.depthMm / 1e6).toBeGreaterThanOrEqual(780);
    const onDeck = ofType(g.layout, 'racking_run').filter((r) => r.mezzanineId === m.id);
    expect(onDeck.length).toBeGreaterThan(0);
    expect(onDeck.every((r) => r.rackingType === 'shelving' && r.zoneId === 'zon_pick')).toBe(true);
    expect(g.summary.mezzanineLocations).toBeGreaterThan(0);
    expect(ofType(g.layout, 'equipment').filter((e) => e.equipmentType === 'packing_bench').length).toBeGreaterThan(0);
    expect(g.summary.positions).toBeGreaterThanOrEqual(8000);
    expect(g.issues).toEqual([]);
    expect(g.unmet).toEqual([]);
    expect(deriveWms(g.layout).warnings).toEqual([]);
    // Along x too, and said plainly when it can't be laid out.
    const e = generateSite({ kind: 'warehouse', widthMm: 60000, depthMm: 100000, dockDoors: 14, dockFaces: ['east', 'west'], mezzanineM2: 500 }, lib);
    expect(ofType(e.layout, 'mezzanine')).toHaveLength(1);
    expect(e.issues).toEqual([]);
    expect(generateSite({ kind: 'warehouse', footprintM2: 4000, clearHeightMm: 5000, mezzanineM2: 300 }, lib).unmet.join(' ')).toMatch(/too low for shelving on a deck/);
    expect(generateSite({ kind: 'cross_dock', mezzanineM2: 300 }, lib).unmet.join(' ')).toMatch(/cross dock/);
  });

  it('runs a sliding shoe sorter along the dispatch floor with its spurs towards the doors when asked', () => {
    for (const brief of [{ kind: 'warehouse', palletPositions: 6000, sortDestinations: 20 }, { kind: 'cross_dock', dockDoors: 24, sortDestinations: 30 }] as SiteBrief[]) {
      const g = generateSite(brief, lib);
      const [s] = ofType(g.layout, 'conveyor');
      expect(s.sorter).toMatchObject({ sorterType: 'sliding_shoe', destinations: brief.sortDestinations, destinationSide: 'right', code: 'SRT' });
      expect(g.summary.sortDestinations).toBe(brief.sortDestinations);
      const staging = deriveWms(g.layout).bins.filter((x) => x.sortDestination);
      expect(staging).toHaveLength(brief.sortDestinations!);
      expect(staging.every((x) => x.zoneId)).toBe(true);
      expect(g.issues).toEqual([]);
      expect(g.unmet).toEqual([]);
    }
  });

  it('lays out a building of the exact width and depth asked for', () => {
    const g = generateSite({ kind: 'warehouse', widthMm: 90000, depthMm: 60000, dockDoors: 12, footprintM2: 1234 }, lib);
    expect(g.summary.buildingMm).toEqual([90000, 60000]);
    expect(g.brief.footprintM2).toBeUndefined();
    expect(g.summary.positions).toBeGreaterThan(0);
    expect(g.issues).toEqual([]);
    expect(g.unmet).toEqual([]);
    const tooMany = generateSite({ kind: 'warehouse', widthMm: 40000, depthMm: 30000, dockDoors: 20 }, lib);
    expect(tooMany.unmet.join(' ')).toMatch(/didn't fit along the faces of a 40 by 30 m building/);
    expect(briefProblems({ kind: 'warehouse', widthMm: 50000 })).toEqual(['give widthMm and depthMm together']);
  });

  it('refuses a brief it cannot read, saying why', () => {
    expect(briefProblems({ kind: 'warehouse', footprintM2: -1, dockFaces: ['up' as never] })).toHaveLength(2);
    expect(() => generateSite({ kind: 'warehouse', clearHeightMm: 1000 }, lib)).toThrow(/clearHeightMm/);
    expect(normaliseBrief({ kind: 'warehouse', temperatureZones: [{ zone: 'chilled', share: 3 }, { zone: 'ambient', share: 1 }] }).temperatureZones)
      .toEqual([{ zone: 'chilled', share: 0.75 }, { zone: 'ambient', share: 0.25 }]);
  });

  it('gives each element its height, for framing it in 3D', () => {
    const g = generateSite(SITE_PRESETS[0].brief, lib);
    const run = ofType(g.layout, 'racking_run')[0];
    expect(elementTopMm(g.layout, run)).toBe(run.uprightHeightMm);
    expect(elementTopMm(g.layout, ofType(g.layout, 'building')[0])).toBe(11000);
    expect(elementTopMm(g.layout, ofType(g.layout, 'zone')[0])).toBe(0);
  });
});
