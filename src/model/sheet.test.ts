import { describe, expect, it } from 'vitest';
import {
  type Layout, type Point, COMPANY_W, PANEL_TITLE_H, PAPERS, PLAN_SHARE, STRIP_H, addElement, createLayout, hasCompanyBlock, sheetFitScale, legendEntries, newSheet, paperSize, scaleBarLength, sheetLayout, sheetView, titleBlockWidth,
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

describe('a company\'s title block and views beside the plan', () => {
  it('widens the title block for a company of its own', () => {
    expect(hasCompanyBlock(undefined)).toBe(false);
    expect(hasCompanyBlock({ note: 'Not for construction' })).toBe(false);
    expect(hasCompanyBlock({ company: 'Acme Storage' })).toBe(true);
    const plain = sheetLayout({ paper: 'A3', orientation: 'landscape' }, { revisions: 1, legendEntries: 4 });
    const own = sheetLayout({ paper: 'A3', orientation: 'landscape' }, { revisions: 1, legendEntries: 4, titleBlockW: titleBlockWidth({ company: 'Acme Storage' }) });
    expect(plain.company).toBeNull();
    expect(own.company).toEqual({ x: own.titleBlock.x, y: own.titleBlock.y, w: COMPANY_W, h: STRIP_H });
    expect(own.titleBlock.w).toBe(plain.titleBlock.w + COMPANY_W);
    // The revisions move left to make room.
    expect(own.revisions!.x).toBe(plain.revisions!.x - COMPANY_W);
  });

  it('keeps the whole legend on an A3 with a company\'s title block, in the strip above when it won\'t fit beside', () => {
    const tbW = titleBlockWidth({ company: 'Acme Storage' });
    // 25 entries want three columns; beside a company's title block and the revisions there's room for one.
    const s = sheetLayout({ paper: 'A3', orientation: 'landscape' }, { revisions: 1, legendEntries: 25, titleBlockW: tbW });
    expect(s.legendColumns * s.legendRows).toBeGreaterThanOrEqual(25);
    expect(s.legend!.y).toBe(s.titleBlock.y - STRIP_H);
    expect(s.drawing.h).toBe(s.frame.h - 2 * STRIP_H);
    // A legend that fits beside stays there, and the drawing keeps its height.
    const few = sheetLayout({ paper: 'A3', orientation: 'landscape' }, { revisions: 1, legendEntries: 8, titleBlockW: tbW });
    expect(few.legendColumns).toBe(1);
    expect(few.legend!.y).toBe(few.titleBlock.y);
    expect(few.drawing.h).toBe(few.frame.h - STRIP_H);
    // Without the company's part, three columns fit beside.
    const plain = sheetLayout({ paper: 'A3', orientation: 'landscape' }, { revisions: 1, legendEntries: 25 });
    expect(plain.legendColumns).toBe(3);
    expect(plain.legend!.y).toBe(plain.titleBlock.y);
  });

  it('puts views in a column right of the plan on landscape, and in a row below it on portrait', () => {
    const land = sheetLayout({ paper: 'A3', orientation: 'landscape', panels: [{ kind: 'elevation', runId: 'r' }, { kind: '3d' }] }, { revisions: 0, legendEntries: 0 });
    expect(land.plan.w).toBeCloseTo(land.drawing.w * PLAN_SHARE);
    expect(land.panels).toHaveLength(2);
    expect(land.panels[0].rect.x).toBeCloseTo(land.plan.x + land.plan.w);
    expect(land.panels[1].rect.y).toBeCloseTo(land.panels[0].rect.y + land.panels[0].rect.h);
    expect(land.panels[0].view.h).toBeLessThan(land.panels[0].rect.h - PANEL_TITLE_H + 0.01);
    const port = sheetLayout({ paper: 'A3', orientation: 'portrait', panels: [{ kind: '3d' }] }, { revisions: 0, legendEntries: 0 });
    expect(port.plan.h).toBeCloseTo(port.drawing.h * PLAN_SHARE);
    expect(port.panels[0].rect.y).toBeCloseTo(port.plan.y + port.plan.h);
    expect(port.panels[0].rect.w).toBeCloseTo(port.drawing.w);
  });

  it('fits the plan to its own part of the sheet', () => {
    const l = createLayout({ name: 'Fit' });
    addElement(l, { type: 'building', outline: [[0, 0], [60000, 0], [60000, 30000], [0, 30000]], heightMm: 10000 });
    const alone = sheetView(l, newSheet());
    const beside = sheetView(l, newSheet({ panels: [{ kind: '3d' }] }));
    expect(beside.scale).toBeGreaterThan(alone.scale);
  });
});
