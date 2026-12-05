/**
 * Swept paths: where a vehicle's body goes as it drives a path through the yard. The middle of
 * the steering axle follows the path, with its corners rounded to at least the vehicle's tightest
 * turn. The drive axle follows the steering axle at the wheelbase, and a semi-trailer's axle
 * bogie follows the kingpin at its own length, each as a tractrix (the curve a point dragged by a
 * rod follows). That's the bicycle model swept path software uses for low speeds; it leaves out
 * tyre scrub, steering speed and the width of the wheels.
 *
 * A path can go on with a reversing leg: the back of the vehicle (the trailer's, for an articulated
 * one) follows a second sketched path, as a driver backs onto a dock. More legs can follow, forwards
 * (the steering axle on the path again) or reversing, each from where the last one stopped: a
 * shunt forward to straighten up, then back again. Reversing, the last axle
 * trails the back of the vehicle as a tractrix and the trailer's heading follows from it exactly.
 * The tractor's line is an approximation: it is taken to point along the kingpin's path, which is
 * exact when the fifth wheel sits over the drive axle and close when it's a little ahead, and the
 * start of the leg takes the tractor's heading from the path rather than from where it stopped
 * (the swing that needs is reported). The tractor's steering isn't checked reversing: holding
 * the back of the vehicle exactly to a drawn line makes the tractor swing harder than a driver
 * would, who lets the back drift a little as the trailer straightens. Corners of the reversing
 * leg are rounded to a turn the vehicle can hold, and tighter ones are flagged. Swept path
 * software works the steering out over time; use it to confirm a reversing manoeuvre.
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
  /** On the reversing leg. */
  reverse?: boolean;
  /** Middle of the back of the vehicle (the trailer's back, for an articulated one). */
  rear: Point;
  /** Heading of the last unit (the trailer, or the vehicle), pointing forwards. */
  rearHeading: Point;
}

/** What the reversing leg came to. */
export interface ReverseResult {
  /** The path the back of the vehicle follows, corners rounded. */
  path: Point[];
  tight: TightTurn[];
  /** How far along the whole path reversing starts. */
  fromMm: number;
  /** The radius the reversing corners were rounded to. */
  turnRadiusMm: number;
  /** How far the tractor would have to swing at the start, degrees, from its heading when it stopped. */
  startSwingDeg: number;
  /** Which way the back of the vehicle swings as it reverses, seen from the cab. */
  turn: 'left' | 'right' | 'straight';
  /** Always true: the tractor's line reversing is worked out approximately (see the notes at the top). */
  approximate: true;
  /** Which leg of the manoeuvre it is, counting the first forward leg as 0. */
  leg: number;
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
  /** The last reversing leg, when the path has one: the one that arrives at a dock door or a bay. */
  reverse?: ReverseResult;
  /** Every reversing leg, in order. */
  reverses: ReverseResult[];
  /** Every forward leg after the first, in order. */
  forwards: ForwardResult[];
  /** Every leg after the first forward one, in order. */
  legs: (ReverseResult | ForwardResult)[];
}

/** How far the back of the vehicle is behind its last axle, and whether it has a trailer. */
function rearUnit(v: VehicleProfile) {
  const artic = v.vehicleType === 'articulated' && v.kingpinToAxleMm !== undefined && v.trailerLengthMm !== undefined;
  return { artic, overhang: artic ? v.trailerLengthMm! - (v.kingpinToFrontMm ?? 0) - v.kingpinToAxleMm! : v.rearOverhangMm };
}

/**
 * A trailer held at more than this to its tractor is close to jackknifing, so reversing legs are
 * rounded no tighter than a steady turn at this angle. FinnDraw's own planning value, not a source's.
 */
export const REVERSE_MAX_ARTICULATION_DEG = 60;


/**
 * The radius the back of a vehicle follows at its tightest steady turn, for rounding a reversing
 * leg: the last axle's path with the steering axle on its tightest turn (or the trailer at
 * REVERSE_MAX_ARTICULATION_DEG to the tractor, if that's wider), out to the back.
 */
