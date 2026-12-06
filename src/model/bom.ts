/**
 * The bill of materials: a take-off of racking and equipment from the layout, counted from the model (racking runs
 * know their bays, levels, rows and positions), for a supplier or contractor to price. No prices. Counts follow the
 * way FinnDraw draws each racking type in 3D (scene.ts), so what's counted is what's shown; the few planning figures
 * (row spacers per frame line, when pallets need supports) say so in their notes.
 */
import { DOOR_TYPE_LABELS, RACKING_LABELS, rackingPreset } from './defaults';
import { buildingEdge, mezzanineStairs, ofType, sorterDestinations } from './geometry';
import { MOBILE_BASE_MM, UPRIGHT_MM, hasLanes, palletFaceMm, rackCells, rackRows, runDepth, runFootprint, runLength, throughLanes } from './racking';
import type { Conveyor, DeckingType, Layout, Point, RackAccessories, RackingRun, RackingType } from './types';
import { DOCK_BUMPER } from './standards';
import { closestOnSegment, dist, pointInPolygon, toWorld } from './vec2';
import { bumperParts } from './views';

export const BOM_GROUPS = ['Racking', 'Shelving', 'Protection', 'Doors and docks', 'Conveyors and sortation', 'Mezzanines', 'Equipment', 'Picking'] as const;
export type BomGroup = (typeof BOM_GROUPS)[number];

/** One line of the bill of materials: an item of one specification and how many. */
export interface BomLine {
  group: BomGroup;
  item: string;
  /** Sizes and ratings, in millimetres and kilograms. */
  spec: string;
  quantity: number;
  unit: 'each' | 'm' | 'm²';
  /** The elements it was counted from. */
  elementIds: string[];
  /** How it was counted, where that isn't plain. */
  note?: string;
  /** Where the figures it was counted with came from. */
  sources?: BomSource[];
}

/** Where a figure came from. confirmed is true only when the figure was read in that source. */
export interface BomSource {
  title: string;
  url?: string;
  confirmed: boolean;
}

/**
 * The figures bracing and shims are counted with, each with its source. The counts are planning figures, so they
 * aren't confirmed; the limits they're checked against were read in their sources. No prices, as for every line.
 */
export const BOM_FIGURES = {
  /** A braced bay of spine and plan bracing in every this many bays of a row, and at least one. */
  bracedBayEvery: {
    value: 5,
    what: 'One braced bay in every five bays of a row, at least one, with spine bracing at its back and plan bracing across its top',
    sources: [
      { title: 'Planning figure: the racking maker sets the bracing from its design to EN 15512 (FEM 10.2.07 for drive-in and drive-through)', confirmed: false },
      { title: 'Stow, Palrack pallet racking: spine bracing at the back of the rack, plan bracing between two beams, adding bracing down the aisle raises the frames\' capacity', url: 'https://stow-group.com/wp-content/uploads/2024/07/palrack_en.pdf', confirmed: true },
      { title: 'Brown, Vautier and Shepherd, Seismic design concepts and standard details for drive-in pallet rack structures (EQC, 1990): drive-in racks braced across the top and in their rear plane', url: 'https://www.eqc.govt.nz/assets/Publications-Resources/211-Seismic-Design-Concepts-and-Standard-Details-for-Drive-In-Pallet-Rack-Structures-compressed.pdf', confirmed: true },
    ] as BomSource[],
  },
  /** Shims allowed for each base plate, by default. */
  shimsPerBasePlate: {
    value: 2,
    what: 'Two shims allowed for each base plate; how many are used depends on the floor',
    sources: [
      { title: 'Planning allowance: the installer shims each base plate to the floor; check against the floor survey', confirmed: false },
      { title: 'BITO shims for base plates: 1.5 mm and 4 mm thick, 120 by 105 or 150 by 105 mm; shimming up to 10 mm a base plate, longer anchors past that', url: 'https://shop.bito.com/en-gb/p/shims-pv_9309/111137/588012', confirmed: true },
      { title: 'SEMA in Warehouse & Logistics News, 11 June 2024: the codes set no limit on shims under a base plate; makers usually allow 3, 4 or 5 in a stack, and the anchor\'s fixture thickness limits it', url: 'https://warehousenews.co.uk/2024/06/is-this-your-problem-38/', confirmed: true },
    ] as BomSource[],
  },
  /** Frames bought in parts: a bracing panel about as high as the frame is deep, so the diagonals run at about 45 degrees. */
  framePanelPerDepth: {
    value: 1,
    what: 'Frames bought in parts braced in panels about as high as the frame is deep, a diagonal to each panel and a horizontal at the foot and the head',
    sources: [
      { title: 'Planning figure: the racking maker sets a frame\'s bracing pattern and its spacing from the loads and the frame\'s height to EN 15512 or ANSI MH16.1', confirmed: false },
      { title: 'Interlake Mecalux, bolted teardrop pallet racking (2025): bolted frames have bolted connections between their horizontal and diagonal bracing members', url: 'https://www.webstaurantstore.com/documents/pdf/brochure/interlake_mecalux_-_bolted_teardrop_pallet_racking_-_2025.pdf', confirmed: true },
    ] as BomSource[],
  },
};

