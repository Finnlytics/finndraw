/*
 * The 3D view: turns the model's generated solids into three.js meshes, with Roughcut's orbit
 * camera and its trackpad and mouse handling (https://github.com/Haziba/roughcut,
 * src/app/viewport.ts). Copyright (c) 2026 Harry Boyes. MIT licence, see THIRD_PARTY_NOTICES.md.
 */
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import type { ChangeKind, ComparisonScene } from '@/model/compare';
import type { ComponentLibrary } from '@/model/components';
import { dimensionDrawing, dimensionText } from '@/model/dimensions';
import { type Material, type ModelPlacement, type Solid, sceneModels, sceneSolids } from '@/model/scene';
import type { CadPath, CadUnderlay, Dimension, Layout, Underlay } from '@/model/types';
import type { HeatSlice } from '@/model/results';
import type { Units } from '@/model/units';
import { underlayCentre, underlaySize } from '@/model/underlay';
import { elementPoints, elementTopMm, runBase } from '@/model/geometry';
import { bounds } from '@/model/vec2';
import { OrbitCamera, type V3 } from './camera';
import { modelUrl } from './library';

/** Read a colour token (an "h s% l%" triple) from the page's CSS. */
export function token(name: string, fallback = '0 0% 50%', from: Element = document.documentElement): THREE.Color {
  const raw = getComputedStyle(from).getPropertyValue(name).trim() || fallback;
  const [h, s, l] = raw.split(/\s+/);
  return new THREE.Color().setStyle(`hsl(${h}, ${s}, ${l})`);
}

const MATERIAL_TOKEN: Record<string, string> = {
  floor: '--fd-floor', wall: '--fd-wall', column: '--fd-column', rack_upright: '--fd-rack-upright', rack_beam: '--fd-rack-beam',
  rack_deck: '--fd-rack-deck', pallet: '--fd-pallet', load: '--fd-load', door_dock: '--fd-door-dock', door_roller: '--fd-door-roller',
  door_personnel: '--fd-door-personnel', leveller: '--fd-leveller', shelter: '--fd-column', aisle: '--fd-aisle', road: '--fd-road',
  marking: '--fd-marking', parking: '--fd-parking', gate: '--fd-gate', logger: '--fd-logger', door_curtain: '--fd-door-roller',
  mezzanine: '--fd-mezzanine', handrail: '--fd-rack-beam', conveyor: '--fd-conveyor', equipment: '--fd-equipment', area: '--fd-area',
  kerb: '--fd-kerb', swept: '--fd-swept', bumper: '--fd-road',
};

const ZONE_TOKEN: Record<string, string> = {
  unknown_goods: 'unknown', cross_dock: 'crossdock',
};

function materialToken(m: Material): string {
  if (m.startsWith('zone_')) {
    const z = m.slice(5);
    return `--fd-zone-${ZONE_TOKEN[z] ?? z}`;
  }
  return MATERIAL_TOKEN[m] ?? '--fd-wall';
}

const OPACITY: Partial<Record<string, number>> = { wall: 0.5, aisle: 0.35, door_curtain: 0.45, area: 0.3, swept: 0.55 };

/** See-through things standing up: a click passes through them to whatever is seen behind. */
const SEE_THROUGH = new Set<string>(['wall', 'door_curtain']);

/** How far a selected element's colour goes towards the selection colour: boxes, and other meshes. */
const SELECT_MIX = { box: 0.6, mesh: 0.5 };

/** How far a changed element's colour goes towards its change's colour when a comparison is shown. */
const CHANGE_MIX = 0.75;

/** Dimensions in 3D: millimetres off the floor, the extension line's gap and overrun, and the tick's half length. */
const DIM_LIFT_MM = 40;
const DIM_SIZES = { gapMm: 200, pastMm: 300, tickMm: 250 };
/** A dimension's figures, in screen pixels high. */
const DIM_TEXT_PX = 11;

const v3 = (p: V3) => new THREE.Vector3(p[0], p[1], p[2]);

/**
 * Moving things in the 3D view. The view finds the point under the cursor on a level plane at the
 * height where the element was grabbed, and says how many screen pixels a millimetre is there, so
 * snapping can use the same pixel tolerances as the plan.
 */
export interface DragHooks {
  /** Whether pressing on this element and dragging moves it (rather than orbiting). */
  canDrag(id: string): boolean;
  start(id: string, grab: V3, pxPerMm: number): void;
  /** Returns the snapped point, to mark in the view, or null. */
  move(p: V3, pxPerMm: number, alt: boolean): V3 | null;
  end(): void;
  /** The browser took the pointer away (a system gesture, say): put the move back. */
  cancel?(): void;
}

/** What the view needs of a renderer; a test passes its own, as Node has no WebGL. */
export type Renderer3D = Pick<THREE.WebGLRenderer, 'domElement' | 'setPixelRatio' | 'setSize' | 'setClearColor' | 'render' | 'dispose' | 'forceContextLoss'>;

/** Something drawn for an element, so selecting it recolours it without building the scene again. */
type Part =
  | { kind: 'instance'; mesh: THREE.InstancedMesh; index: number; base: THREE.Color }
  | { kind: 'mesh'; mesh: THREE.Mesh; base: THREE.Color; zone: boolean }
  | { kind: 'line'; line: THREE.LineSegments };

export interface BuildOptions {
  loads: boolean;
  selection: string[];
  hover: string | null;
  library: ComponentLibrary;
  /** The picture for an underlay, from the file or picked again this session. */
  pictureUrl?: (u: Underlay) => string | undefined;
  /** A heat map to show, one slice per logger height. */
  heat?: { lo: number; hi: number; slices: HeatSlice[] } | null;
  /** Draw the layout's dimensions, with figures in these units. */
  dimensions?: { units: Units } | null;
  /** A comparison: changed elements in their change's colour, and what was removed, moved or resized where it was. */
  compare?: ComparisonScene | null;
}

