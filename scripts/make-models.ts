/**
 * Builds the example glTF models in the component library from boxes, so they're our own work and
 * carry no third-party licence. Run with: npm run models
 *
 * Models follow glTF's conventions: metres, y up, the front facing +z. FinnDraw turns them to its
 * z-up millimetres and stretches them to the element's width, depth and height, so a model only
 * needs the right proportions. Materials named fd:<token> are coloured from the --fd-<token>
 * drawing colour, so the model follows the light and dark themes.
 */
import { writeFileSync } from 'node:fs';

type V3 = [number, number, number];
interface Part { min: V3; max: V3; material: string }

/** A box's 24 vertices (4 per face, so each face has its own normal) and 36 indices. */
function boxGeometry(min: V3, max: V3) {
  const [x0, y0, z0] = min, [x1, y1, z1] = max;
  const faces: { n: V3; v: V3[] }[] = [
    { n: [1, 0, 0], v: [[x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1]] },
    { n: [-1, 0, 0], v: [[x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0]] },
    { n: [0, 1, 0], v: [[x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [x0, y1, z0]] },
    { n: [0, -1, 0], v: [[x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1]] },
    { n: [0, 0, 1], v: [[x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]] },
    { n: [0, 0, -1], v: [[x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0]] },
  ];
  const pos: number[] = [], nor: number[] = [], idx: number[] = [];
  faces.forEach((f, i) => {
    for (const v of f.v) { pos.push(...v); nor.push(...f.n); }
    const b = i * 4;
    idx.push(b, b + 1, b + 2, b, b + 2, b + 3);
  });
  return { pos, nor, idx };
}

function gltf(name: string, parts: Part[]) {
  const materials = [...new Set(parts.map((p) => p.material))];
  const chunks: Buffer[] = [];
  const bufferViews: object[] = [];
  const accessors: object[] = [];
  let offset = 0;
  const view = (data: Buffer, target: number) => {
    const pad = (4 - (data.length % 4)) % 4;
    chunks.push(data, Buffer.alloc(pad));
    bufferViews.push({ buffer: 0, byteOffset: offset, byteLength: data.length, target });
    offset += data.length + pad;
    return bufferViews.length - 1;
  };
  const primitives = parts.map((p) => {
    const g = boxGeometry(p.min, p.max);
    const posView = view(Buffer.from(new Float32Array(g.pos).buffer), 34962);
    accessors.push({ bufferView: posView, componentType: 5126, count: 24, type: 'VEC3', min: p.min, max: p.max });
    const norView = view(Buffer.from(new Float32Array(g.nor).buffer), 34962);
    accessors.push({ bufferView: norView, componentType: 5126, count: 24, type: 'VEC3' });
    const idxView = view(Buffer.from(new Uint16Array(g.idx).buffer), 34963);
    accessors.push({ bufferView: idxView, componentType: 5123, count: 36, type: 'SCALAR' });
    const a = accessors.length - 3;
    return { attributes: { POSITION: a, NORMAL: a + 1 }, indices: a + 2, material: materials.indexOf(p.material) };
  });
  const data = Buffer.concat(chunks);
  return {
    asset: { version: '2.0', generator: 'FinnDraw scripts/make-models.ts', copyright: 'FinnDraw contributors, MIT licence' },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ name, mesh: 0 }],
    meshes: [{ name, primitives }],
    materials: materials.map((m) => ({ name: m, pbrMetallicRoughness: { baseColorFactor: [0.6, 0.6, 0.6, 1], metallicFactor: 0, roughnessFactor: 0.8 } })),
    accessors,
    bufferViews,
    buffers: [{ byteLength: data.length, uri: `data:application/octet-stream;base64,${data.toString('base64')}` }],
  };
}

// A packing bench 1.8 m wide, 0.8 m deep, its top at 0.9 m, with a shelf below, an upright frame at
// the back with a shelf at 1.5 m for tape and labels, and a roll holder. Front faces +z.
const W = 1.8, D = 0.8, H = 0.9, leg = 0.05, top = 0.04;
const x0 = -W / 2, x1 = W / 2, z0 = -D / 2, z1 = D / 2;
const bench: Part[] = [
  { min: [x0, H - top, z0], max: [x1, H, z1], material: 'fd:pallet' },
  { min: [x0 + leg, 0.18, z0 + leg], max: [x1 - leg, 0.2, z1 - leg], material: 'fd:equipment' },
  ...[[x0, z0], [x1 - leg, z0], [x0, z1 - leg], [x1 - leg, z1 - leg]].map(([x, z]) => ({ min: [x, 0, z] as V3, max: [x + leg, H - top, z + leg] as V3, material: 'fd:column' })),
  // Upright frame at the back, to 1.8 m, with a shelf.
  { min: [x0, H, z0], max: [x0 + leg, 1.8, z0 + leg], material: 'fd:column' },
  { min: [x1 - leg, H, z0], max: [x1, 1.8, z0 + leg], material: 'fd:column' },
  { min: [x0, 1.48, z0], max: [x1, 1.5, z0 + 0.3], material: 'fd:equipment' },
  // A roll of wrapping on a bar under the top.
  { min: [x0 + 0.2, 0.62, z1 - 0.2], max: [x1 - 0.2, 0.74, z1 - 0.08], material: 'fd:load' },
];

writeFileSync('components/equipment/packing-bench.gltf', `${JSON.stringify(gltf('Packing bench', bench), null, 2)}\n`);
console.log('Wrote components/equipment/packing-bench.gltf');
