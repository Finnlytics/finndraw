import { describe, expect, it } from 'vitest';
import {
  type Layout, type Point, PAPERS, addElement, createLayout, sheetFitScale, legendEntries, newSheet, paperSize, scaleBarLength, sheetLayout, sheetView,
  validateSchema,
} from './index';

const rect = (x0: number, y0: number, x1: number, y1: number): Point[] => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];

function site(): Layout {
  const l = createLayout({ name: 'Sheet' });
  addElement(l, { type: 'building', id: 'bld', outline: rect(0, 0, 72000, 48000), heightMm: 10000 });
  addElement(l, { type: 'zone', id: 'z1', name: 'Chilled', zoneType: 'chilled', polygon: rect(0, 0, 36000, 48000) });
  addElement(l, { type: 'zone', id: 'z2', name: 'Chilled 2', zoneType: 'chilled', polygon: rect(36000, 0, 72000, 48000) });
  addElement(l, { type: 'racking_run', id: 'r', rackingType: 'selective_pallet', position: [5000, 10000], bays: 10 });
  addElement(l, { type: 'road', id: 'rd', points: [[-10000, -10000], [100000, -10000]], widthMm: 7300 });
  return l;
}

describe('paper', () => {
  it('turns paper for its orientation', () => {
    expect(paperSize({ paper: 'A3', orientation: 'landscape' })).toEqual({ w: 420, h: 297 });
    expect(paperSize({ paper: 'ANSI_A', orientation: 'portrait' })).toEqual({ w: 215.9, h: 279.4 });
    expect(PAPERS.ANSI_E.widthMm).toBeCloseTo(34 * 25.4);
  });
});

describe('sheet layout', () => {
  it('puts the title block in the bottom right and the legend and revisions to its left on a wide sheet', () => {
    const s = sheetLayout({ paper: 'A1', orientation: 'landscape' }, { revisions: 2, legendEntries: 8 });
    expect(s.frame).toEqual({ x: 10, y: 10, w: 821, h: 574 });
    expect(s.titleBlock).toEqual({ x: 651, y: 528, w: 180, h: 56 });
    expect(s.revisions).toEqual({ x: 551, y: 528, w: 100, h: 56 });
    expect(s.legend?.y).toBe(528);
    expect(s.drawing).toEqual({ x: 10, y: 10, w: 821, h: 518 });
  });

  it('stacks a second strip on a narrow sheet', () => {
    const s = sheetLayout({ paper: 'A4', orientation: 'portrait' }, { revisions: 1, legendEntries: 10 });
    expect(s.titleBlock.w).toBe(180);
    expect(s.revisions?.y).toBe(277 + 10 - 112);
    expect(s.legend?.y).toBe(s.revisions?.y);
    expect(s.drawing.h).toBe(277 - 112);
  });

  it('leaves the legend off when asked', () => {
    expect(sheetLayout({ paper: 'A3', orientation: 'landscape', legend: false }, { revisions: 0, legendEntries: 8 }).legend).toBeNull();
  });
});

describe('scale', () => {
  it('fits at the largest standard scale that holds the whole extent', () => {
    // 110 m by 60 m into 400 by 220 mm: 1:286 at least, so 1:500.
    expect(sheetFitScale({ min: [0, 0], max: [110000, 60000] }, { w: 400, h: 220 })).toBe(500);
    expect(sheetFitScale({ min: [0, 0], max: [30000, 20000] }, { w: 400, h: 220 })).toBe(100);
  });

  it('says when a fixed scale doesn\'t fit, and the paper that would', () => {
    const l = site();
    const v = sheetView(l, newSheet({ paper: 'A3', scale: 200 }));
    expect(v.fits).toBe(false);
    expect(v.fitsOn).toBe('A2');
    const fit = sheetView(l, newSheet({ paper: 'A3', scale: 0 }));
    expect(fit).toMatchObject({ fits: true, fitted: true, scale: 500 });
  });

  it('frames only what the sheet shows', () => {
    const l = site();
    // Without the road the building alone fits A3 at 1:250.
    expect(sheetView(l, newSheet({ paper: 'A3', hiddenTypes: ['road'] })).scale).toBe(250);
  });

  it('picks a round scale bar no longer than 50 mm on paper', () => {
    expect(scaleBarLength(200, 'metric')).toEqual({ planMm: 10000, label: '10 m', divisions: 5 });
    expect(scaleBarLength(500, 'metric')).toEqual({ planMm: 25000, label: '25 m', divisions: 5 });
    expect(scaleBarLength(200, 'imperial').label).toBe('25 ft');
  });
});

describe('legend and saving', () => {
  it('lists each element and zone type drawn once', () => {
    const l = site();
    expect(legendEntries(l, {}).map((e) => e.label)).toEqual(['Building', 'Chilled zone', 'Racking run', 'Road']);
    expect(legendEntries(l, { hiddenTypes: ['road', 'zone'] }).map((e) => e.label)).toEqual(['Building', 'Racking run']);
  });

  it('keeps sheets and revisions in a valid layout', () => {
    const l = site();
    l.sheets = [newSheet({ title: 'Racking layout', drawnBy: 'DF', hiddenTypes: ['road'], center: [36000, 24000] })];
    l.revisions = [{ number: 'A', date: '2026-12-05', by: 'DF', description: 'First issue' }];
    expect(validateSchema(l)).toEqual([]);
    l.revisions[0].date = '5 Dec';
    expect(validateSchema(l).length).toBeGreaterThan(0);
  });
});
