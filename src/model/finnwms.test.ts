import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  FINNWMS_BINS_MAX, FINNWMS_LAYOUT_MAX, type Layout, addElement, createLayout, deriveWms, finnWmsFileName, finnWmsReadiness, layoutWithoutExtras,
  readLayoutFile, validateSchema,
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
});
