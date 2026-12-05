import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { loadLibrary } from '../../mcp/src/library';
import { checkComponents } from '../../scripts/component-check';
import { addElement, createLayout, sceneModels } from './index';

const lib = loadLibrary('components');

describe('component library', () => {
  // The same checks as `npm run check:components`.
  const report = checkComponents('components');

  it('has no problems', () => {
    expect(report.problems).toEqual([]);
    expect(report.files).toBeGreaterThan(50);
  });

  it('finds the problems a contributor could make', () => {
    const dir = mkdtempSync(join(tmpdir(), 'finndraw-components-'));
    mkdirSync(join(dir, 'racking'));
    mkdirSync(join(dir, 'doors'));
    const good = JSON.parse(readFileSync('components/racking/selective-pallet.eu.json', 'utf8'));
    writeFileSync(join(dir, 'racking', 'a.json'), JSON.stringify(good));
    // The same id again, in the wrong folder, with no sources, a clearance with no source and a pallet that isn't there.
    writeFileSync(join(dir, 'doors', 'b.json'), JSON.stringify({ ...good, sources: [], clearances: [{ name: 'Gap', valueMm: 75, source: ' ', confirmed: false }], defaults: { ...good.defaults, palletComponentId: 'pallet.nope' } }));
    writeFileSync(join(dir, 'racking', 'c.json'), '{ not json');
    writeFileSync(join(dir, 'racking', 'd.json'), JSON.stringify({ id: 'racking.bad', family: 'racking', name: 'Bad', regions: ['mars'], defaults: {} }));
    const r = checkComponents(dir);
    const text = r.problems.join('\n');
    expect(text).toMatch(/doors\/b\.json: a racking component belongs in components\/racking\//);
    expect(text).toMatch(/id racking\.selective-pallet\.eu is already used by (racking\/a|doors\/b)\.json/);
    expect(text).toMatch(/doors\/b\.json: no sources/);
    expect(text).toMatch(/clearance "Gap" has no source/);
    expect(text).toMatch(/pallet pallet\.nope isn't in the library/);
    expect(text).toMatch(/racking\/c\.json: not valid JSON/);
    expect(text).toMatch(/racking\/d\.json: .*regions/);
    expect(r.unconfirmed.some((u) => u.includes('Gap 75 mm'))).toBe(true);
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