/**
 * The bracing of one frame bought in parts: a horizontal at its foot and head, and a diagonal to each panel, the
 * panels about as high as the frame is deep (BOM_FIGURES.framePanelPerDepth), at least one. A planning figure.
 */
export function frameBracing(heightMm: number, depthMm: number): { horizontals: number; diagonals: number; panelMm: number; diagonalMm: number } {
  const panels = Math.max(1, Math.ceil(heightMm / (Math.max(1, depthMm) * BOM_FIGURES.framePanelPerDepth.value)));
  const panelMm = heightMm / panels;
  return { horizontals: 2, diagonals: panels, panelMm, diagonalMm: Math.hypot(panelMm, depthMm) };
}

/** The thickness of a shim on the list, from BITO's range (1.5 mm and 4 mm). */
export const SHIM_MM = 1.5;

export interface BillOfMaterials {
  lines: BomLine[];
  /** What isn't counted, so nobody takes the list for complete. */
  notes: string[];
}

/** Racking worked by trucks, which gets end-of-aisle protection and upright guards by default. */
const TRUCK_WORKED = (t: RackingType) => t !== 'shelving' && t !== 'carton_flow';

/** Row spacers per frame line of a back-to-back run: a planning figure, one for every 3 m of height and at least two. */
export const ROW_SPACER_PITCH_MM = 3000;
export const rowSpacersPerFrame = (heightMm: number) => Math.max(2, Math.ceil(heightMm / ROW_SPACER_PITCH_MM));

/** Floor anchors on each base plate: a planning figure. The maker sets the real number from the loads and the slab. */
export const ANCHORS_PER_BASE_PLATE = 2;

/** How far past a run's end to look for what stands there (another run, a wall) before calling the end open. */
const END_PROBE_MM = 500;

/** A run's accessories with each default filled in. */
export function rackAccessories(run: RackingRun): Required<RackAccessories> {
  const a = run.accessories ?? {};
  const beams = beamRacking(run.rackingType);
  return {
    decking: a.decking ?? 'none',
    palletSupports: a.palletSupports ?? (beams && run.rackingType !== 'push_back' && run.rackingType !== 'pallet_flow' && needsPalletSupports(run)),
    rowSpacers: a.rowSpacers ?? (run.configuration === 'back_to_back' && run.rackingType !== 'shelving' && run.rackingType !== 'carton_flow'),
    endProtection: a.endProtection ?? TRUCK_WORKED(run.rackingType),
    uprightGuards: a.uprightGuards ?? (TRUCK_WORKED(run.rackingType) && run.rackingType !== 'very_narrow_aisle'),
    anchorsPerBasePlate: Math.max(0, Math.floor(a.anchorsPerBasePlate ?? ANCHORS_PER_BASE_PLATE)),
    loadNotices: a.loadNotices ?? run.rackingType !== 'shelving',
    shimsPerBasePlate: Math.max(0, Math.floor(a.shimsPerBasePlate ?? BOM_FIGURES.shimsPerBasePlate.value)),
    downAisleBracing: a.downAisleBracing ?? hasLanes(run),
    framesInParts: a.framesInParts ?? false,
  };
}

