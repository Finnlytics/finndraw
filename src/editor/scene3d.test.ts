// The 3D view without a browser: three.js builds and picks in Node, with a stand-in for the WebGL renderer and the
// few parts of the page the view reads (the canvas, the colour tokens, animation frames).
import * as THREE from 'three';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { compareLayouts, comparisonScene } from '@/model/compare';
import { addElement, createLayout } from '@/model/ops';
import type { Layout, Point } from '@/model/types';
import { LIBRARY } from './library';
import { type DragHooks, type Renderer3D, Scene3D } from './scene3d';

const rect = (x0: number, y0: number, x1: number, y1: number): Point[] => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];

/** The canvas: enough of one to take listeners and have events sent to it. */
class FakeCanvas {
  className = '';
  tabIndex = 0;
  removed = false;
  private listeners = new Map<string, ((e: unknown) => void)[]>();
  addEventListener(type: string, fn: (e: unknown) => void) { this.listeners.set(type, [...(this.listeners.get(type) ?? []), fn]); }
  send(type: string, e: Record<string, unknown>) {
    for (const fn of this.listeners.get(type) ?? []) fn({ type, pointerId: 1, pointerType: 'mouse', button: 0, shiftKey: false, altKey: false, preventDefault() {}, ...e });
  }
  getBoundingClientRect() { return { left: 0, top: 0 }; }
  focus() {}
  remove() { this.removed = true; }
  setPointerCapture() {}
  hasPointerCapture() { return false; }
  releasePointerCapture() {}
}

/** A few drawing colours that differ, so a colour change shows; the rest fall back to grey. */
const TOKENS: Record<string, string> = { '--fd-select': '258 90% 58%', '--fd-equipment': '30 60% 45%', '--fd-diff-moved': '215 85% 45%', '--fd-dimension': '222 40% 18%' };

let canvas: FakeCanvas;
let renderer: Renderer3D & { dispose: ReturnType<typeof vi.fn>; forceContextLoss: ReturnType<typeof vi.fn> };

beforeEach(() => {
  vi.stubGlobal('window', { devicePixelRatio: 1 });
  vi.stubGlobal('requestAnimationFrame', () => 1);
  vi.stubGlobal('cancelAnimationFrame', () => {});
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  vi.stubGlobal('document', { documentElement: {}, createElement: () => ({ getContext: () => null }) });
  vi.stubGlobal('getComputedStyle', () => ({ getPropertyValue: (n: string) => TOKENS[n] ?? '' }));
  canvas = new FakeCanvas();
  renderer = {
    domElement: canvas as unknown as HTMLCanvasElement,
    setPixelRatio() {}, setSize() {}, setClearColor() {}, render() {},
    dispose: vi.fn(), forceContextLoss: vi.fn(),
  } as never;
});
afterEach(() => vi.unstubAllGlobals());

const host = () => ({ appendChild() {}, clientWidth: 800, clientHeight: 600 }) as unknown as HTMLElement;
const view = (hooks?: DragHooks, onPick: (id: string | null) => void = () => {}) => new Scene3D(host(), onPick, hooks, { renderer });
const opts = (o: Partial<Parameters<Scene3D['build']>[1]> = {}) => ({ loads: false, selection: [], hover: null, library: LIBRARY, ...o });

/** A building with a box of equipment in the middle of it. */
function site(): { l: Layout; box: string } {
  const l = createLayout({ name: '3D' });
  addElement(l, { type: 'building', id: 'b', outline: rect(0, 0, 40000, 30000), heightMm: 8000 });
  const box = addElement(l, { type: 'equipment', position: [20000, 15000], widthMm: 4000, depthMm: 4000, heightMm: 3000, rotationDeg: 0 }).id;
  return { l, box };
}

/** Look at a point from the south, nearly level, from a distance. */
function lookFromSouth(s: Scene3D, at: [number, number, number], distance: number) {
  s.cam.target = at;
  s.cam.yaw = -Math.PI / 2;
  s.cam.pitch = 0.05;
  s.cam.distance = distance;
}

