// Finding a golf ball in video frames. Pure functions over grayscale pixels; the
// page feeds them frames and timestamps. Positions are in the pixels of whatever
// image they were measured on; callers convert between frame sizes.

export interface Gray {
  w: number;
  h: number;
  d: Uint8Array;
}

export interface Ball {
  x: number;
  y: number;
  r: number;
}

export interface Blob {
  x: number;
  y: number;
  area: number;
}

export const BALL_M = 0.04267; // diameter of a golf ball, metres

export function toGray(rgba: Uint8ClampedArray, w: number, h: number): Gray {
  const d = new Uint8Array(w * h);
  for (let i = 0, j = 0; i < d.length; i++, j += 4) {
    d[i] = (rgba[j] * 77 + rgba[j + 1] * 150 + rgba[j + 2] * 29) >> 8;
  }
  return { w, h, d };
}

/** Connected groups of set pixels in `mask` (4-neighbour), with centroid and area. */
function components(mask: Uint8Array, w: number, h: number): (Blob & { x0: number; y0: number; x1: number; y1: number })[] {
  const out = [];
  const stack: number[] = [];
  for (let start = 0; start < mask.length; start++) {
    if (mask[start] !== 1) continue;
    let area = 0, sx = 0, sy = 0, x0 = w, y0 = h, x1 = 0, y1 = 0;
    mask[start] = 2;
    stack.push(start);
    while (stack.length) {
      const p = stack.pop()!;
      const x = p % w;
      const y = (p - x) / w;
      area++; sx += x; sy += y;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
      if (x > 0 && mask[p - 1] === 1) { mask[p - 1] = 2; stack.push(p - 1); }
      if (x < w - 1 && mask[p + 1] === 1) { mask[p + 1] = 2; stack.push(p + 1); }
      if (y > 0 && mask[p - w] === 1) { mask[p - w] = 2; stack.push(p - w); }
      if (y < h - 1 && mask[p + w] === 1) { mask[p + w] = 2; stack.push(p + w); }
    }
    out.push({ x: sx / area + 0.5, y: sy / area + 0.5, area, x0, y0, x1, y1 });
  }
  return out;
}

/**
 * Fits a circle to the ball near (x, y) in a crop of the frame. The ball is
 * taken to be the bright spot nearest the tap; its edge is where brightness
 * falls halfway to the surrounding ground, which stays put when the picture is
 * soft. Rays cast outwards from the centre find that edge, so a club or tee
 * touching the ball only spoils a few of them. Returns null when nothing
 * ball-like is there.
 */
export function fitBall(g: Gray, x: number, y: number): Ball | null {
  const at = (px: number, py: number) => {
    const xi = Math.round(px - 0.5);
    const yi = Math.round(py - 0.5);
    return xi < 0 || yi < 0 || xi >= g.w || yi >= g.h ? -1 : g.d[yi * g.w + xi];
  };
  const sorted = Uint8Array.from(g.d).sort();
  const ground = sorted[sorted.length >> 1];

  // Brightest spot (averaged over 3x3) within reach of the tap.
  const reach = Math.max(8, Math.min(g.w, g.h) * 0.12);
  let peak = -1, cx = x, cy = y;
  for (let py = Math.max(1, Math.floor(y - reach)); py <= Math.min(g.h - 2, Math.ceil(y + reach)); py++) {
    for (let px = Math.max(1, Math.floor(x - reach)); px <= Math.min(g.w - 2, Math.ceil(x + reach)); px++) {
      if (Math.hypot(px - x, py - y) > reach) continue;
      let v = 0;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) v += g.d[(py + dy) * g.w + px + dx];
      if (v > peak) { peak = v; cx = px + 0.5; cy = py + 0.5; }
    }
  }
  peak /= 9;
  if (peak - ground < 20) return null;
  const edge = (peak + ground) / 2;

  const RAYS = 24;
  const limit = Math.min(g.w, g.h) / 2;
  // Start from the middle of the bright spot: midpoints of the chords through it.
  const run = (dx: number, dy: number) => {
    let d = 0;
    while (d < limit && at(cx + dx * d, cy + dy * d) >= edge) d += 0.25;
    return d;
  };
  for (let pass = 0; pass < 2; pass++) {
    cx += (run(1, 0) - run(-1, 0)) / 2;
    cy += (run(0, 1) - run(0, -1)) / 2;
  }
  const dist = new Float64Array(RAYS);
  let r = 0;
  for (let pass = 0; pass < 4; pass++) {
    for (let i = 0; i < RAYS; i++) {
      const a = (i / RAYS) * Math.PI * 2;
      let d = 0;
      while (d < limit && at(cx + Math.cos(a) * d, cy + Math.sin(a) * d) >= edge) d += 0.25;
      dist[i] = Math.max(0, d - 0.125); // the edge lies within the last quarter-pixel step
    }
    r = Float64Array.from(dist).sort()[RAYS >> 1];
    if (r < 2 || r >= limit) return null;
    // Re-centre from opposite rays, ignoring ones that ran off along something else.
    let sx = 0, sy = 0, n = 0;
    for (let i = 0; i < RAYS / 2; i++) {
      const j = i + RAYS / 2;
      if (dist[i] > r * 1.6 || dist[j] > r * 1.6) continue;
      const a = (i / RAYS) * Math.PI * 2;
      sx += Math.cos(a) * (dist[i] - dist[j]);
      sy += Math.sin(a) * (dist[i] - dist[j]);
      n++;
    }
    if (n < RAYS / 4) return null;
    cx += sx / n;
    cy += sy / n;
  }
  const good = dist.filter((d) => Math.abs(d - r) <= r * 0.3 + 0.5).length;
  return good >= RAYS * 0.6 ? { x: cx, y: cy, r } : null;
}

