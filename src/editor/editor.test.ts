// The editor's history, duplicating, keeping and the 3D scene, without a browser: in Node the
// editor has no IndexedDB and keeps nothing until a test gives it a store.
import * as THREE from 'three';
import { describe, expect, it, vi } from 'vitest';
import { addElement, createLayout } from '@/model/ops';
import { Editor } from './editor';
import { Keep, type KeepBackend, memoryBackend } from './keep';
import { Scene3D } from './scene3d';
import type { PtrEvt } from './tools';

const at = (p: [number, number], x: number): PtrEvt => ({ p, x, y: 100, shift: false, alt: false });
const box = (e: Editor, x: number) => e.commit(() => addElement(e.layout, { type: 'equipment', position: [x, 0] }, e.library));
const position = (e: Editor, id: string) => (e.element(id) as { position: number[] } | undefined)?.position;

/** Start dragging element b from x 5000 to 8000 with the select tool. */
function drag(e: Editor, id: string) {
  e.select(id);
  e.tool.onDown(at([5000, 0], 100));
  e.tool.onMove(at([8000, 0], 200));
}

describe('undo and redo during a drag', () => {
  it('undo pressed mid-drag cancels the drag and keeps the step before it', () => {
    const e = new Editor();
    const a = box(e, 0);
    const b = box(e, 5000);
    drag(e, b.id);
    e.undo();
    expect(position(e, b.id)).toEqual([5000, 0]);
    expect(e.dragging).toBe(false);
    e.undo();
    expect(e.layout.elements.map((x) => x.id)).toEqual([a.id]);
    e.redo();
    expect(e.layout.elements.map((x) => x.id)).toEqual([a.id, b.id]);
  });

  it('undo pressed during a move in 3D cancels the move', () => {
    const e = new Editor();
    box(e, 0);
    const b = box(e, 5000);
    e.select(b.id);
    e.startMove3d([5000, 0], 0.02);
    e.drag3d!.to([9000, 0], 0.02, true);
    e.undo();
    e.drag3d?.to([9500, 0], 0.02, true);
    e.endMove3d();
    expect(position(e, b.id)).toEqual([5000, 0]);
    expect(e.dragging).toBe(false);
    expect(e.layout.elements).toHaveLength(2);
  });

  it('a drag cancelled with Escape keeps the redo steps', () => {
    const e = new Editor();
    const b = box(e, 5000);
    e.update(b.id, { name: 'X' });
    e.undo();
    drag(e, b.id);
    e.tool.cancel();
    expect(e.canRedo).toBe(true);
    e.redo();
    expect(e.element(b.id)?.name).toBe('X');
  });

  it('a cancelled drag leaves a saved file with nothing to save', () => {
    const e = new Editor();
    const l = createLayout({ name: 'x' });
    const el = addElement(l, { type: 'equipment', position: [5000, 0] });
    e.load(JSON.parse(JSON.stringify(l)), 'x.finndraw.json');
    drag(e, el.id);
    e.tool.cancel();
    expect(e.dirty).toBe(false);
  });
});

describe('duplicating', () => {
  it('links the copied dimensions to the copied run, not the original', () => {
    const e = new Editor();
    const run = e.commit(() => addElement(e.layout, { type: 'racking_run', componentId: 'racking.selective-pallet.eu', position: [0, 0], rotationDeg: 0, bays: 5 }, e.library));
    e.autoDimension(run.id);
    e.select(e.layout.elements.map((x) => x.id));
    e.duplicateSelection();
    const copies = e.selection.map((id) => e.element(id)!);
    const copyRun = copies.find((x) => x.type === 'racking_run')!;
    expect(copyRun.id).not.toBe(run.id);
    const dims = copies.filter((x) => x.type === 'dimension');
    expect(dims.length).toBeGreaterThan(0);
    for (const d of dims) expect((d as { forId?: string }).forId).toBe(copyRun.id);
  });

  it('puts copied racking on the copied deck', () => {
    const e = new Editor();
    const deck = e.commit(() => addElement(e.layout, { type: 'mezzanine', position: [0, 0], widthMm: 20000, depthMm: 10000 }, e.library));
    e.commit(() => addElement(e.layout, { type: 'racking_run', position: [1000, 1000], bays: 3, mezzanineId: deck.id }, e.library));
    e.select(e.layout.elements.map((x) => x.id));
    e.duplicateSelection();
    const copies = e.selection.map((id) => e.element(id)!);
    const copyDeck = copies.find((x) => x.type === 'mezzanine')!;
    expect((copies.find((x) => x.type === 'racking_run') as { mezzanineId?: string }).mezzanineId).toBe(copyDeck.id);
  });

  it('makes a copied automatic dimension an ordinary one when its element stays behind', () => {
    const e = new Editor();
    const run = e.commit(() => addElement(e.layout, { type: 'racking_run', position: [0, 0], bays: 5 }, e.library));
    e.autoDimension(run.id);
    const dim = e.layout.elements.find((x) => x.type === 'dimension')!;
    e.select(dim.id);
    e.duplicateSelection();
    expect((e.element(e.selection[0]) as { forId?: string }).forId).toBeUndefined();
  });
});

