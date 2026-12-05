import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { loadLibrary } from '../../mcp/src/library';
import {
  type Layout, type Point, type RackingRun, addElement, checkPattern, createLayout, deriveWms, findElement, fitBayWidth,
  formatAddress, formatLength, letters, levelClearHeights, parseLength, rackCells, removeElement, runFootprint,
  sceneSolids, updateElement, validateLayout, validateSchema, zoneSettings,
} from './index';

const lib = loadLibrary('components');
const rect = (x0: number, y0: number, x1: number, y1: number): Point[] => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];

function smallSite(): Layout {
  const l = createLayout({ name: 'Test' });
  addElement(l, { type: 'building', id: 'b1', outline: rect(0, 0, 40000, 30000) });
  addElement(l, { type: 'zone', id: 'z1', name: 'Chilled', zoneType: 'chilled', polygon: rect(0, 0, 40000, 30000) });
  addElement(l, { type: 'aisle', id: 'a1', code: 'A', start: [0, 5000], end: [30000, 5000], widthMm: 3000 });
  addElement(l, {
    type: 'racking_run', id: 'r1', rackingType: 'selective_pallet', position: [1000, 6500], rotationDeg: 0, bays: 4,
    bayWidthMm: 2800, depthMm: 1100, uprightHeightMm: 7000, levels: [0, 1800, 3600], positionsPerLevel: 3, palletsDeep: 1,
  });
  return l;
}

describe('units (from Roughcut)', () => {
  it('parses metric and imperial lengths', () => {
    expect(parseLength('600', 'metric')).toBe(600);
    expect(parseLength('1.2m', 'metric')).toBe(1200);
    expect(parseLength('60cm', 'metric')).toBe(600);
    expect(parseLength(`1'`, 'metric')).toBeCloseTo(304.8);
    expect(parseLength('12', 'imperial')).toBeCloseTo(304.8);
    expect(parseLength('abc', 'metric')).toBeNull();
  });
  it('shows long lengths in metres', () => {
    expect(formatLength(600, 'metric')).toBe('600 mm');
    expect(formatLength(12500, 'metric')).toBe('12.5 m');
    expect(formatLength(304.8, 'imperial')).toBe(`1' 0"`);
  });
});

describe('bin addresses', () => {
  it('fills tokens and pads numbers', () => {
    const parts = { aisle: '03', bay: 7, level: 2, position: 1, run: 'R1' };
    expect(formatAddress('{aisle}-{bay:3}-{levelLetter}{position}', parts)).toBe('03-007-B1');
    expect(formatAddress('{aisle}{bay:2}{level:2}', parts)).toBe('030702');
    expect(formatAddress('{nope}-{bay}', parts)).toBe('{nope}-7');
  });
  it('turns numbers into letters past Z', () => {
    expect([letters(1), letters(26), letters(27), letters(52)]).toEqual(['A', 'Z', 'AA', 'AZ']);
  });
  it('flags patterns that cannot tell bins apart', () => {
    expect(checkPattern('{aisle}-{bay}-{level}')).toEqual([]);
    expect(checkPattern('{aisle}-{level}')).toContain('The address pattern needs {bay}');
    expect(checkPattern('{bay}-{floor}')).toHaveLength(2);
  });
});

describe('racking geometry', () => {
  const run = smallSite().elements.find((e) => e.id === 'r1') as RackingRun;

  it('has a cell per bay, level and position', () => {
    expect(rackCells(run)).toHaveLength(4 * 3 * 3);
    expect(rackCells({ ...run, configuration: 'back_to_back', flueGapMm: 300 })).toHaveLength(2 * 4 * 3 * 3);
  });

  it('works out clear heights under each beam', () => {
    expect(levelClearHeights(run)).toEqual([1680, 1680, 3400]);
  });

  it('turns the footprint with the run', () => {
    const fp = runFootprint({ ...run, position: [0, 0], rotationDeg: 90 });
    expect(fp[1][0]).toBeCloseTo(0);
    expect(fp[1][1]).toBeCloseTo(4 * 2800);
    expect(fp[2][0]).toBeCloseTo(-1100);
  });

  it('fits a bay to its pallets', () => {
    const eur1 = { id: 'eur1', lengthMm: 1200, widthMm: 800 };
    expect(fitBayWidth({ ...run, pallet: eur1, positionsPerLevel: 3 }, 75)).toBe(3 * 800 + 4 * 75 + 100);
    expect(fitBayWidth({ ...run, pallet: eur1, positionsPerLevel: 2, palletOrientation: 'long_side_to_aisle' }, 100)).toBe(2 * 1200 + 300 + 100);
    expect(fitBayWidth(run)).toBeNull();
  });
});

