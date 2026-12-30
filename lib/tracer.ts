// A shot tracer from behind the ball. Filmed down the line, the ball climbs
// away into the sky and is soon too small to see, so the whole flight can't be
// followed by eye or by pixel. Instead: find the ball in the frames where it
// can be seen, then find the one flight (speed, launch angle, start direction)
// whose path, seen through this camera, passes through those sightings. That
// flight gives the tracer line all the way to landing, and the yardage.
//
// The camera is worked out from two things in the picture: the size of the
// ball at rest, which says how far away it is, and a point tapped on the far
// ground, which says where level is and where the shot was aimed. What is still
// assumed is the lens: a phone's main camera at 1x.

import type { Blob, Sample } from "./balltrack.ts";
import { type Launch, positions } from "./flight.ts";

const MPH = 0.44704;
const YD = 1.0936133;

export interface Camera {
  w: number;
  h: number;
  f: number; // focal length in pixels
  back: number; // metres behind the ball
  up: number; // metres above the ground
  yaw: number; // radians the camera points right of the ball
  pitch: number; // radians the camera points above level
}

const BALL_R = 0.021335; // metres

/**
 * The camera, placed from the ball at rest (centre and radius in pixels) and a
 * point on the ground far away, such as the flag. A phone's main camera sees
 * about 65 degrees along the long side of its video. Also returns `aim`: how
 * many degrees right of the ball that far point lies, as seen from the camera.
 */
export function camera(w: number, h: number, ball: { x: number; y: number; r: number }, far: { x: number; y: number }, longFov = 65): Camera & { aim: number } {
  const f = Math.max(w, h) / 2 / Math.tan((longFov * Math.PI) / 360);
  const range = (f * BALL_R) / ball.r; // metres from the lens to the ball
  // A level line of sight lands on the far point's row, which fixes the tilt.
  const pitch = Math.atan((far.y - h / 2) / f);
  const cam = { w, h, f, back: range, up: 0.5, yaw: 0, pitch, aim: 0 };
  // Raise or lower the camera, and turn it, until the ball lands on its pixel.
  for (let i = 0; i < 30; i++) {
    cam.back = Math.sqrt(Math.max(0.01, range * range - cam.up * cam.up));
    const p = project(cam, 0, 0, 0);
    if (!p) break;
    cam.yaw += Math.atan((p[0] - ball.x) / f);
    cam.up = Math.min(range * 0.98, Math.max(0.02, cam.up + ((ball.y - p[1]) / f) * range));
  }
  cam.aim = ((cam.yaw + Math.atan(((far.x - w / 2) * Math.cos(pitch)) / f)) * 180) / Math.PI;
  return cam;
}

/** Where a point shows in the picture. x is metres right of the ball, y up, z away from the camera past the ball. */
export function project(c: Camera, x: number, y: number, z: number): [number, number] | null {
  const vx = x, vy = y - c.up, vz = z + c.back;
  const sy = Math.sin(c.yaw), cy = Math.cos(c.yaw), sp = Math.sin(c.pitch), cp = Math.cos(c.pitch);
  const right = vx * cy - vz * sy;
  const fwd0 = vx * sy + vz * cy;
  const fwd = fwd0 * cp + vy * sp;
  const upw = vy * cp - fwd0 * sp;
  if (fwd <= 0.05) return null;
  return [c.w / 2 + (c.f * right) / fwd, c.h / 2 - (c.f * upw) / fwd];
}

export interface TracePoint {
  t: number; // seconds after impact
  x: number; // pixels
  y: number;
  yd: number; // yards downrange so far
}

export interface Trace {
  mph: number;
  deg: number; // launch angle
  side: number; // start direction in degrees, + right of the camera's line to the ball
  carry: number; // yards
  time: number; // seconds in the air
  seen: number; // frames the ball was found in
  points: TracePoint[]; // the flight as it appears, every 1/60 s until it lands
}

export interface FitOptions {
  /**
   * How far out the given impact time may be, in seconds either way. From
   * behind, the ball's first few positions say how fast it is going only if
   * the moment it was struck is known to a few milliseconds, and a camera
   * knows it to within a frame. So the fit finds the moment too.
   */
  slack?: number;
  /** Ball speeds worth considering, mph: what the chosen club can do. */
  mph?: [number, number];
}

/**
 * The flight that best explains where small moving things were seen after
 * impact. `samples` are blob positions by frame with `t` in seconds after
 * impact; most blobs are not the ball. `spin` gives the backspin to assume for
 * a launch. Returns null when no flight accounts for enough frames.
 */