/**
 * A pallet needs supports (cross bars) when its depth into the rack is less than the frame's depth, so it can't sit on
 * the front and back beams. A planning rule: check it against the racking maker's tables.
 */
export function needsPalletSupports(run: RackingRun): boolean {
  const face = palletFaceMm(run);
  if (face === null || !run.pallet) return false;
  const into = run.pallet.lengthMm + run.pallet.widthMm - face;
  return into < run.depthMm;
}

/** Racking whose levels are pairs of beams across the front and back of each bay. */
const beamRacking = (t: RackingType) =>
  t === 'selective_pallet' || t === 'very_narrow_aisle' || t === 'mobile' || t === 'push_back' || t === 'pallet_flow';

/** The levels with beams, rails or decks: above the floor, or above a mobile base. */
function raisedLevels(run: RackingRun): number {
  const foot = run.rackingType === 'mobile' ? Math.min(MOBILE_BASE_MM, Math.max(0, run.levels[0]?.heightMm ?? MOBILE_BASE_MM)) : 0;
  return run.levels.filter((l) => l.heightMm > foot).length;
}

const mm = (v: number) => `${Math.round(v)} mm`;
const kg = (v: number) => `${Math.round(v).toLocaleString('en-GB')} kg`;

/** The load on one level of one bay: every position on it, every pallet deep. */
export function bayLevelLoadKg(run: RackingRun): number {
  const per = Math.max(1, Math.floor(run.positionsPerLevel));
  const deep = Math.max(1, run.palletsDeep ?? rackingPreset(run.rackingType).palletsDeep);
  return per * deep * (run.loadWeightKg ?? rackingPreset(run.rackingType).maxWeightKg);
}

/** Which of a run's two ends are open to the floor, not against another run, a wall or the building's outside wall. */
export function openEnds(layout: Layout, run: RackingRun): { left: boolean; right: boolean } {
  const L = runLength(run), mid = runDepth(run) / 2;
  const others = ofType(layout, 'racking_run').filter((r) => r.id !== run.id && (r.mezzanineId ?? '') === (run.mezzanineId ?? '')).map(runFootprint);
  const walls = ofType(layout, 'wall');
  const centre = toWorld(run.position, run.rotationDeg, [L / 2, mid]);
  const home = ofType(layout, 'building').find((b) => pointInPolygon(centre, b.outline));
  /** Whether anything stands at a point just past an end. */
  const blocked = (x: number) => {
    const p = toWorld(run.position, run.rotationDeg, [x, mid]);
    if (others.some((f) => pointInPolygon(p, f))) return true;
    if (walls.some((w) => closestOnSegment(p, w.start, w.end).d <= w.thicknessMm / 2 + 1)) return true;
    if (home) {
      if (!pointInPolygon(p, home.outline)) return true;
      // Within the wall's thickness of the outline.
      for (let i = 0; i < home.outline.length; i++) {
        const e = buildingEdge(home, i);
        if (e && closestOnSegment(p, e.a, e.b).d <= home.wallThicknessMm) return true;
      }
    }
    return false;
  };
  // A few points out to END_PROBE_MM, so a thin wall a little way off still counts.
  const open = (x0: number, sign: number) => ![100, 250, END_PROBE_MM].some((d) => blocked(x0 + sign * d));
  return { left: open(0, -1), right: open(L, 1) };
}

