/*
 * The 3D view: turns the model's generated solids into three.js meshes, with Roughcut's orbit
 * camera and its trackpad and mouse handling (https://github.com/Haziba/roughcut,
 * src/app/viewport.ts). Copyright (c) 2026 Harry Boyes. MIT licence, see THIRD_PARTY_NOTICES.md.
 */
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import type { ComponentLibrary } from '@/model/components';
import { type Material, type ModelPlacement, type Solid, sceneModels, sceneSolids } from '@/model/scene';
import type { CadPath, CadUnderlay, Layout, Underlay } from '@/model/types';
import type { HeatSlice } from '@/model/results';
import { underlayCentre, underlaySize } from '@/model/underlay';
import { elementPoints, elementTopMm } from '@/model/geometry';
import { bounds } from '@/model/vec2';
import { OrbitCamera, type V3 } from './camera';
import { modelUrl } from './library';

/** Read a colour token (an "h s% l%" triple) from the page's CSS. */
export function token(name: string, fallback = '0 0% 50%'): THREE.Color {
  const raw = getComputedStyle(document.documentElement).getPropertyValue(name).trim() || fallback;
  const [h, s, l] = raw.split(/\s+/);
  return new THREE.Color().setStyle(`hsl(${h}, ${s}, ${l})`);
}

const MATERIAL_TOKEN: Record<string, string> = {
  floor: '--fd-floor', wall: '--fd-wall', column: '--fd-column', rack_upright: '--fd-rack-upright', rack_beam: '--fd-rack-beam',
  rack_deck: '--fd-rack-deck', pallet: '--fd-pallet', load: '--fd-load', door_dock: '--fd-door-dock', door_roller: '--fd-door-roller',
  door_personnel: '--fd-door-personnel', leveller: '--fd-leveller', shelter: '--fd-column', aisle: '--fd-aisle', road: '--fd-road',
  marking: '--fd-marking', parking: '--fd-parking', gate: '--fd-gate', logger: '--fd-logger', door_curtain: '--fd-door-roller',
  mezzanine: '--fd-mezzanine', handrail: '--fd-rack-beam', conveyor: '--fd-conveyor', equipment: '--fd-equipment', area: '--fd-area',
  kerb: '--fd-kerb', swept: '--fd-swept',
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
}

export class Scene3D {
  renderer: THREE.WebGLRenderer;
  scene = new THREE.Scene();
  camera = new THREE.PerspectiveCamera(35, 1, 50, 5e6);
  cam = new OrbitCamera();
  private light = new THREE.DirectionalLight('#ffffff', 1.4);
  private hemi = new THREE.HemisphereLight('#ffffff', '#888888', 1.3);
  private content = new THREE.Group();
  private ground: THREE.Mesh;
  private grid: THREE.GridHelper | null = null;
  private pickables: THREE.Object3D[] = [];
  private unitBox = new THREE.BoxGeometry(1, 1, 1);
  width = 1;
  height = 1;
  private drag: { mode: 'orbit' | 'pan' | 'move'; x: number; y: number; moved: boolean; id?: string; grab?: V3 } | null = null;
  private marker: THREE.Mesh;
  /** glTF models by URL: loading, loaded (with the scene to copy) or failed (generated geometry stays). */
  private models = new Map<string, { state: 'loading' | 'ready' | 'failed'; scene?: THREE.Object3D }>();
  private loader = new GLTFLoader();
  /** Pictures by data URL, loaded once. */
  private textures = new Map<string, THREE.Texture>();
  /** Heat map textures made for this build, disposed with it. */
  private heatTextures: THREE.Texture[] = [];
  /** A CAD drawing's lines as geometry, per layer, made once per set of paths. */
  private cadGeometry = new WeakMap<CadPath[], Map<number, THREE.BufferGeometry>>();
  /** Called when a model finishes loading, so the view can rebuild with it. */
  onModelLoaded: (() => void) | null = null;
  private raf = 0;
  private resizeObs: ResizeObserver;

