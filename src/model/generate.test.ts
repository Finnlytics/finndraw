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
