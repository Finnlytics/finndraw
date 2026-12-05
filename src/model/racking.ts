import { rackingPreset } from './defaults';
import type { Point, RackingRun } from './types';
import { rectCorners, toWorld } from './vec2';

/** Uprights are this wide along the run. The bay width is measured upright centre to upright centre. */
export const UPRIGHT_MM = 100;
/** Depth of a beam (or a shelf deck), taken off the clear height of the level below the next one. */
export const BEAM_MM = 120;
export const SHELF_DECK_MM = 30;

export type Face = 'front' | 'back';

export interface RackRow {
  face: Face;
  /** Local y of the row's front and back. The front row faces local -y, the back row faces +y. */
  y0: number;
  y1: number;
}

export const runLength = (run: RackingRun) => run.bays * run.bayWidthMm;

export const flueGap = (run: RackingRun) =>
  run.configuration === 'back_to_back' ? (run.flueGapMm ?? rackingPreset(run.rackingType).flueGapMm) : 0;

/** Full depth of the run, both rows and the flue gap for back-to-back. */
export const runDepth = (run: RackingRun) =>
  run.configuration === 'back_to_back' ? run.depthMm * 2 + flueGap(run) : run.depthMm;

export function rackRows(run: RackingRun): RackRow[] {
  const rows: RackRow[] = [{ face: 'front', y0: 0, y1: run.depthMm }];
  if (run.configuration === 'back_to_back') {
    const y0 = run.depthMm + flueGap(run);
    rows.push({ face: 'back', y0, y1: y0 + run.depthMm });
  }
  return rows;
}

/** The run's outline on the plan, anticlockwise from the front left corner. */
export const runFootprint = (run: RackingRun): Point[] =>
  rectCorners(run.position, run.rotationDeg, 0, 0, runLength(run), runDepth(run));

/** Racking whose levels are decks (shelving, and carton flow's roller beds), not a pair of beams. */
export const hasDecks = (run: Pick<RackingRun, 'rackingType'>) => run.rackingType === 'shelving' || run.rackingType === 'carton_flow';

/**
 * Deep lanes worked from the end: trucks drive into drive-in and drive-through lanes, and a shuttle runs along a
 * shuttle lane. Each level is a pair of rails along the lane, not beams across the front.
 */
export const hasLanes = (run: Pick<RackingRun, 'rackingType'>) =>
  run.rackingType === 'drive_in' || run.rackingType === 'drive_through' || run.rackingType === 'pallet_shuttle';

/** Lanes open at both ends, loaded from the back aisle and picked from the front: first in, first out. */
export const throughLanes = (run: Pick<RackingRun, 'rackingType'>) => run.rackingType === 'drive_through';

/**
 * Height of a mobile racking base. A planning value: makers' bases are about 150 to 250 mm; the first level of a
 * mobile run stands on it.
 */
export const MOBILE_BASE_MM = 150;

export const deckThickness = (run: RackingRun) => (hasDecks(run) ? SHELF_DECK_MM : BEAM_MM);

/**
 * Clear height of each level: up to the underside of the next level's beam, and for the top
 * level, up to the top of the uprights, or the gap below it when that's bigger (loads can stand
 * proud of the uprights).
 */
export function levelClearHeights(run: RackingRun): number[] {
  const deck = deckThickness(run);
  const hs = run.levels.map((l) => l.heightMm);
  return hs.map((h, i) => {
    if (i < hs.length - 1) return Math.max(0, hs[i + 1] - h - deck);
    const below = i > 0 ? h - hs[i - 1] - deck : 0;
    return Math.max(run.uprightHeightMm - h, below, 0);
  });
}

/** One storage position worked out from a run's parameters, before it gets an address. */
export interface RackCell {
  face: Face;
  /** Bay index from 1 along the run, from local x = 0. */
  bay: number;
  /** The number the bay goes by in addresses, after the run's bay numbering. */
  bayNumber: number;
  /** Level from 1, lowest first. */
  level: number;
  /** Position from 1 within the bay on that level, from local x = 0. */
  position: number;
  /** Plan point at the centre of the position. */
  center: Point;
  /** Height of its load surface. */
  z: number;
  /** Width along the run, depth into the rack, clear height. */
  size: [number, number, number];
}

export function bayNumber(run: RackingRun, face: Face, bay: number): number {
  const n = face === 'back' ? (run.backBayNumbering ?? run.bayNumbering) : run.bayNumbering;
  return (n?.start ?? 1) + (bay - 1) * (n?.step ?? 1);
}

/** Every storage position in the run: rows, then bays, then levels, then positions. */
export function rackCells(run: RackingRun): RackCell[] {
  const out: RackCell[] = [];
  const clear = levelClearHeights(run);
  const per = Math.max(1, Math.floor(run.positionsPerLevel));
  const width = (run.bayWidthMm - UPRIGHT_MM) / per;
  for (const row of rackRows(run)) {
    for (let b = 1; b <= run.bays; b++) {
      const x0 = (b - 1) * run.bayWidthMm + UPRIGHT_MM / 2;
      run.levels.forEach((lvl, li) => {
        for (let p = 1; p <= per; p++) {
          const cx = x0 + (p - 0.5) * width;
          const cy = (row.y0 + row.y1) / 2;
          out.push({
            face: row.face,
            bay: b,
            bayNumber: bayNumber(run, row.face, b),
            level: li + 1,
            position: p,
            center: toWorld(run.position, run.rotationDeg, [cx, cy]),
            z: lvl.heightMm,
            size: [width, run.depthMm, clear[li]],
          });
        }
      });
    }
  }
  return out;
}

/** A plan point just in front of a row's face, used to find the aisle it opens onto. */
export function faceProbe(run: RackingRun, face: Face, reachMm = 600): Point {
  const mid = runLength(run) / 2;
  return toWorld(run.position, run.rotationDeg, face === 'front' ? [mid, -reachMm] : [mid, runDepth(run) + reachMm]);
}

/**
 * Width of the pallet face along the beam, from the pallet and which way round it sits.
 * Long side to the aisle puts the pallet's length along the beam.
 */
export function palletFaceMm(run: RackingRun): number | null {
  if (!run.pallet) return null;
  const long = Math.max(run.pallet.lengthMm, run.pallet.widthMm), short = Math.min(run.pallet.lengthMm, run.pallet.widthMm);
  return (run.palletOrientation ?? 'short_side_to_aisle') === 'long_side_to_aisle' ? long : short;
}

/**
 * Bay width (upright centre to upright centre) that fits the run's pallets side by side: the
 * pallets, a gap between each and at each end, and an upright. The gap defaults to 100 mm, a
 * planning figure to check against EN 15620 or ANSI MH16.1 and the racking maker's tables.
 */
export function fitBayWidth(run: RackingRun, gapMm = 100): number | null {
  const face = palletFaceMm(run);
  if (face === null) return null;
  const n = Math.max(1, Math.floor(run.positionsPerLevel));
  return Math.round(n * face + (n + 1) * gapMm + UPRIGHT_MM);
}