const DECKING_LABELS: Record<Exclude<DeckingType, 'none'>, string> = { mesh: 'Mesh decking panel', timber: 'Timber decking panel', steel: 'Steel decking panel' };

/** The bill of materials for a layout. */
export function billOfMaterials(layout: Layout): BillOfMaterials {
  const lines = new Map<string, BomLine>();
  const add = (group: BomGroup, item: string, spec: string, quantity: number, id: string, o: { unit?: BomLine['unit']; note?: string; sources?: BomSource[] } = {}) => {
    if (!(quantity > 0)) return;
    const key = `${group}|${item}|${spec}|${o.unit ?? 'each'}`;
    const line = lines.get(key);
    if (line) {
      // Metres and square metres are to a tenth, so adding them up mustn't leave 0.30000000000000004.
      line.quantity = line.unit === 'each' ? line.quantity + quantity : Math.round((line.quantity + quantity) * 10) / 10;
      if (!line.elementIds.includes(id)) line.elementIds.push(id);
    } else {
      lines.set(key, { group, item, spec, quantity, unit: o.unit ?? 'each', elementIds: [id], ...(o.note ? { note: o.note } : {}), ...(o.sources ? { sources: o.sources } : {}) });
    }
  };
  const notes: string[] = [];

  for (const run of ofType(layout, 'racking_run')) rackingLines(layout, run, add);

  // Doors, levellers, shelters and restraints.
  for (const d of ofType(layout, 'door')) {
    add('Doors and docks', DOOR_TYPE_LABELS[d.doorType] ?? 'Door', `${mm(d.widthMm)} wide, ${mm(d.heightMm)} high`, 1, d.id);
    if (d.leveller) {
      const lv = d.leveller;
      add('Doors and docks', 'Dock leveller', `${lv.levellerType.replace(/_/g, ' ')}, ${mm(lv.lengthMm)} long, ${mm(lv.widthMm)} wide${lv.capacityKg ? `, ${kg(lv.capacityKg)}` : ''}`, 1, d.id);
    }
    if (d.dockShelter) {
      const s = d.dockShelter;
      add('Doors and docks', s.shelterType === 'seal' ? 'Dock seal' : s.shelterType === 'inflatable' ? 'Inflatable dock shelter' : 'Dock shelter', `${mm(s.widthMm)} wide, ${mm(s.projectionMm)} deep`, 1, d.id);
    } else if (d.shelter) {
      add('Doors and docks', 'Dock shelter or seal', 'type not given', 1, d.id);
    }
    if (d.restraint) add('Doors and docks', 'Vehicle restraint', d.restraint.restraintType.replace(/_/g, ' '), 1, d.id);
    if (bumperParts(d).length) {
      const b = DOCK_BUMPER;
      add('Doors and docks', 'Dock bumper', `${mm(b.widthMm)} wide, ${mm(b.heightMm)} high, ${mm(b.projectionMm)} deep`, 2, d.id, {
        note: 'Two to a dock door, either side of the leveller. The face size is a planning figure.', sources: b.sources,
      });
    }
  }

  // Conveyors by type and width, by length; spirals and sorters each.
  for (const c of ofType(layout, 'conveyor')) conveyorLines(c, add);

  // Mezzanines: each deck, its area, and its stairs.
  for (const m of ofType(layout, 'mezzanine')) {
    add('Mezzanines', 'Mezzanine deck', `${mm(m.widthMm)} by ${mm(m.depthMm)}, deck at ${mm(m.deckHeightMm)}${m.loadKgPerM2 ? `, ${m.loadKgPerM2} kg/m²` : ''}`, 1, m.id);
    add('Mezzanines', 'Mezzanine floor area', m.loadKgPerM2 ? `${m.loadKgPerM2} kg/m²` : 'rating not given', Math.round((m.widthMm * m.depthMm) / 1e5) / 10, m.id, { unit: 'm²' });
    for (const st of mezzanineStairs(m)) add('Mezzanines', 'Stair flight', `${mm(st.widthMm)} wide, ${st.steps} risers`, 1, m.id);
  }

  // Equipment by type and size.
  for (const e of ofType(layout, 'equipment')) {
    const size = e.shape === 'cylinder' ? `${mm(e.widthMm)} across, ${mm(e.heightMm)} high` : `${mm(e.widthMm)} by ${mm(e.depthMm)}, ${mm(e.heightMm)} high`;
    add('Equipment', EQUIPMENT_ITEMS[e.equipmentType] ?? 'Equipment', size, 1, e.id);
  }
  for (const a of ofType(layout, 'area')) if (a.chargers) add('Equipment', 'Battery charger', 'in a charging area', a.chargers, a.id);

  notes.push(
    'Counted from the layout: frames, beams and parts follow each run\'s bays, levels, rows and positions. Sizes are planning figures; the racking maker sizes the real parts and checks the loads against EN 15512 or ANSI MH16.1.',
    'Not counted: the bracing of frames bought assembled (part of each frame; a run whose frames are bought in parts lists its braces), grout under base plates, signs other than load notices, sprinklers, lighting, and shuttle carriers (how many depends on throughput).',
    `Bracing and shims are planning figures with their sources on each line: ${BOM_FIGURES.bracedBayEvery.what.toLowerCase()}; ${BOM_FIGURES.framePanelPerDepth.what.toLowerCase()}; and ${BOM_FIGURES.shimsPerBasePlate.what.toLowerCase()}.`,
    'Beam lengths are the clear length between frames: the bay width less one upright.',
  );
  // By group, then each item where it first came up, so the sizes of one item sit together.
  const all = [...lines.values()];
  const first = new Map<string, number>();
  all.forEach((l, i) => { if (!first.has(l.item)) first.set(l.item, i); });
  const order = (l: BomLine) => BOM_GROUPS.indexOf(l.group) * 1e6 + first.get(l.item)!;
  return { lines: all.sort((a, b) => order(a) - order(b)), notes };
}

