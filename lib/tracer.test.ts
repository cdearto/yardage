import assert from "node:assert/strict";
import { test } from "node:test";
import type { Sample } from "./balltrack.ts";
import { assumedSpin, positions, speedRange } from "./flight.ts";
import { type Camera, camera, fitTrace, project } from "./tracer.ts";

// A phone 3 m behind the ball and 1 m up, level, in a 1080 x 1920 picture.
function scene(w = 1080, h = 1920): { cam: Camera & { aim: number }; ball: { x: number; y: number; r: number }; far: { x: number; y: number } } {
  const f = Math.max(w, h) / 2 / Math.tan((65 * Math.PI) / 360);
  const truth: Camera = { w, h, f, back: 3, up: 1, yaw: -0.05, pitch: 0.06 };
  const b = project(truth, 0, 0, 0)!;
  const flag = project(truth, 8, 0, 250)!;
  const ball = { x: b[0], y: b[1], r: (f * 0.021335) / Math.hypot(3, 1) };
  const far = { x: flag[0], y: flag[1] };
  return { cam: camera(w, h, ball, far), ball, far };
}

const spin = (l: { mph: number; deg: number }) => assumedSpin(1, l);

// What a camera would see of a known flight: the ball in each frame, plus clutter.
function sightings(cam: Camera, mph: number, deg: number, side: number, fps: number, seconds: number, misses = 0) {
  const times: number[] = [];
  for (let t = 0.5 / fps; t < seconds; t += 1 / fps) times.push(t);
  const p = positions({ mph, deg }, spin({ mph, deg }), times);
  const sn = Math.sin((side * Math.PI) / 180), cs = Math.cos((side * Math.PI) / 180);
  return times.map((t, i): Sample => {
    const blobs = [{ x: 200 + ((i * 97) % 300), y: 1500 + ((i * 53) % 200), area: 4 }, { x: 420 + ((i * 31) % 40), y: 1200 + ((i * 17) % 300), area: 6 }];
    const at = project(cam, p.x[i] * sn, p.y[i], p.x[i] * cs);
    if (at && (misses === 0 || i % misses !== 0)) blobs.push({ x: at[0] + (i % 2 ? 0.7 : -0.7), y: at[1] + (i % 3 ? 0.5 : -0.5), area: 2 });
    return { t, blobs };
  });
}

test("the camera is found from the ball's size and a far point on the ground", () => {
  const { cam, ball } = scene();
  assert.ok(Math.abs(cam.back - 3) < 0.05 && Math.abs(cam.up - 1) < 0.05, `back ${cam.back}, up ${cam.up}`);
  assert.ok(Math.abs(cam.pitch - 0.06) < 0.006, `pitch ${cam.pitch}`);
  const at = project(cam, 0, 0, 0)!;
  assert.ok(Math.abs(at[0] - ball.x) < 1 && Math.abs(at[1] - ball.y) < 1, `${at}`);
  assert.ok(Math.abs(cam.aim - (Math.atan(8 / 253) * 180) / Math.PI) < 0.3, `aim ${cam.aim}`);
  // Further down the line is higher in the picture; to the right is to the right.
  assert.ok(project(cam, 0, 0, 50)![1] < at[1]);
  assert.ok(project(cam, 5, 0, 50)![0] > project(cam, 0, 0, 50)![0]);
});

test("recovers a drive from where the ball was seen in its first second and a half", () => {
  const { cam } = scene();
  const tr = fitTrace(sightings(cam, 150, 12, 3, 60, 1.5), cam, spin, 14)!;
  assert.ok(Math.abs(tr.mph - 150) < 8, `mph ${tr.mph}`);
  assert.ok(Math.abs(tr.deg - 12) < 1.5, `deg ${tr.deg}`);
  assert.ok(Math.abs(tr.side - 3) < 1, `side ${tr.side}`);
  const truth = positions({ mph: 150, deg: 12 }, spin({ mph: 150, deg: 12 }), [20]).x[0] * 1.0936133;
  assert.ok(Math.abs(tr.carry - truth) < truth * 0.08, `carry ${tr.carry} v ${truth}`);
  assert.ok(tr.points.length > 100 && tr.points[0].yd < 2 && Math.abs(tr.points.at(-1)!.yd - tr.carry) < 1e-9);
});

test("copes with a short iron, a pull, and frames where the ball wasn't found", () => {
  const { cam } = scene(1920, 1080);
  const tr = fitTrace(sightings(cam, 95, 24, -5, 30, 1.6, 3), cam, spin, 14)!;
  assert.ok(Math.abs(tr.mph - 95) < 8, `mph ${tr.mph}`);
  assert.ok(Math.abs(tr.deg - 24) < 2, `deg ${tr.deg}`);
  assert.ok(Math.abs(tr.side + 5) < 1.2, `side ${tr.side}`);
});

test("gives nothing when there is only clutter", () => {
  const { cam } = scene();
  const clutter = sightings(cam, 150, 12, 3, 60, 1.5).map((s) => ({ t: s.t, blobs: s.blobs.slice(0, 2) }));
  assert.equal(fitTrace(clutter, cam, spin, 14), null);
});

test("a wedge reads the same whenever in the frame it was struck", () => {
  // A phone gives 30 frames a second, so the strike falls anywhere in a 33 ms gap, and the
  // ball is only seen for its first half second. The 54° wedge here carries about 90 yards.
  const { cam } = scene();
  const wedge = (l: { mph: number; deg: number }) => assumedSpin(42, l);
  const truth = positions({ mph: 78, deg: 30 }, wedge({ mph: 78, deg: 30 }), [20]).x[0] * 1.0936133;
  for (const phase of [0.05, 0.5, 0.95]) {
    const times: number[] = [];
    for (let i = 0; i < 78; i++) times.push((i + phase) / 30);
    const p = positions({ mph: 78, deg: 30 }, wedge({ mph: 78, deg: 30 }), times);
    const seen = times.map((t, i): Sample => {
      const at = project(cam, 0, p.y[i], p.x[i])!;
      // What the session believes: impact was half a frame before the first frame without the ball.
      return { t: t - phase / 30 + 0.5 / 30, blobs: t < 0.5 ? [{ x: at[0] + (i % 2 ? 1 : -1), y: at[1] + (i % 3 ? 0.8 : -0.8), area: 3 }] : [] };
    });
    const tr = fitTrace(seen, cam, wedge, 15, { slack: 1 / 30, mph: speedRange(42) })!;
    assert.ok(Math.abs(tr.carry - truth) < truth * 0.08, `struck ${phase} of the way through a frame: ${tr.carry.toFixed(0)} v ${truth.toFixed(0)}`);
  }
  assert.deepEqual(speedRange(42), [39, 95]);
  assert.deepEqual(speedRange(null), [40, 190]);
});