export function fitTrace(samples: Sample[], cam: Camera, spin: (l: Launch) => number, tol: number, opts: FitOptions = {}): Trace | null {
  const slack = opts.slack ?? 0;
  const [lo, hi] = opts.mph ?? [40, 190];
  const rad = Math.PI / 180;
  // Only what lies up and away from the ball can be the ball: that leaves out the golfer beside it.
  const rest = project(cam, 0, 0, 0);
  const ahead = (b: Blob) => !rest || (b.y < rest[1] + tol && Math.abs(b.x - rest[0]) <= (rest[1] + tol - b.y) * 1.2 + tol);
  const frames = samples
    .filter((s) => s.t > -slack)
    .map((s) => ({ t: s.t, blobs: s.blobs.filter(ahead).slice(0, 16) }))
    .filter((s) => s.blobs.length);
  if (frames.length < 5) return null;
  const N = frames.length;
  // For the first pass: every early frame, where the ball's distance shows, and a spread of the rest.
  const early = Math.min(N, 12);
  const pass = Array.from({ length: N }, (_, i) => i).filter((i) => i < early || (i - early) % Math.max(1, Math.ceil((N - early) / 12)) === 0);

  // How far the nearest blob is from the path in each frame, at most `cap`.
  // `dt` moves the impact earlier (+) or later (-); a frame from before impact counts as a miss.
  const cost = (mph: number, deg: number, side: number, dt: number, cap: number, path?: { x: Float64Array; y: Float64Array }, only?: number[]) => {
    const p = path ?? positions({ mph, deg }, spin({ mph, deg }), frames.map((f) => Math.max(0, f.t + dt)));
    const sn = Math.sin(side * rad), cs = Math.cos(side * rad);
    let sum = 0, hits = 0, last = 0, first = -1, gap = 0;
    for (let k = 0, n = only ? only.length : N; k < n; k++) {
      const i = only ? only[k] : k;
      let best = cap;
      const at = frames[i].t + dt > 0 ? project(cam, p.x[i] * sn, p.y[i], p.x[i] * cs) : null;
      if (at) {
        for (const b of frames[i].blobs) {
          const d = Math.hypot(b.x - at[0], b.y - at[1]);
          if (d < best) best = d;
        }
      }
      // Sightings count as the ball while they keep coming; a stray speck long after the run has ended doesn't.
      if (best < tol && gap <= 5) { hits++; last = i + 1; gap = 0; if (first < 0) first = i; }
      else if (first >= 0) gap++;
      sum += best;
    }
    return { sum, hits, last: first < 0 ? 0 : last - first };
  };

  // A wide net first: the right flight is a narrow target, so a path that is roughly right has to score.
  const wide = tol * 3;
  type Fit = { mph: number; deg: number; side: number; dt: number; sum: number };
  const rough: Fit[] = [];
  const shifts = slack ? [-1, -0.75, -0.5, -0.25, 0, 0.25, 0.5, 0.75, 1].map((k) => k * slack) : [0];
  for (const dt of shifts) {
    const times = frames.map((f) => Math.max(0, f.t + dt));
    for (let mph = Math.max(20, Math.floor(lo / 5) * 5); mph <= hi + 4.99; mph += 5) {
      for (let deg = 4; deg <= 50; deg += 2) {
        const path = positions({ mph, deg }, spin({ mph, deg }), times);
        for (let side = -14; side <= 14; side += 2) {
          rough.push({ mph, deg, side, dt, sum: cost(mph, deg, side, dt, wide, path, pass).sum });
        }
      }
    }
  }
  rough.sort((a, b) => a.sum - b.sum);
  // The best few that aren't neighbours of each other.
  const starts: Fit[] = [];
  for (const r of rough) {
    if (starts.length >= 8) break;
    if (!starts.some((s) => Math.abs(s.mph - r.mph) <= 5 && Math.abs(s.deg - r.deg) <= 2 && Math.abs(s.side - r.side) <= 2 && s.dt === r.dt)) starts.push(r);
  }

  // From each, walk downhill, drawing the net in as it goes.
  const unit = [5, 2, 1, slack ? slack / 2 : 1]; // a comparable step in each of speed, launch, side and impact moment
  const dims = slack ? 4 : 3;
  const at = (x: number[], cap: number) => {
    const mph = Math.min(hi, Math.max(lo, x[0] * unit[0]));
    const dt = slack ? Math.min(slack, Math.max(-slack, x[3] * unit[3])) : 0;
    return { mph, deg: Math.min(60, Math.max(2, x[1] * unit[1])), side: x[2] * unit[2], dt, ...cost(mph, Math.min(60, Math.max(2, x[1] * unit[1])), x[2] * unit[2], dt, cap) };
  };
  let best: (ReturnType<typeof at> & { x: number[] }) | null = null;
  for (const s of starts) {
    let x = [s.mph / unit[0], s.deg / unit[1], s.side / unit[2], s.dt / unit[3]].slice(0, dims);
    for (const [cap, size] of [[wide, 1], [tol, 0.4], [tol * 0.5, 0.15]] as const) {
      x = downhill((v) => at(v, cap).sum, x, size, 140);
    }
    const end = at(x, tol);
    if (!best || end.sum < best.sum) best = { ...end, x };
  }

  // Speed is the hard one: more than one speed can look right from where the walk began.
  // So try every speed in turn, letting the other three settle around it, and keep the best.
  if (best) {
    const from = best.x;
    for (let mph = lo; mph <= hi; mph += 4) {
      const m = mph / unit[0];
      for (const shift of slack ? [-1.6, -0.8, 0, 0.8, 1.6] : [from[3] ?? 0]) {
        const start = slack ? [from[1], from[2], shift] : [from[1], from[2]];
        const settled = downhill((v) => at([m, ...v], wide).sum, start, 0.4, 40);
        const x = downhill((v) => at(v, tol).sum, [m, ...settled], 0.15, 60);
        const end = at(x, tol);
        if (end.sum < best.sum) best = { ...end, x };
      }
    }
    const x = downhill((v) => at(v, tol * 0.5).sum, best.x, 0.08, 80);
    const end = at(x, tol);
    if (end.sum <= best.sum) best = { ...end, x };
  }

  // The ball is in most frames until it gets too small; clutter that happens to
  // sit near some path is in only a few. Ask for a steady run of sightings.
  if (!best || best.hits < 5 || best.hits < best.last * 0.5) return null;

  const launch = { mph: best.mph, deg: best.deg };
  const rpm = spin(launch);
  const grid: number[] = [];
  for (let t = 0; t <= 12; t += 1 / 60) grid.push(t);
  const p = positions(launch, rpm, grid);
  const sn = Math.sin(best.side * rad), cs = Math.cos(best.side * rad);
  const points: TracePoint[] = [];
  for (let i = 0; i < grid.length && grid[i] <= p.land + 1 / 60; i++) {
    const px = project(cam, p.x[i] * sn, p.y[i], p.x[i] * cs);
    // Times are given against the impact the caller believed in, so replays stay in step with the clip.
    if (px) points.push({ t: grid[i] - best.dt, x: px[0], y: px[1], yd: p.x[i] * YD });
  }
  const carry = points.length ? points[points.length - 1].yd : 0;
  return { mph: best.mph, deg: best.deg, side: best.side, carry, time: p.land - best.dt, seen: best.hits, points };
}