type Add = (group: BomGroup, item: string, spec: string, quantity: number, id: string, o?: { unit?: BomLine['unit']; note?: string; sources?: BomSource[] }) => void;

const EQUIPMENT_ITEMS: Record<string, string> = {
  packing_bench: 'Packing bench', charger: 'Battery charger', sprinkler_tank: 'Sprinkler tank', plant: 'Plant', workstation: 'Workstation',
  bollard: 'Bollard', barrier: 'Barrier', other: 'Equipment',
};

function rackingLines(layout: Layout, run: RackingRun, add: Add) {
  const t = run.rackingType;
  const rows = rackRows(run).length;
  const frameLines = run.bays + 1;
  const per = Math.max(1, Math.floor(run.positionsPerLevel));
  const raised = raisedLevels(run);
  const clear = run.bayWidthMm - UPRIGHT_MM;
  const H = run.uprightHeightMm, D = run.depthMm;
  const acc = rackAccessories(run);
  const label = RACKING_LABELS[t] ?? 'Racking';
  const id = run.id;

  if (t === 'shelving') {
    add('Shelving', 'Shelving starter bay', `${mm(H)} high, ${mm(run.bayWidthMm)} wide, ${mm(D)} deep`, rows, id, { note: 'A starter bay has two frames; each add-on bay one more.' });
    add('Shelving', 'Shelving add-on bay', `${mm(H)} high, ${mm(run.bayWidthMm)} wide, ${mm(D)} deep`, (run.bays - 1) * rows, id);
    add('Shelving', 'Shelf', `${mm(clear)} by ${mm(D)}`, run.bays * run.levels.length * rows, id);
  } else if (t === 'carton_flow') {
    add('Racking', 'Carton flow frame', `${mm(H)} high, ${mm(D)} deep`, frameLines * rows, id);
    add('Racking', 'Carton flow bed', `${mm(clear)} wide, ${mm(D)} deep, ${per} lanes`, run.bays * raised * rows, id);
  } else if (t === 'cantilever') {
    add('Racking', 'Cantilever column', `${mm(H)} high`, frameLines * rows, id);
    add('Racking', 'Cantilever arm', `${mm(D)} long, ${kg(bayLevelLoadKg(run) / 2)} an arm`, frameLines * run.levels.length * rows, id, { note: 'One arm on each column at each level; each arm takes half a bay\'s level.' });
    add('Racking', 'Cantilever bracing set', `${mm(run.bayWidthMm)} centres`, run.bays * rows, id);
  } else if (hasLanes(run)) {
    // As drawn in 3D: uprights at each lane line, at the front and back and about every 2.5 m between.
    const posts = Math.max(1, Math.ceil(D / 2500)) + 1;
    add('Racking', `Upright for ${label.toLowerCase()}`, `${mm(H)} high`, frameLines * posts * rows, id, { note: 'One at the front and back of each lane line and about every 2.5 m between.' });
    add('Racking', 'Pallet rail', `${mm(D)} long, ${kg((run.loadWeightKg ?? rackingPreset(t).maxWeightKg) * (run.palletsDeep ?? rackingPreset(t).palletsDeep) / 2)} a rail`, 2 * per * run.bays * raised * rows, id, { note: 'A rail each side of every lane on every level above the floor.' });
    add('Racking', 'Top tie beam', `${mm(clear)} long`, 2 * run.bays * rows, id, { note: 'Front and back of every bay.' });
    if (t === 'drive_in') add('Racking', 'Back beam', `${mm(clear)} long`, run.bays * raised * rows, id, { note: 'Closes the back of each lane on each level above the floor.' });
  } else if (beamRacking(t)) {
    if (acc.framesInParts) {
      // Bought in parts: two uprights to a frame, and its bracing members by the planning figure.
      const b = frameBracing(H, D);
      const sources = BOM_FIGURES.framePanelPerDepth.sources;
      const note = `Planning figure: ${BOM_FIGURES.framePanelPerDepth.what.toLowerCase()}. The maker sets the pattern.`;
      add('Racking', 'Upright (frame column)', `${mm(H)} high`, 2 * frameLines * rows, id, { note: 'Two to a frame, bought in parts.' });
      add('Racking', 'Frame horizontal brace', `for a ${mm(D)} deep frame`, b.horizontals * frameLines * rows, id, { note, sources });
      add('Racking', 'Frame diagonal brace', `for a ${mm(D)} deep frame, ${mm(b.panelMm)} panels, about ${mm(b.diagonalMm)} long`, b.diagonals * frameLines * rows, id, { note, sources });
    } else {
      add('Racking', 'Upright frame', `${mm(H)} high, ${mm(D)} deep`, frameLines * rows, id);
    }
    add('Racking', 'Beam pair', `${mm(clear)} clear, for ${kg(bayLevelLoadKg(run))} a level`, run.bays * raised * rows, id);
    if (t === 'mobile') add('Racking', 'Mobile base', `${mm(runLength(run))} long, ${mm(runDepth(run))} wide`, 1, id);
    if (t === 'push_back') {
      const deep = run.palletsDeep ?? rackingPreset(t).palletsDeep;
      add('Racking', 'Push-back cart set', `${deep - 1} carts, ${mm(D)} deep lane`, per * run.bays * run.levels.length * rows, id, { note: 'One set for each lane on each level: a cart for each pallet but the last.' });
    }
    if (t === 'pallet_flow') add('Racking', 'Pallet flow roller lane', `${mm(D)} long`, per * run.bays * run.levels.length * rows, id, { note: 'One for each lane on each level.' });
    if (t === 'very_narrow_aisle') {
      const faces = rows;
      add('Protection', 'Guide rail', 'along a very narrow aisle face', Math.round((runLength(run) * faces) / 100) / 10, id, { unit: 'm', note: 'Along each face worked from a very narrow aisle.' });
    }
    if (acc.decking !== 'none') add('Racking', DECKING_LABELS[acc.decking], `${mm(clear / per)} wide, for a ${mm(D)} deep frame`, per * run.bays * raised * rows, id, { note: 'One panel for each position on each beam level.' });
    if (acc.palletSupports) add('Racking', 'Pallet support', `${mm(D)} deep frame`, 2 * per * run.bays * raised * rows, id, { note: 'Two on each position of each beam level.' });
  }

  // What holds it down and together: a base plate under every upright, its anchors, and a lock at each beam end.
  const uprights = t === 'shelving' ? 0
    : t === 'cantilever' ? frameLines * rows
    : hasLanes(run) ? frameLines * (Math.max(1, Math.ceil(D / 2500)) + 1) * rows
    : 2 * frameLines * rows;
  const plateNote = t === 'cantilever' ? 'One under each column.' : 'One under each upright: two to a frame.';
  add('Racking', 'Base plate', t === 'cantilever' ? 'for a cantilever column' : `for a ${mm(H)} upright`, uprights, id, { note: plateNote });
  if (acc.anchorsPerBasePlate > 0) {
    add('Racking', 'Floor anchor', 'for a base plate', uprights * acc.anchorsPerBasePlate, id, { note: `Planning figure: ${acc.anchorsPerBasePlate} a base plate. The maker sets the anchors from the loads and the floor slab.` });
  }
  if (acc.shimsPerBasePlate > 0) {
    add('Racking', 'Shim (packing plate)', `${SHIM_MM} mm, for a base plate`, uprights * acc.shimsPerBasePlate, id, {
      note: `Planning allowance: ${acc.shimsPerBasePlate} a base plate, used where the floor needs it. Shimming under a base plate is limited (BITO allows up to 10 mm; makers usually 3 to 5 in a stack): past that, longer anchors or grout.`,
      sources: BOM_FIGURES.shimsPerBasePlate.sources,
    });
  }
  // Bracing down the aisle, in a braced bay every few bays of each row: spine bracing at the back of the lanes (not
  // drive-through, open at the back) and plan bracing across the top. Cantilever has its own bracing sets above.
  if (acc.downAisleBracing && t !== 'shelving' && t !== 'carton_flow' && t !== 'cantilever') {
    const braced = Math.max(1, Math.ceil(run.bays / BOM_FIGURES.bracedBayEvery.value)) * rows;
    const note = `Planning figure: one braced bay in every ${BOM_FIGURES.bracedBayEvery.value} bays of each row, at least one. The maker sets the bracing.`;
    if (!throughLanes(run)) add('Racking', 'Spine bracing set', `for a bay ${mm(run.bayWidthMm)} wide, ${mm(H)} high, at the back`, braced, id, { note, sources: BOM_FIGURES.bracedBayEvery.sources });
    add('Racking', 'Plan bracing set', `for a bay ${mm(run.bayWidthMm)} wide, ${mm(D)} deep, across the top`, braced, id, { note, sources: BOM_FIGURES.bracedBayEvery.sources });
  }
  if (beamRacking(t) || t === 'carton_flow') {
    add('Racking', 'Beam lock', 'safety lock at a beam end', 4 * run.bays * raised * rows, id, { note: 'One at each end of each beam: four to a beam pair.' });
  } else if (hasLanes(run)) {
    add('Racking', 'Beam lock', 'safety lock at a beam end', 2 * (2 * run.bays * rows + (t === 'drive_in' ? run.bays * raised * rows : 0)), id, { note: 'One at each end of each tie beam and back beam.' });
  }
  if (acc.loadNotices) {
    add('Protection', 'Load notice', 'safe working loads for the run', rows, id, { note: 'One on each row\'s front, as EN 15635 asks for. The maker supplies the figures.' });
  }

  // Protection.
  if (acc.rowSpacers && run.configuration === 'back_to_back') {
    const flue = runDepth(run) - 2 * D;
    add('Protection', 'Row spacer', `${mm(flue)} long`, frameLines * rowSpacersPerFrame(H), id, { note: `Planning figure: one for every ${ROW_SPACER_PITCH_MM / 1000} m of frame height, at least two, on each frame line.` });
  }
  if (acc.endProtection) {
    const ends = openEnds(layout, run);
    add('Protection', 'End-of-aisle barrier', `${mm(runDepth(run))} long`, (ends.left ? 1 : 0) + (ends.right ? 1 : 0), id, { note: 'At each end of a run open to the floor, not against another run or a wall.' });
  }
  if (acc.uprightGuards) {
    // Each face worked by trucks: the front of each row, and the back of a drive-through lane.
    const faces = rows + (throughLanes(run) && rows === 1 ? 1 : 0);
    add('Protection', 'Upright guard', 'on an upright at an aisle', frameLines * faces, id, { note: 'One on each upright along a face worked by trucks.' });
  }

  // Pick-to-light modules, one for each lit position.
  if (run.pickToLight) {
    const lit = new Set(run.pickToLight.levels ?? run.levels.map((_, i) => i + 1));
    const n = rackCells(run).filter((c) => lit.has(c.level)).length;
    add('Picking', run.pickToLight.lightType === 'put_to_light' ? 'Put-to-light module' : 'Pick-to-light module', run.pickToLight.display === 'none' ? 'light and button' : `light, button and ${run.pickToLight.display} display`, n, id);
  }
}