describe('FinnWMS export', () => {
  it('derives addressed bins with the zone and aisle they belong to', () => {
    const w = deriveWms(smallSite());
    const rack = w.bins.filter((b) => b.source.elementType === 'racking_run');
    expect(rack).toHaveLength(36);
    expect(rack[0]).toMatchObject({ label: 'A-01-A1', zoneId: 'z1', aisleId: 'a1', binType: 'pallet', level: 1, maxPalletPositions: 1, maxWeightKg: 1000 });
    expect(new Set(rack.map((b) => b.label)).size).toBe(36);
    expect(w.zones[0]).toMatchObject({ zoneType: 'bulk_storage', temperatureZone: 'refrigerated', temperatureRangeC: { minC: 2, maxC: 8 }, pickable: true });
    expect(w.aisles[0]).toMatchObject({ code: 'A', zoneId: 'z1' });
    expect(w.warnings).toEqual([]);
  });

  it('keeps bin ids stable when the run moves', () => {
    const l = smallSite();
    const before = deriveWms(l).bins.map((b) => b.id);
    updateElement(l, 'r1', { position: [2000, 6500] });
    expect(deriveWms(l).bins.map((b) => b.id)).toEqual(before);
  });

  it('applies zone, run, level and bay rules in order', () => {
    const l = smallSite();
    updateElement(l, 'z1', { binRules: { singleLot: true, maxWeightKg: 800 } });
    updateElement(l, 'r1', {
      levels: [{ heightMm: 0, binRules: { singleOwner: true } }, { heightMm: 1800 }, { heightMm: 3600 }],
      binOverrides: [{ bays: [2, 3], levels: [3], rules: { maxWeightKg: 500, singleExpiry: true } }],
    });
    const bins = deriveWms(l).bins;
    const at = (bay: number, level: number) => bins.find((b) => b.source.bay === bay && b.source.level === level)!;
    expect(at(1, 1)).toMatchObject({ singleLot: true, singleOwner: true, maxWeightKg: 800 });
    expect(at(1, 2)).toMatchObject({ singleOwner: false });
    expect(at(2, 3)).toMatchObject({ maxWeightKg: 500, singleExpiry: true });
    expect(at(4, 3)).toMatchObject({ maxWeightKg: 800, singleExpiry: false });
  });

  it('makes dock doors into dock bins on the zone they open onto', () => {
    const l = smallSite();
    addElement(l, { type: 'zone', id: 'gin', name: 'Goods in', zoneType: 'receiving', polygon: rect(0, 0, 10000, 4000) });
    addElement(l, { type: 'door', buildingId: 'b1', edge: 0, offsetMm: 5000, doorType: 'dock' });
    const w = deriveWms(l);
    expect(w.docks).toHaveLength(1);
    expect(w.docks[0]).toMatchObject({ doorNumber: 'D01', zoneId: 'gin', leveller: { levellerType: 'hydraulic_swing_lip' } });
    expect(w.bins.find((b) => b.binType === 'dock_door')?.label).toBe('D01');
  });

  it('gives an empty zone a floor bin', () => {
    const l = smallSite();
    addElement(l, { type: 'zone', id: 'q', name: 'Quarantine', code: 'QUA', zoneType: 'quarantine', polygon: rect(30000, 20000, 40000, 30000) });
    const w = deriveWms(l);
    const floor = w.bins.find((b) => b.zoneId === 'q');
    expect(floor).toMatchObject({ label: 'QUA-FLOOR', binType: 'floor', maxPalletPositions: 50 });
    expect(w.zones.find((z) => z.id === 'q')).toMatchObject({ zoneType: 'quarantine', pickable: false, allocatable: false, quarantine: true });
  });

  it('warns when labels clash', () => {
    const l = smallSite();
    l.addressing.pattern = '{aisle}-{bay}-{level}';
    expect(deriveWms(l).warnings.some((w) => w.includes('more than once'))).toBe(true);
  });
});

describe('zone settings', () => {
  it('fill in from the zone type and let the zone override them', () => {
    const z = { id: 'z', type: 'zone' as const, name: 'x', polygon: rect(0, 0, 1, 1) };
    expect(zoneSettings({ ...z, zoneType: 'unknown_goods' })).toMatchObject({ wmsZoneType: 'unknown_goods', allocatable: false });
    expect(zoneSettings({ ...z, zoneType: 'pick', temperatureZone: 'frozen' })).toMatchObject({ wmsZoneType: 'pick_face', temperatureRangeC: { minC: -25, maxC: -15 } });
    expect(zoneSettings({ ...z, zoneType: 'hazardous' })).toMatchObject({ hazmatCertified: true, restrictedAccess: true });
  });
});

