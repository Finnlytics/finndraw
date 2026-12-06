/**
 * npm run bench: times the model's work on a sample (the Sawley RDC by default, about 40,000 bins),
 * so a change that slows opening, checking or exporting a big site shows up. The plan's and the 3D
 * view's frame times are measured in the browser; the README has both.
 *
 * Run with: npm run bench [-- samples/other.finndraw.json]
 */
import { readFileSync } from 'node:fs';
import { loadLibrary } from '../mcp/src/library';
import { snapTargets } from '../src/editor/snap';
import {
  addAutoDimensions, billOfMaterials, checkLayout, compareLayouts, deriveWms, faceElevation, faceTargets, finnWmsRefusals, followDimensions, layoutText,
  readLayoutFile, sceneSolids, sectionAcross, sectionView, validateWmsExport,
} from '../src/model';
import type { Layout } from '../src/model';

const file = process.argv.slice(2).find((a) => !a.startsWith('-')) ?? 'samples/sawley-rdc.finndraw.json';
const text = readFileSync(file, 'utf8');
const lib = loadLibrary('components');

/** The median of a few runs, in milliseconds, after one to warm up. */
function time<T>(fn: () => T, runs = 5): { ms: number; out: T } {
  let out = fn();
  const t: number[] = [];
  for (let i = 0; i < runs; i++) {
    const s = performance.now();
    out = fn();
    t.push(performance.now() - s);
  }
  t.sort((a, b) => a - b);
  return { ms: t[Math.floor(runs / 2)], out };
}

const open = time(() => {
  const r = readLayoutFile(JSON.parse(text));
  if (!r.ok) throw new Error(r.error);
  return r.layout as Layout;
});
const layout = open.out;
const check = time(() => checkLayout(layout, lib));
const wms = time(() => deriveWms(layout));
const wmsValid = time(() => validateWmsExport(wms.out));
const save = time(() => layoutText(layout));
const solids = time(() => sceneSolids(layout, { loads: true }));
const bom = time(() => billOfMaterials(layout));
const snap = time(() => snapTargets(layout, lib));
const refusals = time(() => finnWmsRefusals(wms.out));
// A section across the middle of the building, looking north, and the face with the most doors, as a sheet draws them.
const bld = layout.elements.find((e) => e.type === 'building');
const midY = bld && bld.type === 'building' ? (Math.min(...bld.outline.map((p) => p[1])) + Math.max(...bld.outline.map((p) => p[1]))) / 2 : 0;
const cut = sectionAcross(layout, 'north', midY);
const section = time(() => sectionView(layout, cut.from, cut.to));
const busiest = faceTargets(layout).sort((a, b) => b.doors - a.doors)[0];
const face = time(() => (busiest ? faceElevation(layout, busiest.target) : null));
const copy = JSON.parse(text) as Layout;
const compare = time(() => compareLayouts(copy, layout));
// Following runs on every change and every frame of a drag, so time it with everything dimensioned.
const dimensioned = JSON.parse(text) as Layout;
for (const e of [...dimensioned.elements]) if (['racking_run', 'aisle', 'building'].includes(e.type)) addAutoDimensions(dimensioned, e.id);
const follow = time(() => followDimensions(dimensioned));
const dims = dimensioned.elements.filter((e) => e.type === 'dimension' && e.forId).length;

const rows: [string, number, string][] = [
  ['Open (parse and check the schema)', open.ms, `${layout.elements.length} elements, ${(text.length / 1024).toFixed(0)} kB`],
  ['Checks (schema, links and standards)', check.ms, `${check.out.issues.length} issues`],
  ['FinnWMS export', wms.ms, `${wms.out.bins.length} bins`],
  ['FinnWMS export against its schema', wmsValid.ms, ''],
  ['Save (layout text)', save.ms, ''],
  ['3D solids (with loads)', solids.ms, `${solids.out.length} solids`],
  ['Bill of materials', bom.ms, `${bom.out.lines.length} lines`],
  ['What FinnWMS would refuse', refusals.ms, `${refusals.out.length} refusals`],
  ['Section across the middle', section.ms, `${section.out.parts.length} parts drawn`],
  ['Face with the most doors', face.ms, busiest ? `${busiest.doors} doors, ${face.out?.parts.length ?? 0} parts` : 'no doors'],
  ['Snap targets', snap.ms, ''],
  ['Compare with a copy', compare.ms, ''],
  ['Dimensions following their elements', follow.ms, `every run, aisle and building dimensioned: ${dims} dimensions`],
];
console.log(file);
for (const [name, ms, note] of rows) console.log(`${name.padEnd(40)} ${ms.toFixed(1).padStart(8)} ms  ${note}`);
