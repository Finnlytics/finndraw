import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { beforeEach, describe, expect, it } from 'vitest';
import { validateLayout } from '../../src/model';
import { loadLibrary } from './library';
import { createServer } from './server';

const library = loadLibrary('components');

async function connect(root: string) {
  const server = createServer({ library, root });
  const client = new Client({ name: 'test', version: '1.0.0' });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(a), client.connect(b)]);
  return client;
}

type Reply = { isError?: boolean; content: { type: string; text: string }[] };

describe('MCP server', () => {
  let root: string;
  let client: Client;
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const r = (await client.callTool({ name, arguments: args })) as Reply;
    if (r.isError) throw new Error(r.content[0].text);
    const t = r.content[0].text;
    try { return JSON.parse(t); } catch { return t; }
  };
  const callError = async (name: string, args: Record<string, unknown>) => {
    const r = (await client.callTool({ name, arguments: args })) as Reply;
    expect(r.isError).toBe(true);
    return r.content[0].text;
  };

  beforeEach(async () => {
    root = mkdtempSync(join(tmpdir(), 'finndraw-mcp-'));
    client = await connect(root);
  });

  it('lists its tools', async () => {
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual([
      'add_aisle', 'add_building', 'add_door', 'add_element', 'add_racking_run', 'add_yard_element', 'add_zone',
      'create_site', 'describe_format', 'export_wms', 'get_element', 'list_components', 'list_elements',
      'plan_mapping_study', 'remove_element', 'update_element', 'validate',
    ]);
  });

  it('draws a small warehouse from scratch and exports its bins', async () => {
    await call('create_site', { path: 'site.finndraw.json', name: 'MCP test', facilityCode: 'T1' });
    const { added: b } = await call('add_building', { path: 'site.finndraw.json', rect: { x: 0, y: 0, width: 40000, depth: 30000 } });
    await call('add_zone', { path: 'site.finndraw.json', name: 'Chilled', zoneType: 'chilled', rect: { x: 0, y: 8000, width: 40000, depth: 22000 } });
    await call('add_zone', { path: 'site.finndraw.json', name: 'Goods in', zoneType: 'receiving', code: 'GIN', rect: { x: 0, y: 0, width: 40000, depth: 8000 } });
    const { added: door } = await call('add_door', { path: 'site.finndraw.json', buildingId: b.id, edge: 0, offsetMm: 5000, componentId: 'door.dock.eu' });
    expect(door).toMatchObject({ doorType: 'dock', doorNumber: 'D01', sillHeightMm: 1200, leveller: { lengthMm: 2500 } });
    const { added: aisle } = await call('add_aisle', { path: 'site.finndraw.json', start: [1000, 10600], end: [30000, 10600] });
    const { added: run, issues } = await call('add_racking_run', {
      path: 'site.finndraw.json', componentId: 'racking.selective-pallet.eu', position: [2000, 12200], lengthMm: 25000, aisleId: aisle.id,
    });
    expect(run).toMatchObject({ bays: 8, rackingType: 'selective_pallet' });
    expect(issues).toEqual([]);
    await call('add_yard_element', { path: 'site.finndraw.json', type: 'trailer_bays', position: [0, -25000], count: 4 });
    await call('add_yard_element', { path: 'site.finndraw.json', type: 'road', points: [[-5000, -5000], [45000, -5000]] });

    const listed = await call('list_elements', { path: 'site.finndraw.json' });
    expect(listed.count).toBe(8);

    const v = await call('validate', { path: 'site.finndraw.json' });
    expect(v.ok).toBe(true);

    const exp = await call('export_wms', { path: 'site.finndraw.json', outPath: 'out/wms.json', binSample: 1 });
    expect(exp.binsByType).toEqual({ pallet: 8 * 4 * 3, dock_door: 1 });
    expect(exp.bins[0]).toMatchObject({ label: '01-01-A1', binType: 'pallet' });
    expect(exp.docks[0]).toMatchObject({ doorNumber: 'D01' });
    expect(exp.yardSlotCount).toBe(4);
    const written = JSON.parse(readFileSync(join(root, 'out/wms.json'), 'utf8'));
    expect(written.bins).toHaveLength(8 * 4 * 3 + 1);

    const file = JSON.parse(readFileSync(join(root, 'site.finndraw.json'), 'utf8'));
    expect(validateLayout(file).filter((i) => i.level === 'error')).toEqual([]);
  });

  it('updates and removes elements', async () => {
    await call('create_site', { path: 's.json', name: 'x' });
    const { added: b } = await call('add_building', { path: 's.json', rect: { x: 0, y: 0, width: 20000, depth: 10000 } });
    await call('add_door', { path: 's.json', buildingId: b.id, edge: 2, offsetMm: 3000, doorType: 'personnel' });
    const { updated } = await call('update_element', { path: 's.json', id: b.id, changes: { heightMm: 14000, name: 'Shed' } });
    expect(updated).toMatchObject({ heightMm: 14000, name: 'Shed' });
    const { removed } = await call('remove_element', { path: 's.json', id: b.id });
    expect(removed).toHaveLength(2);
    expect((await call('list_elements', { path: 's.json' })).count).toBe(0);
  });

  it('refuses changes that would break the schema and leaves the file alone', async () => {
    await call('create_site', { path: 's.json', name: 'x' });
    const { added: b } = await call('add_building', { path: 's.json', rect: { x: 0, y: 0, width: 20000, depth: 10000 } });
    const msg = await callError('update_element', { path: 's.json', id: b.id, changes: { heightMm: -5 } });
    expect(msg).toMatch(/Not saved/);
    const file = JSON.parse(readFileSync(join(root, 's.json'), 'utf8'));
    expect(file.elements[0].heightMm).toBe(10000);
  });

  it('explains unknown components and missing files', async () => {
    expect(await callError('list_elements', { path: 'nope.json' })).toMatch(/No layout/);
    await call('create_site', { path: 's.json', name: 'x' });
    expect(await callError('add_racking_run', { path: 's.json', position: [0, 0], componentId: 'racking.nothing' })).toMatch(/No component/);
    expect(await callError('create_site', { path: 's.json', name: 'x' })).toMatch(/already exists/);
  });

  it('checks against the standards, says what it checked, and plans a mapping study', async () => {
    await call('create_site', { path: 's.json', name: 'x' });
    const { added: b } = await call('add_building', { path: 's.json', rect: { x: 0, y: 0, width: 40000, depth: 30000 }, heightMm: 6000 });
    await call('update_element', { path: 's.json', id: b.id, changes: { sprinklers: { deflectorHeightMm: 5800 } } });
    await call('add_door', { path: 's.json', buildingId: b.id, edge: 0, offsetMm: 5000, componentId: 'door.dock.na' });
    const { issues } = await call('add_door', { path: 's.json', buildingId: b.id, edge: 0, offsetMm: 8000, componentId: 'door.dock.na' });
    expect(issues.some((i: { check?: string }) => i.check === 'dock.centres')).toBe(true);
    const { added: z } = await call('add_zone', { path: 's.json', name: 'Chilled', zoneType: 'chilled', rect: { x: 0, y: 2000, width: 40000, depth: 28000 } });
    await call('add_aisle', { path: 's.json', start: [1000, 10600], end: [30000, 10600], widthMm: 2400, truckComponentId: 'truck.reach-1.6t' });
    const { added: study } = await call('plan_mapping_study', { path: 's.json', zoneId: z.id });
    expect(study.loggers.length).toBeGreaterThan(12);
    const v = await call('validate', { path: 's.json' });
    expect(v.checked.map((c: { id: string }) => c.id)).toContain('mapping.grid');
    const aisle = v.issues.find((i: { check?: string }) => i.check === 'aisle.width');
    expect(aisle.ref).toMatchObject({ confirmed: true });
    expect(v.note).toContain("None of this means the layout complies");
    expect(v.issues.filter((i: { check?: string }) => i.check?.startsWith('mapping'))).toEqual([]);
  });

  it('lists components by family and region', async () => {
    const racks = await call('list_components', { family: 'racking', region: 'na' });
    expect(racks.length).toBeGreaterThan(1);
    expect(racks.every((c: { family: string }) => c.family === 'racking')).toBe(true);
    expect(racks.some((c: { id: string }) => c.id === 'racking.selective-pallet.na')).toBe(true);
    expect(racks.some((c: { id: string }) => c.id === 'racking.selective-pallet.eu')).toBe(false);
  });
});
