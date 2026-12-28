import assert from "node:assert/strict";
import { test } from "node:test";
import type { Gray } from "./balltrack.ts";
import { findBall } from "./findball.ts";

// Grass with a little texture, and shapes painted on it.
function scene(w: number, h: number, paint: (x: number, y: number) => number | null): Gray {
  const d = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) d[y * w + x] = paint(x + 0.5, y + 0.5) ?? 85 + ((x * 7 + y * 13) % 9);
  return { w, h, d };
}
const disc = (cx: number, cy: number, r: number) => (x: number, y: number) => (Math.hypot(x - cx, y - cy) <= r ? 235 : null);

test("finds a ball lying on grass", () => {
  const b = findBall(scene(390, 600, disc(201.3, 412.6, 9.5)))!;
  assert.ok(Math.abs(b.x - 201.3) < 1 && Math.abs(b.y - 412.6) < 1 && Math.abs(b.r - 9.5) < 1, JSON.stringify(b));
});

test("picks the ball, not a white shoe or a line", () => {
  const ball = disc(150, 300, 8);
  const g = scene(390, 600, (x, y) => {
    if (x > 250 && x < 330 && y > 380 && y < 410) return 240; // a shoe: long, not round
    if (y > 500 && y < 504) return 230; // a painted line
    return ball(x, y);
  });
  const b = findBall(g)!;
  assert.ok(Math.abs(b.x - 150) < 1 && Math.abs(b.y - 300) < 1, JSON.stringify(b));
});

test("finds nothing on bare grass, or when the ball is half out of the picture", () => {
  assert.equal(findBall(scene(390, 600, () => null)), null);
  assert.equal(findBall(scene(390, 600, disc(2, 300, 9))), null);
});
