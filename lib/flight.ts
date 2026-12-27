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
  path: [number, number][]; // [yards downrange, feet up]
}

// Tour averages per club: [club id from BAG, ball speed mph, launch deg, spin rpm].
// Wedge rows beyond the pitching wedge are assumptions, not published averages.
const TOUR: [number, number, number, number][] = [
  [1, 167, 10.9, 2686], [2, 158, 9.2, 3655], [3, 152, 9.4, 4350], [4, 146, 10.2, 4437],
  [5, 137, 11.0, 4836], [6, 132, 12.1, 5361], [7, 127, 14.1, 6231], [8, 120, 16.3, 7097],
  [9, 115, 18.1, 7998], [10, 109, 20.4, 8647], [11, 102, 24.2, 9304],
  [44, 93, 27, 9900], [42, 86, 30, 10300], [45, 79, 33, 10500],
];

/**
 * Assumed backspin in rpm. With a club: that club's tour spin, scaled by ball
 * speed (spin rises with clubhead speed for the same delivery). Without one:
 * the club whose tour launch angle is nearest.
 */
export function assumedSpin(club: number | null, l: Launch): number {
  const row =
    TOUR.find((r) => r[0] === club) ??
    TOUR.reduce((a, r) => (Math.abs(r[2] - l.deg) < Math.abs(a[2] - l.deg) ? r : a));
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
  const path: [number, number][] = [[0, 0]];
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
    if (path.length < 400 && Math.round(t / dt) % 10 === 0) path.push([x * YD, y * YD * 3]);
  }
  path.push([x * YD, 0]);
  return { carry: x * YD, apex: apex * YD * 3, time: t, path };
}

/** Carry in yards for a measured launch, with spin assumed from the club. */
export const estimate = (club: number | null, l: Launch) => {
  const spin = assumedSpin(club, l);
  return { spin, ...fly(l, spin) };
};
