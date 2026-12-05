/*
 * The orbit camera for the 3D view: a target point, a distance, and yaw and pitch angles, with z up.
 * Adapted from Roughcut's Viewport camera (https://github.com/Haziba/roughcut, src/app/viewport.ts).
 * Copyright (c) 2026 Harry Boyes. MIT licence, see THIRD_PARTY_NOTICES.md.
 */
export type V3 = [number, number, number];

const add = (a: V3, b: V3): V3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const scale = (a: V3, s: number): V3 => [a[0] * s, a[1] * s, a[2] * s];

export class OrbitCamera {
  target: V3 = [20000, 15000, 0];
  distance = 80000;
  yaw = -2.0;
  pitch = 0.75;
  fov = 35;

  eye(): V3 {
    const c = Math.cos(this.pitch);
    return add(this.target, scale([c * Math.cos(this.yaw), c * Math.sin(this.yaw), Math.sin(this.pitch)], this.distance));
  }

  orbit(dx: number, dy: number) {
    this.yaw -= dx * 0.006;
    this.pitch = Math.max(0.03, Math.min(1.55, this.pitch + dy * 0.006));
  }

  /** Move the target by screen pixels, given the camera's right and up vectors and the view height. */
  pan(dx: number, dy: number, right: V3, up: V3, height: number) {
    const k = (2 * this.distance * Math.tan((this.fov * Math.PI) / 360)) / height;
    this.target = add(this.target, add(scale(right, -dx * k), scale(up, dy * k)));
  }

  /** Zoom by factor f (below 1 is in), keeping `anchor` where it is on screen. */
  zoom(f: number, anchor: V3 | null) {
    const nd = Math.max(500, Math.min(3e6, this.distance * f));
    const real = nd / this.distance;
    if (anchor) this.target = add(anchor, scale(sub(this.target, anchor), real));
    this.distance = nd;
  }

  /** Frame a box given by its centre and radius. */
  /**
   * Look at a sphere of the radius round the centre, near enough to fill the view. The narrower of the vertical and
   * horizontal fields of view decides, so a tall, narrow view (3D beside the plan) still shows all of it.
   */
  frame(center: V3, radius: number, aspect = 1) {
    this.target = center;
    const half = (this.fov * Math.PI) / 360;
    const narrowest = Math.min(half, Math.atan(Math.tan(half) * Math.max(aspect, 0.05)));
    this.distance = Math.max(5000, (radius / Math.sin(narrowest)) * 1.1);
  }
}
