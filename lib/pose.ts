// Body tracking in the browser, with Google's MediaPipe pose model. The model
// file and its runtime are served by this app (public/models, public/mediapipe),
// so frames are read on the device and nothing is sent anywhere.

import type { PoseLandmarker } from "@mediapipe/tasks-vision";
import { BONES, type PoseFrame, type Pt } from "@/lib/swing";
import { seekFrame } from "@/lib/video";

let loading: Promise<PoseLandmarker> | null = null;

function load(): Promise<PoseLandmarker> {
  loading ??= (async () => {
    const { FilesetResolver, PoseLandmarker } = await import("@mediapipe/tasks-vision");
    const base = process.env.NEXT_PUBLIC_BASE_PATH ?? ""; // set when the app is served from a subfolder
    const files = await FilesetResolver.forVisionTasks(`${base}/mediapipe`);
    const make = (delegate: "GPU" | "CPU") =>
      PoseLandmarker.createFromOptions(files, {
        baseOptions: { modelAssetPath: `${base}/models/pose_landmarker_full.task`, delegate },
        runningMode: "IMAGE",
        numPoses: 1,
      });
    try {
      return await make("GPU");
    } catch {
      return await make("CPU");
    }
  })();
  loading.catch(() => { loading = null; });
  return loading;
}

/**
 * Reads the body position at each of `times` (video seconds). Frames where no
 * one is found are left out. `real` converts video time to real seconds.
 */
export async function posesAt(
  v: HTMLVideoElement,
  times: number[],
  real: (t: number) => number,
  onProgress: (done: number) => void,
  alive: () => boolean,
): Promise<PoseFrame[]> {
  const model = await load();
  const k = Math.min(1, 720 / Math.max(v.videoWidth, v.videoHeight));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(v.videoWidth * k);
  canvas.height = Math.round(v.videoHeight * k);
  const ctx = canvas.getContext("2d")!;
  const out: PoseFrame[] = [];
  let last = -1;
  for (let i = 0; i < times.length && alive(); i++) {
    const m = await seekFrame(v, times[i]);
    onProgress((i + 1) / times.length);
    if (m == null || m <= last) continue; // same frame as before
    last = m;
    ctx.drawImage(v, 0, 0, canvas.width, canvas.height);
    const found = model.detect(canvas).landmarks[0];
    if (!found) continue;
    out.push({
      t: real(m),
      p: found.map((l): Pt => ({ x: l.x * v.videoWidth, y: l.y * v.videoHeight, v: l.visibility ?? 0 })),
    });
  }
  return out;
}

/** The current video frame with the body drawn over it, as a small JPEG. */
export function snapshot(v: HTMLVideoElement, pose: Pt[]): string {
  const k = Math.min(1, 420 / Math.max(v.videoWidth, v.videoHeight));
  const c = document.createElement("canvas");
  c.width = Math.round(v.videoWidth * k);
  c.height = Math.round(v.videoHeight * k);
  const ctx = c.getContext("2d")!;
  ctx.drawImage(v, 0, 0, c.width, c.height);
  ctx.lineCap = "round";
  for (const [color, width] of [["rgba(0,0,0,.6)", 5], ["#ffd60a", 2.5]] as const) {
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.beginPath();
    for (const [a, b] of BONES) {
      ctx.moveTo(pose[a].x * k, pose[a].y * k);
      ctx.lineTo(pose[b].x * k, pose[b].y * k);
    }
    ctx.stroke();
  }
  return c.toDataURL("image/jpeg", 0.8);
}
