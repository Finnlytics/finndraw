import { describe, expect, it } from 'vitest';
import { type Layout, type Point, addElement, compareLayouts, comparisonText, createLayout, removeElement, translateElement, updateElement } from './index';

const rect = (x0: number, y0: number, x1: number, y1: number): Point[] => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];

function site(): Layout {
  const l = createLayout({ name: 'Rev A' });
  addElement(l, { type: 'building', id: 'bld', name: 'Main', outline: rect(0, 0, 50000, 30000), heightMm: 10000 });
  addElement(l, { type: 'door', id: 'd1', buildingId: 'bld', edge: 0, offsetMm: 10000, doorType: 'dock' });
  addElement(l, { type: 'racking_run', id: 'r1', name: 'Run 1', rackingType: 'selective_pallet', position: [5000, 10000], bays: 10 });
  addElement(l, { type: 'racking_run', id: 'r2', name: 'Run 2', rackingType: 'selective_pallet', position: [5000, 15000], bays: 10 });
  addElement(l, { type: 'zone', id: 'z', name: 'Chilled', zoneType: 'chilled', polygon: rect(0, 0, 20000, 30000) });
  addElement(l, { type: 'equipment', id: 'e', name: 'Bench', equipmentType: 'packing_bench', position: [40000, 5000] });
  return l;
}

describe('comparing two layouts', () => {
  it('finds nothing between a layout and a copy of it', () => {
    const a = site();
    const c = compareLayouts(a, JSON.parse(JSON.stringify(a)));
    expect(c.changes).toEqual([]);
    expect(c.site).toEqual([]);
  });

  it('lists elements added, removed, moved, resized and otherwise changed', () => {
    const a = site();
    const b: Layout = JSON.parse(JSON.stringify(a));
    removeElement(b, 'e');
    addElement(b, { type: 'aisle', id: 'ais', code: '01', start: [5000, 12000], end: [32000, 12000] });
    translateElement(b, b.elements.find((x) => x.id === 'r2')!, [0, 1200]);
    updateElement(b, 'r1', { bays: 12 });
    updateElement(b, 'z', { zoneType: 'frozen' });
    updateElement(b, 'd1', { offsetMm: 14000 });
    const c = compareLayouts(a, b);
    const by = (id: string) => c.changes.find((x) => x.id === id)!;
    expect(by('e').kinds).toEqual(['removed']);
    expect(by('ais').kinds).toEqual(['added']);
    expect(by('r2')).toMatchObject({ kinds: ['moved'], details: ['moved 1.2 m north'] });
    expect(by('r1')).toMatchObject({ kinds: ['resized'], details: ['bays 10 to 12'] });
    expect(by('z')).toMatchObject({ kinds: ['changed'], details: ['zone type chilled to frozen'] });
    expect(by('d1')).toMatchObject({ kinds: ['moved'], details: ['moved 4 m east'] });
    expect(c.counts).toEqual({ added: 1, removed: 1, moved: 2, resized: 1, changed: 1 });
    // Removed first, then added, then the rest.
    expect(c.changes[0].id).toBe('e');
    expect(comparisonText(c)).toContain('moved: Racking run Run 2: moved 1.2 m north');
  });

  it('tells a turn from a reshape, and doesn\'t report doors that only moved with their building', () => {
    const a = site();
    const b: Layout = JSON.parse(JSON.stringify(a));
    updateElement(b, 'r1', { rotationDeg: 90 });
    updateElement(b, 'z', { polygon: rect(0, 0, 25000, 30000) });
    translateElement(b, b.elements.find((x) => x.id === 'bld')!, [1000, 0]);
    const c = compareLayouts(a, b);
    const by = (id: string) => c.changes.find((x) => x.id === id);
    expect(by('r1')).toMatchObject({ kinds: ['moved'], details: ['turned from 0° to 90°'] });
    expect(by('z')).toMatchObject({ kinds: ['resized'], details: ['reshaped'] });
    expect(by('bld')?.kinds).toEqual(['moved']);
    expect(by('d1')).toBeUndefined();
  });

  it('lists changes to the site and new revisions', () => {
    const a = site();
    const b: Layout = JSON.parse(JSON.stringify(a));
    b.name = 'Rev B';
    b.site.region = 'uk';
    b.revisions = [{ number: 'B', date: '2026-12-05', description: 'Run 1 lengthened' }];
    expect(compareLayouts(a, b).site).toEqual(['name Rev A to Rev B', 'site region none to uk', 'revision B added']);
  });
});
