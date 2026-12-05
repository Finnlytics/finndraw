// Checks the component library: what `npm run check:components` runs, and what the component
// tests run, so a contributor sees the same problems before a pull request as the tests do.

import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { jsonFiles } from '../mcp/src/library';
import type { ComponentDef } from '../src/model/components';
import { addElement, createLayout, type ElementInput, type Point, validateComponent, validateSchema } from '../src/model/index';

/** The folder each family's components go in. */
export const FAMILY_FOLDERS: Record<string, string> = {
  racking: 'racking', doors: 'door', levellers: 'leveller', shelters: 'shelter', restraints: 'restraint', picking: 'picking',
  pallets: 'pallet', yard: 'yard', structure: 'structure', trucks: 'truck', 'cold-room': 'cold_room', mezzanines: 'mezzanine',
  conveyors: 'conveyor', equipment: 'equipment', areas: 'area', vehicles: 'vehicle',
};

export interface ComponentReport {
  files: number;
  /** Things that must be fixed: the tests fail on these. */
  problems: string[];
  /** Figures not yet checked against their source, for information. */
  unconfirmed: string[];
}

/** Fields an element needs beyond its component's defaults, so each component can be placed in a test layout. */
const PLACED: Record<string, Partial<ElementInput>> = {
  door: { buildingId: 'b', edge: 0, offsetMm: 10000 },
  road: { points: [[0, -10000], [50000, -10000]] },
  zone: { name: 'z', polygon: [[0, 0], [50000, 0], [50000, 30000], [0, 30000]] },
  area: { polygon: [[1000, 1000], [5000, 1000], [5000, 4000], [1000, 4000]] },
  wall: { start: [1000, 20000], end: [9000, 20000] },
  conveyor: { points: [[2000, 25000], [9000, 25000]] },
  kerb: { points: [[0, -20000], [50000, -20000]] },
};
const HAS_POSITION = ['racking_run', 'gate', 'parking', 'trailer_bays', 'marshalling_lanes', 'column', 'mezzanine', 'equipment'];

export function checkComponents(dir = 'components'): ComponentReport {
  const files = jsonFiles(dir);
  const problems: string[] = [];
  const unconfirmed: string[] = [];
  const lib: ComponentDef[] = [];
  const where = new Map<string, string>();
  const fileOf = new Map<ComponentDef, string>();

  for (const file of files) {
    const name = relative(dir, file);
    let data: Record<string, unknown>;
    try {
      data = JSON.parse(readFileSync(file, 'utf8'));
    } catch (e) {
      problems.push(`${name}: not valid JSON (${(e as Error).message})`);
      continue;
    }
    const schema = validateComponent(data);
    for (const i of schema) problems.push(`${name}: ${i.message}`);
    if (schema.length) continue;
    const { $schema: _s, ...def } = data as unknown as ComponentDef & { $schema?: string };
    const folder = name.split(/[\\/]/)[0];
    if (FAMILY_FOLDERS[folder] !== def.family) problems.push(`${name}: a ${def.family} component belongs in components/${Object.keys(FAMILY_FOLDERS).find((k) => FAMILY_FOLDERS[k] === def.family)}/`);
    if (where.has(def.id)) problems.push(`${name}: id ${def.id} is already used by ${where.get(def.id)}`);
    else where.set(def.id, name);
    if (!def.sources?.length) problems.push(`${name}: no sources; say where the figures came from, even if they are planning values`);
    for (const c of def.clearances ?? []) {
      if (!c.source.trim()) problems.push(`${name}: clearance "${c.name}" has no source`);
      if (!c.confirmed) unconfirmed.push(`${def.id}: ${c.name} ${c.valueMm} mm (${c.source})`);
    }
    for (const s of def.sources ?? []) if (!s.confirmed) unconfirmed.push(`${def.id}: source "${s.title}"`);
    if (def.model && !/^https:\/\//.test(def.model.gltf)) {
      const path = join(dirname(file), def.model.gltf);
      if (!existsSync(path)) problems.push(`${name}: model ${def.model.gltf} isn't beside it`);
      else problems.push(...gltfProblems(path).map((p) => `${name}: ${p}`));
    }
    lib.push(def);
    fileOf.set(def, name);
  }

  for (const c of lib) {
    const p = c.defaults.palletComponentId as string | undefined;
    const l = c.defaults.levellerComponentId as string | undefined;
    if (p && lib.find((x) => x.id === p)?.family !== 'pallet') problems.push(`${fileOf.get(c)}: pallet ${p} isn't in the library`);
    if (l && lib.find((x) => x.id === l)?.family !== 'leveller') problems.push(`${fileOf.get(c)}: leveller ${l} isn't in the library`);
  }

  // Place every component that makes an element, one at a time, so a problem names its file.
  for (const c of lib.filter((x) => x.elementType)) {
    const layout = createLayout();
    addElement(layout, { type: 'building', id: 'b', outline: [[0, 0], [50000, 0], [50000, 30000], [0, 30000]] as Point[] });
    const input = { type: c.elementType!, componentId: c.id, ...(PLACED[c.elementType!] ?? {}) } as ElementInput;
    if (HAS_POSITION.includes(c.elementType!)) (input as { position?: Point }).position = [1000, 1000];
    if (c.elementType === 'column_grid') (input as { origin?: Point }).origin = [1000, 1000];
    try {
      addElement(layout, input, lib);
      for (const i of validateSchema(layout)) problems.push(`${fileOf.get(c)}: the ${c.elementType} it makes is invalid: ${i.path} ${i.message}`);
    } catch (e) {
      problems.push(`${fileOf.get(c)}: placing it failed: ${(e as Error).message}`);
    }
  }

  return { files: lib.length, problems, unconfirmed };
}

/** A glTF beside a component must be glTF 2.0 with its buffers inside and bounds on its positions. */
function gltfProblems(path: string): string[] {
  const out: string[] = [];
  const g = JSON.parse(readFileSync(path, 'utf8'));
  if (g.asset?.version !== '2.0') out.push('model is not glTF 2.0');
  for (const b of g.buffers ?? []) {
    if (!String(b.uri).startsWith('data:application/octet-stream;base64,')) out.push('model buffers must be inside the file (base64 data URIs)');
    else if (Buffer.from(b.uri.split(',')[1], 'base64').length !== b.byteLength) out.push('a model buffer is the wrong length');
  }
  for (const m of g.meshes ?? []) for (const p of m.primitives) if (g.accessors[p.attributes.POSITION]?.min?.length !== 3) out.push('a model position accessor has no bounds');
  return out;
}