const instanceColour = (s: Scene3D, id: string) => {
  const parts = (s as unknown as { parts: Map<string, { kind: string; mesh: THREE.InstancedMesh; index: number }[]> }).parts.get(id)!;
  const p = parts.find((x) => x.kind === 'instance')!;
  const c = new THREE.Color();
  p.mesh.getColorAt(p.index, c);
  return c;
};

describe('picking in 3D', () => {
  it('uses the camera as it is now, not as the last frame drew it', () => {
    const { l, box } = site();
    const s = view();
    s.build(l, opts());
    // No frame has been drawn yet: the camera has only been framed.
    s.frame(l, [box]);
    expect(s.pick(400, 300)?.id).toBe(box);
  });

  it('picks what is seen through a building\'s wall, not the wall', () => {
    const { l, box } = site();
    const s = view();
    s.build(l, opts());
    lookFromSouth(s, [20000, 15000, 1500], 40000);
    expect(s.pick(400, 300)?.id).toBe(box);
  });
});

describe('selecting in 3D', () => {
  it('recolours what is selected or hovered without building the scene again', () => {
    const { l, box } = site();
    const s = view();
    s.build(l, opts());
    const before = [...(s as unknown as { content: THREE.Group }).content.children];
    const plain = instanceColour(s, box);
    s.highlight([box], null);
    expect((s as unknown as { content: THREE.Group }).content.children).toEqual(before);
    expect(instanceColour(s, box).equals(plain)).toBe(false);
    expect(s.isLit(box)).toBe(true);
    s.highlight([], null);
    expect(instanceColour(s, box).equals(plain)).toBe(true);
  });
});

describe('the 3D scene\'s GPU resources', () => {
  it('frees its instanced meshes when it rebuilds', () => {
    const { l } = site();
    const s = view();
    s.build(l, opts());
    const meshes = (s as unknown as { content: THREE.Group }).content.children.filter((o) => (o as THREE.InstancedMesh).isInstancedMesh) as THREE.InstancedMesh[];
    const spies = meshes.map((m) => vi.spyOn(m, 'dispose'));
    s.build(l, opts());
    for (const spy of spies) expect(spy).toHaveBeenCalled();
  });

  it('lets go of the WebGL context and everything it made when it closes', () => {
    const { l } = site();
    const s = view();
    s.build(l, opts());
    const grid = (s as unknown as { grid: THREE.GridHelper }).grid;
    const gridMaterial = vi.spyOn(grid.material as THREE.Material, 'dispose');
    s.dispose();
    expect(renderer.dispose).toHaveBeenCalled();
    expect(renderer.forceContextLoss).toHaveBeenCalled();
    expect(gridMaterial).toHaveBeenCalled();
    expect(canvas.removed).toBe(true);
  });

  it('lets go of a picture\'s texture once no picture shows it', () => {
    const { l } = site();
    const url = 'data:image/png;base64,AAAA';
    const u = addElement(l, { type: 'underlay', position: [0, 0], rotationDeg: 0, mmPerPx: 10, image: { mediaType: 'image/png', widthPx: 100, heightPx: 100, dataUrl: url } } as never);
    const s = view();
    const tex = new THREE.Texture();
    const spy = vi.spyOn(tex, 'dispose');
    (s as unknown as { textures: Map<string, THREE.Texture> }).textures.set(url, tex);
    s.build(l, opts());
    expect(spy).not.toHaveBeenCalled();
    l.elements = l.elements.filter((e) => e.id !== u.id);
    s.build(l, opts());
    expect(spy).toHaveBeenCalled();
  });

  it('frees the grid it replaces when the site grows', () => {
    const { l } = site();
    const s = view();
    s.build(l, opts());
    const first = (s as unknown as { grid: THREE.GridHelper }).grid;
    const spy = vi.spyOn(first.material as THREE.Material, 'dispose');
    s.build(l, opts());
    // Nothing moved: the same grid.
    expect((s as unknown as { grid: THREE.GridHelper }).grid).toBe(first);
    addElement(l, { type: 'building', outline: rect(200000, 0, 260000, 30000), heightMm: 8000 });
    s.build(l, opts());
    expect(spy).toHaveBeenCalled();
  });

  it('ignores a model that finishes loading after the view has closed', () => {
    const l = createLayout({ name: 'Bench' });
    addElement(l, { type: 'equipment', componentId: 'equipment.packing-bench.eu', position: [0, 0] }, LIBRARY);
    const s = view();
    let loaded: ((g: { scene: THREE.Object3D }) => void) | null = null;
    (s as unknown as { loader: unknown }).loader = { load: (_u: string, ok: typeof loaded) => { loaded = ok; } };
    const rebuilt = vi.fn();
    s.onModelLoaded = rebuilt;
    s.build(l, opts());
    expect(loaded).not.toBeNull();
    s.dispose();
    const geometry = new THREE.BoxGeometry(1, 1, 1);
    const freed = vi.spyOn(geometry, 'dispose');
    loaded!({ scene: new THREE.Mesh(geometry, new THREE.MeshLambertMaterial()) });
    expect(rebuilt).not.toHaveBeenCalled();
    expect(freed).toHaveBeenCalled();
  });
});

