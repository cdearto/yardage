import type { LatLng } from "./golfkit";

const M_PER_DEG = 111_320;
const YARDS_PER_M = 1.09361;

export type XY = [number, number];

/**
 * Builds a projector that lays a hole out "playing up the page": local metres
 * around the tee, rotated so the tee-to-green line points to the top.
 */
export function holeProjector(tee: LatLng, green: LatLng) {
  const cos = Math.cos((tee.latitude * Math.PI) / 180);
  const toM = (lng: number, lat: number): XY => [
    (lng - tee.longitude) * M_PER_DEG * cos,
    (lat - tee.latitude) * M_PER_DEG,
  ];
  const [gx, gy] = toM(green.longitude, green.latitude);
  // Rotate so (gx, gy) lands on the +y axis.
  const a = Math.atan2(gx, gy);
  const ca = Math.cos(a);
  const sa = Math.sin(a);
  const project = (lng: number, lat: number): XY => {
    const [x, y] = toM(lng, lat);
    // SVG y grows downward, so flip it: up the page is toward the green.
    return [x * ca - y * sa, -(x * sa + y * ca)];
  };
  /** Map point back to [latitude, longitude]. */
  project.inverse = (px: number, py: number): [number, number] => {
    const x = px * ca - py * sa;
    const y = -px * sa - py * ca;
    return [tee.latitude + y / M_PER_DEG, tee.longitude + x / (M_PER_DEG * cos)];
  };
  return project;
}

export function yardsBetween(a: LatLng, b: LatLng): number {
  const cos = Math.cos((a.latitude * Math.PI) / 180);
  const dx = (b.longitude - a.longitude) * M_PER_DEG * cos;
  const dy = (b.latitude - a.latitude) * M_PER_DEG;
  return Math.hypot(dx, dy) * YARDS_PER_M;
}

export const metresToYards = (m: number) => m * YARDS_PER_M;
