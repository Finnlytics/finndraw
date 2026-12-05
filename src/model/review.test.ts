// Bugs found in the review of December 2026, each with the test that showed it. Kept together so
// the review is easy to follow; each names the file it's about.
import { describe, expect, it } from 'vitest';
import { loadLibrary } from '../../mcp/src/library';
import {
  type Door, type Layout, type Point, type Zone, addElement, billOfMaterials, cadImport, createLayout, layoutText, mappingStudyInput,
  readDxf, standardsChecks, validateSchema, whoLoggerHeights,
} from './index';

const lib = loadLibrary('components');
const rect = (x0: number, y0: number, x1: number, y1: number): Point[] => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
function site(): Layout {
  const l = createLayout({ name: 'Review' });
  l.site.region = 'uk';
  addElement(l, { type: 'building', id: 'b', outline: rect(0, 0, 60000, 40000), heightMm: 10000 });
  return l;
}
const flagged = (l: Layout, check: string) => standardsChecks(l, lib).issues.filter((i) => i.check === check);
const dxf = (...lines: string[]) => lines.join('\n');

describe('cad.ts: a drawing in metres', () => {
  it('keeps its coordinates to the millimetre, and small circles above nothing', () => {
    const d = readDxf(dxf('0', 'SECTION', '2', 'HEADER', '9', '$INSUNITS', '70', '6', '0', 'ENDSEC', '0', 'SECTION', '2', 'ENTITIES',
      '0', 'LINE', '8', 'A', '10', '0', '20', '0', '11', '12.345', '21', '0',
      '0', 'CIRCLE', '8', 'A', '10', '5', '20', '5', '40', '0.2',
      '0', 'ENDSEC', '0', 'EOF'));
    const out = cadImport(d, { mmPerUnit: 1000, unitsName: 'metres', unitsFrom: 'file', position: [0, 0] });
    const u = out.underlay as unknown as { paths: { points: number[] }[]; circles: { radius: number }[] };
    expect(u.paths[0].points[2]).toBeCloseTo(12.345, 3);
    expect(u.circles[0].radius).toBeCloseTo(0.2, 3);
    const l = createLayout();
    addElement(l, out.underlay!);
    expect(validateSchema(l)).toEqual([]);
  });
});

describe('dxf.ts: flags written the way AutoCAD writes them', () => {
  it('leaves out paper space entities when the flag is padded', () => {
    const d = readDxf(dxf('  0', 'SECTION', '  2', 'ENTITIES',
      '  0', 'LINE', '  8', 'A', ' 67', '     1', ' 10', '0', ' 20', '0', ' 11', '10', ' 21', '0',
      '  0', 'ENDSEC', '  0', 'EOF'));
    expect(d.prims).toHaveLength(0);
  });

  it('draws an ellipse seen from below (extrusion z of -1) on the right side', () => {
    const d = readDxf(dxf('0', 'SECTION', '2', 'ENTITIES',
      '0', 'ELLIPSE', '8', 'A', '10', '0', '20', '0', '11', '10', '21', '0', '40', '0.5', '41', '0', '42', String(Math.PI / 2), '210', '0', '220', '0', '230', '-1',
      '0', 'ENDSEC', '0', 'EOF'));
    const p = (d.prims[0] as unknown as { points: Point[] }).points;
    expect(p[p.length - 1][0]).toBeCloseTo(0, 3);
    expect(p[p.length - 1][1]).toBeCloseTo(-5, 3);
  });
});

describe('serialise.ts: text in names', () => {
  it('writes a name with numbers in brackets as it is', () => {
    const l = createLayout({ name: 'Bays [1, 2] reserved' });
    const text = layoutText(l);
    expect(JSON.parse(text).name).toBe('Bays [1, 2] reserved');
  });
});