/** Nelder and Mead's downhill simplex: the lowest point of `f` near `start`, without needing slopes. */
function downhill(f: (x: number[]) => number, start: number[], size: number, evals: number): number[] {
  const n = start.length;
  const pts = [start, ...start.map((_, i) => start.map((v, j) => (j === i ? v + size : v)))].map((x) => ({ x, v: f(x) }));
  const mix = (a: number[], b: number[], k: number) => a.map((v, i) => v + k * (b[i] - v));
  for (let used = n + 1; used < evals; ) {
    pts.sort((a, b) => a.v - b.v);
    const worst = pts[n];
    const mid = start.map((_, i) => pts.slice(0, n).reduce((a, p) => a + p.x[i], 0) / n);
    const flip = mix(worst.x, mid, 2);
    const fv = f(flip); used++;
    if (fv < pts[0].v) {
      const far = mix(worst.x, mid, 3);
      const xv = f(far); used++;
      pts[n] = xv < fv ? { x: far, v: xv } : { x: flip, v: fv };
    } else if (fv < pts[n - 1].v) {
      pts[n] = { x: flip, v: fv };
    } else {
      const near = mix(worst.x, mid, fv < worst.v ? 1.5 : 0.5);
      const nv = f(near); used++;
      if (nv < Math.min(fv, worst.v)) pts[n] = { x: near, v: nv };
      else {
        for (let i = 1; i <= n; i++) { pts[i].x = mix(pts[0].x, pts[i].x, 0.5); pts[i].v = f(pts[i].x); used++; }
      }
    }
  }
  return pts.sort((a, b) => a.v - b.v)[0].x;
}

/** Small things that differ from a reference frame: the ball against the sky, among other clutter. */
export function specks(cur: { w: number; h: number; d: Uint8Array }, ref: { d: Uint8Array }, thresh: number, maxArea: number): Blob[] {
  const { w, h } = cur;
  const mask = new Uint8Array(w * h);
  for (let i = 0; i < mask.length; i++) mask[i] = Math.abs(cur.d[i] - ref.d[i]) > thresh ? 1 : 0;
  const out: Blob[] = [];
  const stack: number[] = [];
  for (let start = 0; start < mask.length; start++) {
    if (mask[start] !== 1) continue;
    let area = 0, sx = 0, sy = 0;
    mask[start] = 2;
    stack.push(start);
    while (stack.length) {
      const q = stack.pop()!;
      const x = q % w, y = (q - x) / w;
      area++; sx += x; sy += y;
      if (x > 0 && mask[q - 1] === 1) { mask[q - 1] = 2; stack.push(q - 1); }
      if (x < w - 1 && mask[q + 1] === 1) { mask[q + 1] = 2; stack.push(q + 1); }
      if (y > 0 && mask[q - w] === 1) { mask[q - w] = 2; stack.push(q - w); }
      if (y < h - 1 && mask[q + w] === 1) { mask[q + w] = 2; stack.push(q + w); }
    }
    if (area <= maxArea) out.push({ x: sx / area + 0.5, y: sy / area + 0.5, area });
  }
  return out.sort((a, b) => b.area - a.area).slice(0, 80);
}

export const mphToMps = (mph: number) => mph * MPH;