export class Scene3D {
  renderer: Renderer3D;
  scene = new THREE.Scene();
  camera = new THREE.PerspectiveCamera(35, 1, 50, 5e6);
  cam = new OrbitCamera();
  private light = new THREE.DirectionalLight('#ffffff', 1.4);
  private hemi = new THREE.HemisphereLight('#ffffff', '#888888', 1.3);
  private content = new THREE.Group();
  private ground: THREE.Mesh;
  private grid: THREE.GridHelper | null = null;
  private gridKey = '';
  private pickables: THREE.Object3D[] = [];
  private unitBox = new THREE.BoxGeometry(1, 1, 1);
  width = 1;
  height = 1;
  private drag: { mode: 'orbit' | 'pan' | 'move'; x: number; y: number; moved: boolean; id?: string; grab?: V3 } | null = null;
  private marker: THREE.Mesh;
  /** glTF models by URL: loading, loaded (with the scene to copy) or failed (generated geometry stays). */
  private models = new Map<string, { state: 'loading' | 'ready' | 'failed'; scene?: THREE.Object3D }>();
  private loader = new GLTFLoader();
  /** Pictures by data URL, loaded once and let go when no picture uses them. */
  private textures = new Map<string, THREE.Texture>();
  /** Heat map textures made for this build, disposed with it. */
  private heatTextures: THREE.Texture[] = [];
  /** A CAD drawing's lines as geometry, per layer, made once per set of paths and let go when the drawing goes. */
  private cadGeometry = new Map<CadPath[], Map<number, THREE.BufferGeometry>>();
  /** A dimension figure's picture and material, by its text and colour, shared by every figure that says the same. */
  private figures = new Map<string, { tex: THREE.Texture; mat: THREE.SpriteMaterial; aspect: number }>();
  private sprites: { sprite: THREE.Sprite; aspect: number }[] = [];
  /** What's drawn for each element, and which are lit as selected or hovered. */
  private parts = new Map<string, Part[]>();
  private lit = new Set<string>();
  private litColour = new THREE.Color();
  private dimMaterials: { plain: THREE.LineBasicMaterial; lit: THREE.LineBasicMaterial } | null = null;
  /** Called when a model finishes loading, so the view can rebuild with it. */
  onModelLoaded: (() => void) | null = null;
  private raf = 0;
  private resizeObs: ResizeObserver;
  private disposed = false;
  /** Where the drawing colours are read from: the page, or an element in another theme (a printed sheet is always light). */
  private tokenRoot: Element | null;
  private t(name: string) { return token(name, undefined, this.tokenRoot ?? document.documentElement); }