  constructor(private host: HTMLElement, private onPick: (id: string | null, shift: boolean) => void, private hooks?: DragHooks) {
    this.renderer = new THREE.WebGLRenderer({ antialias: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    host.appendChild(this.renderer.domElement);
    this.renderer.domElement.className = 'block h-full w-full touch-none outline-none';
    this.camera.up.set(0, 0, 1);
    this.ground = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshLambertMaterial());
    this.marker = new THREE.Mesh(new THREE.SphereGeometry(1, 16, 12), new THREE.MeshBasicMaterial({ depthTest: false, transparent: true, opacity: 0.9 }));
    this.marker.renderOrder = 10;
    this.marker.visible = false;
    this.scene.add(this.hemi, this.light, this.light.target, this.ground, this.content, this.marker);
    this.resizeObs = new ResizeObserver(() => this.resize());
    this.resizeObs.observe(host);
    this.bindInput();
    this.applyTheme();
    this.resize();
  }

  dispose() {
    cancelAnimationFrame(this.raf);
    this.resizeObs.disconnect();
    this.clear();
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }

  resize() {
    this.width = this.host.clientWidth || 1;
    this.height = this.host.clientHeight || 1;
    this.renderer.setSize(this.width, this.height);
    this.camera.aspect = this.width / this.height;
    this.camera.updateProjectionMatrix();
    this.render();
  }

  applyTheme() {
    this.renderer.setClearColor(token('--fd-canvas'));
    (this.marker.material as THREE.MeshBasicMaterial).color = token('--fd-select');
    (this.ground.material as THREE.MeshLambertMaterial).color = token('--fd-ground');
  }

  render() {
    cancelAnimationFrame(this.raf);
    this.raf = requestAnimationFrame(() => this.draw());
  }

  private draw() {
    this.camera.position.copy(v3(this.cam.eye()));
    this.camera.lookAt(v3(this.cam.target));
    this.camera.updateMatrixWorld();
    const right = new THREE.Vector3().setFromMatrixColumn(this.camera.matrixWorld, 0);
    this.light.position.copy(this.camera.position).addScaledVector(right, this.cam.distance * 0.4).add(new THREE.Vector3(0, 0, this.cam.distance * 0.8));
    this.light.target.position.copy(v3(this.cam.target));
    this.renderer.render(this.scene, this.camera);
  }

  private clear() {
    for (const o of [...this.content.children]) {
      this.content.remove(o);
      o.traverse((x) => {
        const m = x as THREE.Mesh;
        // Model copies share their geometry with the loaded model, so leave it.
        if (m.geometry && m.geometry !== this.unitBox && !m.userData.shared) m.geometry.dispose();
        const mat = m.material as THREE.Material | undefined;
        mat?.dispose();
        // An instanced mesh's instance buffers stay on the GPU until it's disposed, and the scene is
        // rebuilt on every change: a big site has around 100,000 instances.
        if ((x as THREE.InstancedMesh).isInstancedMesh) (x as THREE.InstancedMesh).dispose();
      });
    }
    for (const t of this.heatTextures) t.dispose();
    this.heatTextures = [];
    this.pickables = [];
  }

  private loadModel(url: string) {
    this.models.set(url, { state: 'loading' });
    this.loader.load(
      url,
      (g) => {
        this.models.set(url, { state: 'ready', scene: g.scene });
        this.onModelLoaded?.();
      },
      undefined,
      () => {
        // Keep drawing the generated geometry.
        this.models.set(url, { state: 'failed' });
      },
    );
  }

  /**
   * A copy of a loaded model for an element: glTF's metres and y up turned to millimetres and z up,
   * stretched to the element's size, stood on the floor at its centre and turned with it. Materials
   * named fd:<token> take the --fd-<token> drawing colour.
   */
  private addModel(m: ModelPlacement, template: THREE.Object3D, highlight: THREE.Color | null) {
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
      const base = name.startsWith('fd:') ? token(`--fd-${name.slice(3)}`) : (src.color?.clone() ?? token('--fd-equipment'));
      mesh.material = new THREE.MeshLambertMaterial({ color: highlight ? base.clone().lerp(highlight, 0.5) : base });
      mesh.userData = { id: m.elementId, shared: true };
      this.pickables.push(mesh);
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
    const mat = new THREE.LineBasicMaterial({ color: token('--fd-cad'), transparent: true, opacity: u.opacity ?? 0.7, depthWrite: false });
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
    const cold = token('--fd-heat-cold'), mid = token('--fd-heat-mid'), hot = token('--fd-heat-hot');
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

  /** Rebuild the scene from the layout. */
  build(layout: Layout, o: {
    loads: boolean; selection: string[]; hover: string | null; library: ComponentLibrary;
    /** The picture for an underlay, from the file or picked again this session. */
    pictureUrl?: (u: Underlay) => string | undefined;
    /** A heat map to show, one slice per logger height. */
    heat?: { lo: number; hi: number; slices: HeatSlice[] } | null;
  }) {
    this.clear();
    for (const el of layout.elements) {
      if (el.type === 'underlay' && !el.hidden) {
        const url = o.pictureUrl?.(el) ?? el.image.dataUrl;
        if (url) this.addPicture(el, url);
      } else if (el.type === 'cad_underlay' && !el.hidden) this.addCad(el);
    }
    // Several slices one above another are see-through enough to read the ones below.
    for (const s of o.heat?.slices ?? []) this.addHeat(s, o.heat!.lo, o.heat!.hi, o.heat!.slices.length > 1 ? 0.45 : 0.75);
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
    const selected = new Set(o.selection);
    const selColour = token('--fd-select');
    for (const m of placements) {
      if (!withModel.has(m.elementId)) continue;
      this.addModel(m, this.models.get(m.url)!.scene!, selected.has(m.elementId) || m.elementId === o.hover ? selColour : null);
    }
    const boxes = new Map<Material, Extract<Solid, { kind: 'box' }>[]>();
    for (const s of solids) {
      if (s.kind === 'box') {
        const list = boxes.get(s.material) ?? [];
        list.push(s);
        boxes.set(s.material, list);
      } else if (s.kind === 'cylinder') {
        this.addCylinder(s, selected.has(s.elementId) || s.elementId === o.hover ? selColour : null);
      } else {
        this.addSlab(s, selected.has(s.elementId) || s.elementId === o.hover ? selColour : null);
      }
    }
    const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), zAxis = new THREE.Vector3(0, 0, 1);
    for (const [material, list] of boxes) {
      const base = token(materialToken(material));
      const opacity = OPACITY[material] ?? 1;
      const mat = new THREE.MeshLambertMaterial({ color: '#ffffff', transparent: opacity < 1, opacity, depthWrite: opacity >= 1 });
      const mesh = new THREE.InstancedMesh(this.unitBox, mat, list.length);
      const ids: string[] = [];
      list.forEach((b, i) => {
        q.setFromAxisAngle(zAxis, (b.rotationDeg * Math.PI) / 180);
        m4.compose(new THREE.Vector3(...b.center), q, new THREE.Vector3(Math.max(b.size[0], 1), Math.max(b.size[1], 1), Math.max(b.size[2], 1)));
        mesh.setMatrixAt(i, m4);
        const hl = selected.has(b.elementId) || b.elementId === o.hover;
        mesh.setColorAt(i, hl ? base.clone().lerp(selColour, 0.6) : base);
        ids.push(b.elementId);
      });
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
      mesh.computeBoundingSphere();
      mesh.userData.ids = ids;
      this.content.add(mesh);
      this.pickables.push(mesh);
    }
    this.sizeGround(layout);
    this.render();
  }

  private addCylinder(s: Extract<Solid, { kind: 'cylinder' }>, highlight: THREE.Color | null) {
    const geo = new THREE.CylinderGeometry(s.radius, s.radius, Math.max(s.z1 - s.z0, 1), 32);
    geo.rotateX(Math.PI / 2);
    geo.translate(s.center[0], s.center[1], (s.z0 + s.z1) / 2);
    const base = token(materialToken(s.material));
    const mesh = new THREE.Mesh(geo, new THREE.MeshLambertMaterial({ color: highlight ? base.clone().lerp(highlight, 0.5) : base }));
    mesh.userData.id = s.elementId;
    this.content.add(mesh);
    this.pickables.push(mesh);
  }

  private addSlab(s: Extract<Solid, { kind: 'slab' }>, highlight: THREE.Color | null) {
    if (s.polygon.length < 3) return;
    const shape = new THREE.Shape(s.polygon.map(([x, y]) => new THREE.Vector2(x, y)));
    const geo = new THREE.ExtrudeGeometry(shape, { depth: Math.max(s.z1 - s.z0, 1), bevelEnabled: false });
    geo.translate(0, 0, s.z0);
    const zone = s.material.startsWith('zone_');
    const base = token(materialToken(s.material));
    const colour = highlight ? base.clone().lerp(highlight, 0.5) : base;
    const opacity = zone ? (highlight ? 0.55 : 0.3) : (OPACITY[s.material] ?? 1);
    const mat = new THREE.MeshLambertMaterial({ color: colour, transparent: opacity < 1, opacity, depthWrite: opacity >= 1, polygonOffset: true, polygonOffsetFactor: -1 });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.userData.id = s.elementId;
    if (zone) mesh.renderOrder = 1;
    this.content.add(mesh);
    this.pickables.push(mesh);
  }

  private sizeGround(layout: Layout) {
    const b = bounds(layout.elements.flatMap((e) => elementPoints(layout, e)).concat(layout.site.boundary ?? []));
    const c: V3 = b ? [(b.min[0] + b.max[0]) / 2, (b.min[1] + b.max[1]) / 2, -40] : [0, 0, -40];
    const size = b ? Math.max(b.max[0] - b.min[0], b.max[1] - b.min[1]) * 1.6 + 40000 : 200000;
    this.ground.position.set(c[0], c[1], c[2]);
    this.ground.scale.set(size, size, 1);
    if (this.grid) {
      this.scene.remove(this.grid);
      this.grid.geometry.dispose();
    }
    // About 50 lines across at most: more than that shimmers on a big site.
    const step = [5000, 10000, 25000, 50000, 100000].find((s) => size / s <= 50) ?? 100000;
    const n = Math.ceil(size / step);
    this.grid = new THREE.GridHelper(n * step, n, token('--fd-grid-major'), token('--fd-grid-minor'));
    this.grid.rotation.x = Math.PI / 2;
    this.grid.position.set(Math.round(c[0] / step) * step, Math.round(c[1] / step) * step, -35);
    (this.grid.material as THREE.Material).depthWrite = false;
    this.scene.add(this.grid);
  }

  /** Frame the layout, or the elements given, from where the camera is looking: their plan extent and their height. */
  frame(layout: Layout, ids?: string[]) {
    const els = ids?.length ? layout.elements.filter((e) => ids.includes(e.id)) : layout.elements;
    const b = bounds(els.flatMap((e) => elementPoints(layout, e)));
    if (!b) return;
    const top = Math.max(0, ...els.map((e) => elementTopMm(layout, e)));
    const r = Math.hypot(b.max[0] - b.min[0], b.max[1] - b.min[1], top) / 2;
    this.cam.frame([(b.min[0] + b.max[0]) / 2, (b.min[1] + b.max[1]) / 2, top / 2], Math.max(r, ids?.length ? 1500 : 3000), this.width / Math.max(this.height, 1));
    this.render();
  }

  // --- picking and input -----------------------------------------------------

  private ndc(x: number, y: number) {
    return new THREE.Vector2((x / this.width) * 2 - 1, -(y / this.height) * 2 + 1);
  }

  pick(x: number, y: number): { id: string; point: V3 } | null {
    const rc = new THREE.Raycaster();
    rc.setFromCamera(this.ndc(x, y), this.camera);
    const hit = rc.intersectObjects(this.pickables, false)[0];
    if (!hit) return null;
    const ud = hit.object.userData as { ids?: string[]; id?: string };
    const id = ud.ids && hit.instanceId != null ? ud.ids[hit.instanceId] : ud.id;
    return id ? { id, point: [hit.point.x, hit.point.y, hit.point.z] } : null;
  }

  private groundAt(x: number, y: number, z = 0): V3 | null {
    const rc = new THREE.Raycaster();
    rc.setFromCamera(this.ndc(x, y), this.camera);
    const p = new THREE.Vector3();
    return rc.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 0, 1), -z), p) ? [p.x, p.y, p.z] : null;
  }

  /** Screen pixels per millimetre at a point, for snapping tolerances. */
  pxPerMm(p: V3): number {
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
        this.hooks?.end();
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
