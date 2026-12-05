/*
 * Inference memory: the remembered edge and tracked points.
 * Adapted from Roughcut (https://github.com/Haziba/roughcut), src/app/inference.ts, for 2D plan points.
 * Copyright (c) 2026 Harry Boyes. MIT licence, see THIRD_PARTY_NOTICES.md.
 */
import type { Point } from '@/model/types';
import { dist, norm, sub } from '@/model/vec2';

/** Hover this long on an edge or point to remember it for parallel and perpendicular, or tracking. */
const DWELL_MS = 300;
const MAX_TRACKED = 3;

export interface Inference {
  refEdge: { a: Point; b: Point } | null;
  tracked: Point[];
  hover: { key: string; since: number; done: boolean; promote: () => void } | null;
}

export const newInference = (): Inference => ({ refEdge: null, tracked: [], hover: null });

export const refDir = (inf: Inference) => (inf.refEdge ? norm(sub(inf.refEdge.b, inf.refEdge.a)) : null);

/**
 * Note what the cursor is over. Something hovered for DWELL_MS is promoted: an edge becomes the
 * remembered edge, a point becomes tracked. The dwell is checked on the next pointer move.
 */
export function noteHover(inf: Inference, over: { point: Point } | { a: Point; b: Point } | null, now = performance.now()) {
  const key = !over ? '' : 'point' in over ? `p${over.point}` : `e${over.a}${over.b}`;
  const h = inf.hover;
  if (h && !h.done && now - h.since >= DWELL_MS) {
    h.promote();
    h.done = true;
  }
  if (h?.key === key) return;
  inf.hover = !over ? null : {
    key,
    since: now,
    done: false,
    promote: 'point' in over
      ? () => {
        if (inf.tracked.some((t) => dist(t, over.point) < 1e-6)) return;
        inf.tracked = [...inf.tracked, over.point].slice(-MAX_TRACKED);
      }
      : () => { inf.refEdge = { a: over.a, b: over.b }; },
  };
}
