import { readFileSync } from 'node:fs';
import { existsSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';
import { jsonFiles, loadLibrary } from '../../mcp/src/library';
import { addElement, createLayout, type ElementInput, type Point, sceneModels, validateComponent, validateSchema } from './index';

const files = jsonFiles('components');
const lib = loadLibrary('components');

describe('component library', () => {
  it.each(files.map((f) => [relative('components', f), f]))('%s matches the component schema', (_name, file) => {
    const data = JSON.parse(readFileSync(file, 'utf8'));
    expect(validateComponent(data)).toEqual([]);
    // The file sits in the folder for its family.
    const folder = relative('components', file).split('/')[0];
    const family = { racking: 'racking', doors: 'door', levellers: 'leveller', shelters: 'shelter', restraints: 'restraint', picking: 'picking', pallets: 'pallet', yard: 'yard', structure: 'structure', trucks: 'truck', 'cold-room': 'cold_room', mezzanines: 'mezzanine', conveyors: 'conveyor', equipment: 'equipment', areas: 'area', vehicles: 'vehicle' }[folder];
    expect(data.family).toBe(family);
  });

  it('has unique ids', () => {
    const ids = lib.map((c) => c.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('only refers to pallets and levellers that exist', () => {
    for (const c of lib) {
      const p = c.defaults.palletComponentId as string | undefined;
      const l = c.defaults.levellerComponentId as string | undefined;
      if (p) expect(lib.find((x) => x.id === p)?.family, `${c.id} pallet`).toBe('pallet');
      if (l) expect(lib.find((x) => x.id === l)?.family, `${c.id} leveller`).toBe('leveller');
    }
  });

  it('makes valid elements from every placeable component', () => {
    const layout = createLayout();
    const outline: Point[] = [[0, 0], [50000, 0], [50000, 30000], [0, 30000]];
    addElement(layout, { type: 'building', id: 'b', outline });
    const placed: Record<string, Partial<ElementInput>> = {
      door: { buildingId: 'b', edge: 0, offsetMm: 10000 },
      road: { points: [[0, -10000], [50000, -10000]] },
      zone: { name: 'z', polygon: outline },
      area: { polygon: [[1000, 1000], [5000, 1000], [5000, 4000], [1000, 4000]] },
      wall: { start: [1000, 20000], end: [9000, 20000] },
      conveyor: { points: [[2000, 25000], [9000, 25000]] },
      kerb: { points: [[0, -20000], [50000, -20000]] },
    };
    for (const c of lib.filter((x) => x.elementType)) {
      const extra = placed[c.elementType!] ?? {};
      const input = { type: c.elementType!, componentId: c.id, position: [1000, 1000], origin: [1000, 1000], ...extra } as ElementInput;
      // Only pass the position fields the element type has.
      if (!['racking_run', 'gate', 'parking', 'trailer_bays', 'marshalling_lanes', 'column', 'mezzanine', 'equipment'].includes(c.elementType!)) delete input.position;
      if (c.elementType !== 'column_grid') delete input.origin;
      addElement(layout, input, lib);
    }
    expect(validateSchema(layout)).toEqual([]);
  });

  it('names glTF models that exist beside the component and are glTF 2.0 with their data inside', () => {
    const withModels = files.map((f) => ({ f, c: JSON.parse(readFileSync(f, 'utf8')) })).filter(({ c }) => c.model);
    expect(withModels.length).toBeGreaterThan(0);
    for (const { f, c } of withModels) {
      if (/^https:\/\//.test(c.model.gltf)) continue;
      const path = join(dirname(f), c.model.gltf);
      expect(existsSync(path), `${c.id}: ${path}`).toBe(true);
      const g = JSON.parse(readFileSync(path, 'utf8'));
      expect(g.asset.version).toBe('2.0');
      for (const b of g.buffers) {
        expect(b.uri.startsWith('data:application/octet-stream;base64,')).toBe(true);
        expect(Buffer.from(b.uri.split(',')[1], 'base64').length).toBe(b.byteLength);
      }
      // Every position accessor carries its bounds, which loaders use to size the model.
      for (const m of g.meshes) for (const p of m.primitives) expect(g.accessors[p.attributes.POSITION].min).toHaveLength(3);
    }
  });

  it('places a component\'s model at the element, stretched to its size', () => {
    const layout = createLayout();
    addElement(layout, { type: 'equipment', id: 'pb', componentId: 'equipment.packing-bench.eu', position: [1000, 2000], rotationDeg: 90 }, lib);
    addElement(layout, { type: 'equipment', id: 'ch', componentId: 'equipment.charger.global', position: [5000, 2000] }, lib);
    expect(sceneModels(layout, lib)).toEqual([
      { elementId: 'pb', componentId: 'equipment.packing-bench.eu', gltf: 'packing-bench.gltf', center: [1000, 2000], size: [1800, 800, 900], rotationDeg: 90 },
    ]);
  });
});
