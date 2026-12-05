import { readFileSync } from 'node:fs';
import { relative } from 'node:path';
import { describe, expect, it } from 'vitest';
import { jsonFiles, loadLibrary } from '../../mcp/src/library';
import { addElement, createLayout, type ElementInput, type Point, validateComponent, validateSchema } from './index';

const files = jsonFiles('components');
const lib = loadLibrary('components');

describe('component library', () => {
  it.each(files.map((f) => [relative('components', f), f]))('%s matches the component schema', (_name, file) => {
    const data = JSON.parse(readFileSync(file, 'utf8'));
    expect(validateComponent(data)).toEqual([]);
    // The file sits in the folder for its family.
    const folder = relative('components', file).split('/')[0];
    const family = { racking: 'racking', doors: 'door', levellers: 'leveller', pallets: 'pallet', yard: 'yard', structure: 'structure', trucks: 'truck', 'cold-room': 'cold_room', mezzanines: 'mezzanine', conveyors: 'conveyor', equipment: 'equipment', areas: 'area' }[folder];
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
});