  /**
   * `still` makes a view that draws once and takes no input or resizing, for a picture of the 3D view on a sheet.
   */
  constructor(private host: HTMLElement, private onPick: (id: string | null, shift: boolean) => void, private hooks?: DragHooks, opts: { renderer?: Renderer3D; tokensFrom?: Element; still?: boolean; pixelRatio?: number } = {}) {
    this.tokenRoot = opts.tokensFrom ?? null;
    this.renderer = opts.renderer ?? new THREE.WebGLRenderer({ antialias: true });
    this.renderer.setPixelRatio(opts.pixelRatio ?? Math.min(window.devicePixelRatio, 2));
    host.appendChild(this.renderer.domElement);
    this.renderer.domElement.className = 'block h-full w-full touch-none outline-none';
    this.camera.up.set(0, 0, 1);
    this.ground = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshLambertMaterial());
    this.marker = new THREE.Mesh(new THREE.SphereGeometry(1, 16, 12), new THREE.MeshBasicMaterial({ depthTest: false, transparent: true, opacity: 0.9 }));
    this.marker.renderOrder = 10;
    this.marker.visible = false;
    this.scene.add(this.hemi, this.light, this.light.target, this.ground, this.content, this.marker);
    this.resizeObs = new ResizeObserver(() => this.resize());
    if (!opts.still) {
      this.resizeObs.observe(host);
      this.bindInput();
    }
    this.applyTheme();
    this.resize();
  }

  /** Let go of everything on the GPU, and the WebGL context itself: browsers allow only a few at once. */
  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    cancelAnimationFrame(this.raf);
    this.resizeObs.disconnect();
    this.clear();
    for (const t of this.textures.values()) t.dispose();
    this.textures.clear();
    for (const m of this.cadGeometry.values()) for (const g of m.values()) g.dispose();
    this.cadGeometry.clear();
    for (const f of this.figures.values()) { f.tex.dispose(); f.mat.dispose(); }
    this.figures.clear();
    for (const m of this.models.values()) if (m.scene) disposeTree(m.scene);
    this.models.clear();
    this.dimMaterials?.plain.dispose();
    this.dimMaterials?.lit.dispose();
    this.dropGrid();
    for (const o of [this.ground, this.marker]) {
      o.geometry.dispose();
      (o.material as THREE.Material).dispose();
    }
    this.unitBox.dispose();
    this.renderer.dispose();
    this.renderer.forceContextLoss();
    this.renderer.domElement.remove();
  }

  resize() {
    this.width = this.host.clientWidth || 1;
    this.height = this.host.clientHeight || 1;
    this.renderer.setSize(this.width, this.height);
    this.camera.aspect = this.width / this.height;
    this.camera.updateProjectionMatrix();
    this.sizeSprites();
    this.render();
  }

  applyTheme() {
    this.renderer.setClearColor(this.t('--fd-canvas'));
    (this.marker.material as THREE.MeshBasicMaterial).color = this.t('--fd-select');
    (this.ground.material as THREE.MeshLambertMaterial).color = this.t('--fd-ground');
    // The grid's colours are in its geometry: make it again at the next build.
    this.gridKey = '';
  }

  render() {
    if (this.disposed) return;
    cancelAnimationFrame(this.raf);
    this.raf = requestAnimationFrame(() => this.draw());
  }

  /**
   * Put the three.js camera where the orbit camera is. Drawing does it, and so does anything that reads the camera
   * (picking, the pan axes, the snapping scale), as the orbit camera can have moved since the last frame was drawn.
   */
  private syncCamera() {
    this.camera.position.copy(v3(this.cam.eye()));
    this.camera.lookAt(v3(this.cam.target));
    this.camera.updateMatrixWorld();
  }

  /** Draw now rather than at the next frame, for a picture of the view. */
  drawNow() {
    cancelAnimationFrame(this.raf);
    this.draw();
  }

  private draw() {
    if (this.disposed) return;
    this.syncCamera();
    const right = new THREE.Vector3().setFromMatrixColumn(this.camera.matrixWorld, 0);
    this.light.position.copy(this.camera.position).addScaledVector(right, this.cam.distance * 0.4).add(new THREE.Vector3(0, 0, this.cam.distance * 0.8));
    this.light.target.position.copy(v3(this.cam.target));
    this.declutter();
    this.renderer.render(this.scene, this.camera);
  }

  /**
   * Leave off a dimension figure that would overlap one already shown, as the plan does where a chain is too crowded
   * at its zoom: from where the camera is now, nearest first.
   */
  private declutter() {
    if (!this.sprites.length) return;
    const h = DIM_TEXT_PX * 1.4;
    const p = new THREE.Vector3();
    const placed = new Map<string, [number, number, number, number][]>();
    const cell = (x: number, y: number) => `${Math.floor(x / 80)}:${Math.floor(y / 40)}`;
    const shown = this.sprites.map(({ sprite, aspect }) => {
      p.copy(sprite.position).project(this.camera);
      return { sprite, aspect, x: ((p.x + 1) / 2) * this.width, y: ((1 - p.y) / 2) * this.height, z: p.z };
    }).sort((a, b) => a.z - b.z);
    for (const f of shown) {
      const w = h * f.aspect;
      // The figure sits just above its point on screen (its centre is set below it).
      const r: [number, number, number, number] = [f.x - w / 2, f.y - h * 1.25, f.x + w / 2, f.y - h * 0.25];
      let clash = f.z > 1 || f.z < -1;
      for (let cx = Math.floor(r[0] / 80) - 1; !clash && cx <= Math.floor(r[2] / 80) + 1; cx++) {
        for (let cy = Math.floor(r[1] / 40) - 1; !clash && cy <= Math.floor(r[3] / 40) + 1; cy++) {
          clash = (placed.get(`${cx}:${cy}`) ?? []).some((q) => r[0] < q[2] && q[0] < r[2] && r[1] < q[3] && q[1] < r[3]);
        }
      }
      f.sprite.visible = !clash;
      if (clash) continue;
      const k = cell(f.x, f.y);
      placed.set(k, [...(placed.get(k) ?? []), r]);
    }
  }

  private clear() {
    for (const o of [...this.content.children]) {
      this.content.remove(o);
      o.traverse((x) => {
        const m = x as THREE.Mesh;
        // Model copies share their geometry with the loaded model, and sprites one quad, so leave those.
        if (m.geometry && m.geometry !== this.unitBox && !m.userData.shared) m.geometry.dispose();
        if (!m.userData.sharedMaterial) (m.material as THREE.Material | undefined)?.dispose();
        // An instanced mesh's instance buffers stay on the GPU until it's disposed, and the scene is
        // rebuilt on every change: a big site has around 100,000 instances.
        if ((x as THREE.InstancedMesh).isInstancedMesh) (x as THREE.InstancedMesh).dispose();
      });
    }
    for (const t of this.heatTextures) t.dispose();
    this.heatTextures = [];
    this.pickables = [];
    this.parts.clear();
    this.lit.clear();
    this.sprites = [];
  }

  private loadModel(url: string) {
    this.models.set(url, { state: 'loading' });
    this.loader.load(
      url,
      (g) => {
        // The view may have closed while it loaded: nothing to draw it in.
        if (this.disposed) {
          disposeTree(g.scene);
          return;
        }
        this.models.set(url, { state: 'ready', scene: g.scene });
        this.onModelLoaded?.();
      },
      undefined,
      () => {
        // Keep drawing the generated geometry.
        if (!this.disposed) this.models.set(url, { state: 'failed' });
      },
    );
  }

  private addPart(id: string, p: Part) {
    const list = this.parts.get(id);
    if (list) list.push(p);
    else this.parts.set(id, [p]);
  }

  /**
   * A copy of a loaded model for an element: glTF's metres and y up turned to millimetres and z up,
   * stretched to the element's size, stood on the floor at its centre and turned with it. Materials
   * named fd:<token> take the --fd-<token> drawing colour.
   */
  private addModel(m: ModelPlacement, template: THREE.Object3D, tint: THREE.Color | null) {
    const root = template.clone(true);
    root.rotation.x = Math.PI / 2;
    root.scale.setScalar(1000);
    const holder = new THREE.Group().add(root);
    holder.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(holder);
    const size = box.getSize(new THREE.Vector3()), centre = box.getCenter(new THREE.Vector3());
    holder.position.set(-centre.x, -centre.y, -box.min.z);
    const fit = new THREE.Group().add(holder);
    fit.scale.set(m.size[0] / Math.max(size.x, 1), m.size[1] / Math.max(size.y, 1), m.size[2] / Math.max(size.z, 1));
    const place = new THREE.Group().add(fit);
    place.position.set(m.center[0], m.center[1], 0);
    place.rotation.z = (m.rotationDeg * Math.PI) / 180;
    root.traverse((x) => {
      const mesh = x as THREE.Mesh;
      if (!mesh.isMesh) return;
      const src = mesh.material as THREE.MeshStandardMaterial;
      const name = src.name ?? '';
      let base = name.startsWith('fd:') ? this.t(`--fd-${name.slice(3)}`) : (src.color?.clone() ?? this.t('--fd-equipment'));
      if (tint) base = base.clone().lerp(tint, CHANGE_MIX);
      mesh.material = new THREE.MeshLambertMaterial({ color: base });
      mesh.userData = { id: m.elementId, shared: true };
      this.pickables.push(mesh);
      this.addPart(m.elementId, { kind: 'mesh', mesh, base, zone: false });
    });
    this.content.add(place);
  }

  /** A picture to trace over, lying on the ground where it is on the plan. */
  private addPicture(u: Underlay, url: string) {
    let tex = this.textures.get(url);
    if (!tex) {
      tex = new THREE.TextureLoader().load(url, () => this.render());
      tex.colorSpace = THREE.SRGBColorSpace;
      this.textures.set(url, tex);
    }
    const [w, h] = underlaySize(u);
    const c = underlayCentre(u);
    const mat = new THREE.MeshBasicMaterial({ map: tex, transparent: true, opacity: u.opacity ?? 0.5, depthWrite: false });
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(w, h), mat);
    mesh.position.set(c[0], c[1], 1);
    mesh.rotation.z = (u.rotationDeg * Math.PI) / 180;
    mesh.renderOrder = -1;
    this.content.add(mesh);
  }

  /** A CAD drawing's lines on the ground, in the drawing colour. */
  private addCad(u: CadUnderlay) {
    let byLayer = this.cadGeometry.get(u.paths);
    if (!byLayer) {
      const parts = new Map<number, number[]>();
      for (const p of u.paths) {
        const list = parts.get(p.layer) ?? [];
        const pts = p.points, n = pts.length / 2;
        for (let i = 0; i + 1 < n + (p.closed ? 1 : 0); i++) {
          const j = (i + 1) % n;
          list.push(pts[i * 2], pts[i * 2 + 1], 0, pts[j * 2], pts[j * 2 + 1], 0);
        }
        parts.set(p.layer, list);
      }
      byLayer = new Map([...parts].map(([k, v]) => {
        const g = new THREE.BufferGeometry();
        g.setAttribute('position', new THREE.Float32BufferAttribute(v, 3));
        return [k, g];
      }));
      this.cadGeometry.set(u.paths, byLayer);
    }
    const mat = new THREE.LineBasicMaterial({ color: this.t('--fd-cad'), transparent: true, opacity: u.opacity ?? 0.7, depthWrite: false });
    for (const [layer, g] of byLayer) {
      if (u.layers[layer]?.hidden) continue;
      const lines = new THREE.LineSegments(g, mat);
      lines.userData.shared = true;
      lines.position.set(u.position[0], u.position[1], 3);
      lines.rotation.z = (u.rotationDeg * Math.PI) / 180;
      lines.scale.set(u.mmPerUnit, u.mmPerUnit, 1);
      this.content.add(lines);
    }
  }

  /** A slice of a temperature heat map: a sheet of colour at the loggers' height. */
  private addHeat(slice: HeatSlice, lo: number, hi: number, opacity: number) {
    const g = slice.grid;
    if (!g) return;
    const cold = this.t('--fd-heat-cold'), mid = this.t('--fd-heat-mid'), hot = this.t('--fd-heat-hot');
    const canvas = document.createElement('canvas');
    canvas.width = g.nx;
    canvas.height = g.ny;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const img = ctx.createImageData(g.nx, g.ny);
    const c = new THREE.Color();
    for (let j = 0; j < g.ny; j++) {
      for (let i = 0; i < g.nx; i++) {
        const v = g.values[j * g.nx + i];
        // Rows go up from y0; the canvas goes down from its top.
        const k = ((g.ny - 1 - j) * g.nx + i) * 4;
        if (Number.isNaN(v)) { img.data[k + 3] = 0; continue; }
        const t = Math.max(0, Math.min(1, (v - lo) / (hi - lo)));
        if (t <= 0.5) c.copy(cold).lerp(mid, t * 2);
        else c.copy(mid).lerp(hot, t * 2 - 1);
        const srgb = c.clone().convertLinearToSRGB();
        img.data[k] = Math.round(srgb.r * 255);
        img.data[k + 1] = Math.round(srgb.g * 255);
        img.data[k + 2] = Math.round(srgb.b * 255);
        img.data[k + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.magFilter = THREE.NearestFilter;
    this.heatTextures.push(tex);
    const w = g.nx * g.cellMm, h = g.ny * g.cellMm;
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ map: tex, transparent: true, opacity, side: THREE.DoubleSide, depthWrite: false }));
    mesh.position.set(g.x0 + w / 2, g.y0 + h / 2, Math.max(slice.heightMm, 0) + 40);
    mesh.renderOrder = 2;
    this.content.add(mesh);
  }

  /**
   * Rebuild the scene from the layout. Selection and hover only colour what's built: when only they change, call
   * highlight(), which recolours without building again.
   */
  build(layout: Layout, o: BuildOptions) {
    if (this.disposed) return;
    this.clear();
    const pictures = new Set<string>();
    const drawings = new Set<CadPath[]>();
    for (const el of layout.elements) {
      if (el.type === 'underlay' && !el.hidden) {
        const url = o.pictureUrl?.(el) ?? el.image.dataUrl;
        if (url) {
          this.addPicture(el, url);
          pictures.add(url);
        }
      } else if (el.type === 'cad_underlay' && !el.hidden) {
        this.addCad(el);
        drawings.add(el.paths);
      }
    }
    // A picture or drawing no longer shown lets go of its texture or lines.
    for (const [url, t] of this.textures) if (!pictures.has(url)) { t.dispose(); this.textures.delete(url); }
    for (const [paths, m] of this.cadGeometry) if (!drawings.has(paths)) { for (const g of m.values()) g.dispose(); this.cadGeometry.delete(paths); }
    // Several slices one above another are see-through enough to read the ones below.
    for (const s of o.heat?.slices ?? []) this.addHeat(s, o.heat!.lo, o.heat!.hi, o.heat!.slices.length > 1 ? 0.45 : 0.75);
    const changeColour = new Map<ChangeKind, THREE.Color>();
    const tintFor = (id: string): THREE.Color | null => {
      const k = o.compare?.kinds.get(id);
      if (!k) return null;
      let c = changeColour.get(k);
      if (!c) { c = this.t(`--fd-diff-${k}`); changeColour.set(k, c); }
      return c;
    };
    // Elements with a loaded glTF model are drawn with it; the rest, and any still loading, with generated geometry.
    const placements: (ModelPlacement & { url: string })[] = [];
    for (const m of sceneModels(layout, o.library)) {
      const url = modelUrl(m.componentId) ?? (/^https:\/\//.test(m.gltf) ? m.gltf : null);
      if (url) placements.push({ ...m, url });
    }
    const withModel = new Set<string>();
    for (const m of placements) {
      const entry = this.models.get(m.url);
      if (!entry) this.loadModel(m.url);
      else if (entry.state === 'ready') withModel.add(m.elementId);
    }
    const solids = sceneSolids(layout, { loads: o.loads }).filter((s) => !withModel.has(s.elementId));
    for (const m of placements) {
      if (!withModel.has(m.elementId)) continue;
      this.addModel(m, this.models.get(m.url)!.scene!, tintFor(m.elementId));
    }
    const boxes = new Map<Material, Extract<Solid, { kind: 'box' }>[]>();
    for (const s of solids) {
      if (s.kind === 'box') {
        const list = boxes.get(s.material) ?? [];
        list.push(s);
        boxes.set(s.material, list);
      } else if (s.kind === 'cylinder') {
        this.addCylinder(s, tintFor(s.elementId));
      } else {
        this.addSlab(s, tintFor(s.elementId));
      }
    }
    const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), zAxis = new THREE.Vector3(0, 0, 1);
    for (const [material, list] of boxes) {
      const base = this.t(materialToken(material));
      const opacity = OPACITY[material] ?? 1;
      const mat = new THREE.MeshLambertMaterial({ color: '#ffffff', transparent: opacity < 1, opacity, depthWrite: opacity >= 1 });
      const mesh = new THREE.InstancedMesh(this.unitBox, mat, list.length);
      const ids: string[] = [];
      list.forEach((b, i) => {
        q.setFromAxisAngle(zAxis, (b.rotationDeg * Math.PI) / 180);
        m4.compose(new THREE.Vector3(...b.center), q, new THREE.Vector3(Math.max(b.size[0], 1), Math.max(b.size[1], 1), Math.max(b.size[2], 1)));
        mesh.setMatrixAt(i, m4);
        const tint = tintFor(b.elementId);
        const own = tint ? base.clone().lerp(tint, CHANGE_MIX) : base;
        mesh.setColorAt(i, own);
        this.addPart(b.elementId, { kind: 'instance', mesh, index: i, base: own });
        ids.push(b.elementId);
      });
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
      mesh.computeBoundingSphere();
      mesh.userData.ids = ids;
      if (SEE_THROUGH.has(material)) mesh.userData.seeThrough = true;
      this.content.add(mesh);
      this.pickables.push(mesh);
    }
    if (o.compare?.ghosts.length) this.addGhosts(o.compare.ghosts);
    if (o.dimensions) this.addDimensions(layout, o.dimensions.units);
    this.sizeGround(layout);
    this.highlight(o.selection, o.hover);
  }

  /**
   * Colour the selected and hovered elements in the selection colour, and put back the rest. Only what changed since
   * the last call is touched, so hovering over a big site costs next to nothing.
   */
  highlight(selection: string[], hover: string | null) {
    if (this.disposed) return;
    const want = new Set(selection);
    if (hover) want.add(hover);
    this.litColour = this.t('--fd-select');
    const touched = new Set<THREE.InstancedMesh>();
    const apply = (id: string, on: boolean) => {
      for (const p of this.parts.get(id) ?? []) {
        if (p.kind === 'instance') {
          p.mesh.setColorAt(p.index, on ? p.base.clone().lerp(this.litColour, SELECT_MIX.box) : p.base);
          touched.add(p.mesh);
        } else if (p.kind === 'mesh') {
          const mat = p.mesh.material as THREE.MeshLambertMaterial;
          mat.color.copy(on ? p.base.clone().lerp(this.litColour, SELECT_MIX.mesh) : p.base);
          if (p.zone) mat.opacity = on ? 0.55 : 0.3;
        } else if (this.dimMaterials) {
          p.line.material = on ? this.dimMaterials.lit : this.dimMaterials.plain;
        }
      }
    };
    for (const id of this.lit) if (!want.has(id)) apply(id, false);
    for (const id of want) if (!this.lit.has(id)) apply(id, true);
    for (const m of touched) if (m.instanceColor) m.instanceColor.needsUpdate = true;
    this.lit = want;
    this.render();
  }

  /** Whether an element is drawn lit as selected or hovered, for tests. */
  isLit(id: string) { return this.lit.has(id); }

  private addCylinder(s: Extract<Solid, { kind: 'cylinder' }>, tint: THREE.Color | null) {
    const geo = new THREE.CylinderGeometry(s.radius, s.radius, Math.max(s.z1 - s.z0, 1), 32);
    geo.rotateX(Math.PI / 2);
    geo.translate(s.center[0], s.center[1], (s.z0 + s.z1) / 2);
    let base = this.t(materialToken(s.material));
    if (tint) base = base.lerp(tint, CHANGE_MIX);
    const mesh = new THREE.Mesh(geo, new THREE.MeshLambertMaterial({ color: base }));
    mesh.userData.id = s.elementId;
    this.content.add(mesh);
    this.pickables.push(mesh);
    this.addPart(s.elementId, { kind: 'mesh', mesh, base, zone: false });
  }

  private addSlab(s: Extract<Solid, { kind: 'slab' }>, tint: THREE.Color | null) {
    if (s.polygon.length < 3) return;
    const zone = s.material.startsWith('zone_');
    let base = this.t(materialToken(s.material));
    if (tint) base = base.lerp(tint, CHANGE_MIX);
    const opacity = zone ? 0.3 : (OPACITY[s.material] ?? 1);
    const mesh = new THREE.Mesh(slabGeometry(s), new THREE.MeshLambertMaterial({ color: base, transparent: opacity < 1, opacity, depthWrite: opacity >= 1, polygonOffset: true, polygonOffsetFactor: -1 }));
    mesh.userData.id = s.elementId;
    if (zone) mesh.renderOrder = 1;
    this.content.add(mesh);
    this.pickables.push(mesh);
    this.addPart(s.elementId, { kind: 'mesh', mesh, base, zone });
  }

  /** Where things were before a comparison's changes: see-through, in the change's colour, and not to be picked. */
  private addGhosts(ghosts: ComparisonScene['ghosts']) {
    const byKind = new Map<ChangeKind, ComparisonScene['ghosts']>();
    for (const g of ghosts) byKind.set(g.change, [...(byKind.get(g.change) ?? []), g]);
    const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), zAxis = new THREE.Vector3(0, 0, 1);
    for (const [kind, list] of byKind) {
      const colour = this.t(`--fd-diff-${kind}`);
      const mat = () => new THREE.MeshLambertMaterial({ color: colour, transparent: true, opacity: kind === 'removed' ? 0.35 : 0.2, depthWrite: false });
      const boxes = list.filter((s): s is Extract<typeof s, { kind: 'box' }> => s.kind === 'box');
      if (boxes.length) {
        const mesh = new THREE.InstancedMesh(this.unitBox, mat(), boxes.length);
        boxes.forEach((b, i) => {
          q.setFromAxisAngle(zAxis, (b.rotationDeg * Math.PI) / 180);
          m4.compose(new THREE.Vector3(...b.center), q, new THREE.Vector3(Math.max(b.size[0], 1), Math.max(b.size[1], 1), Math.max(b.size[2], 1)));
          mesh.setMatrixAt(i, m4);
        });
        mesh.instanceMatrix.needsUpdate = true;
        mesh.computeBoundingSphere();
        mesh.renderOrder = 3;
        mesh.userData.ghost = kind;
        this.content.add(mesh);
      }
      for (const s of list) {
        if (s.kind === 'box' || (s.kind === 'slab' && s.polygon.length < 3)) continue;
        const geo = s.kind === 'slab' ? slabGeometry(s) : (() => {
          const g = new THREE.CylinderGeometry(s.radius, s.radius, Math.max(s.z1 - s.z0, 1), 24);
          g.rotateX(Math.PI / 2);
          g.translate(s.center[0], s.center[1], (s.z0 + s.z1) / 2);
          return g;
        })();
        const mesh = new THREE.Mesh(geo, mat());
        mesh.renderOrder = 3;
        mesh.userData.ghost = kind;
        this.content.add(mesh);
      }
    }
  }

  /**
   * The layout's dimensions, on the floor (or the deck of the mezzanine what they measure stands on): lines in the
   * dimension colour and figures that stay one size on screen, as on the plan.
   */
  private addDimensions(layout: Layout, units: Units) {
    const dims = layout.elements.filter((e): e is Dimension => e.type === 'dimension');
    if (!dims.length) return;
    if (!this.dimMaterials) this.dimMaterials = { plain: new THREE.LineBasicMaterial(), lit: new THREE.LineBasicMaterial() };
    this.dimMaterials.plain.color = this.t('--fd-dimension');
    this.dimMaterials.lit.color = this.t('--fd-select');
    const used = new Set<string>();
    for (const d of dims) {
      const drawing = dimensionDrawing(d, DIM_SIZES);
      if (!drawing) continue;
      const of = d.forId ? layout.elements.find((e) => e.id === d.forId) : undefined;
      const z = (of?.type === 'racking_run' ? runBase(layout, of) : 0) + DIM_LIFT_MM;
      const pos = drawing.lines.flatMap(([a, b]) => [a[0], a[1], z, b[0], b[1], z]);
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      const line = new THREE.LineSegments(geo, this.dimMaterials.plain);
      line.userData.sharedMaterial = true;
      line.userData.dimension = d.id;
      this.content.add(line);
      this.addPart(d.id, { kind: 'line', line });
      for (const f of drawing.figures) {
        const text = f.text ?? dimensionText(f.valueMm, units);
        const fig = this.figure(text);
        if (!fig) continue;
        used.add(text);
        const sprite = new THREE.Sprite(fig.mat);
        sprite.position.set(f.at[0], f.at[1], z);
        // Just above the line on screen, so the figure doesn't sit on it.
        sprite.center.set(0.5, -0.25);
        sprite.renderOrder = 5;
        sprite.userData = { shared: true, sharedMaterial: true };
        this.content.add(sprite);
        this.sprites.push({ sprite, aspect: fig.aspect });
      }
    }
    for (const [text, f] of this.figures) if (!used.has(text)) { f.tex.dispose(); f.mat.dispose(); this.figures.delete(text); }
    this.sizeSprites();
  }

  /** A figure's picture, drawn once for each text. None where there's no canvas to draw it on. */
  private figure(text: string) {
    const have = this.figures.get(text);
    if (have) return have;
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext?.('2d');
    if (!ctx) return null;
    const px = DIM_TEXT_PX * 2;
    const font = `500 ${px}px ui-sans-serif, system-ui, sans-serif`;
    ctx.font = font;
    const w = Math.ceil(ctx.measureText(text).width + px * 0.6);
    const h = Math.ceil(px * 1.4);
    canvas.width = w;
    canvas.height = h;
    ctx.font = font;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    // A halo in the canvas colour keeps the figure readable over anything, as on the plan.
    ctx.lineWidth = px * 0.25;
    ctx.lineJoin = 'round';
    ctx.strokeStyle = `#${this.t('--fd-canvas').getHexString(THREE.SRGBColorSpace)}`;
    ctx.strokeText(text, w / 2, h / 2);
    ctx.fillStyle = `#${this.t('--fd-dimension').getHexString(THREE.SRGBColorSpace)}`;
    ctx.fillText(text, w / 2, h / 2);
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    // Drawn over everything, as annotations are: a figure half hidden behind racking can't be read.
    const mat = new THREE.SpriteMaterial({ map: tex, sizeAttenuation: false, transparent: true, depthWrite: false, depthTest: false });
    const f = { tex, mat, aspect: w / h };
    this.figures.set(text, f);
    return f;
  }

  /** Figures are a fixed number of pixels high whatever the distance: their scale follows the view's height. */
  private sizeSprites() {
    const k = ((DIM_TEXT_PX * 1.4) / Math.max(this.height, 1)) * 2 * Math.tan((this.camera.fov * Math.PI) / 360);
    for (const { sprite, aspect } of this.sprites) sprite.scale.set(k * aspect, k, 1);
  }

  private sizeGround(layout: Layout) {
    const b = bounds(layout.elements.flatMap((e) => elementPoints(layout, e)).concat(layout.site.boundary ?? []));
    const c: V3 = b ? [(b.min[0] + b.max[0]) / 2, (b.min[1] + b.max[1]) / 2, -40] : [0, 0, -40];
    const size = b ? Math.max(b.max[0] - b.min[0], b.max[1] - b.min[1]) * 1.6 + 40000 : 200000;
    this.ground.position.set(c[0], c[1], c[2]);
    this.ground.scale.set(size, size, 1);
    // About 50 lines across at most: more than that shimmers on a big site.
    const step = [5000, 10000, 25000, 50000, 100000].find((s) => size / s <= 50) ?? 100000;
    const n = Math.ceil(size / step);
    const at: [number, number] = [Math.round(c[0] / step) * step, Math.round(c[1] / step) * step];
    // The grid stays as it is while the site's extent does: most edits don't change it.
    const key = `${n}:${step}:${at[0]}:${at[1]}`;
    if (this.grid && key === this.gridKey) return;
    this.dropGrid();
    this.grid = new THREE.GridHelper(n * step, n, this.t('--fd-grid-major'), this.t('--fd-grid-minor'));
    this.grid.rotation.x = Math.PI / 2;
    this.grid.position.set(at[0], at[1], -35);
    (this.grid.material as THREE.Material).depthWrite = false;
    this.scene.add(this.grid);
    this.gridKey = key;
  }

  private dropGrid() {
    if (!this.grid) return;
    this.scene.remove(this.grid);
    this.grid.geometry.dispose();
    (this.grid.material as THREE.Material).dispose();
    this.grid = null;
    this.gridKey = '';
  }

  /** Frame the layout, or the elements given, from where the camera is looking: their plan extent and their height. */
  frame(layout: Layout, ids?: string[]) {
    const want = ids?.length ? new Set(ids) : null;
    const els = want ? layout.elements.filter((e) => want.has(e.id)) : layout.elements;
    const b = bounds(els.flatMap((e) => elementPoints(layout, e)));
    if (!b) return;
    const top = Math.max(0, ...els.map((e) => elementTopMm(layout, e)));
    const r = Math.hypot(b.max[0] - b.min[0], b.max[1] - b.min[1], top) / 2;
    this.cam.frame([(b.min[0] + b.max[0]) / 2, (b.min[1] + b.max[1]) / 2, top / 2], Math.max(r, want ? 1500 : 3000), this.width / Math.max(this.height, 1));
    this.render();
  }

  // --- picking and input -----------------------------------------------------

  private ndc(x: number, y: number) {
    return new THREE.Vector2((x / this.width) * 2 - 1, -(y / this.height) * 2 + 1);
  }

  /**
   * The element under a point of the view, and where on it. A see-through wall in front of something else lets the
   * click through, so racking seen through a building's wall can be picked; the wall is picked where nothing is
   * behind it but its own building.
   */
  pick(x: number, y: number): { id: string; point: V3 } | null {
    this.syncCamera();
    const rc = new THREE.Raycaster();
    rc.setFromCamera(this.ndc(x, y), this.camera);
    const hits = rc.intersectObjects(this.pickables, false);
    const idOf = (h: THREE.Intersection) => {
      const ud = h.object.userData as { ids?: string[]; id?: string };
      return ud.ids && h.instanceId != null ? ud.ids[h.instanceId] : ud.id;
    };
    const hit = hits.find((h) => !h.object.userData.seeThrough) ?? hits[0];
    if (!hit) return null;
    const id = idOf(hit);
    return id ? { id, point: [hit.point.x, hit.point.y, hit.point.z] } : null;
  }

  private groundAt(x: number, y: number, z = 0): V3 | null {
    this.syncCamera();
    const rc = new THREE.Raycaster();
    rc.setFromCamera(this.ndc(x, y), this.camera);
    const p = new THREE.Vector3();
    return rc.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 0, 1), -z), p) ? [p.x, p.y, p.z] : null;
  }

  /** Screen pixels per millimetre at a point, for snapping tolerances. */
  pxPerMm(p: V3): number {
    this.syncCamera();
    const d = this.camera.position.distanceTo(v3(p));
    return this.height / (2 * Math.max(d, 1) * Math.tan((this.camera.fov * Math.PI) / 360));
  }

  /** Show a small mark at a point (where a drag has snapped to), or hide it. */
  setMarker(p: V3 | null) {
    this.marker.visible = !!p;
    if (p) {
      this.marker.position.set(p[0], p[1], p[2]);
      this.marker.scale.setScalar(5 / this.pxPerMm(p));
    }
    this.render();
  }

  private axes() {
    this.syncCamera();
    const m = this.camera.matrixWorld;
    const r = new THREE.Vector3().setFromMatrixColumn(m, 0), u = new THREE.Vector3().setFromMatrixColumn(m, 1);
    return { right: [r.x, r.y, r.z] as V3, up: [u.x, u.y, u.z] as V3 };
  }

  private bindInput() {
    const el = this.renderer.domElement;
    el.tabIndex = 0;
    const xy = (e: MouseEvent) => {
      const r = el.getBoundingClientRect();
      return { x: e.clientX - r.left, y: e.clientY - r.top };
    };
    el.addEventListener('wheel', (e) => {
      e.preventDefault();
      const { x, y } = xy(e);
      // Mouse wheel against trackpad, guessed from the wheel delta steps, as Roughcut does.
      const wd = (e as WheelEvent & { wheelDeltaY?: number }).wheelDeltaY ?? 0;
      const mouseWheel = e.deltaMode !== 0 || (e.deltaX === 0 && wd !== 0 && wd % 120 === 0);
      if (e.ctrlKey || mouseWheel) {
        this.cam.zoom(Math.exp(e.deltaY * (e.ctrlKey ? 0.012 : 0.0015)), this.pick(x, y)?.point ?? this.groundAt(x, y));
      } else if (e.shiftKey) {
        const { right, up } = this.axes();
        this.cam.pan(-e.deltaX, -e.deltaY, right, up, this.height);
      } else {
        this.cam.orbit(e.deltaX, e.deltaY);
      }
      this.render();
    }, { passive: false });
    // Fingers on a touch screen: one orbits (or moves what's selected, or taps to select), two pinch to zoom and pan.
    const touches = new Map<number, { x: number; y: number }>();
    let pinch: { d: number; mx: number; my: number } | null = null;
    const twoFingers = () => {
      const [a, b] = [...touches.values()];
      return { d: Math.hypot(a.x - b.x, a.y - b.y), mx: (a.x + b.x) / 2, my: (a.y + b.y) / 2 };
    };
    el.addEventListener('pointerdown', (e) => {
      el.focus();
      try { el.setPointerCapture(e.pointerId); } catch { /* a pointer the browser no longer tracks */ }
      if (e.pointerType === 'touch') {
        touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
        if (touches.size === 2) {
          // A second finger ends whatever the first was doing: a move it started is kept.
          if (this.drag?.mode === 'move' && this.drag.moved) { this.hooks?.end(); this.setMarker(null); }
          this.drag = null;
          pinch = twoFingers();
          return;
        }
        if (touches.size > 2) return;
      }
      const pan = e.button === 1 || e.button === 2 || e.shiftKey;
      this.drag = { mode: pan ? 'pan' : 'orbit', x: e.clientX, y: e.clientY, moved: false };
      // Pressing on a selected element and dragging moves it.
      if (!pan && e.button === 0 && this.hooks) {
        const { x, y } = xy(e);
        const hit = this.pick(x, y);
        if (hit && this.hooks.canDrag(hit.id)) this.drag = { ...this.drag, mode: 'move', id: hit.id, grab: hit.point };
      }
    });
    el.addEventListener('pointermove', (e) => {
      if (e.pointerType === 'touch' && touches.has(e.pointerId)) {
        touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
        if (pinch && touches.size === 2) {
          const now = twoFingers();
          const r = el.getBoundingClientRect();
          const anchor = this.groundAt(now.mx - r.left, now.my - r.top);
          if (now.d > 0 && pinch.d > 0) this.cam.zoom(pinch.d / now.d, anchor);
          const { right, up } = this.axes();
          this.cam.pan(now.mx - pinch.mx, now.my - pinch.my, right, up, this.height);
          pinch = now;
          this.render();
          return;
        }
      }
      const d = this.drag;
      if (!d) return;
      const [dx, dy] = [e.clientX - d.x, e.clientY - d.y];
      if (!d.moved && Math.hypot(dx, dy) < (e.pointerType === 'touch' ? 8 : 4)) return;
      if (d.mode === 'move' && this.hooks && d.grab) {
        if (!d.moved) this.hooks.start(d.id!, d.grab, this.pxPerMm(d.grab));
        d.moved = true;
        const { x, y } = xy(e);
        const p = this.groundAt(x, y, d.grab[2]);
        if (p) this.setMarker(this.hooks.move(p, this.pxPerMm(p), e.altKey));
        return;
      }
      d.moved = true;
      d.x = e.clientX;
      d.y = e.clientY;
      if (d.mode === 'orbit') this.cam.orbit(-dx * 1.2, dy * 1.2);
      else {
        const { right, up } = this.axes();
        this.cam.pan(dx, dy, right, up, this.height);
      }
      this.render();
    });
    const release = (e: PointerEvent) => {
      if (el.hasPointerCapture(e.pointerId)) el.releasePointerCapture(e.pointerId);
      if (e.pointerType === 'touch') {
        touches.delete(e.pointerId);
        if (pinch) {
          // Lifting one of two fingers ends the pinch; nothing else happens until all are up.
          if (touches.size < 2) pinch = null;
          return;
        }
      }
      const d = this.drag;
      this.drag = null;
      if (d?.mode === 'move' && d.moved) {
        // A cancelled pointer (the browser took it for a gesture of its own) puts the move back; lifting keeps it.
        if (e.type === 'pointercancel' && this.hooks?.cancel) this.hooks.cancel();
        else this.hooks?.end();
        this.setMarker(null);
        return;
      }
      if (e.type === 'pointerup' && d && !d.moved && e.button === 0) {
        const { x, y } = xy(e);
        this.onPick(this.pick(x, y)?.id ?? null, e.shiftKey);
      }
    };
    el.addEventListener('pointerup', release);
    el.addEventListener('pointercancel', release);
    el.addEventListener('contextmenu', (e) => e.preventDefault());
  }
}