describe('ops.ts: doors that aren\'t dock doors', () => {
  it('get no shelter, leveller or dock sill, from a component or from their type alone', () => {
    const l = site();
    const hs = addElement(l, { type: 'door', componentId: 'cold-room.door-high-speed.global', buildingId: 'b', edge: 0, offsetMm: 5000 }, lib) as Door;
    const cr = addElement(l, { type: 'door', doorType: 'cold_room', buildingId: 'b', edge: 0, offsetMm: 15000 }, lib) as Door;
    for (const d of [hs, cr]) {
      expect(d.shelter).toBeFalsy();
      expect(d.leveller).toBeNull();
      expect(d.sillHeightMm).toBe(0);
    }
    expect(cr.widthMm).toBe(1000);
    const docks = billOfMaterials(l).lines.filter((x) => /shelter|leveller/i.test(x.item));
    expect(docks).toEqual([]);
  });
});

describe('checks.ts: racking that touches', () => {
  it('flags a run flush against the inside face of a wall', () => {
    const l = site();
    // The north wall's inside face is at 39,750; a 1,100 deep run at 38,650 backs onto it.
    addElement(l, { type: 'racking_run', id: 'r', position: [10000, 38650], rotationDeg: 0, bays: 4 });
    expect(flagged(l, 'racking.wall')).toHaveLength(1);
    expect(flagged(l, 'racking.overlap')).toEqual([]);
  });

  it('flags a run touching a column', () => {
    const l = site();
    addElement(l, { type: 'racking_run', id: 'r', position: [10000, 20000], rotationDeg: 0, bays: 4 });
    addElement(l, { type: 'column', id: 'c', position: [12000, 21300], widthMm: 400, depthMm: 400, heightMm: 10000 });
    expect(flagged(l, 'racking.column')).toHaveLength(1);
  });

  it('flags two runs standing back to back with no flue between them', () => {
    const l = site();
    (l.elements[0] as { sprinklers?: unknown }).sprinklers = { deflectorHeightMm: 9500 };
    addElement(l, { type: 'racking_run', id: 'r1', position: [10000, 10000], rotationDeg: 0, bays: 10, uprightHeightMm: 6000 });
    addElement(l, { type: 'racking_run', id: 'r2', position: [37000, 12200], rotationDeg: 180, bays: 10, uprightHeightMm: 6000 });
    const f = flagged(l, 'sprinkler.flue').filter((i) => i.message.includes('back to back'));
    expect(f).toHaveLength(1);
    expect(f[0].message).toContain('with 0 mm between them');
  });
});

describe('standards.ts: logger heights for a 5 m ceiling', () => {
  it('puts one near the top, so the study passes its own height check', () => {
    expect(whoLoggerHeights(5000)).toEqual([300, 1800, 3600, 4400]);
    for (const ceiling of [4000, 5000, 6000, 6800, 8600, 12000]) {
      const hs = whoLoggerHeights(ceiling);
      expect(hs[hs.length - 1], `${ceiling}`).toBeGreaterThanOrEqual(ceiling - 1200);
    }
    const l = site();
    (l.elements[0] as { heightMm: number }).heightMm = 5000;
    const z = addElement(l, { type: 'zone', id: 'z', name: 'Cold', zoneType: 'chilled', polygon: rect(1000, 1000, 9000, 9000) }) as Zone;
    addElement(l, mappingStudyInput(l, z, { doors: false }));
    expect(flagged(l, 'mapping.heights')).toEqual([]);
  });
});

describe('bom.ts: metres added up', () => {
  it('come to a tenth of a metre, not 0.30000000000000004', () => {
    const l = site();
    addElement(l, { type: 'conveyor', conveyorType: 'roller', points: [[0, 0], [100, 0]], widthMm: 600, heightMm: 800 });
    addElement(l, { type: 'conveyor', conveyorType: 'roller', points: [[0, 0], [200, 0]], widthMm: 600, heightMm: 800 });
    expect(billOfMaterials(l).lines.find((x) => x.item === 'Roller conveyor')!.quantity).toBe(0.3);
  });
});