export function reverseTurnRadius(v: VehicleProfile, frontAxleRadiusMm = v.minTurningRadiusMm): number {
  const rDrive = Math.sqrt(Math.max(frontAxleRadiusMm ** 2 - v.wheelbaseMm ** 2, 0));
  const { artic, overhang } = rearUnit(v);
  if (!artic) return Math.round(Math.hypot(rDrive, overhang));
  const rKing = Math.max(Math.hypot(rDrive, v.fifthWheelLeadMm ?? 0), v.kingpinToAxleMm! / Math.sin((REVERSE_MAX_ARTICULATION_DEG * Math.PI) / 180));
  const rBogie = Math.sqrt(Math.max(rKing ** 2 - v.kingpinToAxleMm! ** 2, 0));
  return Math.round(Math.hypot(rBogie, overhang));
}

/** Signed angle from a to b, degrees, anticlockwise positive. */
const signedDeg = (a: Point, b: Point) => (Math.atan2(cross(a, b), dot(a, b)) * 180) / Math.PI;


/** A box along a heading from its front middle, `length` back and `width` across, anticlockwise. */
function body(frontMid: Point, heading: Point, length: number, width: number, margin = 0): Point[] {
  const angle = (Math.atan2(heading[1], heading[0]) * 180) / Math.PI;
  return rectCorners(frontMid, angle, -length - margin, -width / 2 - margin, margin, width / 2 + margin);
}

export const POSE_STEP_MM = 250;

/** A leg of a manoeuvre after the first: forwards (the steering axle's path) or reversing (the back's). */
export interface Leg {
  direction: 'forward' | 'reverse';
  points: Point[];
}

/** A forward leg after the first, as driven. */
export interface ForwardResult {
  /** The path the steering axle follows, corners rounded. */
  path: Point[];
  tight: TightTurn[];
  fromMm: number;
  /**
   * Angle between the tractor (or rigid vehicle) and the way the steering axle sets off, degrees. Over the steering
   * lock (steeringLockDeg) means it can't set off that way from a stop.
   */
  startSwingDeg: number;
}

/** The legs of a swept path in order: forwards along points, then reversePoints, then the later legs. */
export function sweptLegs(el: Pick<SweptPath, 'points' | 'reversePoints' | 'legs'>): Leg[] {
  const out: Leg[] = [{ direction: 'forward', points: el.points }];
  if (el.reversePoints?.length) out.push({ direction: 'reverse', points: el.reversePoints });
  for (const leg of el.legs ?? []) if (leg.points?.length) out.push(leg);
  return out;
}

/** Whether a swept path reverses anywhere. */
export const reverses = (el: Pick<SweptPath, 'points' | 'reversePoints' | 'legs'>) => sweptLegs(el).some((l) => l.direction === 'reverse');

/** The last point drawn: where the vehicle ends up (its front after a forward leg, its back after reversing). */
export function sweptEnd(el: Pick<SweptPath, 'points' | 'reversePoints' | 'legs'>): Point {
  const legs = sweptLegs(el);
  const last = legs[legs.length - 1].points;
  return last[last.length - 1];
}

/** The steering's lock, degrees: the angle at the steering axle on the vehicle's tightest turn. */
export const steeringLockDeg = (v: VehicleProfile) =>
  (Math.asin(Math.min(1, v.wheelbaseMm / Math.max(v.minTurningRadiusMm, 1))) * 180) / Math.PI;

/**
 * Drive a vehicle along a path and record where its body goes. `reversePoints`, when given, is a
 * reversing leg after the forward path: points the back of the vehicle backs along from where it
 * stopped. `legs` carry on after that, forwards or reversing again, each from where the last stopped.
 */
