/*
 * The editor's state: the layout, selection, tools, undo and redo, files and the keyboard.
 * Snapshot undo and redo, autosave, the File System Access API save and open with a download
 * fallback, and the measurements box keyboard handling are adapted from Roughcut
 * (https://github.com/Haziba/roughcut, src/app/editor.ts). Copyright (c) 2026 Harry Boyes.
 * MIT licence, see THIRD_PARTY_NOTICES.md.
 */
import { type ComponentLibrary } from '@/model/components';
import { deriveWms } from '@/model/derive';
import { layoutText, layoutWithoutExtras } from '@/model/serialise';
import { finnWmsFileName, readLayoutFile } from '@/model/finnwms';
import { cornerPoints, elementPoints, findElement, movingTogether, translateElement } from '@/model/geometry';
import { mappingStudyInput, planLoggers, pruneResults } from '@/model/mapping';
import { addAutoDimensions, addElement, createLayout, duplicateElements, followDimensions, removeElement, touch, updateElement } from '@/model/ops';
import type { GeneratedSite } from '@/model/generate';
import { newId } from '@/model/ids';
import { decodeShare } from '@/model/share';
import { SAMPLES, type SampleId } from './samples';
import type { Element, Layout, MappingStudy, Point, Underlay } from '@/model/types';
import { fitScale, turnUnderlay } from '@/model/underlay';
import { type DxfDrawing, readDxf } from '@/model/dxf';
import { type LayerUse, cadImport, turnCad } from '@/model/cad';
import { type Units, formatLength } from '@/model/units';
import type { CheckSummary } from '@/model/checks';
import { type Issue, checkLayout, validateSchema } from '@/model/validate';
import { bounds, dist } from '@/model/vec2';
import { type PlanFrame, fitFrame, visibleFrame } from './frame';
import { newInference } from './inference';
import { pickPictureFile, readPicture } from './picture';
import { type HeatMode, type ReadingsInput, setReadings } from '@/model/results';
import { LIBRARY } from './library';
import { type SnapTargets, snapTargets } from './snap';
import { MoveDrag, type Overlay, type Tool, type ToolName, emptyOverlay, makeTool } from './tools';
import { Keep, type KeepState, type RecentEntry, indexedDbBackend, keepProblem, keyOf } from './keep';

const PREFS_KEY = 'finndraw:prefs';

/** The status bar's hint in the viewer. */
const VIEW_HINT = 'Viewing only. Click to select and see its properties; drag or scroll to pan, pinch or wheel to zoom.';

export const TOOL_KEYS: Record<string, ToolName> = {
  ' ': 'select', v: 'select', b: 'building', w: 'wall', c: 'columns', d: 'door', z: 'zone', r: 'racking', a: 'aisle',
  o: 'road', g: 'gate', p: 'parking', t: 'trailer_bays', m: 'marshalling', n: 'mezzanine', k: 'conveyor', e: 'equipment', u: 'area',
  j: 'kerb', s: 'swept_path', h: 'dimension',
};

