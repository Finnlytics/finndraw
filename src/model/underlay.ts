/**
 * Pictures under the plan (underlay elements): where they sit, and setting their scale and angle
 * from points picked on them. Plain geometry; reading the picture file is the editor's job.
 */
import type { Point, Underlay } from './types';
import { add, deg, dist, rectCorners, rotate, scale, sub } from './vec2';

/** Width and height of the picture on the plan, in millimetres. */
export const underlaySize = (u: Underlay): [number, number] => [u.image.widthPx * u.mmPerPx, u.image.heightPx * u.mmPerPx];

/** The picture's corners on the plan, anticlockwise from the bottom left. */
export function underlayCorners(u: Underlay): Point[] {
  const [w, h] = underlaySize(u);
  return rectCorners(u.position, u.rotationDeg, 0, 0, w, h);
}

export const underlayCentre = (u: Underlay): Point => {
  const [w, h] = underlaySize(u);
  return add(u.position, rotate([w / 2, h / 2], u.rotationDeg));
};

/**
 * Scale a picture so that two points on it, `a` and `b` as they are on the plan now, end up
 * `realMm` apart. Point `a` stays where it is. Returns the fields to change.
 */
export function scaleUnderlay(u: Underlay, a: Point, b: Point, realMm: number): Pick<Underlay, 'mmPerPx' | 'position'> | null {
  const now = dist(a, b);
  if (now < 1e-6 || !(realMm > 0)) return null;
  const k = realMm / now;
  return { mmPerPx: u.mmPerPx * k, position: add(a, scale(sub(u.position, a), k)) };
}

/** Turn a picture by `degrees` about plan point `about`. Returns the fields to change. */
export function turnUnderlay(u: Underlay, degrees: number, about: Point = underlayCentre(u)): Pick<Underlay, 'rotationDeg' | 'position'> {
  const r = ((((u.rotationDeg + degrees) % 360) + 540) % 360) - 180;
  return { rotationDeg: Math.round(r * 1000) / 1000, position: add(about, rotate(sub(u.position, about), degrees)) };
}

/**
 * The turn that makes the line from `a` to `b` (a wall in the picture, say) run along the nearest
 * plan axis, keeping `a` where it is.
 */
export function straightenUnderlay(u: Underlay, a: Point, b: Point): Pick<Underlay, 'rotationDeg' | 'position'> | null {
  if (dist(a, b) < 1e-6) return null;
  const angle = deg(Math.atan2(b[1] - a[1], b[0] - a[0]));
  const target = Math.round(angle / 90) * 90;
  return turnUnderlay(u, target - angle, a);
}

/** A first guess at the scale for a new picture: as wide as `widthMm` on the plan. */
export const fitScale = (widthPx: number, widthMm: number) => Math.max(0.01, widthMm / Math.max(1, widthPx));
