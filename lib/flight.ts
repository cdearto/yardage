// Ball flight from launch conditions: a drag-and-lift model for estimating carry
// from ball speed and launch angle. A camera can't see spin, so spin is assumed
// from the club. The drag and lift constants were fitted so that tour-average
// launch conditions (the TOUR rows below) come out within about 2 yards of their
// tour-average carry. Still air, level ground, sea level.

const R = 0.021335; // ball radius, m
const M = 0.04593; // ball mass, kg
const AREA = Math.PI * R * R;
const RHO = 1.225;
const G = 9.81;
const MPH = 0.44704; // m/s per mph
const YD = 1.0936133; // yards per metre

export interface Launch {
  mph: number; // ball speed
  deg: number; // launch angle above the ground
}

export interface Flight {
  carry: number; // yards
  apex: number; // feet
  time: number; // seconds in the air
}

// Per club: [club id from BAG, ball speed mph, launch deg, spin rpm]. The
// first block is tour averages. The second is filled in between those for the
// clubs that have no published average, so treat it as a reasonable guess.
const TOUR: [number, number, number, number][] = [
  [1, 167, 10.9, 2686], [2, 158, 9.2, 3655], [3, 152, 9.4, 4350], [4, 146, 10.2, 4437],
  [123, 142, 10.4, 4630], [5, 137, 11.0, 4836], [6, 132, 12.1, 5361], [7, 127, 14.1, 6231], [8, 120, 16.3, 7097],
  [9, 115, 18.1, 7998], [10, 109, 20.4, 8647], [11, 102, 24.2, 9304],

  [101, 163, 10.0, 3150], [102, 155, 9.3, 4000], [103, 148, 10.4, 4550], [104, 144, 11.4, 4800],
  [111, 149, 9.8, 4150], [112, 146, 10.2, 4437], [113, 142, 10.8, 4700], [114, 138, 11.6, 5000], [115, 133, 12.6, 5500],
  [35, 146, 10.0, 4300], [122, 146, 10.0, 4300],
  [131, 98, 25.5, 9600], [44, 93, 27, 9900], [132, 90, 28.5, 10100], [42, 86, 30, 10300], [133, 83, 31.5, 10400],
  [45, 79, 33, 10500], [134, 76, 34.5, 10600], [135, 73, 36, 10650], [136, 70, 37.5, 10700],
];

const PUBLISHED = 12; // rows in the first block

/**
 * Ball speeds a golfer could plausibly produce with a club, mph: from under
 * half the tour average (a poor strike by a slow swinger) to a little over it.
 */
export function speedRange(club: number | null): [number, number] {
  const row = TOUR.find((r) => r[0] === club);
  return row ? [Math.round(row[1] * 0.45), Math.round(row[1] * 1.1)] : [40, 190];
}

/**
 * Assumed backspin in rpm. With a club: that club's tour spin, scaled by ball
 * speed (spin rises with clubhead speed for the same delivery). Without one:
 * the club, among those with a published average, whose launch angle is nearest.
 */
export function assumedSpin(club: number | null, l: Launch): number {
  const row =
    TOUR.find((r) => r[0] === club) ??
    TOUR.slice(0, PUBLISHED).reduce((a, r) => (Math.abs(r[2] - l.deg) < Math.abs(a[2] - l.deg) ? r : a));
  const rpm = row[3] * (club == null ? 1 : l.mph / row[1]);
  return Math.round(Math.min(12000, Math.max(1200, rpm)) / 50) * 50;
}

export function fly(l: Launch, rpm: number): Flight {
  const v0 = l.mph * MPH;
  const a = (l.deg * Math.PI) / 180;
  let vx = v0 * Math.cos(a);
  let vy = v0 * Math.sin(a);
  let x = 0;
  let y = 0;
  let w = (rpm * 2 * Math.PI) / 60;
  let t = 0;
  let apex = 0;
  const dt = 0.005;
  while (t < 20 && v0 > 0) {
    const s = Math.hypot(vx, vy);
    const spin = (w * R) / s;
    const cd = 0.135 + 0.29 * spin;
    const cl = (0.205 * spin) / (0.106 + spin);
    const k = (0.5 * RHO * AREA * s) / M;
    vx += -k * (cd * vx + cl * vy) * dt;
    vy += (-G + k * (cl * vx - cd * vy)) * dt;
    x += vx * dt;
    y += vy * dt;
    w *= Math.exp(-dt / 25);
    t += dt;
    if (y <= 0) break;
    apex = Math.max(apex, y);
  }
  return { carry: x * YD, apex: apex * YD * 3, time: t };
}