describe('operations', () => {
  it('fills defaults from the component library, including the pallet', () => {
    const l = createLayout();
    const run = addElement(l, { type: 'racking_run', componentId: 'racking.selective-pallet.eu', position: [0, 0], bays: 5 }, lib) as RackingRun;
    expect(run).toMatchObject({ bays: 5, bayWidthMm: 2800, positionsPerLevel: 3, pallet: { id: 'eur1', lengthMm: 1200, widthMm: 800 } });
    expect(run.levels[1]).toEqual({ heightMm: 1800 });
    expect(validateSchema(l)).toEqual([]);
  });

  it('numbers dock doors and keeps them on their wall', () => {
    const l = smallSite();
    const d1 = addElement(l, { type: 'door', buildingId: 'b1', edge: 0, offsetMm: 100, doorType: 'dock' });
    const d2 = addElement(l, { type: 'door', buildingId: 'b1', edge: 0, offsetMm: 9000, doorType: 'dock' });
    expect(d1).toMatchObject({ doorNumber: 'D01', offsetMm: 1500 });
    expect(d2).toMatchObject({ doorNumber: 'D02' });
  });

  it('removes doors with their building and clears links to removed elements', () => {
    const l = smallSite();
    updateElement(l, 'r1', { aisleId: 'a1' });
    addElement(l, { type: 'door', id: 'd1', buildingId: 'b1', edge: 1, offsetMm: 5000 });
    expect(removeElement(l, 'b1').sort()).toEqual(['b1', 'd1']);
    removeElement(l, 'a1');
    expect(findElement(l, 'r1', 'racking_run')?.aisleId).toBeUndefined();
  });

  it('refuses a duplicate id', () => {
    const l = smallSite();
    expect(() => addElement(l, { type: 'aisle', id: 'a1', start: [0, 0], end: [1, 1] })).toThrow(/already exists/);
  });
});

describe('validation', () => {
  it('passes a good layout and the sample', () => {
    expect(validateLayout(smallSite()).filter((i) => i.level === 'error')).toEqual([]);
    const sample = JSON.parse(readFileSync('samples/cold-chain-warehouse.finndraw.json', 'utf8'));
    expect(validateLayout(sample)).toEqual([]);
  });

  it('rejects what the schema forbids', () => {
    const l = smallSite() as unknown as Record<string, unknown>;
    expect(validateSchema({ ...l, version: 2 }).length).toBeGreaterThan(0);
    const bad = smallSite();
    (bad.elements[3] as unknown as Record<string, unknown>).bays = 0;
    (bad.elements[3] as unknown as Record<string, unknown>).colour = 'red';
    const issues = validateSchema(bad);
    expect(issues.some((i) => i.elementId === 'r1' && i.message.includes('bays'))).toBe(true);
    expect(issues.some((i) => i.message.includes('colour'))).toBe(true);
  });

  it('finds what the schema cannot', () => {
    const l = smallSite();
    addElement(l, { type: 'door', id: 'd1', buildingId: 'b1', edge: 0, offsetMm: 5000 });
    updateElement(l, 'd1', { offsetMm: 39900 });
    updateElement(l, 'r1', { aisleId: 'missing', levels: [{ heightMm: 0 }, { heightMm: 3000 }, { heightMm: 2000 }] });
    l.elements.push({ ...l.elements[2], name: 'twin' });
    const messages = validateLayout(l).map((i) => i.message).join('\n');
    expect(messages).toMatch(/runs off the end of its wall/);
    expect(messages).toMatch(/aisle missing isn't in the layout/);
    expect(messages).toMatch(/level heights must go up/);
    expect(messages).toMatch(/used more than once/);
  });
});

describe('3D geometry', () => {
  it('leaves an opening in the wall for each door', () => {
    const l = smallSite();
    const walls = () => sceneSolids(l).filter((s) => s.elementId === 'b1' && s.kind === 'box').length;
    expect(walls()).toBe(4);
    addElement(l, { type: 'door', buildingId: 'b1', edge: 0, offsetMm: 10000, doorType: 'dock' });
    // The wall either side, below the sill and above the door.
    expect(walls()).toBe(4 + 3);
  });

  it('draws uprights, beams and loads for a run', () => {
    const l = smallSite();
    const solids = sceneSolids(l).filter((s) => s.elementId === 'r1');
    const count = (m: string) => solids.filter((s) => s.material === m).length;
    expect(count('rack_upright')).toBe(5 * 2);
    expect(count('rack_beam')).toBe(4 * 2 * 2);
    expect(count('pallet')).toBe(36);
    expect(sceneSolids(l, { loads: false }).filter((s) => s.material === 'pallet')).toHaveLength(0);
  });
});