/**
 * How much the ball stands out from the ground around it: mean brightness
 * inside the ball minus the mean of a ring just outside it. Near zero once the
 * ball has gone.
 */
export function contrast(g: Gray, b: Ball): number {
  let inner = 0, ni = 0, ring = 0, nr = 0;
  const R = b.r * 2.2;
  for (let y = Math.max(0, Math.floor(b.y - R)); y <= Math.min(g.h - 1, Math.ceil(b.y + R)); y++) {
    for (let x = Math.max(0, Math.floor(b.x - R)); x <= Math.min(g.w - 1, Math.ceil(b.x + R)); x++) {
      const d = Math.hypot(x + 0.5 - b.x, y + 0.5 - b.y);
      const v = g.d[y * g.w + x];
      if (d <= b.r * 0.8) { inner += v; ni++; }
      else if (d >= b.r * 1.5 && d <= R) { ring += v; nr++; }
    }
  }
  return ni && nr ? inner / ni - ring / nr : 0;
}

/**
 * Things that are in `cur` but in neither `before` nor `after`: fast movers.
 * The ground and the slow-moving golfer cancel out; the ball, the club and
 * flying turf remain.
 */
export function movers(cur: Gray, before: Gray, after: Gray, thresh: number, minArea: number, maxArea: number): Blob[] {
  const n = cur.d.length;
  const mask = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    const a = Math.abs(cur.d[i] - before.d[i]);
    const b = Math.abs(cur.d[i] - after.d[i]);
    mask[i] = (a < b ? a : b) > thresh ? 1 : 0;
  }
  return components(mask, cur.w, cur.h)
    .filter((c) => c.area >= minArea && c.area <= maxArea)
    .sort((a, b) => b.area - a.area)
    .slice(0, 24)
    .map(({ x, y, area }) => ({ x, y, area }));
}

export interface Sample {
  t: number; // seconds
  blobs: Blob[];
}

export interface Track {
  vx: number; // pixels per second, +x right
  vy: number; // pixels per second, +y down
  points: { t: number; x: number; y: number }[];
}

/**
 * The ball's path out of a pile of moving blobs. Over the first few metres a
 * golf ball flies in a nearly straight line at a nearly steady speed, starting
 * from where it sat at about the moment it vanished. This looks for the
 * straight, steady run of blobs that fits that story with the most frames
 * behind it; between close contenders the faster one wins, since the ball
 * leaves faster than the club that hit it.
 *
 * `from`/`to` bracket the impact time; `tol` is how far a blob may sit from the
 * predicted spot (about two ball widths).
 */
