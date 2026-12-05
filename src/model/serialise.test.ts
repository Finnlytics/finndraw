import { describe, expect, it } from 'vitest';
import { addElement, createLayout, layoutText, layoutWithoutExtras, setReadings, validateSchema, type MappingStudy } from './index';

describe('writing a layout', () => {
  it('keeps lists of numbers on one line and reads back the same', () => {
    const l = createLayout({ name: 'Text' });
    addElement(l, { type: 'zone', id: 'z', name: 'Z', zoneType: 'chilled', polygon: [[0, 0], [10000.5, 0], [10000.5, -2e3], [0, 8000]] });
    const st = addElement(l, { type: 'mapping_study', id: 'm', name: 'M', zoneId: 'z', gridSpacingMm: 5000, loggers: [{ id: 'a', label: 'L01-1', position: [1, 2], heightMm: 0 }] }) as MappingStudy;
    setReadings(st, [{ loggerId: 'a', times: [0, 300000, 600000], c: [-1.5, 2, 3.25] }]);
    const text = layoutText(l, 'https://example.com/s.json');
    expect(text).toContain('[[0,0],[10000.5,0],[10000.5,-2000],[0,8000]]');
    expect(text).toContain('"c": [-1.5,2,3.25]');
    const back = JSON.parse(text);
    expect(back.$schema).toBe('https://example.com/s.json');
    delete back.$schema;
    expect(back).toEqual(JSON.parse(JSON.stringify(l)));
  });

  it('leaves pictures and readings out of the layout for FinnWMS', () => {
    const l = createLayout({ name: 'Extras' });
    addElement(l, { type: 'underlay', image: { mediaType: 'image/png', widthPx: 1, heightPx: 1 }, position: [0, 0], mmPerPx: 1 });
    const st = addElement(l, { type: 'mapping_study', id: 'm', name: 'M', gridSpacingMm: 5000, loggers: [{ id: 'a', label: 'L01-1', position: [1, 2], heightMm: 0 }] }) as MappingStudy;
    setReadings(st, [{ loggerId: 'a', times: [0], c: [5] }]);
    const out = layoutWithoutExtras(l);
    expect(out.elements.map((e) => e.type)).toEqual(['mapping_study']);
    expect('results' in out.elements[0]).toBe(false);
    expect(st.results).toBeDefined();
    expect(validateSchema(out)).toEqual([]);
  });
});