/** An editor keeping into the store given, as it would into IndexedDB. */
async function keeping(backend: KeepBackend) {
  const e = new Editor();
  await new Promise((r) => setTimeout(r, 0)); // the constructor's own start, which finds no IndexedDB in Node
  (e as unknown as { keeper: Keep }).keeper = new Keep(backend);
  e.keepState = { state: 'kept', bytes: 1, at: 1 };
  return e;
}

describe('keeping in the browser', () => {
  it('opening a sample again doesn\'t replace the changed copy kept from last time', async () => {
    const mem = memoryBackend();
    const e = await keeping(mem);
    await e.loadSample('cold-chain');
    const id = e.layout.elements[0].id;
    const key = e.currentKey;
    e.update(id, { name: 'Mine' });
    await e.autosave();
    await e.newLayout();
    await e.autosave();
    await e.loadSample('cold-chain');
    await e.autosave();
    const r = await new Keep(mem).get(key);
    expect(JSON.parse(r!.text!).elements.find((x: { id: string }) => x.id === id).name).toBe('Mine');
    expect(e.currentKey).not.toBe(key);
  });

  it('leaving a site while it\'s being kept waits, then keeps the latest changes', async () => {
    const mem = memoryBackend();
    const held: (() => void)[] = [];
    const slow: KeepBackend = { ...mem, put: (s, k, v) => new Promise<void>((res) => { held.push(() => void mem.put(s, k, v).then(res)); }) };
    const e = await keeping(slow);
    const confirm = vi.fn(() => false);
    vi.stubGlobal('confirm', confirm);
    box(e, 0);
    const key = e.currentKey;
    const first = e.autosave();
    box(e, 5000);
    const leaving = e.newLayout();
    for (let i = 0; i < 20; i++) {
      while (held.length) held.shift()!();
      await new Promise((r) => setTimeout(r, 0));
    }
    await first;
    await leaving;
    const r = await new Keep(mem).get(key);
    expect(JSON.parse(r!.text!).elements).toHaveLength(2);
    expect(confirm).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });
});

describe('the 3D scene', () => {
  it('frees its instanced meshes when it rebuilds', () => {
    const unitBox = new THREE.BoxGeometry(1, 1, 1);
    const content = new THREE.Group();
    const mesh = new THREE.InstancedMesh(unitBox, new THREE.MeshLambertMaterial(), 3);
    content.add(mesh);
    const spy = vi.spyOn(mesh, 'dispose');
    (Scene3D.prototype as unknown as { clear(this: unknown): void }).clear.call({ content, unitBox, heatTextures: [], pickables: [] });
    expect(spy).toHaveBeenCalled();
  });
});

describe('dimensions in the editor', () => {
  it('follow a run made longer in its properties, as one undo step', () => {
    const e = new Editor();
    const run = e.commit(() => addElement(e.layout, { type: 'racking_run', position: [0, 0], rotationDeg: 0, bays: 3, bayWidthMm: 2700 }, e.library));
    e.autoDimension(run.id);
    const length = () => e.layout.elements.find((x) => x.type === 'dimension' && x.measures === 'length') as { points: number[][] };
    e.update(run.id, { bays: 4 });
    expect(length().points[1][0]).toBe(10800);
    e.undo();
    expect(length().points[1][0]).toBe(8100);
  });

  it('stop following once a point of one is dragged by hand', () => {
    const e = new Editor();
    const run = e.commit(() => addElement(e.layout, { type: 'racking_run', position: [0, 0], rotationDeg: 0, bays: 3, bayWidthMm: 2700 }, e.library));
    e.autoDimension(run.id);
    const length = e.layout.elements.find((x) => x.type === 'dimension' && x.measures === 'length')!;
    e.select(length.id);
    e.plan.zoom = 0.05;
    e.tool.onDown(at([8100, 0], 100));
    e.tool.onMove(at([9000, 0], 200));
    e.tool.onUp(at([9000, 0], 200));
    const after = e.element(length.id) as { forId?: string; points: number[][] };
    expect(after.forId).toBeUndefined();
    e.update(run.id, { bays: 5 });
    expect((e.element(length.id) as { points: number[][] }).points[1][0]).toBe(9000);
  });
});
