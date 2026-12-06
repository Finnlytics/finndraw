/**
 * A racking run's elevation: the run seen square on from its front or back, as a racking supplier draws it, with its
 * uprights, beams, decks or rails, and loads, and the dimensions that go with it (the bays along the bottom, the
 * level heights up the side and the height overall). Coordinates are millimetres across the face (x, from the left
 * as you look at it) and up from the floor (z). No UI code: a printed sheet draws it.
 */
import { BEAM_MM, MOBILE_BASE_MM, UPRIGHT_MM, deckThickness, hasDecks, hasLanes, levelClearHeights, runLength } from './racking';
import type { Dimension, RackingRun } from './types';

export type ElevationPartKind = 'base' | 'upright' | 'beam' | 'deck' | 'rail' | 'arm' | 'pallet' | 'load';

/** One rectangle of the elevation: from (x, z) at its bottom left, w across and h up. */
export interface ElevationPart {
  kind: ElevationPartKind;
  x: number;
  z: number;
  w: number;
  h: number;
}

export interface RunElevation {
  face: 'front' | 'back';
  /** Across the face and up to the top of the uprights (or of the highest load). */
  widthMm: number;
  heightMm: number;
  /** Back to front: bases and uprights, then levels, then loads. */
  parts: ElevationPart[];
  /** The bays along the bottom, the level heights up the left and the height overall up the right, as dimensions with x and z for plan x and y. */
  dimensions: Dimension[];
}

/** How far the elevation's dimensions stand off it, in millimetres. */
export const ELEVATION_DIM_OFFSET_MM = 700;

/**
 * The run's elevation from its front (its aisle side) or its back. From the back, left and right swap. A
 * back-to-back run looks the same from either side, so either face shows a whole row.
 */
export function runElevation(run: RackingRun, face: 'front' | 'back' = 'front', o: { loads?: boolean } = {}): RunElevation {
  const L = runLength(run);
  const flip = face === 'back';
  const parts: ElevationPart[] = [];
  const put = (kind: ElevationPartKind, x: number, z: number, w: number, h: number) => {
    if (w < 1 || h < 1) return;
    parts.push({ kind, x: flip ? L - x - w : x, z, w, h });
  };
  const mobile = run.rackingType === 'mobile';
  const foot = mobile ? Math.min(MOBILE_BASE_MM, Math.max(0, run.levels[0]?.heightMm ?? MOBILE_BASE_MM)) : 0;
  const top = run.uprightHeightMm;
  const per = Math.max(1, Math.floor(run.positionsPerLevel));
  const w = run.bayWidthMm - UPRIGHT_MM;
  const decks = hasDecks(run), lanes = hasLanes(run), cantilever = run.rackingType === 'cantilever';
  const deck = deckThickness(run);

  if (mobile && foot > 0) put('base', 0, 0, L, foot);
  // Uprights at each frame line, as in 3D: the end ones inside the run's length.
  const frameX = (k: number) => Math.min(Math.max(k * run.bayWidthMm - UPRIGHT_MM / 2, 0), L - UPRIGHT_MM);
  for (let k = 0; k <= run.bays; k++) put('upright', frameX(k), foot, UPRIGHT_MM, top - foot);

  for (const lvl of run.levels) {
    if (lvl.heightMm <= foot) continue;
    for (let b = 0; b < run.bays; b++) {
      const x0 = b * run.bayWidthMm + UPRIGHT_MM / 2;
      if (cantilever) {
        // Arms come towards you from each column: seen end on.
        put('arm', b * run.bayWidthMm + (b === 0 ? 0 : -UPRIGHT_MM / 2), lvl.heightMm - BEAM_MM, UPRIGHT_MM, BEAM_MM);
        if (b === run.bays - 1) put('arm', L - UPRIGHT_MM, lvl.heightMm - BEAM_MM, UPRIGHT_MM, BEAM_MM);
      } else if (decks) {
        put('deck', x0, lvl.heightMm - deck, w, deck);
      } else if (lanes) {
        // A rail each side of every lane, seen end on.
        for (let p = 0; p < per; p++) {
          for (const edge of [p, p + 1]) put('rail', x0 + (edge * w) / per + (edge === p ? 20 : -100), lvl.heightMm - BEAM_MM, 80, BEAM_MM);
        }
      } else {
        put('beam', x0, lvl.heightMm - BEAM_MM, w, BEAM_MM);
      }
    }
  }
  // Lane racking is tied across the top of each bay.
  if (lanes) for (let b = 0; b < run.bays; b++) put('beam', b * run.bayWidthMm + UPRIGHT_MM / 2, top - BEAM_MM, w, BEAM_MM);

  let high = top;
  if (o.loads !== false) {
    const clear = levelClearHeights(run);
    const loadH = run.loadHeightMm ?? (decks ? 300 : 1400);
    run.levels.forEach((lvl, li) => {
      const h = Math.min(loadH, clear[li] - 80);
      if (h < 100) return;
      for (let b = 0; b < run.bays; b++) {
        for (let p = 0; p < per; p++) {
          const cx = b * run.bayWidthMm + UPRIGHT_MM / 2 + ((p + 0.5) * w) / per;
          const cw = w / per;
          if (decks || cantilever) {
            const lw = cw * 0.8, lh = run.loadHeightMm === undefined ? Math.min(h, 350) : h;
            put('load', cx - lw / 2, lvl.heightMm, lw, lh);
            high = Math.max(high, lvl.heightMm + lh);
          } else {
            const pw = Math.min(cw - 80, 1250);
            put('pallet', cx - pw / 2, lvl.heightMm, pw, 144);
            put('load', cx - pw / 2 + 20, lvl.heightMm + 144, pw - 40, h - 144);
            high = Math.max(high, lvl.heightMm + h);
          }
        }
      }
    });
  }

  // Dimensions: x across the face, z up, standing in for plan x and y.
  const dims: Dimension[] = [];
  const dim = (id: string, name: string, d: Pick<Dimension, 'dimensionType' | 'points' | 'offsetMm'>): Dimension => ({ id, type: 'dimension', name, ...d });
  if (run.bays > 1) {
    dims.push(dim('elev_bays', 'Bays', { dimensionType: 'aligned', points: Array.from({ length: run.bays + 1 }, (_, k) => [k * run.bayWidthMm, 0]), offsetMm: -ELEVATION_DIM_OFFSET_MM }));
  }
  dims.push(dim('elev_length', 'Length', { dimensionType: 'aligned', points: [[0, 0], [L, 0]], offsetMm: -ELEVATION_DIM_OFFSET_MM * (run.bays > 1 ? 2 : 1) }));
  // Level heights from the floor, up the left: the top of each beam or deck.
  const heights = [...new Set(run.levels.map((l) => l.heightMm).filter((h) => h > 0))].sort((a, b) => a - b);
  if (heights.length) dims.push(dim('elev_levels', 'Level heights', { dimensionType: 'running', points: [[0, 0], ...heights.map((h) => [0, h] as [number, number])], offsetMm: ELEVATION_DIM_OFFSET_MM }));
  // The height overall up the right: the uprights.
  dims.push(dim('elev_height', 'Height', { dimensionType: 'aligned', points: [[L, 0], [L, top]], offsetMm: -ELEVATION_DIM_OFFSET_MM }));

  return { face, widthMm: L, heightMm: high, parts, dimensions: dims };
}

/** What an elevation is called on a sheet: the run's name and the face. */
export const elevationTitle = (run: RackingRun, face: 'front' | 'back' = 'front') => `${run.name ?? 'Racking run'}, ${face} elevation`;
