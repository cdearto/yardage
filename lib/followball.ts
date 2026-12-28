// Following a struck ball through a video: plays the clip to find the moment
// the ball leaves its spot, then steps frame by frame from there and picks the
// ball's path out of everything that moved.

import { type Ball, type Gray, type Sample, type Track, contrast, findTrack, movers, toGray } from "@/lib/balltrack";
import { specks } from "@/lib/tracer";
import { seekFrame } from "@/lib/video";

export interface Followed {
  track: Track; // video pixels, video seconds
  frame: number; // seconds between frames in the file
}

/** A failure worth showing to the person as it is. */
export class FollowError extends Error {}
class Stop extends Error {}

const AFTER = 28; // frames to follow after impact

export function grab(v: HTMLVideoElement, c: HTMLCanvasElement, sx: number, sy: number, sw: number, sh: number, dw: number, dh: number): Gray {
  c.width = dw;
  c.height = dh;
  const ctx = c.getContext("2d", { willReadFrequently: true })!;
  ctx.drawImage(v, sx, sy, sw, sh, 0, 0, dw, dh);
  return toGray(ctx.getImageData(0, 0, dw, dh).data, dw, dh);
}

/**
 * Plays the video from where it is until the ball has been gone from its spot
 * for a quarter second of video. A club waggled over the ball covers it only
 * briefly. Gives the last time it was seen and the first time it wasn't.
 */
function watchStrike(v: HTMLVideoElement, patch: () => number, c0: number, alive: () => boolean) {
  return new Promise<{ present: number; gone: number } | null>((resolve) => {
    let present: number | null = null;
    let gone: number | null = null;
    const end = (r: { present: number; gone: number } | null) => {
      v.removeEventListener("ended", onEnded);
      v.pause();
      resolve(r);
    };
    const onEnded = () => end(present != null && gone != null ? { present, gone } : null);
    const look = (_now: number, meta: VideoFrameCallbackMetadata) => {
      if (!alive()) return end(null);
      if (patch() / c0 >= 0.5) {
        present = meta.mediaTime;
        gone = null;
      } else if (present != null) {
        gone ??= meta.mediaTime;
        if (meta.mediaTime - gone > 0.25) return end({ present, gone });
      }
      v.requestVideoFrameCallback(look);
    };
    v.addEventListener("ended", onEnded);
    v.requestVideoFrameCallback(look);
    v.playbackRate = 2;
    v.play().catch(() => end(null));
  });
}

export interface Sighted {
  samples: Sample[]; // small things that changed, per frame after impact: video pixels, video seconds
  frame: number; // seconds between frames in the file
  impact: number; // video time of impact
}

/**
 * For a clip filmed from behind: finds the strike, then notes in each frame
 * after it every small thing that differs from the picture just before
 * impact. One of those, in most frames, is the ball against the sky; picking
 * it out is left to the flight fit in lib/tracer.ts.
 */
