import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  FINNWMS_BINS_MAX, FINNWMS_LAYOUT_MAX, type Layout, addElement, createLayout, deriveWms, finnWmsFileName, finnWmsNotes, finnWmsReadiness, finnWmsRefusals,
  layoutWithoutExtras, readLayoutFile, validateSchema,
} from './index';

const sample = JSON.parse(readFileSync(new URL('../../samples/cold-chain-warehouse.finndraw.json', import.meta.url), 'utf8')) as Layout;

describe('the round trip with FinnWMS', () => {
  it('opens a layout file as it is', () => {
    expect(readLayoutFile(sample)).toMatchObject({ ok: true, from: 'file' });
  });

  it('opens what FinnWMS\'s GET /api/v1/facilities/:id/layout answers, whole or just its data', () => {
    const lean = layoutWithoutExtras(sample);
    const answer = { data: { importId: 'imp_1', version: 3, layoutId: lean.id, layoutName: lean.name, appliedAt: '2026-12-04T10:00:00Z', appliedBy: 'usr_9', layout: lean }, meta: null };
    const r = readLayoutFile(answer);
    expect(r).toMatchObject({ ok: true, from: 'finnwms', applied: { version: 3, importId: 'imp_1', appliedBy: 'usr_9' } });
    if (r.ok) {
      const { $schema: _s, ...rest } = r.layout as Record<string, unknown>;
      expect(validateSchema(rest)).toEqual([]);
    }
    expect(readLayoutFile(answer.data)).toMatchObject({ ok: true, from: 'finnwms' });
  });

  it('says why when FinnWMS has no layout, or the file is the export or an error', () => {
    expect(readLayoutFile({ data: { importId: 'i', version: 2, layoutId: 'lay_1', layoutName: 'Leeds', layout: null } })).toMatchObject({ ok: false, error: expect.stringMatching(/version 2 of Leeds without its layout/) });
    expect(readLayoutFile(deriveWms(sample))).toMatchObject({ ok: false, error: expect.stringMatching(/export for FinnWMS/) });
    expect(readLayoutFile({ error: 'This facility has no layout' })).toMatchObject({ ok: false, error: 'That\'s an error from FinnWMS: This facility has no layout' });
    expect(readLayoutFile([1, 2])).toMatchObject({ ok: false });
  });

  it('names a layout read back from FinnWMS by its design and version', () => {
    expect(finnWmsFileName('Cold chain warehouse', 3)).toBe('cold-chain-warehouse.finnwms-v3.finndraw.json');
    expect(finnWmsFileName('***')).toBe('layout.finnwms.finndraw.json');
  });

  it('checks the design against what FinnWMS takes, and says what the layout for FinnWMS leaves out', () => {
    const r = finnWmsReadiness(sample, deriveWms(sample));
    expect(r.problems).toEqual([]);
    expect(r.bins).toBeGreaterThan(100);
    expect(r.layoutBytes).toBeLessThan(FINNWMS_LAYOUT_MAX);
    expect(r.exportCompactBytes).toBeLessThan(r.exportBytes);
    expect(r.leftOut.readings).toBe(sample.elements.filter((e) => e.type === 'mapping_study' && e.results).length);
  });

  it('flags a design with more bins than FinnWMS imports, or a layout over 5 MB', () => {
    const l = createLayout({ name: 'Big' });
    addElement(l, { type: 'building', outline: [[0, 0], [10000, 0], [10000, 10000], [0, 10000]], heightMm: 8000 });
    const wms = deriveWms(l);
    const many = { ...wms, bins: Array.from({ length: FINNWMS_BINS_MAX + 1 }, () => wms.bins[0] ?? ({} as never)) };
    expect(finnWmsReadiness(l, many).problems[0]).toMatch(/50,001 bins, more than the 50,000/);
    l.elements.push(...Array.from({ length: 30000 }, (_, i) => ({ id: `col_${i}`, type: 'column' as const, name: `A long column name to make the file bigger ${i}`, notes: 'x'.repeat(100), position: [i, 0] as [number, number], widthMm: 400, depthMm: 400, heightMm: 8000 })));
    expect(finnWmsReadiness(l, wms).problems.join(' ')).toMatch(/over the 5 MB FinnWMS keeps/);
  });

  it.each(['cold-chain-warehouse', 'sawley-rdc', 'cross-dock', 'hospital-store', 'fulfilment-centre'])('the %s sample gives FinnWMS an export and layout it takes', (name) => {
    const l = JSON.parse(readFileSync(new URL(`../../samples/${name}.finndraw.json`, import.meta.url), 'utf8')) as Layout;
    const wms = deriveWms(l);
    expect(finnWmsRefusals(wms, layoutWithoutExtras(l))).toEqual([]);
    expect(finnWmsReadiness(l, wms).problems).toEqual([]);
    expect(wms.warnings).toEqual([]);
    // Zones, aisles, bins and their codes, doors and the yard: what FinnWMS reads, and the yard it keeps for later.
    expect(wms.zones.length).toBeGreaterThan(0);
    expect(wms.bins.every((b) => b.zoneId && b.label.length <= 50)).toBe(true);
    expect(wms.docks.length).toBe(l.elements.filter((e) => e.type === 'door' && e.doorType === 'dock').length);
    expect(wms.yardSlots.length).toBeGreaterThan(0);
  });

  it('the fulfilment centre sample gives FinnWMS its sorter\'s spurs and the bins with lights', () => {
    const l = JSON.parse(readFileSync(new URL('../../samples/fulfilment-centre.finndraw.json', import.meta.url), 'utf8')) as Layout;
    expect(validateSchema(l)).toEqual([]);
    const wms = deriveWms(l);
    // 18 spurs off the sliding shoe sorter, each a staging bin in dispatch, numbered along the sorter.
    const spurs = wms.bins.filter((b) => b.sortDestination);
    expect(spurs.map((b) => b.label)).toEqual(Array.from({ length: 18 }, (_, i) => `SRT-${String(i + 1).padStart(2, '0')}`));
    expect(spurs.every((b) => b.binType === 'staging' && b.zoneId === 'zon_dispatch' && b.sortDestination!.sorterId === 'cnv_sorter'
      && b.sortDestination!.side === 'right' && b.sortDestination!.sorterType === 'sliding_shoe')).toBe(true);
    // Carton flow lit on all 4 levels (2 runs, 8 bays, 6 lanes), the shelving on levels 2 to 4 (3 runs back to back,
    // 10 bays, 2 positions), and the put wall on all 5 (10 bays, 4 cubbies).
    const lit = (id: string) => wms.bins.filter((b) => b.source.elementId === id && b.light);
    expect(lit('rk_flow_1').length + lit('rk_flow_2').length).toBe(2 * 8 * 4 * 6);
    expect(['rk_shelf_1', 'rk_shelf_2', 'rk_shelf_3'].map((id) => lit(id).length)).toEqual([120, 120, 120]);
    expect(lit('rk_shelf_1').every((b) => b.light === 'pick_to_light' && (b.level ?? 0) >= 2 && (b.level ?? 0) <= 4)).toBe(true);
    expect(lit('rk_put_wall').length).toBe(10 * 5 * 4);
    expect(lit('rk_put_wall').every((b) => b.light === 'put_to_light')).toBe(true);
    expect(wms.bins.filter((b) => b.source.elementId.startsWith('rk_res_') && b.light)).toEqual([]);
  });

  /** A small store: a zone over the racking, another over its aisle, unless they're the same. */
  const store = (aisleInOtherZone: boolean) => {
    const l = createLayout({ name: 'Store' });
    addElement(l, { type: 'building', outline: [[0, 0], [30000, 0], [30000, 20000], [0, 20000]], heightMm: 9000 });
    const bulk = addElement(l, { type: 'zone', name: 'Bulk', zoneType: 'ambient', polygon: aisleInOtherZone ? [[0, 5000], [30000, 5000], [30000, 20000], [0, 20000]] : [[0, 0], [30000, 0], [30000, 20000], [0, 20000]] });
    if (aisleInOtherZone) addElement(l, { type: 'zone', name: 'Pick', zoneType: 'pick', polygon: [[0, 0], [30000, 0], [30000, 5000], [0, 5000]] });
    addElement(l, { type: 'aisle', code: 'A01', start: [1000, 4000], end: [25000, 4000], widthMm: 3000 });
    addElement(l, { type: 'racking_run', rackingType: 'selective_pallet', position: [1000, 5500], bays: 4 });
    return { l, bulk };
  };

  it('says FinnWMS would refuse bins whose aisle is in another zone, before the upload does', () => {
    const ok = store(false).l;
    expect(finnWmsRefusals(deriveWms(ok))).toEqual([]);
    const { l } = store(true);
    const wms = deriveWms(l);
    expect(wms.warnings.join(' ')).toMatch(/bins on aisle A01 are in another zone than the aisle/);
    const refusals = finnWmsRefusals(wms);
    expect(refusals).toHaveLength(1);
    expect(refusals[0]).toMatch(/^\d+ bins on aisle A01 aren't in the aisle's zone \(Pick\)/);
    expect(finnWmsReadiness(l, wms).problems).toContain(refusals[0]);
  });

  it('refuses what FinnWMS refuses: no zones, labels used twice, unknown vocabulary, docks without their bin', () => {
    const empty = createLayout({ name: 'Empty' });
    expect(finnWmsRefusals(deriveWms(empty))[0]).toMatch(/^No zones/);
    const wms = deriveWms(store(false).l);
    const broken = JSON.parse(JSON.stringify(wms)) as typeof wms;
    broken.bins[1].label = broken.bins[0].label;
    (broken.zones[0] as { zoneType: string }).zoneType = 'cold_store';
    broken.bins[2].maxVolumeCbm = 0;
    broken.bins[3].label = 'X'.repeat(51);
    const r = finnWmsRefusals(broken).join('\n');
    expect(r).toMatch(/Bin labels used twice/);
    expect(r).toMatch(/Zone types FinnWMS doesn't have: Bulk \(cold_store\)/);
    expect(r).toMatch(/volume limit of nothing/);
    expect(r).toMatch(/1 to 50 characters/);
    expect(finnWmsRefusals(wms, { ...store(false).l, id: 'lay_other' })).toEqual([expect.stringMatching(/different designs/)]);
    const nul = JSON.parse(JSON.stringify(wms)) as typeof wms;
    nul.zones[0].name = 'Bulk\u0000';
    expect(finnWmsRefusals(nul).join(' ')).toMatch(/U\+0000/);
    const l = store(false).l;
    l.elements[0].notes = 'a\u0000b';
    expect(finnWmsReadiness(l, deriveWms(l)).problems.join(' ')).toMatch(/U\+0000/);
  });

  it('notes names FinnWMS can\'t match by, and no longer that it leaves the yard out', () => {
    const { l } = store(false);
    addElement(l, { type: 'zone', name: 'bulk', zoneType: 'quarantine', polygon: [[40000, 0], [45000, 0], [45000, 5000], [40000, 5000]] });
    addElement(l, { type: 'parking', position: [0, -20000], rotationDeg: 0, count: 4, bayWidthMm: 2500, bayDepthMm: 5000, vehicle: 'car' });
    const notes = finnWmsNotes(deriveWms(l)).join(' ');
    expect(notes).toMatch(/More than one zone is called BULK/);
    expect(notes).not.toMatch(/yard/);
  });

  it('refuses the codes, yard slots, dock fittings and bin equipment FinnWMS\'s import refuses (open_tms #235)', () => {
    const { l } = store(false);
    addElement(l, { type: 'parking', position: [0, -20000], rotationDeg: 0, count: 4, bayWidthMm: 2500, bayDepthMm: 5000, vehicle: 'car' });
    const wms = deriveWms(l);
    expect(finnWmsRefusals(wms)).toEqual([]);
    const broken = JSON.parse(JSON.stringify(wms)) as typeof wms;
    broken.zones[0].code = 'Z'.repeat(41);
    broken.aisles[0].code = 'A'.repeat(41);
    broken.yardSlots[1].code = broken.yardSlots[0].code;
    broken.yardSlots[2].kind = '' as never;
    broken.bins[0].light = '' as never;
    broken.bins[1].sortDestination = { sorterId: 'cnv', number: 0, side: 'left' };
    const r = finnWmsRefusals(broken).join('\n');
    expect(r).toMatch(/Zone codes must be at most 40 characters/);
    expect(r).toMatch(/Aisle codes must be at most 40 characters/);
    expect(r).toMatch(/Yard slot codes used twice/);
    expect(r).toMatch(/Yard slots whose kind/);
    expect(r).toMatch(/light type/);
    expect(r).toMatch(/Sorter destinations without/);
    const docks = JSON.parse(JSON.stringify(wms)) as typeof wms;
    docks.docks.push({
      id: 'dx', doorNumber: 'D9', binId: 'nowhere', doorType: 'dock', direction: 'both', zoneId: null, leveller: null, shelter: true, widthMm: 3000,
      heightMm: 3000, position: [0, 0], dockShelter: { shelterType: '' as never, projectionMm: -1, widthMm: 3000 }, restraint: { restraintType: '' } as never, sillHeightMm: -5,
    });
    const d = finnWmsRefusals(docks).join('\n');
    expect(d).toMatch(/Dock shelters without a type/);
    expect(d).toMatch(/Vehicle restraints without a type/);
    expect(d).toMatch(/sill height below nothing/);
  });

  it('leaves the logo out of the layout for FinnWMS, and counts it as a picture left out', () => {
    const l = { ...sample, titleBlock: { company: 'Acme', logo: { dataUrl: 'data:image/png;base64,AAAA', widthPx: 10, heightPx: 10 } } };
    expect(layoutWithoutExtras(l).titleBlock).toEqual({ company: 'Acme' });
    expect(finnWmsReadiness(l, deriveWms(l)).leftOut.pictures).toBe(finnWmsReadiness(sample, deriveWms(sample)).leftOut.pictures + 1);
  });

  it('never gives a bin a volume limit of nothing, which FinnWMS refuses', () => {
    const l = createLayout({ name: 'Tiny' });
    addElement(l, { type: 'zone', name: 'Pick', zoneType: 'pick', polygon: [[0, 0], [5000, 0], [5000, 5000], [0, 5000]] });
    addElement(l, { type: 'racking_run', rackingType: 'shelving', position: [500, 1000], bays: 1, bayWidthMm: 300, depthMm: 100, positionsPerLevel: 4, levels: [{ heightMm: 0 }, { heightMm: 20 }, { heightMm: 40 }] });
    const bins = deriveWms(l).bins.filter((b) => b.binType === 'shelf');
    expect(bins.length).toBeGreaterThan(0);
    expect(bins.every((b) => b.maxVolumeCbm === null || b.maxVolumeCbm > 0)).toBe(true);
  });
});
