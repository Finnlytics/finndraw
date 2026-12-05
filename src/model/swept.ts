/**
 * Swept paths: where a vehicle's body goes as it drives a path through the yard. The middle of
 * the steering axle follows the path, with its corners rounded to at least the vehicle's tightest
 * turn. The drive axle follows the steering axle at the wheelbase, and a semi-trailer's axle
 * bogie follows the kingpin at its own length, each as a tractrix (the curve a point dragged by a
 * rod follows). That's the bicycle model swept path software uses for low speeds; it leaves out
 * tyre scrub, steering speed and the width of the wheels. Driving forwards only.
 */
import type { Point, SweptPath, VehicleProfile } from './types';
import { add, cross, dist, dot, len, norm, perp, rectCorners, scale, sub } from './vec2';

/** A corner of the sketched path rounded tighter than the vehicle can turn, because the legs either side were too short. */
export interface TightTurn {
  /** Index of the sketched point. */
  index: number;
  at: Point;
  /** The radius that fitted. */
  radiusMm: number;
}

/**
 * Round the corners of a path with arcs of radius r, as far as the legs either side allow. Returns
 * points about `stepMm` apart and the corners that had to be tighter than r.
 */
export function roundPath(points: Point[], r: number, stepMm = 100): { points: Point[]; tight: TightTurn[] } {
  const pts = points.filter((p, i) => i === 0 || dist(p, points[i - 1]) > 1);
  const tight: TightTurn[] = [];
  if (pts.length < 2) return { points: pts, tight };
  // How far back from each corner its arc starts, limited to half of each leg (all of an end leg).
  const cut = pts.map(() => 0);
  const rad = pts.map(() => r);
  for (let i = 1; i + 1 < pts.length; i++) {
    const a = norm(sub(pts[i], pts[i - 1])), b = norm(sub(pts[i + 1], pts[i]));
    const turn = Math.acos(Math.max(-1, Math.min(1, dot(a, b))));
    if (turn < 1e-4) continue;
    const want = r * Math.tan(turn / 2);
    const room = Math.min(dist(pts[i - 1], pts[i]) * (i - 1 === 0 ? 1 : 0.5), dist(pts[i], pts[i + 1]) * (i + 1 === pts.length - 1 ? 1 : 0.5));
    cut[i] = Math.min(want, room);
    rad[i] = cut[i] / Math.tan(turn / 2);
    if (want > room + 1) tight.push({ index: i, at: pts[i], radiusMm: Math.round(rad[i]) });
  }
  const out: Point[] = [pts[0]];
  const line = (from: Point, to: Point) => {
    const l = dist(from, to);
    const n = Math.max(1, Math.ceil(l / stepMm));
    for (let k = 1; k <= n; k++) out.push(add(from, scale(sub(to, from), k / n)));
  };
  let at = pts[0];
  for (let i = 1; i < pts.length; i++) {
    const dIn = norm(sub(pts[i], pts[i - 1]));
    const end = i + 1 < pts.length ? sub(pts[i], scale(dIn, cut[i])) : pts[i];
    line(at, end);
    at = end;
    if (i + 1 < pts.length && cut[i] > 0) {
      const dOut = norm(sub(pts[i + 1], pts[i]));
      const left = cross(dIn, dOut) > 0;
      const c = add(end, scale(perp(dIn), left ? rad[i] : -rad[i]));
      const a0 = Math.atan2(end[1] - c[1], end[0] - c[0]);
      const turn = Math.acos(Math.max(-1, Math.min(1, dot(dIn, dOut)))) * (left ? 1 : -1);
      const n = Math.max(2, Math.ceil((Math.abs(turn) * rad[i]) / stepMm));
      for (let k = 1; k <= n; k++) {
        const ang = a0 + (turn * k) / n;
        out.push([c[0] + rad[i] * Math.cos(ang), c[1] + rad[i] * Math.sin(ang)]);
      }
      at = out[out.length - 1];
    }
  }
  return { points: out, tight };
}

/** Where the vehicle is at one point along its path. */
export interface VehiclePose {
  /** Distance along the rounded path, in millimetres. */
  s: number;
  /** Middle of the steering axle, the drive axle, the kingpin and the trailer's bogie. */
  front: Point;
  drive: Point;
  kingpin?: Point;
  bogie?: Point;
  /** Plan outlines, anticlockwise: the tractor (or rigid vehicle) and the trailer. */
  tractor: Point[];
  trailer?: Point[];
  /** Angle between the tractor and the trailer, degrees. */
  articulationDeg: number;
}

export interface SweptResult {
  /** The path the steering axle follows, corners rounded. */
  path: Point[];
  tight: TightTurn[];
  /** The vehicle about every 250 mm along the path. */
  poses: VehiclePose[];
  /** The largest angle between tractor and trailer. */
  maxArticulationDeg: number;
  /** Tracks of the vehicle's outside corners and the trailer's wheels, for drawing the envelope. */
  tracks: Point[][];
}

/** A box along a heading from its front middle, `length` back and `width` across, anticlockwise. */
function body(frontMid: Point, heading: Point, length: number, width: number, margin = 0): Point[] {
  const angle = (Math.atan2(heading[1], heading[0]) * 180) / Math.PI;
  return rectCorners(frontMid, angle, -length - margin, -width / 2 - margin, margin, width / 2 + margin);
}

export const POSE_STEP_MM = 250;