export async function followFlight(v: HTMLVideoElement, ball: Ball, onNote: (note: string) => void, alive: () => boolean): Promise<Sighted | null> {
  const check = () => { if (!alive()) throw new Stop(); };
  const canvas = document.createElement("canvas");
  const pad = Math.ceil(ball.r * 2.3) + 1;
  const px = Math.round(ball.x) - pad, py = Math.round(ball.y) - pad;
  const local: Ball = { x: ball.x - px, y: ball.y - py, r: ball.r };
  const patch = () => contrast(grab(v, canvas, px, py, pad * 2, pad * 2, pad * 2, pad * 2), local);
  // The ball in flight is a pixel or two across, so frames are kept nearly full size.
  const k = Math.min(1, 1600 / Math.max(v.videoWidth, v.videoHeight));
  const aw = Math.round(v.videoWidth * k), ah = Math.round(v.videoHeight * k);
  const frameAt = () => grab(v, canvas, 0, 0, v.videoWidth, v.videoHeight, aw, ah);

  try {
    const c0 = patch();
    if (Math.abs(c0) < 8) {
      throw new FollowError("The ball doesn't stand out from the ground there. Move to a moment before the swing with the ball in view, and mark it again.");
    }
    onNote("Finding the strike…");
    const hit = await watchStrike(v, patch, c0, alive);
    check();
    if (!hit) throw new FollowError("Couldn't see the ball leave. Check that the circle is on the ball and the clip includes the strike.");

    onNote("Following the ball…");
    const times: number[] = [];
    const step = async (t: number) => {
      const m = await seekFrame(v, t);
      check();
      if (m == null || (times.length && m <= times[times.length - 1] + 1e-6)) return null;
      times.push(m);
      return m;
    };
    const m0 = (await step(hit.present + 0.0005)) ?? hit.present;
    const ref = frameAt(); // the picture just before impact
    let frame = 0;
    for (let i = 1; i <= 6 && !frame; i++) {
      const m = await step(m0 + (2 ** i - 1) / 480);
      if (m != null) frame = m - m0;
    }
    if (!frame) throw new FollowError("Couldn't step through this video.");
    times.length = 1; // start again from the reference frame, one frame at a time
    await seekFrame(v, m0 + 0.0005);

    const thresh = Math.max(10, 0.12 * Math.abs(c0));
    const maxArea = Math.max(12, Math.PI * (ball.r * k) ** 2 * 1.5);
    const small: Ball = { x: ball.x * k, y: ball.y * k, r: Math.max(1.5, ball.r * k) };
    const refC = contrast(ref, small) || c0;
    const samples: Sample[] = [];
    let impact: number | null = null;
    let goneRun = 0;
    // Regular video: about two and a half seconds of flight. Slow motion: 150 frames.
    const limit = frame >= 1 / 70 ? Math.ceil(2.5 / frame) : 150;
    for (let misses = 0, after = 0; misses < 3 && after < limit && times.length < 600; ) {
      const last = times[times.length - 1];
      const m = await step(last + frame * (1.5 + misses));
      if (m == null) { misses++; continue; }
      misses = 0;
      if (m - last < frame * 0.75) frame = m - last;
      const cur = frameAt();
      if (impact == null) {
        // Impact: the ball is gone from its spot and stays gone.
        goneRun = contrast(cur, small) / refC < 0.5 ? goneRun + 1 : 0;
        if (goneRun >= 2) impact = (times[times.length - 3] + times[times.length - 2]) / 2;
      }
      if (impact != null) after++;
      samples.push({ t: m, blobs: specks(cur, ref, thresh, maxArea).map((b) => ({ x: b.x / k, y: b.y / k, area: b.area / (k * k) })) });
    }
    if (impact == null) throw new FollowError("Couldn't see the ball leave. Check that the circle is on the ball and the clip includes the strike.");
    const gaps = times.slice(1).map((t, i) => t - times[i]).sort((a, b) => a - b);
    return { samples, frame: gaps[gaps.length >> 1], impact };
  } catch (e) {
    v.pause();
    if (e instanceof Stop) return null;
    throw e;
  }
}

/**
 * Tracks the ball marked at `ball` (video pixels), starting from the frame the
 * video is on. Resolves with null if `alive` turns false part-way.
 */
