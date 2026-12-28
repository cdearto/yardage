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

/**
 * The flight that best explains where small moving things were seen after
 * impact. `samples` are blob positions by frame with `t` in seconds after
 * impact; most blobs are not the ball. `spin` gives the backspin to assume for
 * a launch. Returns null when no flight accounts for enough frames.
 */
export function fitTrace(samples: Sample[], cam: Camera, spin: (l: Launch) => number, tol: number): Trace | null {
  const frames = samples.filter((s) => s.t > 0 && s.blobs.length);
  if (frames.length < 5) return null;
  const times = frames.map((s) => s.t);
  const rad = Math.PI / 180;

  // How many frames have a blob near the path, and how near.
  const score = (mph: number, deg: number, side: number, path?: { x: Float64Array; y: Float64Array }) => {
    const p = path ?? positions({ mph, deg }, spin({ mph, deg }), times);
    const sn = Math.sin(side * rad), cs = Math.cos(side * rad);
    let hits = 0, err = 0, last = 0;
    for (let i = 0; i < frames.length; i++) {
      const at = project(cam, p.x[i] * sn, p.y[i], p.x[i] * cs);
      if (!at) continue;
      let best = tol;
      for (const b of frames[i].blobs) {
        const d = Math.hypot(b.x - at[0], b.y - at[1]);
        if (d < best) best = d;
      }
      if (best < tol) { hits++; err += best; last = i + 1; }
    }
    return { hits, err, last };
  };
  const better = (a: { hits: number; err: number }, b: { hits: number; err: number } | null) => // more frames explained, then closer
    !b || a.hits > b.hits || (a.hits === b.hits && a.err < b.err);

  type Fit = { mph: number; deg: number; side: number; hits: number; err: number; last: number };
  let rough: Fit | null = null;
  for (let mph = 40; mph <= 190; mph += 5) {
    for (let deg = 4; deg <= 46; deg += 2) {
      const path = positions({ mph, deg }, spin({ mph, deg }), times);
      for (let side = -14; side <= 14; side += 1) {
        const s = score(mph, deg, side, path);
        if (better(s, rough)) rough = { mph, deg, side, ...s };
      }
    }
  }
  if (!rough || rough.hits < 5) return null;
  let best: Fit = rough;

  // Home in: try smaller and smaller nudges to each of the three.
  for (const step of [2.5, 1, 0.4, 0.15]) {
    for (let round = 0; round < 3; round++) {
      for (const key of ["mph", "deg", "side"] as const) {
        for (const dir of [-1, 1]) {
          const next: Fit = { ...best, [key]: best[key] + dir * step * (key === "mph" ? 2 : 1) };
          const s = score(next.mph, next.deg, next.side);
          if (better(s, best)) best = { ...next, ...s };
        }
      }
    }
  }

  // The ball is in most frames until it gets too small; clutter that happens to
  // sit near some path is in only a few. Ask for a steady run of sightings.
  if (best.hits < 8 || best.hits < best.last * 0.5) return null;

  const launch = { mph: best.mph, deg: best.deg };
  const rpm = spin(launch);
  const grid: number[] = [];
  for (let t = 0; t <= 12; t += 1 / 60) grid.push(t);
  const p = positions(launch, rpm, grid);
  const sn = Math.sin(best.side * rad), cs = Math.cos(best.side * rad);
  const points: TracePoint[] = [];
  for (let i = 0; i < grid.length && grid[i] <= p.land + 1 / 60; i++) {
    const at = project(cam, p.x[i] * sn, p.y[i], p.x[i] * cs);
    if (at) points.push({ t: grid[i], x: at[0], y: at[1], yd: p.x[i] * YD });
  }
  const carry = points.length ? points[points.length - 1].yd : 0;
  return { mph: best.mph, deg: best.deg, side: best.side, carry, time: p.land, seen: best.hits, points };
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
