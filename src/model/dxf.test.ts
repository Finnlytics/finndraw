import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  type CadUnderlay, addElement, cadCorners, cadImport, cadSegments, cadSnapPoints, checkLayout, checkScale, createLayout, deriveWms, drawingUnits,
  dxfText, layoutWithoutExtras, minRect, outlines, readDxf, scaleCad, sceneSolids, splinePoints, straightenCad, suggestLayerUse, validateSchema,
} from './index';

const file = (name: string) => readFileSync(new URL(`../../samples/dxf/${name}`, import.meta.url), 'utf8');

/** A DXF from group code and value pairs, with just an ENTITIES section. */
const entities = (...ents: (string | number)[][]) =>
  ['0', 'SECTION', '2', 'ENTITIES', ...ents.flat().map(String), '0', 'ENDSEC', '0', 'EOF'].join('\n');

describe('reading DXF', () => {
  it('reads the units, layers and entities of a drawing in millimetres', () => {
    const d = readDxf(file('small-warehouse.dxf'));
    expect(d.insUnits).toBe(4);
    expect(d.version).toBe('AC1015');
    expect(d.layers.map((l) => l.name)).toEqual(['A-WALL', 'A-WALL-PART', 'S-COLS', 'A-DOOR', 'A-TEXT', 'A-DIMS', 'TITLE']);
    expect(d.layers.find((l) => l.name === 'TITLE')?.off).toBe(true);
    // Paper space is left out; the hatch is skipped and counted.
    expect(d.counts.LINE).toBe(3);
    expect(d.skipped).toEqual({ HATCH: 1 });
    expect(d.bounds).toEqual({ min: [-5000, -8000], max: [53000, 35000] });
    expect(drawingUnits(d)).toMatchObject({ name: 'millimetres', mmPerUnit: 1, from: 'file' });
  });

  it('expands a block inserted as an array, on the insert\'s layer', () => {
    const d = readDxf(file('small-warehouse.dxf'));
    const cols = d.prims.filter((p) => p.layer === 'S-COLS' && p.kind === 'path' && p.closed);
    expect(cols).toHaveLength(6);
    const centres = cols.map((p) => p.kind === 'path' ? [(p.points[0][0] + p.points[2][0]) / 2, (p.points[0][1] + p.points[2][1]) / 2] : []);
    expect(centres).toContainEqual([12000, 10000]);
    expect(centres).toContainEqual([36000, 20000]);
    // Each insert of the array is its own group, so the import can make one column of each.
    expect(new Set(d.prims.filter((p) => p.layer === 'S-COLS').map((p) => p.group)).size).toBe(6);
  });

  it('reads dimensions for checking the scale, with any figure written on them', () => {
    const d = readDxf(file('small-warehouse.dxf'));
    expect(d.dimensions).toHaveLength(2);
    expect(d.dimensions[0]).toMatchObject({ distance: 48000, measured: 48000, text: undefined });
    expect(d.dimensions[1]).toMatchObject({ distance: 30000, text: '30000' });
  });

  it('reads old style polylines with bulges, ellipses, splines and MTEXT, in a drawing with no units', () => {
    const d = readDxf(file('yard-in-metres.dxf'));
    expect(d.insUnits).toBeUndefined();
    const edge = d.prims.find((p) => p.layer === 'YARD');
    expect(edge?.kind).toBe('path');
    // The rounded corner is a quarter circle of radius 10 about (70, 40).
    const pts = edge!.kind === 'path' ? edge!.points : [];
    expect(pts.length).toBeGreaterThan(6);
    const arc = pts.filter((p) => p[0] < 80 && p[0] > 70 && p[1] > 40);
    expect(arc.length).toBeGreaterThan(8);
    for (const p of arc) expect(Math.hypot(p[0] - 70, p[1] - 40)).toBeCloseTo(10, 4);
    const ellipse = d.prims.filter((p) => p.layer === 'KERBS' && p.kind === 'path');
    expect(ellipse).toHaveLength(2);
    const texts = d.prims.filter((p) => p.kind === 'text').map((p) => p.kind === 'text' && p.text);
    expect(texts).toEqual(['YARD', 'GATE IN']);
    expect(drawingUnits(d)).toMatchObject({ name: 'metres', from: 'guess' });
  });

  it('reads feet, nested blocks turned with their insert, and a mirrored arc', () => {
    const d = readDxf(file('store-in-feet.dxf'));
    expect(drawingUnits(d)).toMatchObject({ name: 'feet', mmPerUnit: 304.8 });
    const shelves = d.prims.filter((p) => p.layer === 'FIXTURES');
    expect(shelves).toHaveLength(2);
    // Turned 90°: the second shelf, 4 ft along the block, is 4 ft up from the insert at (20, 20).
    const ys = shelves.flatMap((p) => p.kind === 'path' ? p.points.map((q) => Math.round(q[1] * 1000) / 1000) : []);
    expect(Math.min(...ys)).toBe(20);
    expect(Math.max(...ys)).toBe(28);
    // The arc about (10, 0) with the extrusion pointing down is mirrored: it lies at x = -10 and below.
    const arc = d.prims.find((p) => p.layer === 'WALLS' && p.kind === 'path' && !p.closed);
    const xs = arc!.kind === 'path' ? arc!.points.map((q) => q[0]) : [];
    expect(Math.max(...xs)).toBeLessThan(-6.9);
  });

  it('reads LINE, CIRCLE, ARC, TEXT and LWPOLYLINE written by hand', () => {
    const d = readDxf(entities(
      [0, 'LINE', 8, 'L', 10, 0, 20, 0, 11, 10, 21, 0],
      [0, 'CIRCLE', 8, 'C', 10, 5, 20, 5, 40, 2],
      [0, 'ARC', 8, 'C', 10, 0, 20, 0, 40, 1, 50, 0, 51, 90],
      [0, 'TEXT', 8, 'T', 10, 1, 20, 2, 40, 0.5, 1, 'Dock %%d', 50, 90],
      [0, 'LWPOLYLINE', 8, 'P', 90, 2, 70, 0, 10, 0, 20, 0, 10, 0, 20, 5],
      [0, 'POINT', 8, 'P', 10, 0, 20, 0],
    ));
    expect(d.prims.map((p) => p.kind)).toEqual(['path', 'circle', 'path', 'text', 'path']);
    const arc = d.prims[2];
    expect(arc.kind === 'path' && arc.points[arc.points.length - 1].map((v) => Math.round(v * 1e6) / 1e6)).toEqual([0, 1]);
    expect(d.prims[3]).toMatchObject({ text: 'Dock °', rotationDeg: 90, height: 0.5 });
    expect(d.skipped).toEqual({ POINT: 1 });
  });

  it('turns MTEXT formatting and DXF symbols into plain text', () => {
    expect(dxfText('{\\fArial|b1;Cold store}\\Pzone %%p2', true)).toBe('Cold store\nzone ±2');
    expect(dxfText('\\U+00D8400')).toBe('Ø400');
  });

  it('samples a B-spline from its control points, through its ends', () => {
    const pts = splinePoints([[0, 0], [1, 2], [3, 2], [4, 0]], [0, 0, 0, 0, 1, 1, 1, 1], 3);
    expect(pts[0]).toEqual([0, 0]);
    expect(pts[pts.length - 1][0]).toBeCloseTo(4, 6);
    expect(Math.max(...pts.map((p) => p[1]))).toBeCloseTo(1.5, 2);
  });

  it('refuses binary DXF, DWG and files that aren\'t DXF, saying why', () => {
    expect(() => readDxf('AutoCAD Binary DXF\r\n\x1a\0')).toThrow(/binary DXF/);
    expect(() => readDxf('AC1032\0\0\0')).toThrow(/DWG/);
    expect(() => readDxf('hello\nworld')).toThrow(/isn't a DXF/);
    expect(() => readDxf('0\nEOF')).toThrow(/no sections/);
  });
});

describe('the scale of a drawing', () => {
  it('agrees when the dimensions read as the drawing\'s own lengths', () => {
    const d = readDxf(file('small-warehouse.dxf'));
    const c = checkScale(d, 1);
    expect(c.sizeMm).toEqual([58000, 43000]);
    expect(c.notes.every((n) => n.level === 'ok')).toBe(true);
    expect(c.notes[1].text).toMatch(/2 of 2 dimensions match/);
  });

  it('says when a scale makes the drawing too small or too big for a site', () => {
    const d = readDxf(file('small-warehouse.dxf'));
    expect(checkScale(d, 0.01).notes[0]).toMatchObject({ level: 'warning' });
    expect(checkScale(d, 1000).notes[0].text).toMatch(/big for a site/);
  });

  it('reads dimensions in millimetres on a drawing in metres as a match at the right scale', () => {
    const d = readDxf(file('yard-in-metres.dxf'));
    const right = checkScale(d, 1000);
    expect(right.notes[1].text).toMatch(/2 of 2 dimensions match.*millimetres/);
    // Read wrongly as millimetres, the figures are a thousand times the lengths: they say metres.
    const wrong = checkScale(d, 1);
    expect(wrong.notes.some((n) => n.level === 'warning')).toBe(true);
    expect(wrong.suggestedMmPerUnit).toBe(1000);
  });

  it('guesses metres or millimetres from the size when the file has no units', () => {
    const d = readDxf(entities([0, 'LINE', 8, '0', 10, 0, 20, 0, 11, 72000, 21, 0]));
    expect(drawingUnits(d)).toMatchObject({ name: 'millimetres', from: 'guess' });
    const m = readDxf(entities([0, 'LINE', 8, '0', 10, 0, 20, 0, 11, 72, 21, 0]));
    expect(drawingUnits(m).name).toBe('metres');
  });
});

describe('importing a drawing', () => {
  it('suggests walls and columns from layer names, and leaves out Defpoints and layers that are off', () => {
    expect(suggestLayerUse('A-WALL')).toBe('walls');
    expect(suggestLayerUse('S-COLS')).toBe('columns');
    expect(suggestLayerUse('Columns')).toBe('columns');
    expect(suggestLayerUse('A-WALL-PATT')).toBe('lines');
    expect(suggestLayerUse('Colour fill')).toBe('lines');
    expect(suggestLayerUse('Defpoints')).toBe('skip');
    expect(suggestLayerUse('A-TEXT', true)).toBe('skip');
  });

  it('makes an underlay of the lines, walls from pairs of wall faces and a column per block', () => {
    const d = readDxf(file('small-warehouse.dxf'));
    const out = cadImport(d, { fileName: 'small-warehouse.dxf', mmPerUnit: 1, unitsName: 'millimetres', unitsFrom: 'file', position: [0, 0] });
    // The building's two faces pair up into four walls 250 thick, along the middle of the wall.
    const thick = out.walls.filter((w) => w.thicknessMm === 250);
    expect(thick).toHaveLength(4);
    const ends = thick.map((w) => [w.start as number[], w.end as number[]].sort((a, b) => a[0] - b[0] || a[1] - b[1]));
    expect(ends).toContainEqual([[5000, 8125], [53000, 8125]]);
    const part = out.walls.filter((w) => w.thicknessMm === 150);
    expect(part).toHaveLength(1);
    expect([part[0].start, part[0].end]).toEqual([[250 + 5000, 22075 + 8000], [30000 + 5000, 22075 + 8000]]);
    expect(out.columns).toHaveLength(6);
    expect(out.columns[0]).toMatchObject({ widthMm: 400, depthMm: 400, position: [12000 + 5000, 10000 + 8000] });
    // The title block is on a layer that's off, so it's left out; the rest is kept to trace over.
    const u = out.underlay as unknown as CadUnderlay;
    expect(u.layers.map((l) => l.name)).not.toContain('TITLE');
    expect(u.source).toEqual({ fileName: 'small-warehouse.dxf', units: 'millimetres', unitsFrom: 'file', origin: [-5000, -8000] });
    expect(out.report.join(' ')).toMatch(/4|5 walls/);
  });

  it('keeps a column turned as it is drawn, and leaves square ones square', () => {
    // A 600 by 400 column turned 30°, and a 400 square one, as closed outlines on a column layer.
    const turned = [[-300, -200], [300, -200], [300, 200], [-300, 200]].map(([x, y]) => {
      const r = Math.PI / 6;
      return [10000 + x * Math.cos(r) - y * Math.sin(r), 5000 + x * Math.sin(r) + y * Math.cos(r)];
    });
    const d = readDxf(entities(
      [0, 'LWPOLYLINE', 8, 'S-COLS', 90, 4, 70, 1, ...turned.flatMap(([x, y]) => [10, x, 20, y])],
      [0, 'LWPOLYLINE', 8, 'S-COLS', 90, 4, 70, 1, 10, 19800, 20, 4800, 10, 20200, 20, 4800, 10, 20200, 20, 5200, 10, 19800, 20, 5200],
    ));
    const out = cadImport(d, { mmPerUnit: 1, unitsName: 'millimetres', unitsFrom: 'file', position: [0, 0] });
    expect(out.columns).toHaveLength(2);
    const [a, b] = out.columns as unknown as { widthMm: number; depthMm: number; rotationDeg?: number; position: number[] }[];
    expect(a.widthMm).toBeCloseTo(600, 0);
    expect(a.depthMm).toBeCloseTo(400, 0);
    expect(a.rotationDeg).toBeCloseTo(30, 1);
    expect(b).toMatchObject({ widthMm: 400, depthMm: 400 });
    expect(b.rotationDeg).toBeUndefined();
    const l = createLayout();
    for (const c of out.columns) addElement(l, c);
    expect(validateSchema(l)).toEqual([]);
    // Its outline on the plan is turned too: a corner 30° round from the x axis.
    const [poly] = outlines(l, l.elements[0]);
    expect(Math.max(...poly.map((p) => p[1])) - a.position[1]).toBeCloseTo(300 * Math.sin(Math.PI / 6) + 200 * Math.cos(Math.PI / 6), 0);
  });

  it('finds the smallest rectangle round a shape, turned no more than 45°', () => {
    expect(minRect([[0, 0], [10, 0], [10, 5], [0, 5]])).toMatchObject({ widthMm: 10, depthMm: 5, rotationDeg: 0, center: [5, 2.5] });
    // A diamond is a square turned 45°; the turn comes back within -45 to 45.
    const r = minRect([[0, -5], [5, 0], [0, 5], [-5, 0]]);
    expect(Math.abs(r.rotationDeg)).toBeCloseTo(45, 6);
    expect(r.widthMm).toBeCloseTo(Math.SQRT2 * 5, 6);
    // Turned -20°.
    const t = (x: number, y: number) => { const a = (-20 * Math.PI) / 180; return [x * Math.cos(a) - y * Math.sin(a), x * Math.sin(a) + y * Math.cos(a)] as [number, number]; };
    const q = minRect([t(-4, -1), t(4, -1), t(4, 1), t(-4, 1)]);
    expect(q.rotationDeg).toBeCloseTo(-20, 6);
    expect([q.widthMm, q.depthMm].map((x) => Math.round(x))).toEqual([8, 2]);
  });

  it('follows the person\'s choice of what each layer becomes', () => {
    const d = readDxf(file('small-warehouse.dxf'));
    const out = cadImport(d, { mmPerUnit: 1, unitsName: 'millimetres', unitsFrom: 'file', position: [0, 0], layerUse: { 'A-WALL': 'lines', 'S-COLS': 'skip', TITLE: 'lines' } });
    expect(out.walls).toHaveLength(1);
    expect(out.columns).toHaveLength(0);
    const u = out.underlay as unknown as CadUnderlay;
    expect(u.layers.map((l) => l.name)).toContain('TITLE');
    expect(u.layers.map((l) => l.name)).not.toContain('S-COLS');
  });

  it('is a valid layout element that the checks, the 3D model and FinnWMS leave out', () => {
    const d = readDxf(file('yard-in-metres.dxf'));
    const units = drawingUnits(d);
    const out = cadImport(d, { mmPerUnit: units.mmPerUnit, unitsName: units.name, unitsFrom: units.from, position: [1000, 2000] });
    const l = createLayout();
    const u = addElement(l, out.underlay!) as CadUnderlay;
    expect(validateSchema(l)).toEqual([]);
    expect(u.id).toMatch(/^cad_/);
    expect(u.opacity).toBe(0.7);
    // The drawing's bottom left corner lands at the position, 80 by 50 m.
    expect(cadCorners(u)[0]).toEqual([1000, 2000]);
    expect(cadCorners(u)[2]).toEqual([81000, 52000]);
    expect(outlines(l, u)).toHaveLength(1);
    expect(sceneSolids(l)).toEqual([]);
    expect(deriveWms(l).zones).toEqual([]);
    expect(checkLayout(l).issues.filter((i) => i.elementId === u.id)).toEqual([]);
    expect(layoutWithoutExtras(l).elements).toEqual([]);
    // Coordinates are kept to the millimetre in the drawing's units: three decimals for metres.
    expect(u.paths.every((p) => p.points.every((v) => Math.abs(v * 1000 - Math.round(v * 1000)) < 1e-6))).toBe(true);
  });

  it('gives line ends and pieces to snap to, on showing layers only', () => {
    const d = readDxf(file('small-warehouse.dxf'));
    const l = createLayout();
    const u = addElement(l, cadImport(d, { mmPerUnit: 1, unitsName: 'millimetres', unitsFrom: 'file', position: [0, 0] }).underlay!) as CadUnderlay;
    expect(cadSnapPoints(u)).toContainEqual([5000, 8000]);
    const all = cadSegments(u).length;
    expect(all).toBeGreaterThan(10);
    u.layers[0].hidden = true;
    expect(cadSegments(u).length).toBeLessThan(all);
    u.hidden = true;
    expect(cadSegments(u)).toEqual([]);
  });

  it('sets the scale from two points and a known length, and straightens it', () => {
    const d = readDxf(file('small-warehouse.dxf'));
    const l = createLayout();
    const u = addElement(l, cadImport(d, { mmPerUnit: 1, unitsName: 'millimetres', unitsFrom: 'file', position: [0, 0] }).underlay!) as CadUnderlay;
    const c = scaleCad(u, [5000, 8000], [53000, 8000], 96000)!;
    expect(c.mmPerUnit).toBe(2);
    expect(c.position).toEqual([5000, 8000].map((v, i) => v + ([0, 0][i] - v) * 2));
    const s = straightenCad(u, [0, 0], [1000, 100])!;
    expect(s.rotationDeg).toBeCloseTo(-5.711, 2);
  });
});