export function findTrack(samples: Sample[], start: { x: number; y: number }, from: number, to: number, tol: number): Track | null {
  const frame = samples.length > 1 ? (samples[samples.length - 1].t - samples[0].t) / (samples.length - 1) : 0;
  const slack = frame * 1.5;
  let found: { n: number; speed: number; pts: Track["points"] }[] = [];
  let most = 3;

  for (let i = 0; i < samples.length; i++) {
    for (let j = i + 1; j < Math.min(samples.length, i + 7); j++) {
      const dt = samples[j].t - samples[i].t;
      if (dt <= 0) continue;
      for (const a of samples[i].blobs) {
        const ax = a.x - start.x;
        const ay = a.y - start.y;
        const far = Math.hypot(ax, ay);
        if (far < tol) continue; // still on top of where the ball sat
        for (const b of samples[j].blobs) {
          const vx = (b.x - a.x) / dt;
          const vy = (b.y - a.y) / dt;
          const speed = Math.hypot(vx, vy);
          if (speed * frame < tol * 0.25) continue; // barely moving
          if (ax * vx + ay * vy <= 0) continue; // heading back towards the start
          if (vy > 0.2 * Math.abs(vx) || -vy > 3 * Math.abs(vx)) continue; // into the ground, or straight up
          if (Math.abs(ax * vy - ay * vx) / speed > tol) continue; // line misses the start
          const t0 = samples[i].t - far / speed;
          if (t0 < from - slack || t0 > to + slack) continue;

          const pts: Track["points"] = [];
          for (const s of samples) {
            if (s.t <= t0) continue;
            const px = start.x + vx * (s.t - t0);
            const py = start.y + vy * (s.t - t0);
            const reach = tol + 0.04 * speed * (s.t - t0);
            let near: Blob | null = null;
            let nd = reach;
            for (const c of s.blobs) {
              const d = Math.hypot(c.x - px, c.y - py);
              if (d < nd) { nd = d; near = c; }
            }
            if (near) pts.push({ t: s.t, x: near.x, y: near.y });
          }
          if (pts.length < 3) continue;
          if (pts.length > most) {
            most = pts.length;
            found = found.filter((f) => f.n >= most - 1);
          }
          if (pts.length >= most - 1) found.push({ n: pts.length, speed, pts });
        }
      }
    }
  }
  if (!found.length) return null;
  const faster = (a: (typeof found)[number], b: (typeof found)[number]) => (b.speed > a.speed ? b : a);
  let best = found.filter((f) => f.n === most).reduce(faster);
  const quicker = found.filter((f) => f.speed > best.speed * 1.25);
  if (quicker.length) best = quicker.reduce(faster);

  // Least-squares line through the chosen points, each axis against time; then
  // re-pick each frame's blob against that line and fit again, which drops a
  // club blob picked up while club and ball were still close together.
  let pts = best.pts;
  let fit: { vx: number; vy: number; at: (t: number) => [number, number] } | null = null;
  for (let pass = 0; pass < 3; pass++) {
    const n = pts.length;
    if (n < 3) return null;
    const tm = pts.reduce((a, p) => a + p.t, 0) / n;
    const xm = pts.reduce((a, p) => a + p.x, 0) / n;
    const ym = pts.reduce((a, p) => a + p.y, 0) / n;
    let stt = 0, stx = 0, sty = 0;
    for (const p of pts) {
      stt += (p.t - tm) ** 2;
      stx += (p.t - tm) * (p.x - xm);
      sty += (p.t - tm) * (p.y - ym);
    }
    if (!stt) return null;
    const vx = stx / stt;
    const vy = sty / stt;
    fit = { vx, vy, at: (t) => [xm + vx * (t - tm), ym + vy * (t - tm)] };
    if (pass === 2) break;
    const next: Track["points"] = [];
    for (const s of samples) {
      const [px, py] = fit.at(s.t);
      if ((px - start.x) * vx + (py - start.y) * vy < 0) continue; // before impact
      let near: Blob | null = null;
      let nd = tol * 0.6;
      for (const c of s.blobs) {
        const d = Math.hypot(c.x - px, c.y - py);
        if (d < nd && Math.hypot(c.x - start.x, c.y - start.y) > tol * 1.5) { nd = d; near = c; }
      }
      if (near) next.push({ t: s.t, x: near.x, y: near.y });
    }
    if (next.length < 3) break;
    pts = next;
  }
  return fit && { vx: fit.vx, vy: fit.vy, points: pts };
}