export function sweep(points: Point[], v: VehicleProfile, o: { turnRadiusMm?: number; marginMm?: number; reversePoints?: Point[]; legs?: Leg[] } = {}): SweptResult {
  const radius = Math.max(o.turnRadiusMm ?? 0, v.minTurningRadiusMm);
  const { points: path, tight } = roundPath(points, radius, 50);
  const margin = o.marginMm ?? 0;
  const { artic, overhang: ro } = rearUnit(v);
  const wb = v.wheelbaseMm, lead = v.fifthWheelLeadMm ?? 0, l2 = v.kingpinToAxleMm ?? 0;
  const tractorLength = v.frontOverhangMm + wb + v.rearOverhangMm;
  const tw = v.trailerWidthMm ?? v.widthMm, kf = v.kingpinToFrontMm ?? 0;
  const poses: VehiclePose[] = [];
  const tracks: Point[][] = [[], [], [], [], [], []];
  if (path.length < 2) return { path, tight, poses, maxArticulationDeg: 0, tracks: [], legs: [], reverses: [], forwards: [] };
  let maxArt = 0;

  /** Record the vehicle at one place: its outlines and the tracks of its corners and wheels. */
  const record = (at: number, front: Point, drive: Point, h: Point, kingpin: Point | undefined, bg: Point | undefined, h2: Point | undefined, rev: boolean) => {
    const art = h2 ? Math.abs(signedDeg(h, h2)) : 0;
    maxArt = Math.max(maxArt, art);
    const tractor = body(add(front, scale(h, v.frontOverhangMm)), h, tractorLength, v.widthMm, margin);
    const trailer = kingpin && h2 ? body(add(kingpin, scale(h2, kf)), h2, v.trailerLengthMm!, tw, margin) : undefined;
    const rear = kingpin && h2 ? sub(add(kingpin, scale(h2, kf)), scale(h2, v.trailerLengthMm!)) : sub(drive, scale(h, v.rearOverhangMm));
    poses.push({ s: at, front, drive, kingpin, bogie: bg, tractor, trailer, articulationDeg: art, reverse: rev || undefined, rear, rearHeading: h2 ?? h });
    // Front corners of the tractor, back corners of the last body, and the trailer's (or rear axle's) wheels.
    // Corners run anticlockwise from the back right: front right is 1, front left 2.
    tracks[0].push(tractor[1]);
    tracks[1].push(tractor[2]);
    const last = trailer ?? tractor;
    tracks[2].push(last[0]);
    tracks[3].push(last[3]);
    const axle = bg && h2 ? bg : drive, ah = h2 ?? h;
    const half = (trailer ? tw : v.widthMm) / 2;
    tracks[4].push(add(axle, scale(perp(ah), half)));
    tracks[5].push(sub(axle, scale(perp(ah), half)));
  };

  // Start straight, lined up with the first leg. The state carries from leg to leg: the drive axle, the tractor's
  // heading, and for an articulated vehicle the kingpin and the trailer's bogie.
  const d0 = norm(sub(path[1], path[0]));
  let drive = sub(path[0], scale(d0, wb));
  let bogie = artic ? sub(add(drive, scale(d0, lead)), scale(d0, l2)) : undefined;
  let h: Point = d0;
  let kingpin: Point | undefined;
  let s = 0, next = 0;

  /** Drive forwards with the steering axle along a rounded path that starts where it is. */
  const forward = (fp: Point[]) => {
    for (let i = 0; i < fp.length; i++) {
      const front = fp[i];
      if (i > 0) s += dist(fp[i - 1], front);
      drive = sub(front, scale(norm(sub(front, drive)), wb));
      h = norm(sub(front, drive));
      let h2: Point | undefined;
      if (artic && bogie) {
        kingpin = add(drive, scale(h, lead));
        bogie = sub(kingpin, scale(norm(sub(kingpin, bogie)), l2));
        h2 = norm(sub(kingpin, bogie));
      }
      if (s >= next || i === fp.length - 1) {
        next = s + POSE_STEP_MM;
        record(s, front, drive, h, kingpin, bogie, h2, false);
      }
    }
  };

  /** Reverse with the back of the vehicle along a rounded path that starts where it is. */
  const reverse = (leg: Point[]) => {
    let axle: Point = artic && bogie ? bogie : drive;
    let prevKing = kingpin;
    let startSwing: number | null = null;
    let worst = 0;
    const startHeading = poses[poses.length - 1].rearHeading;
    for (let i = 1; i < leg.length; i++) {
      const rear = leg[i];
      s += dist(leg[i - 1], rear);
      // The last axle trails the back of the vehicle as it backs.
      axle = add(rear, scale(norm(sub(axle, rear)), ro));
      const hr = norm(sub(axle, rear));
      let h2: Point | undefined;
      if (artic) {
        h2 = hr;
        kingpin = add(axle, scale(h2, l2));
        // The tractor points away from where the kingpin is going.
        const moved = prevKing ? sub(prevKing, kingpin) : null;
        if (moved && len(moved) > 1) {
          const want = norm(moved);
          if (startSwing === null) startSwing = Math.abs(signedDeg(h, want));
          h = want;
        }
        prevKing = kingpin;
        drive = sub(kingpin, scale(h, lead));
        bogie = axle;
        const sd = signedDeg(h, h2);
        if (Math.abs(sd) > Math.abs(worst)) worst = sd;
      } else {
        if (startSwing === null) startSwing = Math.abs(signedDeg(h, hr));
        h = hr;
        drive = axle;
      }
      const front = add(drive, scale(h, wb));
      if (s >= next || i === leg.length - 1) {
        next = s + POSE_STEP_MM;
        record(s, front, drive, h, kingpin, artic ? axle : undefined, h2, true);
      }
    }
    // A rigid vehicle: which way it turned as it backed.
    if (!artic) worst = signedDeg(startHeading, poses[poses.length - 1].rearHeading);
    return { startSwing: startSwing ?? 0, worst };
  };

  forward(path);
  const legs: Leg[] = [...(o.reversePoints?.length ? [{ direction: 'reverse' as const, points: o.reversePoints }] : []), ...(o.legs ?? [])];
  const reversesOut: ReverseResult[] = [];
  const forwardsOut: ForwardResult[] = [];
  const results: (ReverseResult | ForwardResult)[] = [];
  const rRev = Math.max(reverseTurnRadius(v, radius), 1);
  legs.forEach((leg, k) => {
    if (!leg.points?.length) return;
    const fromMm = s;
    const now = poses[poses.length - 1];
    if (leg.direction === 'reverse') {
      const rounded = roundPath([now.rear, ...leg.points], rRev, 50);
      const { startSwing, worst } = reverse(rounded.points);
      const r: ReverseResult = {
        path: rounded.points, tight: rounded.tight, fromMm, turnRadiusMm: Math.round(rRev), startSwingDeg: Math.round(startSwing),
        // The back swings left when the last unit turns clockwise from the tractor (or from where it started).
        turn: Math.abs(worst) < 5 ? 'straight' : worst < 0 ? 'left' : 'right', approximate: true, leg: k + 1,
      };
      reversesOut.push(r);
      results.push(r);
    } else {
      const rounded = roundPath([now.front, ...leg.points], radius, 50);
      const first = rounded.points.find((q) => dist(q, now.front) > 1);
      const startSwingDeg = first ? Math.round(Math.abs(signedDeg(h, norm(sub(first, now.front))))) : 0;
      forward(rounded.points);
      const f: ForwardResult = { path: rounded.points, tight: rounded.tight, fromMm, startSwingDeg };
      forwardsOut.push(f);
      results.push(f);
    }
  });
  return {
    path, tight, poses, maxArticulationDeg: maxArt, tracks, reverse: reversesOut[reversesOut.length - 1], reverses: reversesOut,
    forwards: forwardsOut, legs: results,
  };
}

const cache = new Map<string, SweptResult>();

/** The swept path of a swept_path element, worked out once for each version of it. */
export function sweptPath(el: SweptPath): SweptResult {
  const key = JSON.stringify([el.points, el.vehicle, el.turnRadiusMm, el.clearanceMm, el.reversePoints, el.legs]);
  let hit = cache.get(key);
  if (!hit) {
    hit = sweep(el.points, el.vehicle, { turnRadiusMm: el.turnRadiusMm, marginMm: el.clearanceMm, reversePoints: el.reversePoints, legs: el.legs });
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