function conveyorLines(c: Conveyor, add: Add) {
  if (c.conveyorType === 'spiral') {
    add('Conveyors and sortation', 'Spiral conveyor', `${mm(c.diameterMm ?? 2000)} across, ${mm(c.heightMm)} to ${mm(c.endHeightMm ?? c.heightMm)}`, 1, c.id);
    return;
  }
  let length = 0;
  for (let i = 1; i < c.points.length; i++) length += dist(c.points[i - 1] as Point, c.points[i] as Point);
  const m = Math.round(length / 100) / 10;
  if (c.sorter) {
    const s = c.sorter;
    const fitted = sorterDestinations(c).length;
    add('Conveyors and sortation', `${s.sorterType.replace(/_/g, ' ').replace(/^./, (x) => x.toUpperCase())} sorter`, `${mm(c.widthMm)} wide, ${m} m long, ${fitted} destinations`, 1, c.id);
    add('Conveyors and sortation', 'Sort chute or spur', `${mm(s.chuteLengthMm)} long, ${mm(s.chuteWidthMm)} wide`, fitted, c.id);
    return;
  }
  add('Conveyors and sortation', c.conveyorType === 'belt' ? 'Belt conveyor' : 'Roller conveyor', `${mm(c.widthMm)} wide`, m, c.id, { unit: 'm' });
}

/** Fields that need quoting in CSV: commas, quotes, line breaks. */
const csvField = (v: string | number) => {
  const s = String(v);
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

/** The bill of materials as CSV, one line per item, with the names of the elements each came from. */
export function bomCsv(layout: Layout, bom = billOfMaterials(layout)): string {
  const name = (id: string) => layout.elements.find((e) => e.id === id)?.name ?? id;
  // Part number is left empty for the supplier to fill in with their own.
  const rows: (string | number)[][] = [['Group', 'Item', 'Specification', 'Quantity', 'Unit', 'From', 'Note', 'Sources', 'Part number']];
  const sources = (l: BomLine) => (l.sources ?? []).map((s) => `${s.title}${s.url ? ` (${s.url})` : ''}${s.confirmed ? '' : ' [not confirmed]'}`).join('; ');
  for (const l of bom.lines) rows.push([l.group, l.item, l.spec, l.quantity, l.unit, l.elementIds.map(name).join('; '), l.note ?? '', sources(l), '']);
  return rows.map((r) => r.map(csvField).join(',')).join('\r\n') + '\r\n';
}
