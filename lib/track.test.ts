import assert from "node:assert/strict";
import { test } from "node:test";
import { type Gray, type Sample, contrast, findTrack, fitBall, movers } from "./balltrack.ts";
import { BAG } from "./arccos.ts";
import { analyze, assumedSpin, estimate, fly } from "./flight.ts";

test("tour-average launches carry about their tour-average distance", () => {
  const rows = [[167, 10.9, 2686, 275], [132, 12.1, 5361, 194], [120, 16.3, 7097, 172], [102, 24.2, 9304, 136]];
  for (const [mph, deg, rpm, carry] of rows) {
    assert.ok(Math.abs(fly({ mph, deg }, rpm).carry - carry) < 4, `${mph} mph`);
  }
});

test("spin is assumed from the club and scaled by speed", () => {
  assert.equal(assumedSpin(8, { mph: 120, deg: 16 }), 7100);
  assert.ok(assumedSpin(8, { mph: 90, deg: 18 }) < 5500);
  assert.equal(assumedSpin(null, { mph: 150, deg: 10.8 }), 2700); // nearest launch angle: driver
  assert.ok(estimate(1, { mph: 140, deg: 12 }).carry > 190);
});

function scene(w: number, h: number, discs: [number, number, number][]): Gray {
  const d = new Uint8Array(w * h).fill(60);
  for (const [cx, cy, r] of discs) {
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      if (Math.hypot(x + 0.5 - cx, y + 0.5 - cy) <= r) d[y * w + x] = 230;
    }
  }
  return { w, h, d };
}

test("fits the ball under a tap and notices when it has gone", () => {
  const g = scene(120, 120, [[62, 58, 11], [20, 100, 5]]);
  const b = fitBall(g, 58, 60)!;
  assert.ok(Math.abs(b.x - 62) < 1 && Math.abs(b.y - 58) < 1 && Math.abs(b.r - 11) < 0.7);
  assert.ok(contrast(g, b) > 150);
  assert.ok(Math.abs(contrast(scene(120, 120, []), b)) < 1);
  assert.equal(fitBall(scene(120, 120, []), 60, 60), null);
});

test("picks the ball's straight run out of club and clutter", () => {
  const start = { x: 100, y: 400 };
  const dt = 1 / 240;
  const vx = 9000, vy = -2400; // px/s
  const samples: Sample[] = [];
  for (let k = 0; k < 14; k++) {
    const t = 1 + k * dt;
    const since = t - (1 + 2.4 * dt); // impact between frames 2 and 3
    const blobs = [{ x: 300 + ((k * 37) % 50), y: 120 + ((k * 91) % 60), area: 30 }];
    if (since > 0) {
      blobs.push({ x: start.x + vx * since + (k % 2 ? 0.6 : -0.6), y: start.y + vy * since, area: 40 });
      // The club: slower, and curling upwards.
      const a = since * 25;
      blobs.push({ x: start.x + 220 * Math.sin(a), y: start.y - 220 * (1 - Math.cos(a)), area: 90 });
    }
    samples.push({ t, blobs });
  }
  const tr = findTrack(samples, start, 1 + 2 * dt, 1 + 3 * dt, 20)!;
  assert.ok(Math.abs(tr.vx - vx) / vx < 0.01, `vx ${tr.vx}`);
  assert.ok(Math.abs(tr.vy - vy) / -vy < 0.02, `vy ${tr.vy}`);
  assert.ok(tr.points.length >= 9);
  assert.equal(findTrack(samples.slice(0, 3), start, 1, 1.01, 20), null);
});

test("movers keeps what is only in the middle frame", () => {
  const still: [number, number, number] = [30, 30, 6];
  const before = scene(100, 60, [still, [40, 40, 4]]);
  const cur = scene(100, 60, [still, [60, 36, 4]]);
  const after = scene(100, 60, [still, [80, 32, 4]]);
  const m = movers(cur, before, after, 30, 10, 400);
  assert.equal(m.length, 1);
  assert.ok(Math.abs(m[0].x - 60) < 1 && Math.abs(m[0].y - 36) < 1);
});

test("reads a shot against what is usual for the club", () => {
  const thin = analyze(8, { mph: 105, deg: 9 }, 120);
  assert.match(thin[0], /88% of the tour average/);
  assert.match(thin[1], /Launched low: 9\.0° against a usual 13 to 21°/);
  assert.match(thin[2], /16\.3° launch would carry about \d+ yd, \d+ yd further/);
  assert.match(thin[3], /It went 120 yd/);
  assert.match(analyze(8, { mph: 105, deg: 17 })[1], /usual window/);
  assert.equal(analyze(8, { mph: 105, deg: 17 }).length, 2);
  assert.match(analyze(null, { mph: 105, deg: 17 })[0], /Choose the club/);
});

test("every club in the bag has its own spin and a sensible carry order", () => {
  assert.equal(BAG.length, 32);
  assert.equal(new Set(BAG.map(([id]) => id)).size, BAG.length);
  for (const [id, name] of BAG) {
    // With no row of its own a club would fall back to the nearest launch angle, as "not sure" does.
    assert.notEqual(analyze(id, { mph: 120, deg: 14 })[0].includes("Choose the club"), true, name);
  }
  assert.equal(assumedSpin(112, { mph: 146, deg: 10 }), 4450); // 3 hybrid at its own usual speed
  assert.ok(assumedSpin(103, { mph: 140, deg: 11 }) > assumedSpin(101, { mph: 140, deg: 11 })); // a 7 wood spins more than a 2 wood
});
