import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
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
      'add_aisle', 'add_area', 'add_building', 'add_columns', 'add_conveyor', 'add_dimension', 'add_door', 'add_element', 'add_equipment',
      'add_mezzanine', 'add_racking_run', 'add_revision', 'add_sheet', 'add_wall', 'add_yard_element', 'add_zone', 'auto_dimensions', 'bill_of_materials',
      'check_swept_path', 'compare_layouts', 'create_site', 'describe_checks',
      'describe_format', 'export_wms', 'generate_site', 'get_element', 'import_dxf', 'import_mapping_results', 'list_components', 'list_elements', 'list_sheets',
      'mapping_results', 'plan_mapping_study', 'remove_element', 'set_title_block', 'update_element', 'update_sheet', 'validate', 'yard_report',
    ]);
  });

  it('adds dimensions by hand and automatically, takes off a bill of materials, and compares two files', async () => {
    await call('create_site', { path: 'a.finndraw.json', name: 'Take-off' });
    const b = await call('add_building', { path: 'a.finndraw.json', rect: { x: 0, y: 0, width: 40000, depth: 30000 } });
    const run = await call('add_racking_run', { path: 'a.finndraw.json', rackingType: 'selective_pallet', position: [5000, 10000], bays: 3, configuration: 'back_to_back', uprightHeightMm: 8000, levelHeightsMm: [0, 1800, 3600, 5400] });
    const d = await call('add_dimension', { path: 'a.finndraw.json', dimensionType: 'running', points: [[0, 0], [4000, 0], [8000, 0]], offsetMm: -1500 });
    expect(d.valuesMm).toEqual([4000, 8000]);
    const auto = await call('auto_dimensions', { path: 'a.finndraw.json', ids: [run.added.id, b.added.id] });
    expect(auto.added.find((x: { name: string }) => x.name.endsWith('bays')).valuesMm).toEqual([2700, 2700, 2700]);
    expect(auto.added.find((x: { name: string }) => x.name.endsWith('width')).valuesMm).toEqual([40000]);
    expect(await callError('auto_dimensions', { path: 'a.finndraw.json', ids: [d.added.id] })).toMatch(/automatic dimensions are for racking run, aisle, building, mezzanine/);
    const m = await call('add_mezzanine', { path: 'a.finndraw.json', position: [20000, 15000], widthMm: 12000, depthMm: 8000, deckHeightMm: 3500 });
    const mAuto = await call('auto_dimensions', { path: 'a.finndraw.json', ids: [m.added.id] });
    expect(mAuto.added.map((x: { valuesMm: number[] }) => x.valuesMm)).toEqual([[12000], [8000]]);
    const bom = await call('bill_of_materials', { path: 'a.finndraw.json', csvPath: 'a.bom.csv' });
    expect(bom.lines.find((l: { item: string }) => l.item === 'Upright frame').quantity).toBe(8);
    expect(bom.lines.find((l: { item: string }) => l.item === 'Beam pair').quantity).toBe(18);
    expect(readFileSync(join(root, 'a.bom.csv'), 'utf8')).toMatch(/^Group,Item,Specification,Quantity,Unit,From,Note/);
    await call('add_revision', { path: 'a.finndraw.json', number: 'A', date: '2026-12-01', description: 'First issue' });
    writeFileSync(join(root, 'b.finndraw.json'), readFileSync(join(root, 'a.finndraw.json')));
    await call('update_element', { path: 'b.finndraw.json', id: run.added.id, changes: { bays: 5 } });
    await call('add_revision', { path: 'b.finndraw.json', number: 'B', by: 'DF', description: 'Run lengthened' });
    const c = await call('compare_layouts', { before: 'a.finndraw.json', after: 'b.finndraw.json' });
    // The run, and its bays and length dimensions, which follow it.
    expect(c.counts).toMatchObject({ resized: 3, added: 0, removed: 0 });
    const dims = await call('list_elements', { path: 'b.finndraw.json', type: 'dimension' });
    expect(JSON.stringify(dims)).toContain('"valuesMm":[2700,2700,2700,2700,2700]');
    expect(c.site).toEqual(['revision B added']);
    expect(c.summary).toContain('bays 3 to 5');
    expect(await call('describe_format')).toContain('bill_of_materials');
    const sheet = await call('add_sheet', { path: 'b.finndraw.json', title: 'Racking', panels: [{ kind: 'elevation', runId: run.added.id }, { kind: '3d' }] });
    expect(sheet.sheet.panels).toHaveLength(2);
    expect(sheet.elevations[0].dimensions.find((x: { name: string }) => x.name === 'Level heights').valuesMm).toEqual([1800, 3600, 5400]);
    expect(await callError('add_sheet', { path: 'b.finndraw.json', panels: [{ kind: 'elevation', runId: b.added.id }] })).toMatch(/isn't one/);
    // A section across the run looking north, a detail and the south face (no doors, but there all the same).
    const more = await call('add_sheet', { path: 'b.finndraw.json', title: 'Sections', panels: [
      { kind: 'section', looking: 'east', at: 5000 + 2700 }, { kind: 'detail', center: [6000, 10000], widthMm: 5000 }, { kind: 'face', buildingId: b.added.id, edge: 0 },
    ] });
    expect(more.views.map((v: { title: string }) => v.title)).toEqual(['Section A-A', 'Detail 1', 'Building, face 1 elevation']);
    expect(more.views[0].dimensions.find((x: { name: string }) => x.name === 'Heights').valuesMm).toContain(8000);
    expect(more.views[2].dimensions.find((x: { name: string }) => x.name === 'Length').valuesMm).toEqual([40000]);
    expect(await callError('add_sheet', { path: 'b.finndraw.json', panels: [{ kind: 'section' }] })).toMatch(/from and to, or looking and at/);
    // A detail in a circle, said to be so, with its scale and diameter; a rectangle with its width and height.
    const circled = await call('add_sheet', { path: 'b.finndraw.json', title: 'Details', drawingNumber: 'FD-002', panels: [
      { kind: 'detail', center: [6000, 10000], widthMm: 3000, shape: 'circle' }, { kind: 'detail', center: [20000, 10000], scale: 50 },
    ] });
    expect(circled.sheet.panels[0].shape).toBe('circle');
    expect(circled.sheet.panels[1].shape).toBeUndefined();
    expect(circled.views[0]).toMatchObject({ title: 'Detail 1', shape: 'circle' });
    expect(circled.views[0].diameterMm).toBeGreaterThanOrEqual(3000);
    expect(circled.views[1]).toMatchObject({ title: 'Detail 2', shape: 'rectangle', scale: 50 });
    expect(circled.views[1].widthMm).toBeGreaterThan(0);
    expect(await callError('add_sheet', { path: 'b.finndraw.json', panels: [{ kind: 'detail', center: [0, 0], shape: 'oval' }] })).toBeTruthy();
    // Read back: every sheet with its views as drawn, or one by id, the circle with its mark, centre, scale and diameter.
    const all = await call('list_sheets', { path: 'b.finndraw.json' });
    expect(all.sheets.map((x: { sheet: { title: string } }) => x.sheet.title)).toEqual(['Racking', 'Sections', 'Details']);
    const one = await call('list_sheets', { path: 'b.finndraw.json', id: circled.sheet.id });
    expect(one.sheets).toHaveLength(1);
    expect(one.sheets[0].sheet.panels[0]).toEqual({ kind: 'detail', center: [6000, 10000], widthMm: 3000, shape: 'circle' });
    expect(one.sheets[0].views[0]).toEqual({ ...circled.views[0], kind: 'detail', mark: '1', center: [6000, 10000] });
    expect(one.sheets[0].views[1]).toMatchObject({ kind: 'detail', mark: '2', shape: 'rectangle', scale: 50, widthMm: circled.views[1].widthMm });
    expect(all.sheets[1].views[0].dimensions).toEqual(more.views[0].dimensions);
    expect(await callError('list_sheets', { path: 'b.finndraw.json', id: 'nope' })).toMatch(/No sheet nope/);
    expect(await callError('add_sheet', { path: 'b.finndraw.json', panels: [{ kind: 'face', buildingId: b.added.id, edge: 9 }] })).toMatch(/building and an edge/);
    const tb = await call('set_title_block', { path: 'b.finndraw.json', company: 'Acme Storage', fields: [{ label: 'Checked by', value: 'JS' }] });
    expect(tb.titleBlock).toEqual({ company: 'Acme Storage', fields: [{ label: 'Checked by', value: 'JS' }] });
    expect((await call('set_title_block', { path: 'b.finndraw.json', note: 'Not for construction' })).titleBlock.company).toBe('Acme Storage');
  });

  it('changes a sheet and its details by id and mark, round-tripping with list_sheets', async () => {
    const path = 'sheets.finndraw.json';
    await call('create_site', { path, name: 'Sheets' });
    await call('add_building', { path, rect: { x: 0, y: 0, width: 40000, depth: 30000 } });
    const { sheet } = await call('add_sheet', { path, title: 'Details', drawingNumber: 'FD-010', panels: [
      { kind: 'detail', center: [6000, 10000], widthMm: 3000, shape: 'circle' },
      { kind: 'section', looking: 'north', at: 15000 },
      { kind: 'detail', center: [20000, 10000], scale: 50 },
    ] });
    const read = async () => (await call('list_sheets', { path, id: sheet.id })).sheets[0];
    const before = await read();
    expect(before.views.filter((v: { kind: string }) => v.kind === 'detail').map((v: { mark: string }) => v.mark)).toEqual(['1', '2']);

    // What list_sheets gives back, handed to update_sheet, changes nothing: the sheet as kept and each view as drawn.
    const same = await call('update_sheet', { path, id: sheet.id, details: before.sheet.panels
      .filter((p: { kind: string }) => p.kind === 'detail')
      .map(({ kind: _, ...p }: { kind: string }, k: number) => ({ mark: String(k + 1), ...p })) });
    expect(same.sheet).toEqual(before.sheet);
    expect(same.views).toEqual(before.views);
    // And a detail's view as drawn (centre, shape and scale), handed back, draws the same.
    const view = before.views[2];
    const asDrawn = await call('update_sheet', { path, id: sheet.id, details: [{ mark: view.mark, center: view.center, shape: view.shape, scale: view.scale }] });
    expect(asDrawn.views).toEqual(before.views);
    expect(await read()).toEqual(asDrawn);

    // Move detail 1, resize detail 2 to its width at Fit, and change the sheet's own settings.
    const moved = await call('update_sheet', { path, id: sheet.id, title: 'Dock details', paper: 'A2', scale: 200, drawingNumber: '', hiddenTypes: ['zone'], details: [
      { mark: '1', center: [8000, 12000] }, { mark: '2', widthMm: 20000, scale: 0 },
    ] });
    expect(moved.sheet).toMatchObject({ title: 'Dock details', paper: 'A2', scale: 200, hiddenTypes: ['zone'] });
    expect('drawingNumber' in moved.sheet).toBe(false);
    // On A2 its view is bigger, so its 3 m takes a larger circle at the scale that fits.
    expect(moved.views[0]).toMatchObject({ mark: '1', shape: 'circle', center: [8000, 12000] });
    expect(moved.views[0].diameterMm).toBeGreaterThan(before.views[0].diameterMm);
    expect(moved.sheet.panels[2]).toEqual({ kind: 'detail', center: [20000, 10000], widthMm: 20000 });
    expect(moved.views[2].scale).toBeGreaterThan(50);
    expect(moved.views[2].widthMm).toBeGreaterThanOrEqual(20000);
    // A circle made a rectangle keeps no shape, as the editor keeps one, and draws as a rectangle.
    const square = await call('update_sheet', { path, id: sheet.id, details: [{ mark: '1', shape: 'rectangle', label: '7', title: 'Door 3' }] });
    expect(square.sheet.panels[0]).toEqual({ kind: 'detail', center: [8000, 12000], widthMm: 3000, label: '7', title: 'Door 3' });
    expect(square.views[0]).toMatchObject({ mark: '7', title: 'Door 3', shape: 'rectangle' });
    expect((await read()).views).toEqual(square.views);
    // The other detail, with no label of its own, is now detail 1.
    expect(square.views[2]).toMatchObject({ mark: '1', title: 'Detail 1' });

    // Unknown ids and marks are refused, and the file is left as it was.
    const kept = readFileSync(join(root, path), 'utf8');
    expect(await callError('update_sheet', { path, id: 'nope', title: 'X' })).toMatch(/No sheet nope: the layout has /);
    expect(await callError('update_sheet', { path, id: sheet.id, details: [{ mark: '2', center: [0, 0] }] })).toMatch(new RegExp(`Sheet ${sheet.id} has no detail 2: its details are 7, 1`));
    expect(await callError('update_sheet', { path, id: sheet.id, details: [{ mark: 'A', remove: true }] })).toMatch(/has no detail A/);
    expect(await callError('update_sheet', { path, id: sheet.id, details: [{ widthMm: 2000 }] })).toMatch(/new detail needs its center/);
    expect(await callError('update_sheet', { path, id: sheet.id, details: [{ center: [0, 0] }] })).toMatch(/up to three views/);
    expect(await callError('update_sheet', { path, id: sheet.id, details: [{ mark: '7', shape: 'oval' }] })).toBeTruthy();
    expect(readFileSync(join(root, path), 'utf8')).toBe(kept);

    // Remove one and add one in the same change: marks are read before it, and the new detail goes last.
    const swapped = await call('update_sheet', { path, id: sheet.id, details: [{ mark: '7', remove: true }, { center: [30000, 20000], shape: 'circle', widthMm: 4000 }] });
    expect(swapped.sheet.panels.map((p: { kind: string }) => p.kind)).toEqual(['section', 'detail', 'detail']);
    expect(swapped.views.filter((v: { kind: string }) => v.kind === 'detail').map((v: { mark: string; shape: string }) => [v.mark, v.shape])).toEqual([['1', 'rectangle'], ['2', 'circle']]);
    expect(validateLayout(JSON.parse(readFileSync(join(root, path), 'utf8'))).filter((i) => i.level === 'error')).toEqual([]);
  });

  it('imports a DXF drawing to trace over, with walls and columns from its layers', async () => {
    await call('create_site', { path: 'site.finndraw.json', name: 'From CAD' });
    writeFileSync(join(root, 'plan.dxf'), readFileSync(new URL('../../samples/dxf/small-warehouse.dxf', import.meta.url)));
    const dry = await call('import_dxf', { path: 'site.finndraw.json', dxfPath: 'plan.dxf', dryRun: true });
    expect(dry.units).toMatchObject({ name: 'millimetres', from: 'file' });
    expect(dry.layers.find((l: { name: string }) => l.name === 'A-WALL').becomes).toBe('walls');
    const r = await call('import_dxf', { path: 'site.finndraw.json', dxfPath: 'plan.dxf', layers: { 'S-COLS': 'lines' } });
    expect(r.walls).toBe(5);
    expect(r.columns).toBe(0);
    expect(r.underlay).toMatchObject({ type: 'cad_underlay', units: 'millimetres', fileName: 'plan.dxf' });
    const l = JSON.parse(readFileSync(join(root, 'site.finndraw.json'), 'utf8'));
    expect(validateLayout(l).filter((i) => i.level === 'error')).toEqual([]);
    const got = await call('get_element', { path: 'site.finndraw.json', id: r.underlay.id });
    expect(got.paths).toMatch(/lines left out/);
  });

  it('checks a swept path through the yard, saves it, and reports the yard', async () => {
    await call('create_site', { path: 'y.finndraw.json', name: 'Yard' });
    const { added: b } = await call('add_building', { path: 'y.finndraw.json', rect: { x: 0, y: 0, width: 60000, depth: 40000 } });
    await call('add_door', { path: 'y.finndraw.json', buildingId: b.id, edge: 0, offsetMm: 10000, componentId: 'door.dock.eu' });
    await call('add_yard_element', { path: 'y.finndraw.json', type: 'kerb', points: [[0, -20075], [60000, -20075]] });
    const r = await call('check_swept_path', { path: 'y.finndraw.json', points: [[-30000, -10000], [80000, -10000]] });
    expect(r).toMatchObject({ vehicle: 'Articulated lorry, 16.5 m', hits: [], tightTurns: [] });
    expect(r.saved).toBeUndefined();
    const hit = await call('check_swept_path', { path: 'y.finndraw.json', points: [[-30000, -19000], [80000, -19000]], add: true, name: 'Too close' });
    expect(hit.hits[0]).toMatchObject({ what: 'Kerb 1', part: 'tractor' });
    expect(hit.saved).toMatch(/^swp_/);
    const again = await call('check_swept_path', { path: 'y.finndraw.json', id: hit.saved });
    expect(again.hits).toEqual(hit.hits);
    const rep = await call('yard_report', { path: 'y.finndraw.json' });
    expect(rep.aprons[0]).toMatchObject({ door: 'D01', depthMm: 20000, what: 'Kerb 1' });
    expect(rep.designVehicle).toBeNull();
    expect(rep.checked.map((c: { id: string }) => c.id)).toEqual(['yard.swept', 'yard.dock', 'yard.apron', 'yard.bays']);
  });

  it('reads a layout FinnWMS keeps, as its answer was saved', async () => {
    await call('create_site', { path: 'w.finndraw.json', name: 'Back from FinnWMS' });
    await call('add_building', { path: 'w.finndraw.json', rect: { x: 0, y: 0, width: 20000, depth: 10000 } });
    const layout = JSON.parse(readFileSync(join(root, 'w.finndraw.json'), 'utf8'));
    writeFileSync(join(root, 'from-finnwms.json'), JSON.stringify({ data: { importId: 'i1', version: 2, layoutId: layout.id, layoutName: layout.name, appliedAt: null, appliedBy: null, layout }, meta: null }));
    const list = await call('list_elements', { path: 'from-finnwms.json' });
    expect(JSON.stringify(list)).toMatch(/building/);
    writeFileSync(join(root, 'none.json'), JSON.stringify({ data: { importId: 'i1', version: 2, layoutId: layout.id, layoutName: 'Leeds', layout: null } }));
    expect(await callError('list_elements', { path: 'none.json' })).toMatch(/without its layout/);
  });

  it('reverses a swept path onto a dock door and says how it arrives', async () => {
    await call('create_site', { path: 'r.finndraw.json', name: 'Reversing' });
    const { added: b } = await call('add_building', { path: 'r.finndraw.json', rect: { x: 0, y: 0, width: 60000, depth: 40000 } });
    await call('add_door', { path: 'r.finndraw.json', buildingId: b.id, edge: 0, offsetMm: 30000, componentId: 'door.dock.eu' });
    const r = await call('check_swept_path', { path: 'r.finndraw.json', points: [[0, -25000], [60000, -25000]], reversePoints: [[30000, -25000], [30000, -100]], add: true });
    expect(r.hits).toEqual([]);
    expect(r.reversing).toMatchObject({ fromMm: 60000, backSwings: 'left', side: null, dock: { door: 'D01', offsetMm: 0, gapMm: 100 } });
    expect(r.note).toMatch(/approximation/);
    const l = JSON.parse(readFileSync(join(root, 'r.finndraw.json'), 'utf8'));
    expect(l.elements.find((e: { id: string }) => e.id === r.saved).reversePoints).toEqual([[30000, -25000], [30000, -100]]);
    // A shunt: forwards to straighten up, then back onto the door.
    const shunt = await call('check_swept_path', {
      path: 'r.finndraw.json', points: [[0, -35000], [60000, -35000]], reversePoints: [[30000, -35000], [30000, -5000]],
      legs: [{ direction: 'forward', points: [[30000, -30000]] }, { direction: 'reverse', points: [[30000, -100]] }],
    });
    expect(shunt.legs.map((x: { direction: string }) => x.direction)).toEqual(['reverse', 'forward', 'reverse']);
    expect(shunt.arrives).toMatchObject({ dock: 'D01' });
    expect(await callError('check_swept_path', { path: 'r.finndraw.json', points: [[0, 0], [1000, 0]], legs: [{ direction: 'forward', points: [[2000, 0]] }] })).toMatch(/after reversePoints/);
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

  it('describes every element type in the format notes', async () => {
    const notes = await call('describe_format');
    for (const t of ['building', 'wall', 'column_grid', 'door', 'zone', 'racking_run', 'aisle', 'mezzanine', 'conveyor', 'equipment', 'area', 'gate', 'parking', 'trailer_bays', 'marshalling_lanes', 'road', 'mapping_study', 'underlay']) {
      expect(notes).toContain(t);
    }
    for (const f of ['mezzanineId', 'wallId', 'sprinklers', 'region', 'results', 'truck']) expect(notes).toContain(f);
  });

  it('describes the checks with their figures and sources', async () => {
    const { checks } = await call('describe_checks');
    expect(checks.map((c: { id: string }) => c.id)).toContain('racking.wall');
    const wall = checks.find((c: { id: string }) => c.id === 'racking.wall');
    expect(wall.figures[0]).toMatchObject({ confirmed: false, figure: '2% of the racking height' });
  });

  it('adds walls with doors, columns, a mezzanine with racking on it, conveyors, equipment and areas', async () => {
    await call('create_site', { path: 's.json', name: 'x' });
    await call('add_building', { path: 's.json', rect: { x: 0, y: 0, width: 40000, depth: 30000 }, heightMm: 10000 });
    const { added: wall } = await call('add_wall', { path: 's.json', start: [20000, 0], end: [20000, 30000], wallType: 'insulated' });
    const { added: door } = await call('add_door', { path: 's.json', wallId: wall.id, offsetMm: 15000, doorType: 'cold_room' });
    expect(door.wallId).toBe(wall.id);
    const { added: grid } = await call('add_columns', { path: 's.json', origin: [5000, 5000], countX: 3, countY: 2, spacingXMm: 12000, spacingYMm: 18000 });
    expect(grid.type).toBe('column_grid');
    const { added: m } = await call('add_mezzanine', { path: 's.json', position: [22000, 2000], widthMm: 12000, depthMm: 8000, deckHeightMm: 3500, loadKgPerM2: 500, stairs: [{ side: 'front', offsetMm: 500, widthMm: 1000 }] });
    const { added: run, issues } = await call('add_racking_run', { path: 's.json', position: [23000, 4000], rotationDeg: 0, bays: 2, mezzanineId: m.id });
    expect(issues.some((i: { check?: string; message: string }) => i.check === 'mezzanine.load' && i.message.includes('over the deck'))).toBe(true);
    const exp = await call('export_wms', { path: 's.json', binSample: 200 });
    const bins = exp.bins.filter((b: { source: { elementId: string } }) => b.source.elementId === run.id);
    expect(Math.min(...bins.map((b: { position: number[] }) => b.position[2]))).toBe(3500);
    const { added: c } = await call('add_conveyor', { path: 's.json', points: [[2000, 20000], [18000, 20000]] });
    expect(c.conveyorType).toBe('roller');
    expect(await callError('add_conveyor', { path: 's.json', points: [[2000, 20000]] })).toMatch(/two or more/);
    const { added: bench } = await call('add_equipment', { path: 's.json', position: [10000, 25000], componentId: 'equipment.packing-bench.eu', code: 'PK01' });
    expect(bench.equipmentType).toBe('packing_bench');
    const { added: area } = await call('add_area', { path: 's.json', areaType: 'mhe_charging', rect: { x: 1000, y: 26000, width: 6000, depth: 3000 }, chargers: 4 });
    expect(area.chargers).toBe(4);
    expect(validateLayout(JSON.parse(readFileSync(join(root, 's.json'), 'utf8'))).filter((i) => i.level === 'error')).toEqual([]);
  });

  it('imports logger readings into a mapping study and summarises them', async () => {
    await call('create_site', { path: 's.json', name: 'x' });
    await call('add_building', { path: 's.json', rect: { x: 0, y: 0, width: 20000, depth: 20000 }, heightMm: 3000 });
    const { added: z } = await call('add_zone', { path: 's.json', name: 'Chilled', zoneType: 'chilled', rect: { x: 0, y: 0, width: 20000, depth: 20000 } });
    const { added: st } = await call('plan_mapping_study', { path: 's.json', zoneId: z.id, doors: false });
    const rows = (v: (k: number) => number) => ['Time,Temperature (°C)', ...Array.from({ length: 12 }, (_, k) => `2026-11-02 08:${String(k * 5).padStart(2, '0')}:00,${v(k)}`)].join('\n');
    writeFileSync(join(root, 'L01-1.csv'), rows(() => 5));
    writeFileSync(join(root, 'L01-2.csv'), rows((k) => (k === 3 ? 9.5 : 6)));
    writeFileSync(join(root, 'mystery.csv'), rows(() => 4));
    const r = await call('import_mapping_results', { path: 's.json', studyId: st.id, files: [{ path: 'L01-1.csv' }, { path: 'L01-2.csv' }, { path: 'mystery.csv', loggerLabel: 'L01-3' }] });
    expect(r.imported.map((x: { logger: string }) => x.logger)).toEqual(['L01-1', 'L01-2', 'L01-3']);
    expect(r.issues.some((i: { message: string }) => i.message.includes('L01-2') && i.message.includes('above 8 °C'))).toBe(true);
    const sum = await call('mapping_results', { path: 's.json', studyId: st.id });
    expect(sum).toMatchObject({ rangeC: { minC: 2, maxC: 8 }, highestC: 9.5, readingsOutside: 1, loggersWithReadings: 3 });
    expect(sum.perLogger.find((x: { label: string }) => x.label === 'L01-2')).toMatchObject({ readings: 12, above: 1, minutesOutside: 5 });
    const full = await call('get_element', { path: 's.json', id: st.id });
    expect(full.results.series[0]).toMatchObject({ readings: 12 });
    expect(JSON.stringify(full)).not.toContain('"t"');
  });

  it('reads logger files in the zone the loggers were set to, or the one the file gives, and reports times in the study\'s zone', async () => {
    await call('create_site', { path: 's.json', name: 'x', timeZone: 'europe/london' });
    expect(JSON.parse(readFileSync(join(root, 's.json'), 'utf8')).site.timeZone).toBe('Europe/London');
    await expect(call('create_site', { path: 't.json', name: 'x', timeZone: 'Mars/Olympus' })).rejects.toThrow(/isn't a time zone/);
    const { added: z } = await call('add_zone', { path: 's.json', name: 'Chilled', zoneType: 'chilled', rect: { x: 0, y: 0, width: 10000, depth: 10000 } });
    const { added: st } = await call('plan_mapping_study', { path: 's.json', zoneId: z.id, doors: false });
    // Local UK time through the night the clocks go back: 01:00 to 01:50 twice, the second time too warm.
    const local = [30, 40, 50, 60, 70, 80, 90, 100, 110, 60, 70, 80, 90, 100, 110, 120];
    const hm = (m: number) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
    writeFileSync(join(root, 'L01-1.csv'), ['Time,Temperature (°C)', ...local.map((m, k) => `2026-10-25 ${hm(m)}:00,${k === 9 ? 9.5 : 5}`)].join('\n'));
    // A logger on UTC that says so in its heading.
    writeFileSync(join(root, 'L01-2.csv'), ['"Date Time, GMT+00:00",Temp °C', '10/25/26 00:00:00,5', '10/25/26 00:10:00,5'].join('\n'));
    const r = await call('import_mapping_results', { path: 's.json', studyId: st.id, files: [{ path: 'L01-1.csv' }, { path: 'L01-2.csv' }] });
    expect(r.timesIn).toBe('Europe/London');
    expect(r.imported[0]).toMatchObject({ timeZone: 'Europe/London', from: '2026-10-25T00:30:00+01:00', to: '2026-10-25T02:00:00Z' });
    expect(r.imported[0].repeatedHour).toMatch(/^12 readings/);
    expect(r.imported[1]).toMatchObject({ timeZone: 'UTC', zoneFrom: 'the file, in the time heading', from: '2026-10-25T01:00:00+01:00' });
    const sum = await call('mapping_results', { path: 's.json', studyId: st.id });
    expect(sum.timesIn).toBe('Europe/London');
    expect(sum.readIn).toEqual([{ timeZone: 'Europe/London', fromFile: false, loggers: 1 }, { timeZone: 'UTC', fromFile: true, loggers: 1 }]);
    expect(sum.from).toBe('2026-10-25T00:30:00+01:00');
    expect(sum.perLogger[0]).toMatchObject({ readings: 16, everySeconds: 600, above: 1, minutesOutside: 10, highestAt: '2026-10-25T01:00:00Z' });
    await expect(call('import_mapping_results', { path: 's.json', studyId: st.id, files: [{ path: 'L01-1.csv' }], timeZone: 'Nowhere' })).rejects.toThrow(/isn't a time zone/);
  });

  it('puts a mapping study\'s results on a sheet, and changes them by the study', async () => {
    await call('create_site', { path: 's.json', name: 'x', timeZone: 'Europe/London' });
    await call('add_building', { path: 's.json', rect: { x: 0, y: 0, width: 20000, depth: 20000 }, heightMm: 3000 });
    const { added: z } = await call('add_zone', { path: 's.json', name: 'Chilled', zoneType: 'chilled', rect: { x: 0, y: 0, width: 20000, depth: 20000 } });
    const { added: st } = await call('plan_mapping_study', { path: 's.json', zoneId: z.id, doors: false });
    const rows = (v: (k: number) => number) => ['Time,Temperature (°C)', ...Array.from({ length: 12 }, (_, k) => `2026-11-02 08:${String(k * 5).padStart(2, '0')}:00,${v(k)}`)].join('\n');
    writeFileSync(join(root, 'L01-1.csv'), rows(() => 5));
    writeFileSync(join(root, 'L01-2.csv'), rows((k) => (k === 3 ? 9.5 : 6)));
    await call('import_mapping_results', { path: 's.json', studyId: st.id, files: [{ path: 'L01-1.csv' }, { path: 'L01-2.csv' }] });

    const { sheet, views } = await call('add_sheet', { path: 's.json', title: 'Mapping report', panels: [{ kind: 'results', studyId: st.id }] });
    expect(sheet.panels).toEqual([{ kind: 'results', studyId: st.id }]);
    expect(views[0]).toMatchObject({
      kind: 'results', title: 'Mapping results: Chilled mapping', readings: true, loggersShown: views[0].loggers, chart: true,
      heatMap: { shows: 'Highest of the study, every height', coloursAcross: "the zone's range", lowC: 2, highC: 8 },
    });
    expect(views[0].summary).toContain('Highest: 9.5 °C, L01-2 at 1.2 m, 2026-11-02 08:15 +00:00');
    expect(views[0].summary).toContain('Above 8 °C: 5 min in all, 1 logger');

    // A time without an offset is in the study's zone, and kept with it.
    const changed = await call('update_sheet', { path: 's.json', id: sheet.id, results: [{ studyId: st.id, heatMap: 'time', heatAt: '2026-11-02 08:15', heatHeight: 2, chart: false }] });
    expect(changed.sheet.panels[0]).toEqual({ kind: 'results', studyId: st.id, heatMap: 'time', heatAt: '2026-11-02T08:15:00Z', heatHeight: 2, chart: false });
    expect(changed.views[0].heatMap).toMatchObject({ shows: 'At 2026-11-02 08:15 +00:00, logger 2 from the bottom', at: '2026-11-02T08:15:00Z' });
    expect(changed.views[0].chart).toBe(false);
    // Back to the defaults, which are left out.
    const back = await call('update_sheet', { path: 's.json', id: sheet.id, results: [{ studyId: st.id, heatMap: 'max', heatHeight: 0, chart: true }] });
    expect(back.sheet.panels[0]).toEqual({ kind: 'results', studyId: st.id });
    expect(await callError('update_sheet', { path: 's.json', id: sheet.id, results: [{ studyId: st.id, heatMap: 'time' }] })).toMatch(/needs heatAt/);
    expect(await callError('update_sheet', { path: 's.json', id: sheet.id, results: [{ studyId: st.id, heatAt: 'Tuesday' }] })).toMatch(/isn't a date and time/);
    expect(await callError('add_sheet', { path: 's.json', panels: [{ kind: 'results', studyId: z.id }] })).toMatch(/mapping study's id/);
    const gone = await call('update_sheet', { path: 's.json', id: sheet.id, results: [{ studyId: st.id, remove: true }] });
    expect(gone.sheet.panels).toBeUndefined();
    const listed = await call('list_sheets', { path: 's.json' });
    expect(listed.sheets[0].views).toEqual([]);
  });

  it('leaves the picture out of a picture element it returns', async () => {
    await call('create_site', { path: 's.json', name: 'x' });
    const { added } = await call('add_element', { path: 's.json', element: { type: 'underlay', image: { mediaType: 'image/png', widthPx: 10, heightPx: 10, dataUrl: `data:image/png;base64,${'A'.repeat(4000)}` }, position: [0, 0], mmPerPx: 10 } });
    const el = await call('get_element', { path: 's.json', id: added.id });
    expect(el.image.dataUrl).toMatch(/^\(picture left out, 3 KB\)$/);
  });

  it('lays out a site from a brief or a preset, says what it fitted, and refuses to overwrite a file', async () => {
    const r = await call('generate_site', { path: 'dc.finndraw.json', presetId: 'small-cold-chain-dc', name: 'Leeds DC' });
    expect(r.passesChecks).toBe(true);
    expect(r.couldNotFit).toEqual([]);
    expect(r.figures.positions).toBeGreaterThanOrEqual(4000);
    expect(r.summary).toMatch(/^Leeds DC: /);
    const file = JSON.parse(readFileSync(join(root, 'dc.finndraw.json'), 'utf8'));
    expect(validateLayout(file).filter((i) => i.level === 'error')).toEqual([]);
    expect(file.meta.generatedFrom).toMatchObject({ kind: 'warehouse', name: 'Leeds DC' });
    expect(await callError('generate_site', { path: 'dc.finndraw.json', kind: 'store' })).toMatch(/already exists/);
    // Its own brief, and the same brief gives the same file.
    await call('generate_site', { path: 'xd.finndraw.json', kind: 'cross_dock', dockDoors: 16, palletPositions: 200 });
    const first = readFileSync(join(root, 'xd.finndraw.json'), 'utf8');
    await call('generate_site', { path: 'xd.finndraw.json', kind: 'cross_dock', dockDoors: 16, palletPositions: 200, overwrite: true });
    expect(readFileSync(join(root, 'xd.finndraw.json'), 'utf8')).toBe(first);
    expect(await callError('generate_site', { path: 'x.finndraw.json' })).toMatch(/kind/);
    // The file works with the other tools.
    const list = await call('list_elements', { path: 'xd.finndraw.json' });
    expect(JSON.stringify(list)).toMatch(/marshalling_lanes/);
  });
  it('refuses a change that would leave the layout with errors, and leaves the file as it was', async () => {
    await call('create_site', { path: 'r.finndraw.json', name: 'Refused' });
    const b = await call('add_building', { path: 'r.finndraw.json', rect: { x: 0, y: 0, width: 40000, depth: 30000 } });
    const before = readFileSync(join(root, 'r.finndraw.json'), 'utf8');
    const msg = await callError('add_racking_run', { path: 'r.finndraw.json', position: [2000, 2000], bays: 4, aisleId: 'ais_nope' });
    expect(msg).toMatch(/Not saved, the change would leave the layout with errors/);
    expect(readFileSync(join(root, 'r.finndraw.json'), 'utf8')).toBe(before);
    // A door on an edge the building hasn't got.
    expect(await callError('add_door', { path: 'r.finndraw.json', buildingId: b.added.id, edge: 7, offsetMm: 1000 })).toMatch(/Not saved/);
    expect(validateLayout(JSON.parse(readFileSync(join(root, 'r.finndraw.json'), 'utf8'))).filter((i) => i.level === 'error')).toEqual([]);
  });
});
