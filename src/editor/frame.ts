/**
 * Keeping the plan on the same part of the site when its size changes: switching between Plan, Split and 3D, or
 * resizing the window. The plan remembers the part of the site it was last framed on (by Zoom to fit, or by the person
 * panning and zooming) and fits that part into its new size, so going to Split and back returns to the same view.
 */
import type { Point } from '@/model/types';

/** The part of the site the plan shows: its centre and its width and height in millimetres. */
export interface PlanFrame {
  center: Point;
  w: number;
  h: number;
}

/** The plan's camera: the point at the centre, screen pixels per millimetre, and its size in pixels. */
export interface PlanCamera {
  center: Point;
  zoom: number;
  width: number;
  height: number;
}

/** What the plan shows now. */
export const visibleFrame = (c: PlanCamera): PlanFrame => ({ center: c.center, w: c.width / c.zoom, h: c.height / c.zoom });

/** The camera for a plan of a new size showing the whole of a frame, centred on it. */
export function fitFrame(frame: PlanFrame, width: number, height: number): PlanCamera {
  const w = Math.max(width, 1), h = Math.max(height, 1);
  return { center: frame.center, zoom: Math.min(w / Math.max(frame.w, 1), h / Math.max(frame.h, 1)), width: w, height: h };
}
