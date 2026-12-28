// Finding a golf ball at rest without being told where it is: the brightest
// small round thing in the part of the picture where the ball is meant to sit.

import { type Ball, type Gray, contrast, fitBall } from "./balltrack.ts";

/** The ball in `g`, in g's own pixels, or null. Radius limits are in pixels. */
export function findBall(g: Gray, minR = 3, maxR = 60): Ball | null {
  const { w, h, d } = g;
  let sum = 0, sq = 0;
  for (let i = 0; i < d.length; i++) { sum += d[i]; sq += d[i] * d[i]; }
  const mean = sum / d.length;
  const sd = Math.sqrt(Math.max(0, sq / d.length - mean * mean));
  const thresh = Math.max(mean + 25, mean + 1.5 * sd);

  // Bright patches of about a ball's size and shape.
  const mask = new Uint8Array(w * h);
  for (let i = 0; i < mask.length; i++) mask[i] = d[i] > thresh ? 1 : 0;
  const spots: { x: number; y: number; area: number }[] = [];
  const stack: number[] = [];
  for (let start = 0; start < mask.length; start++) {
    if (mask[start] !== 1) continue;
    let area = 0, sx = 0, sy = 0, x0 = w, x1 = 0, y0 = h, y1 = 0;
    mask[start] = 2;
    stack.push(start);
    while (stack.length) {
      const q = stack.pop()!;
      const x = q % w, y = (q - x) / w;
      area++; sx += x; sy += y;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
      if (x > 0 && mask[q - 1] === 1) { mask[q - 1] = 2; stack.push(q - 1); }
      if (x < w - 1 && mask[q + 1] === 1) { mask[q + 1] = 2; stack.push(q + 1); }
      if (y > 0 && mask[q - w] === 1) { mask[q - w] = 2; stack.push(q - w); }
      if (y < h - 1 && mask[q + w] === 1) { mask[q + w] = 2; stack.push(q + w); }
    }
    const bw = x1 - x0 + 1, bh = y1 - y0 + 1;
    if (area < Math.PI * minR * minR * 0.5 || area > Math.PI * maxR * maxR * 1.3) continue;
    if (bw / bh < 0.6 || bw / bh > 1.6 || area / (bw * bh) < 0.55) continue; // a disc fills 79% of its box
    if (x0 === 0 || y0 === 0 || x1 === w - 1 || y1 === h - 1) continue; // cut off by the edge
    spots.push({ x: sx / area + 0.5, y: sy / area + 0.5, area });
  }

  // Outline each and keep the one that stands out most from its surroundings.
  let best: Ball | null = null, bestC = 20;
  for (const s of spots.sort((a, b) => b.area - a.area).slice(0, 8)) {
    const r0 = Math.sqrt(s.area / Math.PI);
    const span = Math.round(Math.max(40, r0 * 8));
    const cx = Math.max(0, Math.min(w - span, Math.round(s.x - span / 2)));
    const cy = Math.max(0, Math.min(h - span, Math.round(s.y - span / 2)));
    const cw = Math.min(span, w), ch = Math.min(span, h);
    const crop = new Uint8Array(cw * ch);
    for (let y = 0; y < ch; y++) crop.set(d.subarray((cy + y) * w + cx, (cy + y) * w + cx + cw), y * cw);
    const local: Gray = { w: cw, h: ch, d: crop };
    const fit = fitBall(local, s.x - cx, s.y - cy);
    if (!fit || fit.r < minR || fit.r > maxR || Math.hypot(fit.x - (s.x - cx), fit.y - (s.y - cy)) > fit.r) continue;
    const c = contrast(local, fit);
    if (c > bestC) { bestC = c; best = { x: fit.x + cx, y: fit.y + cy, r: fit.r }; }
  }
  return best;
}