/** Carry in yards for a measured launch, with spin assumed from the club. */
export const estimate = (club: number | null, l: Launch) => {
  const spin = assumedSpin(club, l);
  return { spin, ...fly(l, spin) };
};

/**
 * A plain reading of one measured shot: speed and launch against what's usual
 * for the club, what a more typical launch would be worth, and how the
 * estimate compares with where the ball actually finished. `actual` is yards.
 */
export function analyze(club: number | null, l: Launch, actual: number | null = null): string[] {
  const out: string[] = [];
  const est = estimate(club, l);
  const row = TOUR.find((r) => r[0] === club);
  if (!row) {
    out.push("Choose the club to compare this shot with what's usual for it.");
  } else {
    const [, tourMph, tourDeg] = row;
    out.push(
      `Ball speed is ${Math.round((l.mph / tourMph) * 100)}% of the tour average with this club (${tourMph} mph). Club golfers are roughly around 80%.`,
    );
    const lo = Math.round(tourDeg - 3.5);
    const hi = Math.round(tourDeg + 5);
    const deg = l.deg.toFixed(1);
    if (l.deg < lo) {
      out.push(`Launched low: ${deg}° against a usual ${lo} to ${hi}°. That tends to come from contact low on the face (a thin strike) or hands well ahead of the ball taking loft off.`);
    } else if (l.deg > hi) {
      out.push(`Launched high: ${deg}° against a usual ${lo} to ${hi}°. That tends to come from adding loft at impact (hands behind the ball, scooping) or, off a tee, contact high on the face.`);
    } else {
      out.push(`Launch angle is in the usual window for this club (${lo} to ${hi}°).`);
    }
    if (l.deg < lo || l.deg > hi) {
      const other = fly({ mph: l.mph, deg: tourDeg }, est.spin).carry;
      const gain = Math.round(other - est.carry);
      if (Math.abs(gain) >= 4) {
        out.push(`At the same speed, a ${tourDeg}° launch would carry about ${Math.round(other)} yd, ${Math.abs(gain)} yd ${gain > 0 ? "further" : "shorter"}.`);
      }
    }
  }
  if (actual != null && actual > 0) {
    const gap = Math.round(actual - est.carry);
    const went = `It went ${Math.round(actual)} yd`;
    if (gap > 12) out.push(`${went}, ${gap} yd past the estimated carry. Roll accounts for some of that; downhill, a helping wind or less spin than assumed would add more.`);
    else if (gap < -12) out.push(`${went}, ${-gap} yd short of the estimated carry. That points to something the camera can't see: a curve, a glancing strike, wind against or an uphill landing.`);
    else out.push(`${went}, in line with the estimated carry of ${Math.round(est.carry)} yd.`);
  }
  return out;
}

/** Where the ball is at each of `times` (seconds after launch): metres downrange and metres up. Stays put once it lands. */
export function positions(l: Launch, rpm: number, times: number[]): { x: Float64Array; y: Float64Array; land: number } {
  const v0 = l.mph * MPH;
  const a = (l.deg * Math.PI) / 180;
  let vx = v0 * Math.cos(a), vy = v0 * Math.sin(a), x = 0, y = 0, t = 0, land = Infinity;
  let w = (rpm * 2 * Math.PI) / 60;
  const dt = 0.005;
  const xs = new Float64Array(times.length), ys = new Float64Array(times.length);
  for (let i = 0; i < times.length; i++) {
    while (t < times[i] && land === Infinity) {
      const s = Math.hypot(vx, vy);
      const spin = (w * R) / s;
      const cd = 0.135 + 0.29 * spin;
      const cl = (0.205 * spin) / (0.106 + spin);
      const k = (0.5 * RHO * AREA * s) / M;
      vx += -k * (cd * vx + cl * vy) * dt;
      vy += (-G + k * (cl * vx - cd * vy)) * dt;
      x += vx * dt;
      y += vy * dt;
      w *= Math.exp(-dt / 25);
      t += dt;
      if (y <= 0 && t > dt) { y = 0; land = t; }
    }
    xs[i] = x;
    ys[i] = y;
  }
  return { x: xs, y: ys, land };
}