/** Keys that start a measurements box entry, and keys that can continue one. */
const VCB_START = /^[0-9.\-]$/;
const VCB_CHARS = /^[0-9.,;'"/\- xbmcinft]$/i;

interface FileHandle {
  name: string;
  createWritable(): Promise<{ write(d: string): Promise<void>; close(): Promise<void> }>;
  getFile(): Promise<File>;
  queryPermission?(o: { mode: 'read' | 'readwrite' }): Promise<PermissionState>;
  requestPermission?(o: { mode: 'read' | 'readwrite' }): Promise<PermissionState>;
}

/** Ask again for a handle kept from an earlier visit; the browser asks the person. */
async function permitted(h: FileHandle, mode: 'read' | 'readwrite') {
  if (!h.queryPermission || !h.requestPermission) return true;
  if ((await h.queryPermission({ mode })) === 'granted') return true;
  return (await h.requestPermission({ mode })) === 'granted';
}
type PickerWindow = Window & {
  showSaveFilePicker?: (o: object) => Promise<FileHandle>;
  showOpenFilePicker?: (o: object) => Promise<FileHandle[]>;
};
const PICKER_TYPES = [{ description: 'FinnDraw layout', accept: { 'application/json': ['.json'] } }];

export type ViewMode = 'plan' | '3d' | 'split';

/** How much bigger handles, picking and snapping are for a finger than for a mouse: about 44 px targets. */
export const TOUCH_SCALE = 2.5;

/** A heat map of a mapping study's results shown over the plan. */
export interface HeatView {
  studyId: string;
  mode: HeatMode;
  /** For mode 'time', in milliseconds as the loggers wrote it. */
  timeMs?: number;
  /** The nth logger from the bottom at each position, or every height. */
  height: number | 'all';
  /** Colour across the zone's temperature range, or across the readings. */
  scale: 'range' | 'readings';
}

export interface ToolOptions {
  rackingComponentId: string;
  doorComponentId: string;
  zoneType: import('@/model/types').ZoneType;
  parkingComponentId: string;
  trailerComponentId: string;
  /** Add an aisle in front of a new racking run when there isn't one. */
  makeAisles: boolean;
  /** Place runs and rows facing the other way. */
  flip: boolean;
  aisleWidthMm: number;
  roadWidthMm: number;
  wallComponentId: string;
  mezzanineComponentId: string;
  conveyorComponentId: string;
  equipmentComponentId: string;
  areaComponentId: string;
  /** The truck new aisles get, for the aisle width check; empty for none. */
  truckComponentId: string;
  /** The vehicle new swept paths are drawn for. */
  vehicleComponentId: string;
  /** What the dimension tool draws. */
  dimensionType: import('@/model/types').DimensionType;
}

export class Editor {
  library: ComponentLibrary = LIBRARY;
  layout: Layout = createLayout({ name: 'Untitled site' });
  selection: string[] = [];
  hoverId: string | null = null;
  units: Units = 'metric';
  view: ViewMode = 'split';
  showLoads = true;
  /** Draw the layout's dimensions in the 3D view. */
  dimensions3d = true;

  toolName: ToolName = 'select';
  tool!: Tool;
  options: ToolOptions = {
    rackingComponentId: 'racking.selective-pallet.eu',
    doorComponentId: 'door.dock.eu',
    zoneType: 'ambient',
    parkingComponentId: 'yard.parking-car.global',
    trailerComponentId: 'yard.trailer-bays.eu',
    makeAisles: true,
    flip: false,
    aisleWidthMm: 3200,
    roadWidthMm: 7300,
    wallComponentId: 'structure.wall-partition.global',
    mezzanineComponentId: 'mezzanine.storage.eu',
    conveyorComponentId: 'conveyor.roller.global',
    equipmentComponentId: 'equipment.packing-bench.eu',
    areaComponentId: 'area.mhe-charging.eu',
    truckComponentId: '',
    vehicleComponentId: 'vehicle.artic-16.5m.eu',
    dimensionType: 'aligned',
  };

  overlay: Overlay = emptyOverlay();
  hint = '';
  measure = '';
  vcbText = '';
  message = '';
  cursor: Point | null = null;
  inf = newInference();
  axisLock: Point | null = null;
  /** Alt held: snapping off. */
  noSnap = false;
  /**
   * How much bigger pointer targets are: 1 with a mouse or pen, TOUCH_SCALE after a finger touches the plan, so
   * handles, picking and snapping reach as far under a fingertip as they do under a cursor.
   */
  pxScale = 1;

  /** The plan view's camera: the plan point at the centre of the view, and screen pixels per millimetre. */
  plan = { center: [20000, 15000] as Point, zoom: 0.02, width: 800, height: 600 };
  /** The part of the site the plan was last framed on, kept while only its size changes (see frame.ts). */
  private planFrame: PlanFrame | null = null;
  private planSized = false;
  /** Asks the 3D view to frame the layout, or the elements in frame3dIds when there are any. */
  frame3d = 0;
  frame3dIds: string[] = [];
  /** On a narrow screen the tools and the properties open as drawers over the views. */
  toolsOpen = false;
  propsOpen = false;
  /** A move being dragged in the 3D view. */
  drag3d: MoveDrag | null = null;

  fileName = 'untitled.finndraw.json';
  private handle: FileHandle | null = null;
  dirty = false;
  private autosaveDirty = false;
  /** The copy kept in the browser (IndexedDB) and the recent files list. */
  private keeper = new Keep(null);
  keepState: KeepState = { state: 'starting' };
  /** True until the working copy from the last visit has been read. */
  restoring = true;
  recentFiles: RecentEntry[] = [];
  private keeping = false;
  /** The key the open site was last kept under, so a Save as replaces it rather than adding another. */
  private keptKey: string | null = null;

  /** The key the open site is kept under. */
  get currentKey() { return keyOf(this.layout.id, this.fileName); }
  private undoStack: string[] = [];
  private redoStack: string[] = [];
  /** Bumped on every change to the layout, so views know to redraw. */
  rev = 0;

  version = 0;
  private listeners = new Set<() => void>();
  private targetsCache: { rev: number; key: string; t: SnapTargets } | null = null;
  private issuesCache: { rev: number; issues: Issue[]; checked: CheckSummary[] } | null = null;
  private wmsCache: { rev: number; w: ReturnType<typeof deriveWms> } | null = null;

  /**
   * The viewer: a layout someone shared, shown read-only. Nothing is kept in the browser or changed; "Edit a copy"
   * turns it into an ordinary site.
   */
  readOnly = false;
  /** Why a shared link's layout couldn't be shown, in the viewer. */
  shareError: string | null = null;

  constructor(opts: { view?: { data: string | null } } = {}) {
    try {
      const prefs = JSON.parse(localStorage.getItem(PREFS_KEY) ?? 'null');
      if (prefs) {
        this.units = prefs.units ?? this.units;
        this.view = prefs.view ?? this.view;
        this.showLoads = prefs.showLoads ?? this.showLoads;
        this.dimensions3d = prefs.dimensions3d ?? this.dimensions3d;
      }
    } catch {
      // Blocked storage: the defaults.
    }
    this.setTool('select');
    if (opts.view) {
      this.readOnly = true;
      this.restoring = false;
      this.hint = VIEW_HINT;
      if (opts.view.data) void this.openShared(opts.view.data);
    } else {
      void this.startKeeping();
    }
  }

  /** Show the layout carried in a link to a view. */
  private async openShared(data: string) {
    this.restoring = true;
    this.emit();
    try {
      const layout = await decodeShare(data);
      const name = (layout.name || 'site').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'site';
      this.load(layout, `${name}.finndraw.json`);
    } catch (e) {
      this.shareError = (e as Error).message;
    }
    this.restoring = false;
    this.emit();
  }

  /** Leave the viewer and edit the layout as a site of its own, kept in this browser from now on. */
  editCopy() {
    if (!this.readOnly) return;
    // Nothing to copy: the editor as it was, with the site kept in this browser.
    if (!this.layout.elements.length) {
      location.assign(location.pathname + location.search);
      return;
    }
    this.readOnly = false;
    this.shareError = null;
    this.layout = { ...this.layout, id: newId('lay') };
    try { history.replaceState(null, '', location.pathname + location.search); } catch { /* not in a browser */ }
    this.dirty = true;
    this.autosaveDirty = true;
    this.setTool('select');
    this.changed();
    void this.startKeeping();
    this.flash('Editing a copy. It\'s kept in this browser; save it to a file with Ctrl or Cmd+S');
  }

  /** Say that the viewer can't change anything, and how to. */
  private viewOnly() {
    this.flash('This is a view: Edit a copy to change it');
  }

  /** Open IndexedDB, move an old localStorage copy into it, and reopen the working copy. */
  private async startKeeping() {
    this.restoring = true;
    try {
      this.keeper = new Keep(await indexedDbBackend());
      const storage = (() => { try { return localStorage; } catch { return null; } })();
      await this.keeper.migrate(storage, (l) => !validateSchema(l).length);
      const w = await this.keeper.working();
      // Only if nothing has been drawn while it was being read.
      if (w?.text && this.rev === 0 && !this.layout.elements.length) {
        const layout = JSON.parse(w.text);
        if (!validateSchema(layout).length) {
          this.layout = layout;
          this.fileName = w.fileName;
          this.handle = (w.handle as FileHandle | undefined) ?? null;
          this.dirty = w.unsaved;
          this.keptKey = w.key;
          this.changed();
          this.zoomExtents();
        }
      }
      this.keepState = this.keeper.available ? (w ? (w.text ? { state: 'kept', bytes: w.bytes, at: w.at } : { state: 'too_big', bytes: w.bytes }) : { state: 'starting' }) : { state: 'unavailable' };
      await this.refreshRecent();
    } catch {
      this.keepState = { state: 'unavailable' };
    }
    this.restoring = false;
    this.emit();
    setInterval(() => void this.autosave(), 3000);
  }

  /** Read the recent files list again (for the File menu). */
  async refreshRecent() {
    this.recentFiles = await this.keeper.recent().catch(() => []);
    this.emit();
  }

  /** True when closing the page loses nothing: saved to a file, or kept in the browser with nothing waiting. */
  get safeToClose() {
    // While two files are compared, it's the open site set aside that might have something to lose.
    const dirty = this.parked?.dirty ?? this.dirty, waiting = this.parked?.autosaveDirty ?? this.autosaveDirty;
    return !dirty || (this.keepState.state === 'kept' && !waiting && !this.keeping);
  }

  /** What's wrong with the copy kept in the browser, if anything, for the header. */
  get keepWarning(): string | null {
    return keepProblem(this.keepState);
  }

  // --- change notification -------------------------------------------------

  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => { this.listeners.delete(fn); };
  };
  getVersion = () => this.version;

  emit() {
    this.version++;
    for (const fn of this.listeners) fn();
  }

  /** The layout changed. */
  changed() {
    this.rev++;
    this.emit();
  }

  // --- derived data, cached per revision -----------------------------------

  targets(exclude?: Set<string>): SnapTargets {
    const key = exclude ? [...exclude].sort().join(',') : '';
    if (this.targetsCache?.rev === this.rev && this.targetsCache.key === key) return this.targetsCache.t;
    const t = snapTargets(this.layout, this.library, exclude);
    this.targetsCache = { rev: this.rev, key, t };
    return t;
  }

  private runChecks() {
    // While something is being dragged, keep the last results: a big site takes a few hundred
    // milliseconds to check, too slow for every pointer move. They update when the drag ends.
    if (this.issuesCache && this.dragging) return this.issuesCache;
    if (this.issuesCache?.rev !== this.rev) this.issuesCache = { rev: this.rev, ...checkLayout(this.layout, this.library, () => this.wms) };
    return this.issuesCache;
  }

  /** Problems in the layout: schema, links and fits, then the standards checks. */
  get issues(): Issue[] {
    return this.runChecks().issues;
  }

  /** What the standards checks looked at. */
  get checked(): CheckSummary[] {
    return this.runChecks().checked;
  }

  get wms() {
    if (this.wmsCache && this.dragging) return this.wmsCache.w;
    if (this.wmsCache?.rev !== this.rev) this.wmsCache = { rev: this.rev, w: deriveWms(this.layout) };
    return this.wmsCache.w;
  }

  element(id: string | null | undefined): Element | undefined {
    return id ? this.layout.elements.find((e) => e.id === id) : undefined;
  }

  // --- history -------------------------------------------------------------

  /**
   * Undo keeps whole-layout snapshots, so pictures (a megabyte or so each) and CAD drawings' lines
   * are kept once here and the snapshots carry a short key instead.
   */
  private picKeys = new Map<string, string>();
  private picByKey = new Map<string, string>();

  private bigByKey = new Map<string, unknown>();
  private bigKeys = new WeakMap<object, string>();

  private snapshot() {
    const ed = this, big = this.bigKeys, byKey = this.bigByKey;
    return JSON.stringify(this.layout, function (this: Record<string, unknown>, k, v) {
      // A CAD drawing's lines (megabytes on a big drawing) are kept once, by reference.
      if ((k === 'paths' || k === 'circles' || k === 'texts') && Array.isArray(v) && this.type === 'cad_underlay') {
        let key = big.get(v);
        if (!key) {
          key = `fdcad:${byKey.size}`;
          big.set(v, key);
          byKey.set(key, v);
        }
        return key;
      }
      return ed.pictureKey(k, v);
    });
  }

  private pictureKey(k: string, v: unknown) {
    if (k !== 'dataUrl' || typeof v !== 'string') return v;
    let key = this.picKeys.get(v);
    if (!key) {
      key = `fdpic:${this.picKeys.size}`;
      this.picKeys.set(v, key);
      this.picByKey.set(key, v);
    }
    return key;
  }

  private restore(s: string) {
    this.layout = JSON.parse(s, (k, v) => {
      if (typeof v !== 'string') return v;
      if (k === 'dataUrl' && v.startsWith('fdpic:')) return this.picByKey.get(v);
      if ((k === 'paths' || k === 'circles' || k === 'texts') && v.startsWith('fdcad:')) return this.bigByKey.get(v);
      return v;
    });
    this.selection = this.selection.filter((id) => this.element(id));
    this.markDirty();
    this.changed();
  }

  /**
   * Run a layout edit as one undoable step.
   * Undo keeps whole-layout snapshots, as Roughcut does; fine at warehouse sizes.
   */
  commit<T>(fn: () => T): T {
    if (this.readOnly) {
      this.viewOnly();
      return undefined as T;
    }
    this.pushUndo();
    const out = fn();
    followDimensions(this.layout);
    touch(this.layout);
    this.selection = this.selection.filter((id) => this.element(id));
    this.markDirty();
    this.changed();
    return out;
  }

  /** True between begin() and end() or abandon(). */
  dragging = false;

  /** What a drag found when it started, so abandoning it puts back the redo steps and the saved state too. */
  private dragStart: { redo: string[]; dirty: boolean; autosaveDirty: boolean; edits: number } | null = null;

  /** Start a change made over several moves, such as a drag. Finish with end() or cancel with abandon(). */
  begin() {
    if (this.readOnly) throw new Error('The viewer changes nothing');
    this.dragStart = { redo: this.redoStack, dirty: this.dirty, autosaveDirty: this.autosaveDirty, edits: this.edits };
    this.pushUndo();
    this.dragging = true;
  }

  /** Show a change in progress without a new undo step. Automatic dimensions follow what they measure as it goes. */
  live() {
    followDimensions(this.layout);
    this.changed();
  }

  end() {
    this.dragging = false;
    this.dragStart = null;
    touch(this.layout);
    this.markDirty();
    this.changed();
  }

  abandon() {
    this.dragging = false;
    const s = this.undoStack.pop();
    if (s) this.restore(s);
    // A cancelled drag changed nothing: the redo steps and whether there's anything to save are as they were.
    if (this.dragStart) {
      this.redoStack = this.dragStart.redo;
      this.dirty = this.dragStart.dirty;
      this.autosaveDirty = this.dragStart.autosaveDirty;
      this.edits = this.dragStart.edits;
      this.dragStart = null;
    }
  }

  private pushUndo() {
    this.undoStack.push(this.snapshot());
    if (this.undoStack.length > 200) this.undoStack.shift();
    this.redoStack = [];
  }

  get canUndo() { return this.undoStack.length > 0; }
  get canRedo() { return this.redoStack.length > 0; }

  undo() {
    if (this.cancelGesture()) return;
    const s = this.undoStack.pop();
    if (!s) return;
    this.tool.cancel();
    this.redoStack.push(this.snapshot());
    this.restore(s);
  }

  redo() {
    if (this.cancelGesture()) return;
    const s = this.redoStack.pop();
    if (!s) return;
    this.tool.cancel();
    this.undoStack.push(this.snapshot());
    this.restore(s);
  }

  /**
   * Undo or redo pressed in the middle of a drag, a 3D move or a drawing cancels that, as Escape
   * does, and goes no further: popping a step first would leave the drag's own step to be thrown
   * away with the one before it.
   */
  private cancelGesture(): boolean {
    if (this.drag3d) {
      this.drag3d.cancel();
      this.drag3d = null;
    } else if (this.tool.busy() || this.dragging) {
      this.tool.cancel();
      if (this.dragging) this.abandon();
    } else {
      return false;
    }
    this.emit();
    return true;
  }

  /** Counts edits, so a save can tell whether the layout changed while it was being written. */
  private edits = 0;

  private markDirty() {
    this.edits++;
    this.dirty = true;
    this.autosaveDirty = true;
  }

  // --- tools ---------------------------------------------------------------

  setTool(name: ToolName) {
    if (this.readOnly && name !== 'select') return this.viewOnly();
    this.tool?.cancel();
    this.toolName = name;
    this.tool = makeTool(name, this);
    this.inf = newInference();
    this.axisLock = null;
    this.vcbText = '';
    this.measure = '';
    this.hint = this.tool.hint;
    this.overlay = emptyOverlay();
    this.emit();
  }

  setOption<K extends keyof ToolOptions>(k: K, v: ToolOptions[K]) {
    this.options = { ...this.options, [k]: v };
    this.tool.refresh();
    this.emit();
  }

  /** The kind of pointer last used on the plan (a PointerEvent's pointerType). */
  setPointer(type: string) {
    const scale = type === 'touch' ? TOUCH_SCALE : 1;
    if (scale === this.pxScale) return;
    this.pxScale = scale;
    this.emit();
  }

  /** n screen pixels on the plan, in millimetres at its zoom, grown for a finger. */
  px(n: number) {
    return (n * this.pxScale) / this.plan.zoom;
  }

  setHint(h: string) {
    this.hint = h;
    this.emit();
  }

  setMeasure(mm: number | string) {
    this.measure = typeof mm === 'number' ? formatLength(mm, this.units) : mm;
  }

  fmt(mm: number) {
    return formatLength(mm, this.units);
  }

  setUnits(u: Units) {
    this.units = u;
    this.savePrefs();
    this.emit();
  }

  setView(v: ViewMode) {
    this.view = v;
    this.savePrefs();
    this.emit();
  }

  setShowLoads(on: boolean) {
    this.showLoads = on;
    this.savePrefs();
    this.changed();
  }

  setDimensions3d(on: boolean) {
    this.dimensions3d = on;
    this.savePrefs();
    this.emit();
  }

  private savePrefs() {
    try {
      localStorage.setItem(PREFS_KEY, JSON.stringify({ units: this.units, view: this.view, showLoads: this.showLoads, dimensions3d: this.dimensions3d }));
    } catch {
      // Not saved; it's only a preference.
    }
  }

  // --- selection and element commands --------------------------------------

  select(ids: string[] | string | null, toggle = false) {
    const list = ids === null ? [] : Array.isArray(ids) ? ids : [ids];
    if (toggle) {
      const s = new Set(this.selection);
      for (const id of list) {
        if (s.has(id)) s.delete(id);
        else s.add(id);
      }
      this.selection = [...s];
    } else {
      this.selection = list;
    }
    this.emit();
  }

  setHover(id: string | null) {
    if (this.hoverId === id) return;
    this.hoverId = id;
    this.emit();
  }

  update(id: string, patch: Record<string, unknown>) {
    this.commit(() => updateElement(this.layout, id, patch));
  }

  updateLayout(fn: (l: Layout) => void) {
    this.commit(() => fn(this.layout));
  }

  /** Dimension a racking run, an aisle or a building automatically, replacing the dimensions made for it before. */
  autoDimension(id: string) {
    const made = this.commit(() => addAutoDimensions(this.layout, id));
    if (!made?.length) return;
    this.flash(`Added ${made.length} dimensions. Drag the middle of a line to move it, or select one to change it`);
  }

  /** Plan a temperature mapping study for a zone from the WHO guidance, and select it. */
  planMappingStudy(zoneId: string) {
    const zone = findElement(this.layout, zoneId, 'zone');
    if (!zone) return;
    const el = this.commit(() => addElement(this.layout, mappingStudyInput(this.layout, zone), this.library));
    this.select(el.id);
    this.flash(`Planned ${(el as MappingStudy).loggers.length} loggers for ${zone.name}. Drag a position to move it.`);
  }

  /** Make a study's grid again from its spacing and ceiling, replacing the loggers. */
  regenerateStudy(id: string) {
    const s = findElement(this.layout, id, 'mapping_study');
    const zone = findElement(this.layout, s?.zoneId, 'zone');
    if (!s || !zone) return;
    this.commit(() => {
      s.loggers = planLoggers(this.layout, zone, { spacingMm: s.gridSpacingMm, ceilingHeightMm: s.ceilingHeightMm });
      pruneResults(s);
    });
  }

  /** Change a mapping study's loggers as one undo step. */
  editStudy(id: string, fn: (s: MappingStudy) => void) {
    const s = findElement(this.layout, id, 'mapping_study');
    if (s) this.commit(() => fn(s));
  }

  // --- pictures to trace over ----------------------------------------------

  /** Pictures kept out of the file, by underlay id, for this session only. */
  private pictures = new Map<string, string>();

  /** The picture to draw for an underlay: from the file, or picked again this session. */
  pictureUrl(u: Underlay): string | undefined {
    return u.image.dataUrl ?? this.pictures.get(u.id);
  }

  /** Pick a picture, lay it under the plan across the view, and start setting its scale. */
  async addPicture(file?: File | null) {
    const f = file ?? await pickPictureFile();
    if (!f) return;
    if (/\.dxf$/i.test(f.name)) return this.addDrawing(f);
    if (/\.dwg$/i.test(f.name)) return this.flash('DWG is a closed format FinnDraw can\'t read: save the drawing as DXF from your CAD tool and add that');
    try {
      const pic = await readPicture(f);
      const { center, width, zoom } = this.plan;
      const mmPerPx = Number(fitScale(pic.widthPx, (width / zoom) * 0.8).toPrecision(3));
      const w = pic.widthPx * mmPerPx, h = pic.heightPx * mmPerPx;
      const el = this.commit(() => addElement(this.layout, {
        type: 'underlay',
        name: f.name.replace(/\.[a-z0-9]+$/i, ''),
        image: { fileName: f.name, mediaType: pic.mediaType, widthPx: pic.widthPx, heightPx: pic.heightPx, dataUrl: pic.dataUrl },
        position: [Math.round(center[0] - w / 2), Math.round(center[1] - h / 2)],
        rotationDeg: 0,
        mmPerPx,
        opacity: 0.5,
      }, this.library));
      this.select(el.id);
      this.setTool('picture_scale');
      const kb = Math.round((pic.dataUrl.length * 3) / 4 / 1024);
      this.flash(`Added ${f.name} (${kb.toLocaleString('en-GB')} KB in the file${pic.reduced ? `, scaled down to ${pic.widthPx} px wide` : ''}). Now set its scale.`);
    } catch (e) {
      this.flash((e as Error).message);
    }
  }

  /** Pick the file again for a picture that was kept out of the layout, keeping its size on the plan. */
  async relinkPicture(id: string) {
    const u = findElement(this.layout, id, 'underlay');
    if (!u) return;
    const f = await pickPictureFile();
    if (!f) return;
    try {
      const pic = await readPicture(f);
      this.pictures.set(id, pic.dataUrl);
      const widthMm = u.image.widthPx * u.mmPerPx;
      this.commit(() => {
        u.mmPerPx = widthMm / pic.widthPx;
        u.image = { ...u.image, fileName: f.name, mediaType: pic.mediaType, widthPx: pic.widthPx, heightPx: pic.heightPx };
      });
    } catch (e) {
      this.flash((e as Error).message);
    }
  }

  /** Keep a picture in the layout file, or only in this session (lighter files; pick it again next time). */
  setPictureInFile(id: string, keep: boolean) {
    const u = findElement(this.layout, id, 'underlay');
    if (!u) return;
    const url = this.pictureUrl(u);
    if (keep && !url) return;
    this.commit(() => {
      if (keep) u.image = { ...u.image, dataUrl: url };
      else {
        if (url) this.pictures.set(id, url);
        const { dataUrl: _d, ...rest } = u.image;
        u.image = rest;
      }
    });
  }

  // --- CAD drawings to trace over --------------------------------------------

  /** A DXF file read and waiting for the person to choose its units and layers in the import dialog. */
  cadPending: { fileName: string; drawing: DxfDrawing } | null = null;

  /** Read a DXF file in the browser and open the import dialog. Nothing is uploaded. */
  async addDrawing(file: File) {
    try {
      const drawing = readDxf(await file.text());
      if (!drawing.bounds) {
        this.flash(`${file.name} has nothing FinnDraw can draw in its model space`);
        return;
      }
      this.cadPending = { fileName: file.name, drawing };
      this.emit();
    } catch (e) {
      this.flash((e as Error).message);
    }
  }

  closeDrawingImport() {
    this.cadPending = null;
    this.emit();
  }

  /**
   * Put the pending drawing on the plan with the units and layer choices made, as one undo step:
   * its lines as an underlay, and walls and columns from the layers marked for them.
   */
  importDrawing(o: { mmPerUnit: number; unitsName: string; unitsFrom: 'file' | 'guess' | 'person'; layerUse: Record<string, LayerUse>; wallHeightMm?: number; columnHeightMm?: number }) {
    const job = this.cadPending;
    if (!job) return;
    const b = job.drawing.bounds!;
    const w = (b.max[0] - b.min[0]) * o.mmPerUnit, h = (b.max[1] - b.min[1]) * o.mmPerUnit;
    // On an empty site the drawing's corner goes at 0,0; otherwise it's centred in the view.
    const empty = !this.layout.elements.some((e) => e.type !== 'underlay' && e.type !== 'cad_underlay');
    const position: Point = empty ? [0, 0] : [Math.round(this.plan.center[0] - w / 2), Math.round(this.plan.center[1] - h / 2)];
    const out = cadImport(job.drawing, { ...o, fileName: job.fileName, position });
    const ids = this.commit(() => [
      ...(out.underlay ? [addElement(this.layout, out.underlay, this.library).id] : []),
      ...out.walls.map((x) => addElement(this.layout, x, this.library).id),
      ...out.columns.map((x) => addElement(this.layout, x, this.library).id),
    ]);
    this.cadPending = null;
    this.select(ids.slice(0, 1));
    this.zoomExtents();
    this.flash(`Added ${job.fileName}: ${out.report.join('; ')}. Check the scale with a known length, then lock it.`);
  }

  /** True for elements the plan doesn't let you pick or move: hidden or locked pictures. */
  pinned(el: Element | undefined) {
    return (el?.type === 'underlay' || el?.type === 'cad_underlay') && (!!el.locked || !!el.hidden);
  }

  // --- mapping study results ------------------------------------------------

  heat: HeatView | null = null;
  /** The keys and mouse dialog. */
  helpOpen = false;

  setHelp(open: boolean) {
    this.helpOpen = open;
    this.emit();
  }
  /** Logger files waiting to be matched to a study's loggers in the import dialog. */
  readingsImport: { studyId: string; files: File[] } | null = null;

  setHeat(h: HeatView | null) {
    this.heat = h;
    this.emit();
  }

  /** Open the import dialog for a study with some files, picking them if none are given. */
  async startReadingsImport(studyId: string, files?: File[]) {
    let list = files;
    if (!list) {
      list = await new Promise<File[]>((resolve) => {
        const input = document.createElement('input');
        input.type = 'file';
        input.multiple = true;
        input.accept = '.csv,.txt,.tsv,text/csv,text/plain';
        input.onchange = () => resolve([...(input.files ?? [])]);
        input.oncancel = () => resolve([]);
        input.click();
      });
    }
    if (!list.length) return;
    this.readingsImport = { studyId, files: list };
    this.emit();
  }

  closeReadingsImport() {
    this.readingsImport = null;
    this.emit();
  }

  /**
   * Put readings on a study as one undo step, and show them as a heat map. `timeZone` is the zone
   * the loggers were set to, chosen in the dialog; the study shows its times in it.
   */
  importReadings(studyId: string, items: ReadingsInput[], timeZone?: string) {
    const s = findElement(this.layout, studyId, 'mapping_study');
    if (!s || !items.length) return;
    this.commit(() => setReadings(s, items, { timeZone }));
    this.readingsImport = null;
    this.heat = { studyId, mode: 'max', height: 'all', scale: 'range' };
    this.flash(`Imported readings for ${items.length} ${items.length === 1 ? 'logger' : 'loggers'}`);
  }

  /**
   * Show a study's times in another zone. Readings kept as the loggers wrote them (from before
   * FinnDraw read time zones) are read in this zone, as the one the loggers were set to.
   */
  setStudyZone(studyId: string, timeZone: string) {
    const s = findElement(this.layout, studyId, 'mapping_study');
    if (!s?.results || s.results.timeZone === timeZone) return;
    this.commit(() => setReadings(s, [], { timeZone }));
  }

  clearReadings(studyId: string) {
    const s = findElement(this.layout, studyId, 'mapping_study');
    if (!s?.results) return;
    this.commit(() => { delete s.results; });
    if (this.heat?.studyId === studyId) this.heat = null;
    this.emit();
  }

  deleteSelection() {
    const ids = this.selection.filter((id) => this.element(id));
    if (!ids.length) return;
    this.commit(() => {
      for (const id of ids) if (this.element(id)) removeElement(this.layout, id);
    });
    this.selection = [];
    this.emit();
  }

  duplicateSelection() {
    const ids = this.selection.filter((id) => this.element(id)?.type !== 'door');
    if (!ids.length) return;
    const copies = this.commit(() => duplicateElements(this.layout, ids).map((c) => {
      translateElement(this.layout, c, [1000, -1000]);
      return c.id;
    }));
    this.select(copies);
  }

  nudge(d: Point) {
    // Racking on a mezzanine moves with it, and dimensions with what they were made for.
    const ids = movingTogether(this.layout, this.selection.filter((id) => !this.pinned(this.element(id))));
    if (!ids.length) return;
    this.commit(() => {
      for (const id of ids) {
        const el = this.element(id);
        if (el) translateElement(this.layout, el, d);
      }
    });
  }

  /** Turn the selected runs, rows and gates a quarter turn about their position. */
  rotateSelection(deg = 90) {
    const ids = this.selection.filter((id) => {
      const el = this.element(id);
      return el && ('rotationDeg' in el || el.type === 'column') && !this.pinned(el);
    });
    if (!ids.length) return;
    this.commit(() => {
      for (const id of ids) {
        const el = this.element(id) as Element & { rotationDeg: number };
        // A picture turns about its middle, so it stays under what it shows.
        if (el.type === 'underlay') { Object.assign(el, turnUnderlay(el, deg)); continue; }
        if (el.type === 'cad_underlay') { Object.assign(el, turnCad(el, deg)); continue; }
        el.rotationDeg = (((((el.rotationDeg ?? 0) + deg) % 360) + 540) % 360) - 180;
      }
    });
  }

  /**
   * Start moving the selection from the 3D view. The grab point snaps to the nearest corner of the
   * selection within 12 pixels, so a corner can be dragged onto the same targets as in the plan.
   */
  startMove3d(grab: Point, pxPerMm: number) {
    if (this.readOnly) return;
    let at = grab;
    let best = 12 / pxPerMm;
    for (const id of this.selection) {
      const el = this.element(id);
      if (!el) continue;
      for (const c of cornerPoints(this.layout, el)) {
        const d = dist(c, grab);
        if (d < best) { best = d; at = c; }
      }
    }
    this.drag3d = new MoveDrag(this, this.selection.filter((id) => !this.pinned(this.element(id))), at);
  }

  endMove3d() {
    this.drag3d?.end();
    this.drag3d = null;
  }

  /** The browser took the pointer from a move in 3D: put it back as it was, as Escape does. */
  cancelMove3d() {
    this.drag3d?.cancel();
    this.drag3d = null;
  }

  // --- view ----------------------------------------------------------------

  /**
   * The plan view changed size: switching between Plan, Split and 3D, or the window resized. The first time, frame
   * the site; after that, show the same part of the site as before, fitted to the new size.
   */
  resizePlan(width: number, height: number) {
    if (width === this.plan.width && height === this.plan.height && this.planSized) return;
    const frame = this.planFrame ?? visibleFrame(this.plan);
    this.plan.width = width;
    this.plan.height = height;
    if (!this.planSized) {
      this.planSized = true;
      this.zoomExtents();
      return;
    }
    Object.assign(this.plan, fitFrame(frame, width, height));
    this.planFrame = frame;
    this.emit();
  }

  /** The person panned or zoomed the plan: what it shows now is the frame to keep. */
  planMoved() {
    this.planFrame = null;
  }

  /** Frame everything (or the selection) in both views. */
  zoomExtents(selectionOnly = false) {
    const els = selectionOnly && this.selection.length ? this.selection.map((id) => this.element(id)!).filter(Boolean) : this.layout.elements;
    const b = bounds(els.flatMap((e) => elementPoints(this.layout, e)));
    if (b) {
      const w = Math.max(b.max[0] - b.min[0], 5000), h = Math.max(b.max[1] - b.min[1], 5000);
      this.planFrame = { center: [(b.min[0] + b.max[0]) / 2, (b.min[1] + b.max[1]) / 2], w: w * 1.15, h: h * 1.15 };
    } else {
      this.planFrame = { center: [20000, 15000], w: 50000, h: 40000 };
    }
    Object.assign(this.plan, fitFrame(this.planFrame, this.plan.width, this.plan.height));
    this.frame3dIds = selectionOnly ? [...this.selection] : [];
    this.frame3d++;
    this.emit();
  }

  /** Frame the selection when there is one, else everything: the Frame button in each view. */
  frame() {
    this.zoomExtents(this.selection.length > 0);
  }

  setDrawer(which: 'tools' | 'props', open: boolean) {
    if (which === 'tools') this.toolsOpen = open;
    else this.propsOpen = open;
    this.emit();
  }

  // --- files ---------------------------------------------------------------

  private text(layout: Layout = this.layout) {
    return layoutText(layout, 'https://raw.githubusercontent.com/Finnlytics/finndraw/main/schema/layout.v1.schema.json');
  }

  /** Replace the layout with one from a file or the sample. Returns false and says why if it isn't a layout. */
  load(data: unknown, fileName: string): boolean {
    const { $schema: _s, ...rest } = (data ?? {}) as Record<string, unknown>;
    const problems = validateSchema(rest);
    if (problems.length) {
      this.flash(`That isn't a FinnDraw layout: ${problems[0].message}`);
      return false;
    }
    this.endFileComparison();
    this.tool.cancel();
    this.bigByKey.clear();
    this.keptKey = null;
    this.layout = rest as unknown as Layout;
    this.fileName = fileName;
    this.comparing = null;
    this.selection = [];
    this.undoStack = [];
    this.redoStack = [];
    this.dirty = false;
    this.autosaveDirty = true;
    this.changed();
    this.zoomExtents();
    return true;
  }

  /** Keep the working copy in the browser, if it changed. A failure says so in the header. */
  /** The autosave being written, so leaving a site can wait for it. */
  private keepingNow: Promise<void> | null = null;

  async autosave(force = false) {
    if (this.readOnly || this.restoring) return;
    // A save already being written holds the layout as it was: wait for it, then keep the rest when
    // leaving (force) or when there's more to keep.
    if (this.keeping) {
      if (!force) return;
      await this.keepingNow;
      if (!this.autosaveDirty) return;
    }
    if (!this.autosaveDirty && !force) return;
    let done = () => {};
    this.keepingNow = new Promise<void>((r) => { done = r; });
    this.keeping = true;
    this.autosaveDirty = false;
    const before = this.keepState.state;
    try {
      this.keepState = await this.keeper.keep(this.layout, { fileName: this.fileName, unsaved: this.dirty, handle: this.handle ?? undefined, replaces: this.keptKey });
      this.keptKey = this.currentKey;
    } catch (e) {
      this.keepState = { state: 'failed', bytes: 0, reason: (e as Error).message };
    } finally {
      this.keeping = false;
      done();
    }
    if (this.keepState.state !== before) {
      const problem = this.keepWarning;
      if (problem && this.keepState.state !== 'unavailable') this.flash(problem);
      else this.emit();
    }
  }

  /** Open a recent file: the copy kept in the browser, or the file itself when it was too big to keep. */
  async openRecent(key: string) {
    if (key === this.currentKey) return;
    if (!await this.mayLeave()) return;
    const r = await this.keeper.get(key);
    if (!r) {
      this.flash('That file is no longer kept in this browser');
      return this.refreshRecent();
    }
    try {
      let data: unknown;
      const h = r.handle as FileHandle | undefined;
      if (r.text) data = JSON.parse(r.text);
      else if (h && await permitted(h, 'read')) data = JSON.parse(await (await h.getFile()).text());
      else {
        this.flash(`${r.fileName} was too big to keep in this browser: open the file itself (File, then Open)`);
        return;
      }
      if (this.load(data, r.fileName)) {
        this.handle = h ?? null;
        this.dirty = !!r.text && r.unsaved;
        this.flash(`Opened ${r.fileName}${r.text ? ' as kept in this browser' : ''}${this.dirty ? ', with changes not saved to the file' : ''}`);
      }
    } catch (e) {
      if ((e as Error).name !== 'AbortError') this.flash(`Couldn't open ${r.fileName}: ${(e as Error).message}`);
    }
    await this.refreshRecent();
  }

  /** Take a file off the recent list and out of the browser. */
  async forgetRecent(key: string) {
    if (key === this.currentKey) return;
    await this.keeper.forget(key);
    await this.refreshRecent();
  }

  /**
   * Whether the current site can be put aside for another: it's kept in the browser first, so
   * unsaved changes are still under File, then Recent. Only a site too big to keep asks first.
   */
  private async mayLeave(): Promise<boolean> {
    // Two files being compared: the open site comes back first, and it's that one that might be left.
    this.endFileComparison();
    if (!this.dirty) return true;
    await this.autosave(true);
    if (this.keepState.state === 'kept') return true;
    return confirm('This site isn\'t kept in the browser and has changes not saved to a file. Discard them?');
  }

  async newLayout() {
    if (!await this.mayLeave()) return;
    this.load(createLayout({ name: 'Untitled site' }), 'untitled.finndraw.json');
    this.handle = null;
  }

  /** Open one of the samples. Each loads on its own, so the app doesn't carry them. */
  async loadSample(which: SampleId = 'cold-chain') {
    if (!await this.mayLeave()) return;
    const sample = SAMPLES.find((x) => x.id === which) ?? SAMPLES[0];
    const data = structuredClone(await sample.load()) as Layout;
    // A sample has a fixed id, so it's kept under the same key each time. If the copy kept there has
    // been changed, this one gets an id of its own rather than replacing it.
    const kept = await this.keeper.get(keyOf(data.id, sample.file)).catch(() => null);
    if (kept && (kept.unsaved || kept.handle)) data.id = newId('lay');
    if (this.load(data, sample.file)) {
      this.handle = null;
      this.flash(sample.opened);
    }
  }

  /** The "New site from a brief" dialog. */
  briefOpen = false;

  setBrief(open: boolean) {
    this.briefOpen = open;
    this.emit();
  }

  /**
   * Open a site laid out from a brief as a new, unsaved file. It gets an id of its own, so laying out the same brief
   * again never replaces a copy kept in this browser.
   */
  async openGenerated(g: GeneratedSite) {
    if (!await this.mayLeave()) return;
    const layout = structuredClone(g.layout);
    layout.id = newId('lay');
    const name = (g.brief.name || 'site').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'site';
    if (this.load(layout, `${name}.finndraw.json`)) {
      this.handle = null;
      this.dirty = true;
      this.briefOpen = false;
      this.flash(g.issues.length ? `Laid out ${g.brief.name}: the checks flagged ${g.issues.length} things, listed on the right` : `Laid out ${g.brief.name}. It passes its checks; change anything you like`);
    }
  }

  async save(saveAs = false) {
    const w = window as PickerWindow;
    const text = this.text();
    // What's written is the layout as it is now; an edit made while the file is written isn't in it.
    const at = this.edits;
    try {
      if (w.showSaveFilePicker) {
        if (saveAs || !this.handle) {
          this.handle = await w.showSaveFilePicker({ suggestedName: this.fileName, types: PICKER_TYPES });
        }
        if (!await permitted(this.handle, 'readwrite')) throw Object.assign(new Error('the browser wasn\'t allowed to write to the file'), { name: 'NotAllowedError' });
        const s = await this.handle.createWritable();
        await s.write(text);
        await s.close();
        this.fileName = this.handle.name;
      } else {
        download(this.fileName, text);
      }
      const since = this.edits !== at;
      this.dirty = since;
      this.autosaveDirty = true;
      this.flash(since ? `Saved ${this.fileName}, without the changes made while it was saving` : `Saved ${this.fileName}`);
    } catch (e) {
      if ((e as Error).name !== 'AbortError') this.flash(`Save failed: ${(e as Error).message}`);
    }
  }

  async open() {
    if (!await this.mayLeave()) return;
    const w = window as PickerWindow;
    try {
      let file: File;
      let handle: FileHandle | null = null;
      if (w.showOpenFilePicker) {
        const [h] = await w.showOpenFilePicker({ types: PICKER_TYPES });
        file = await h.getFile();
        handle = h;
      } else {
        file = await new Promise<File>((resolve, reject) => {
          const input = document.createElement('input');
          input.type = 'file';
          input.accept = '.json,application/json';
          input.onchange = () => (input.files?.[0] ? resolve(input.files[0]) : reject(new Error('No file')));
          input.click();
        });
      }
      this.openData(JSON.parse(await file.text()), file.name, handle);
    } catch (e) {
      if ((e as Error).name !== 'AbortError') this.flash(`Open failed: ${(e as Error).message}`);
    }
  }

  /**
   * Open a file's contents: a layout as it is, or the answer FinnWMS gives for a facility's
   * layout, which becomes a new file (it has no pictures or readings, so it isn't saved over yours).
   */
  private openData(data: unknown, fileName: string, handle: FileHandle | null): boolean {
    const r = readLayoutFile(data);
    if (!r.ok) {
      this.flash(r.error);
      return false;
    }
    if (r.from === 'file') {
      if (!this.load(r.layout, fileName)) return false;
      this.handle = handle;
      this.flash(`Opened ${fileName}`);
      return true;
    }
    const name = (r.layout as { name?: string }).name ?? r.applied.layoutName ?? 'layout';
    if (!this.load(r.layout, finnWmsFileName(name, r.applied.version))) return false;
    this.handle = null;
    this.dirty = true;
    const when = r.applied.appliedAt ? ` on ${new Date(r.applied.appliedAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}` : '';
    this.flash(`Opened version ${r.applied.version ?? '?'} of ${name} as FinnWMS keeps it (applied${when}). It has no pictures or readings: save it as a new file`);
    return true;
  }

  /**
   * An earlier file the plan is compared with: what was added, removed, moved, resized or otherwise
   * changed since, coloured on the plan. Drawing only; it goes when another site is opened.
   */
  comparing: { layout: Layout; fileName: string } | null = null;

  setComparing(c: { layout: Layout; fileName: string } | null) {
    if (!c && this.parked) return this.endFileComparison();
    this.comparing = c;
    this.emit();
  }

  /**
   * The open site, set aside while two files are compared on the plan and neither of them is it. The later file is
   * shown read-only meanwhile, and Back (or opening anything else) puts the site back exactly as it was.
   */
  private parked: {
    layout: Layout; fileName: string; handle: FileHandle | null; dirty: boolean; autosaveDirty: boolean; edits: number;
    undo: string[]; redo: string[]; selection: string[]; keptKey: string | null; readOnly: boolean; hint: string;
  } | null = null;

  /** The file shown while two files are compared, when neither is the open site. */
  get comparingFiles(): string | null {
    return this.parked ? this.fileName : null;
  }

  /** Show a comparison of two files on the plan and in 3D: the later one, read-only, with the earlier one's changes coloured. */
  compareFiles(before: { layout: Layout; fileName: string }, after: { layout: Layout; fileName: string }) {
    this.cancelGesture();
    this.tool.cancel();
    if (!this.parked) {
      this.parked = {
        layout: this.layout, fileName: this.fileName, handle: this.handle, dirty: this.dirty, autosaveDirty: this.autosaveDirty, edits: this.edits,
        undo: this.undoStack, redo: this.redoStack, selection: this.selection, keptKey: this.keptKey, readOnly: this.readOnly, hint: this.hint,
      };
    }
    this.layout = after.layout;
    this.fileName = after.fileName;
    this.handle = null;
    this.undoStack = [];
    this.redoStack = [];
    this.selection = [];
    // Read-only: nothing changes the file shown, and nothing is kept in the browser while it's shown.
    this.readOnly = true;
    this.setTool('select');
    this.comparing = before;
    this.hint = `Comparing ${before.fileName} with ${after.fileName}. Back returns to ${this.parked.layout.name}`;
    this.changed();
    this.zoomExtents();
  }

  /** Stop comparing two files and put the open site back as it was. */
  endFileComparison() {
    const p = this.parked;
    if (!p) return;
    this.parked = null;
    this.tool.cancel();
    this.layout = p.layout;
    this.fileName = p.fileName;
    this.handle = p.handle;
    this.dirty = p.dirty;
    this.autosaveDirty = p.autosaveDirty;
    this.edits = p.edits;
    this.undoStack = p.undo;
    this.redoStack = p.redo;
    this.selection = p.selection.filter((id) => this.element(id));
    this.keptKey = p.keptKey;
    this.readOnly = p.readOnly;
    this.hint = p.hint;
    this.comparing = null;
    this.changed();
    this.zoomExtents();
  }

  /** The drawings dialogs: printing a sheet, the bill of materials, and comparing with a saved file. */
  drawings: 'print' | 'bom' | 'compare' | null = null;

  setDrawings(d: 'print' | 'bom' | 'compare' | null) {
    this.tool.cancel();
    this.drawings = d;
    this.emit();
  }

  /** Pick a layout file and read it without opening it, for comparing. A FinnWMS layout answer is read too. */
  async pickLayout(): Promise<{ layout: Layout; fileName: string } | null> {
    try {
      const file = await new Promise<File>((resolve, reject) => {
        const input = document.createElement('input');
        input.type = 'file';
        input.accept = '.json,application/json';
        input.onchange = () => (input.files?.[0] ? resolve(input.files[0]) : reject(Object.assign(new Error('No file'), { name: 'AbortError' })));
        input.click();
      });
      const r = readLayoutFile(JSON.parse(await file.text()));
      if (!r.ok) {
        this.flash(r.error);
        return null;
      }
      return { layout: r.layout as Layout, fileName: file.name };
    } catch (e) {
      if ((e as Error).name !== 'AbortError') this.flash(`Couldn't read the file: ${(e as Error).message}`);
      return null;
    }
  }

  /** The Share a view dialog. */
  shareOpen = false;

  setShare(open: boolean) {
    this.shareOpen = open;
    this.emit();
  }

  /** The FinnWMS dialog: the steps for sending a design to FinnWMS, or for reading one back. */
  finnWmsDialog: 'send' | 'open' | null = null;

  setFinnWmsDialog(d: 'send' | 'open' | null) {
    this.finnWmsDialog = d;
    this.emit();
  }

  /** Open a layout file dropped on the plan: a FinnDraw layout, or FinnWMS's answer for a facility's layout. */
  async openDropped(file: File) {
    if (!await this.mayLeave()) return;
    try {
      this.openData(JSON.parse(await file.text()), file.name, null);
    } catch (e) {
      this.flash(`Couldn't read ${file.name}: ${(e as Error).message}`);
    }
  }

  /** Pick a file saved from FinnWMS's layout answer (or any layout) and open it. Files only: FinnWMS's API isn't called. */
  async openFromFinnWms() {
    if (!await this.mayLeave()) return;
    const file = await new Promise<File | null>((resolve) => {
      const input = document.createElement('input');
      input.type = 'file';
      input.accept = '.json,application/json';
      input.onchange = () => resolve(input.files?.[0] ?? null);
      input.oncancel = () => resolve(null);
      input.click();
    });
    if (!file) return;
    try {
      if (this.openData(JSON.parse(await file.text()), file.name, null)) this.finnWmsDialog = null;
      this.emit();
    } catch (e) {
      this.flash(`Couldn't read ${file.name}: ${(e as Error).message}`);
    }
  }

  exportLayout() {
    download(this.fileName.endsWith('.json') ? this.fileName : `${this.fileName}.json`, this.text());
  }

  /** The layout without pictures and mapping readings, small enough for FinnWMS to keep beside the export. */
  exportLayoutForWms() {
    const base = this.fileName.replace(/(\.finndraw)?\.json$/, '');
    download(`${base}.for-finnwms.finndraw.json`, this.text(layoutWithoutExtras(this.layout)));
    this.flash('Downloaded the layout without pictures or mapping readings');
  }

  exportWms() {
    const base = this.fileName.replace(/(\.finndraw)?\.json$/, '');
    download(`${base}.wms.json`, `${JSON.stringify(this.wms, null, 2)}\n`);
    this.flash(`Exported ${this.wms.bins.length} bins for FinnWMS`);
  }

  flash(msg: string) {
    this.message = msg;
    this.emit();
    setTimeout(() => {
      if (this.message === msg) {
        this.message = '';
        this.emit();
      }
    }, 3500);
  }

  // --- keyboard ------------------------------------------------------------

  onKeyDown = (e: KeyboardEvent) => {
    const t = e.target as HTMLElement;
    if (t.closest?.('input, textarea, select, [contenteditable], [role="dialog"], [role="menu"], [role="listbox"]')) return;
    if (leaveToControl(t, e.key)) return;
    const mod = e.metaKey || e.ctrlKey;
    const k = e.key.toLowerCase();

    // The viewer: only keys that look.
    if (this.readOnly) {
      const run = (fn: () => void) => { e.preventDefault(); fn(); };
      if (mod && k === 'o') return run(() => void this.open());
      if (mod && k === 'p') return run(() => this.setDrawings('print'));
      if (mod && k === 'a') return run(() => this.select(this.layout.elements.map((el) => el.id)));
      if (mod) return;
      if (e.key === 'Escape') {
        if (this.toolsOpen || this.propsOpen) this.toolsOpen = this.propsOpen = false;
        else this.selection = [];
        return this.emit();
      }
      if (k === 'f') return this.zoomExtents(e.shiftKey);
      if (k === 'l') return this.setShowLoads(!this.showLoads);
      if (e.key === '?') return this.setHelp(true);
      return;
    }

    if (mod) {
      const run = (fn: () => void) => { e.preventDefault(); fn(); };
      if (k === 'z' && e.shiftKey) return run(() => this.redo());
      if (k === 'z' || k === 'y') return run(() => (k === 'y' ? this.redo() : this.undo()));
      if (k === 's') return run(() => this.save(e.shiftKey));
      if (k === 'o') return run(() => this.open());
      if (k === 'p') return run(() => this.setDrawings('print'));
      if (k === 'd') return run(() => this.duplicateSelection());
      if (k === 'a') return run(() => this.select(this.layout.elements.filter((el) => !this.pinned(el)).map((el) => el.id)));
      return;
    }
    if (e.key === 'Alt') {
      this.noSnap = true;
      this.tool.refresh();
      return;
    }

    // Measurements box: digits start an entry, then only measurement characters go in until
    // Enter. Any other letter abandons the entry and runs its shortcut.
    if (this.tool.takesVcb() && (this.vcbText ? VCB_CHARS.test(e.key) : VCB_START.test(e.key))) {
      e.preventDefault();
      this.vcbText += e.key;
      this.emit();
      return;
    }
    if (this.vcbText && e.key.length === 1) {
      this.vcbText = '';
      this.emit();
    }
    if (e.key === 'Backspace' && this.vcbText) {
      this.vcbText = this.vcbText.slice(0, -1);
      this.emit();
      return;
    }
    if (e.key === 'Enter') {
      e.preventDefault();
      if (this.vcbText) {
        const text = this.vcbText;
        this.vcbText = '';
        if (this.tool.onVcb(text)) this.measure = text;
        else this.flash(`Can't use "${text}" here`);
        this.emit();
      } else {
        this.tool.onEnter();
      }
      return;
    }
    if (e.key === 'Tab' && this.toolName !== 'select') {
      e.preventDefault();
      this.setOption('flip', !this.options.flip);
      return;
    }

    if (e.key.startsWith('Arrow')) {
      e.preventDefault();
      if (this.toolName === 'select') {
        const step = e.shiftKey ? 1000 : 100;
        const d: Record<string, Point> = { ArrowRight: [step, 0], ArrowLeft: [-step, 0], ArrowUp: [0, step], ArrowDown: [0, -step] };
        this.nudge(d[e.key]);
        return;
      }
      // Right and Left lock to x, Up to y, Down to the remembered edge.
      const want: Point | null = e.key === 'ArrowRight' || e.key === 'ArrowLeft' ? [1, 0] : e.key === 'ArrowUp' ? [0, 1]
        : this.inf.refEdge ? normalise(this.inf.refEdge.b, this.inf.refEdge.a) : null;
      const same = want && this.axisLock && Math.abs(want[0] - this.axisLock[0]) < 1e-9 && Math.abs(want[1] - this.axisLock[1]) < 1e-9;
      this.axisLock = same ? null : want;
      this.tool.refresh();
      return;
    }

    if (e.key === 'Escape' && (this.toolsOpen || this.propsOpen)) {
      this.toolsOpen = this.propsOpen = false;
      this.emit();
      return;
    }
    if (e.key === 'Escape' && this.drag3d) {
      this.drag3d.cancel();
      this.drag3d = null;
      return;
    }
    if (e.key === 'Escape') {
      this.inf = newInference();
      this.axisLock = null;
      if (this.vcbText) this.vcbText = '';
      else if (this.tool.busy()) this.tool.cancel();
      else if (this.toolName !== 'select') this.setTool('select');
      else if (this.selection.length) this.select(null);
      this.emit();
      return;
    }
    if (e.key === 'Delete' || e.key === 'Backspace') return this.deleteSelection();
    if (e.key.length === 1 && this.tool.busy() && this.tool.onLetter(k)) {
      e.preventDefault();
      return;
    }
    if (k === 'q') return this.rotateSelection(e.shiftKey ? -90 : 90);
    if (k === 'f') return this.zoomExtents(e.shiftKey);
    if (k === 'l') return this.setShowLoads(!this.showLoads);
    if (k === 'i') return void this.addPicture();
    if (e.key === '?') return this.setHelp(true);
    if (TOOL_KEYS[k]) {
      e.preventDefault();
      this.setTool(TOOL_KEYS[k]);
    }
  };

  onKeyUp = (e: KeyboardEvent) => {
    if (e.key === 'Alt') {
      this.noSnap = false;
      this.tool.refresh();
    }
  };
}