export async function followBall(v: HTMLVideoElement, ball: Ball, onNote: (note: string) => void, alive: () => boolean): Promise<Followed | null> {
  const check = () => { if (!alive()) throw new Stop(); };
  const canvas = document.createElement("canvas");

  // The ball's own patch at full size, for watching it leave.
  const pad = Math.ceil(ball.r * 2.3) + 1;
  const px = Math.round(ball.x) - pad;
  const py = Math.round(ball.y) - pad;
  const local: Ball = { x: ball.x - px, y: ball.y - py, r: ball.r };
  const patch = () => contrast(grab(v, canvas, px, py, pad * 2, pad * 2, pad * 2, pad * 2), local);

  // Whole frames, shrunk for speed but keeping the ball a few pixels across.
  const longest = Math.max(v.videoWidth, v.videoHeight);
  const k = Math.min(1, Math.max(960 / longest, 3.5 / ball.r), 1600 / longest);
  const aw = Math.round(v.videoWidth * k);
  const ah = Math.round(v.videoHeight * k);
  const small: Ball = { x: ball.x * k, y: ball.y * k, r: ball.r * k };

  try {
    const c0 = patch();
    if (Math.abs(c0) < 8) {
      throw new FollowError("The ball doesn't stand out from the ground there. Move to a moment before the swing with the ball in view, and mark it again.");
    }

    let from = v.currentTime;
    let reason = "Couldn't see the ball leave. Check that the circle is on the ball and the clip includes the strike.";
    for (let attempt = 0; attempt < 4; attempt++) {
      onNote("Finding the strike…");
      if (from > 0 && attempt > 0) await seekFrame(v, from);
      check();

      // Play until the ball has been gone from its spot for a quarter second
      // of video. A club waggled over the ball covers it only briefly.
      const hit = await watchStrike(v, patch, c0, alive);
      check();
      if (!hit) break;

      // Step through the strike one frame at a time.
      onNote("Following the ball…");
      const times: number[] = [];
      const grays: (Gray | null)[] = [];
      const take = async (t: number) => {
        const m = await seekFrame(v, t);
        check();
        if (m == null || (times.length && m <= times[times.length - 1] + 1e-6)) return null;
        times.push(m);
        grays.push(grab(v, canvas, 0, 0, v.videoWidth, v.videoHeight, aw, ah));
        return m;
      };

      const m0 = (await take(hit.present + 0.0005)) ?? hit.present;
      let frame = 0;
      for (let i = 1; i <= 6 && !frame; i++) {
        const m = await take(m0 + (2 ** i - 1) / 480);
        if (m != null) frame = m - m0;
      }
      if (!frame) break;
      // If that jump skipped a frame, a half step finds it and corrects the interval.
      for (let i = 0; i < 4; i++) {
        const last = times[times.length - 1];
        const m = await take(last + frame * 0.5);
        if (m == null) break;
        frame = m - last;
      }

      const samples: Sample[] = [];
      const refC = contrast(grays[0] ?? grays.find(Boolean)!, small) || c0;
      const thresh = Math.max(10, 0.15 * Math.abs(refC));
      const area = Math.PI * small.r ** 2;
      let impact = -1;
      let scanned = 0;
      let done = 0;
      const digest = () => {
        // Impact: the first frame where the ball is gone and stays gone.
        for (; impact < 0 && scanned + 1 < grays.length; scanned++) {
          const gone = (i: number) => contrast(grays[i]!, small) / refC < 0.5;
          if (gone(scanned) && gone(scanned + 1)) impact = scanned;
        }
        // Each frame is compared with the ones two before and two after.
        for (; done + 2 < grays.length; done++) {
          if (done >= 2 && grays[done - 2] && grays[done] && grays[done + 2]) {
            const blobs = movers(grays[done]!, grays[done - 2]!, grays[done + 2]!, thresh, Math.max(2, area * 0.15), Math.max(30, area * 14));
            samples.push({ t: times[done], blobs: blobs.map((b) => ({ x: b.x / k, y: b.y / k, area: b.area / (k * k) })) });
          }
          if (done >= 2) grays[done - 2] = null;
        }
      };

      for (let misses = 0; misses < 3 && (impact < 0 ? times.length < 400 : times.length < impact + AFTER + 3); ) {
        const last = times[times.length - 1];
        const m = await take(last + frame * (1.5 + misses));
        if (m == null) {
          misses++;
          continue;
        }
        misses = 0;
        if (m - last < frame * 0.75) frame = m - last;
        digest();
      }

      if (impact >= 0) {
        const t0 = times[Math.max(0, impact - 1)];
        const found = findTrack(samples.filter((s) => s.t >= t0), ball, t0, times[impact], Math.max(ball.r * 4, 12 / k));
        if (found) {
          await seekFrame(v, found.points[found.points.length - 1].t + frame * 0.5);
          check();
          // The file's frame interval: the typical gap, averaged over the gaps near it.
          const gaps = times.slice(1).map((t, i) => t - times[i]);
          const mid = [...gaps].sort((a, b) => a - b)[gaps.length >> 1];
          const usual = gaps.filter((g) => Math.abs(g - mid) < mid * 0.4);
          return { track: found, frame: usual.reduce((a, g) => a + g, 0) / usual.length };
        }
        reason = "Found the strike but couldn't follow the ball. It needs to be filmed in slow motion from the side, with a few metres of flight in the picture.";
      }
      from = hit.gone + 0.3;
    }
    throw new FollowError(reason);
  } catch (e) {
    v.pause();
    if (e instanceof Stop) return null;
    throw e;
  }
}