describe('moving in 3D', () => {
  it('puts a move back when the browser cancels the pointer', () => {
    const { l, box } = site();
    const hooks = { canDrag: () => true, start: vi.fn(), move: vi.fn(() => null), end: vi.fn(), cancel: vi.fn() };
    const s = view(hooks);
    s.build(l, opts({ selection: [box] }));
    s.frame(l, [box]);
    canvas.send('pointerdown', { clientX: 400, clientY: 300 });
    canvas.send('pointermove', { clientX: 450, clientY: 300 });
    expect(hooks.start).toHaveBeenCalled();
    canvas.send('pointercancel', { clientX: 450, clientY: 300 });
    expect(hooks.cancel).toHaveBeenCalled();
    expect(hooks.end).not.toHaveBeenCalled();
  });
});

describe('dimensions in 3D', () => {
  it('draws each dimension as lines on the floor, lit when it is selected', () => {
    const { l } = site();
    const d = addElement(l, { type: 'dimension', dimensionType: 'aligned', points: [[0, 0], [40000, 0]], offsetMm: -2000 });
    const s = view();
    s.build(l, opts({ dimensions: { units: 'metric' } }));
    const lines = (s as unknown as { content: THREE.Group }).content.children.filter((o) => o.userData.dimension === d.id) as THREE.LineSegments[];
    expect(lines).toHaveLength(1);
    const pos = lines[0].geometry.getAttribute('position');
    // The dimension line two metres south of the building, on the floor.
    expect(pos.getY(0)).toBeCloseTo(-2000);
    expect(pos.getZ(0)).toBeGreaterThan(0);
    const plain = lines[0].material;
    s.highlight([d.id], null);
    expect(lines[0].material).not.toBe(plain);
  });

  it('leaves them out when they are turned off', () => {
    const { l } = site();
    addElement(l, { type: 'dimension', dimensionType: 'aligned', points: [[0, 0], [40000, 0]], offsetMm: -2000 });
    const s = view();
    s.build(l, opts());
    expect((s as unknown as { content: THREE.Group }).content.children.some((o) => o.userData.dimension)).toBe(false);
  });
});

describe('comparing in 3D', () => {
  it('colours what changed and shows where it was, without making the old place pickable', () => {
    const { l, box } = site();
    const before = JSON.parse(JSON.stringify(l)) as Layout;
    const el = l.elements.find((e) => e.id === box) as { position: Point };
    el.position = [30000, 15000];
    const s = view();
    s.build(l, opts());
    const plain = instanceColour(s, box);
    s.build(l, opts({ compare: comparisonScene(before, l, compareLayouts(before, l)) }));
    expect(instanceColour(s, box).equals(plain)).toBe(false);
    const ghosts = (s as unknown as { content: THREE.Group }).content.children.filter((o) => o.userData.ghost === 'moved');
    expect(ghosts.length).toBeGreaterThan(0);
    // Looking at where it was picks nothing of it.
    lookFromSouth(s, [20000, 15000, 1500], 12000);
    expect(s.pick(400, 300)?.id).not.toBe(box);
  });
});
