import { describe, expect, it } from 'vitest';
import { addElement, addressFormatter, createLayout, formatAddress, type Point, zoneLocator } from './index';

const rect = (x0: number, y0: number, x1: number, y1: number): Point[] => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];

describe('finding the zone for many points at once', () => {
  it('gives the smallest zone holding the point, and the first drawn of two the same size', () => {
    const l = createLayout();
    addElement(l, { type: 'zone', id: 'big', name: 'Big', zoneType: 'ambient', polygon: rect(0, 0, 10000, 10000) });
    addElement(l, { type: 'zone', id: 'a', name: 'A', zoneType: 'chilled', polygon: rect(1000, 1000, 3000, 3000) });
    addElement(l, { type: 'zone', id: 'b', name: 'B', zoneType: 'frozen', polygon: rect(1000, 1000, 3000, 3000) });
    const at = zoneLocator(l);
    expect(at([2000, 2000])?.id).toBe('a');
    expect(at([5000, 5000])?.id).toBe('big');
    expect(at([20000, 5000])).toBeUndefined();
  });
});

describe('bin addresses from a pattern read once', () => {
  it('matches formatAddress for every token, padding and an unknown token', () => {
    const parts = { aisle: '3', bay: 7, level: 2, position: 12, run: 'R1' };
    for (const pattern of ['{aisle}-{bay:2}-{levelLetter}{position}', '{run}/{bay:3}.{level}.{positionLetter}', 'X{nope}{aisle:2}', '', 'plain']) {
      expect(addressFormatter(pattern)(parts), pattern).toBe(formatAddress(pattern, parts));
    }
    expect(addressFormatter('{aisle:2}-{bay:2}-{levelLetter}{position}')(parts)).toBe('03-07-B12');
    expect(addressFormatter('X{nope}')(parts)).toBe('X{nope}');
  });
});