/** Drive a vehicle along a path and record where its body goes. */
export function sweep(points: Point[], v: VehicleProfile, o: { turnRadiusMm?: number; marginMm?: number } = {}): SweptResult {
  const radius = Math.max(o.turnRadiusMm ?? 0, v.minTurningRadiusMm);
  const { points: path, tight } = roundPath(points, radius, 50);
  const margin = o.marginMm ?? 0;
  const artic = v.vehicleType === 'articulated' && v.kingpinToAxleMm !== undefined && v.trailerLengthMm !== undefined;
  const wb = v.wheelbaseMm, lead = v.fifthWheelLeadMm ?? 0, l2 = v.kingpinToAxleMm ?? 0;
  const tractorLength = v.frontOverhangMm + wb + v.rearOverhangMm;
  const tw = v.trailerWidthMm ?? v.widthMm, kf = v.kingpinToFrontMm ?? 0;
  const poses: VehiclePose[] = [];
  const tracks: Point[][] = [[], [], [], [], [], []];
  if (path.length < 2) return { path, tight, poses, maxArticulationDeg: 0, tracks: [] };

  // Start straight, lined up with the first leg.
  const d0 = norm(sub(path[1], path[0]));
  let drive = sub(path[0], scale(d0, wb));
  let bogie = artic ? sub(add(drive, scale(d0, lead)), scale(d0, l2)) : undefined;
  let s = 0, next = 0, maxArt = 0;
  for (let i = 0; i < path.length; i++) {
    const front = path[i];
    if (i > 0) s += dist(path[i - 1], front);
    drive = sub(front, scale(norm(sub(front, drive)), wb));
    const h = norm(sub(front, drive));
    let kingpin: Point | undefined, h2: Point | undefined;
    if (artic && bogie) {
      kingpin = add(drive, scale(h, lead));
      bogie = sub(kingpin, scale(norm(sub(kingpin, bogie)), l2));
      h2 = norm(sub(kingpin, bogie));
    }
    const art = h2 ? (Math.acos(Math.max(-1, Math.min(1, dot(h, h2)))) * 180) / Math.PI : 0;
    maxArt = Math.max(maxArt, art);
    if (s >= next || i === path.length - 1) {
      next = s + POSE_STEP_MM;
      const tractor = body(add(front, scale(h, v.frontOverhangMm)), h, tractorLength, v.widthMm, margin);
      const trailer = kingpin && h2 ? body(add(kingpin, scale(h2, kf)), h2, v.trailerLengthMm!, tw, margin) : undefined;
      poses.push({ s, front, drive, kingpin, bogie: artic ? bogie : undefined, tractor, trailer, articulationDeg: art });
      // Front corners of the tractor, back corners of the last body, and the trailer's (or rear axle's) wheels.
      // Corners run anticlockwise from the back right: front right is 1, front left 2.
      tracks[0].push(tractor[1]);
      tracks[1].push(tractor[2]);
      const last = trailer ?? tractor;
      tracks[2].push(last[0]);
      tracks[3].push(last[3]);
      const axle = bogie && h2 ? bogie : drive, ah = h2 ?? h;
      const half = (trailer ? tw : v.widthMm) / 2;
      tracks[4].push(add(axle, scale(perp(ah), half)));
      tracks[5].push(sub(axle, scale(perp(ah), half)));
    }
  }
  return { path, tight, poses, maxArticulationDeg: maxArt, tracks };
}

const cache = new Map<string, SweptResult>();

/** The swept path of a swept_path element, worked out once for each version of it. */
export function sweptPath(el: SweptPath): SweptResult {
  const key = JSON.stringify([el.points, el.vehicle, el.turnRadiusMm, el.clearanceMm]);
  let hit = cache.get(key);
  if (!hit) {
    hit = sweep(el.points, el.vehicle, { turnRadiusMm: el.turnRadiusMm, marginMm: el.clearanceMm });
    if (cache.size > 200) cache.clear();
    cache.set(key, hit);
  }
  return hit;
}

/**
 * The vehicle at its tightest steady turn, as a check on a profile: the radius of the path of the
 * outside front corner, and of the inside of the rear axle (the trailer's, for an articulated
 * vehicle). Null when the trailer can't settle into a circle that tight.
 */
export function steadyTurn(v: VehicleProfile, frontAxleRadiusMm = v.minTurningRadiusMm): { outerMm: number; innerMm: number } | null {
  const rDrive = Math.sqrt(frontAxleRadiusMm ** 2 - v.wheelbaseMm ** 2);
  if (!Number.isFinite(rDrive)) return null;
  const outerMm = Math.hypot(rDrive + v.widthMm / 2, v.wheelbaseMm + v.frontOverhangMm);
  if (v.vehicleType !== 'articulated' || v.kingpinToAxleMm === undefined) return { outerMm, innerMm: rDrive - v.widthMm / 2 };
  const rKing = Math.hypot(rDrive, v.fifthWheelLeadMm ?? 0);
  const rBogie = Math.sqrt(rKing ** 2 - v.kingpinToAxleMm ** 2);
  if (!Number.isFinite(rBogie)) return null;
  return { outerMm, innerMm: rBogie - (v.trailerWidthMm ?? v.widthMm) / 2 };
}

/** Length of a path. */
export const pathLength = (pts: Point[]) => pts.slice(1).reduce((t, p, i) => t + len(sub(p, pts[i])), 0);