/** Keys a focused button or link works itself (Enter and Space press it, Tab and the arrows move on). */
const CONTROL_KEYS = new Set(['Enter', ' ', 'Tab', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Home', 'End']);
const CONTROLS = 'button, a[href], summary, [role="button"], [role="tab"], [role="checkbox"], [role="switch"], [role="radio"], [role="slider"], [role="option"], [role="menuitem"], [role="treeitem"]';

/**
 * Whether a key belongs to the control that has focus rather than to the plan: the plan's own uses
 * of Enter, Tab and the arrows wait until focus is on the plan (or nowhere), so the tools, menus,
 * outliner and properties can be worked from the keyboard.
 */
export function leaveToControl(target: { closest?: (selector: string) => unknown } | null, key: string): boolean {
  // A focused drop-down list (Radix's Select trigger) also takes letters, to jump to an option, and
  // Backspace and Delete, which mustn't delete the selected element behind it.
  if ((key.length === 1 || key === 'Backspace' || key === 'Delete') && target?.closest?.('[role="combobox"]')) return true;
  return CONTROL_KEYS.has(key) && !!target?.closest?.(CONTROLS);
}

function normalise(b: Point, a: Point): Point {
  const d: Point = [b[0] - a[0], b[1] - a[1]];
  const l = Math.hypot(d[0], d[1]) || 1;
  return [d[0] / l, d[1] / l];
}

export function download(name: string, text: string) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