/** A plan polygon extruded from z0 to z1. */
function slabGeometry(s: Extract<Solid, { kind: 'slab' }>): THREE.ExtrudeGeometry {
  const shape = new THREE.Shape(s.polygon.map(([x, y]) => new THREE.Vector2(x, y)));
  const geo = new THREE.ExtrudeGeometry(shape, { depth: Math.max(s.z1 - s.z0, 1), bevelEnabled: false });
  geo.translate(0, 0, s.z0);
  return geo;
}

/** Dispose every geometry and material in a tree, such as a loaded model nothing will draw. */
function disposeTree(o: THREE.Object3D) {
  o.traverse((x) => {
    const m = x as THREE.Mesh;
    m.geometry?.dispose();
    const mats = Array.isArray(m.material) ? m.material : m.material ? [m.material] : [];
    for (const mat of mats) {
      for (const v of Object.values(mat)) if ((v as THREE.Texture)?.isTexture) (v as THREE.Texture).dispose();
      mat.dispose();
    }
  });
}

/**
 * A picture of the 3D view for a printed sheet, as a PNG data URL: the layout from a direction, framed, in the sheet's
 * colours (read from `tokensFrom`, an element in the light theme). Null where the browser can't make a WebGL context.
 */
export function snapshot3d(layout: Layout, o: { library: ComponentLibrary; units: Units; widthPx: number; heightPx: number; yawDeg?: number; pitchDeg?: number; tokensFrom: Element }): string | null {
  const canvas = document.createElement('canvas');
  let renderer: THREE.WebGLRenderer;
  try {
    renderer = new THREE.WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: true });
  } catch {
    return null;
  }
  const host = { appendChild() {}, clientWidth: o.widthPx, clientHeight: o.heightPx } as unknown as HTMLElement;
  const s = new Scene3D(host, () => {}, undefined, { renderer, tokensFrom: o.tokensFrom, still: true, pixelRatio: 1 });
  try {
    s.build(layout, { loads: true, selection: [], hover: null, library: o.library, dimensions: null });
    s.cam.yaw = ((o.yawDeg ?? -115) * Math.PI) / 180;
    s.cam.pitch = ((o.pitchDeg ?? 35) * Math.PI) / 180;
    s.frame(layout);
    s.drawNow();
    return canvas.toDataURL('image/png');
  } finally {
    s.dispose();
  }
}
