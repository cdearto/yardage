// Copies the MediaPipe runtime from node_modules into public/, so the app
// serves it itself instead of fetching it from a CDN.
import { cpSync, mkdirSync, readdirSync, rmSync } from "node:fs";

const from = new URL("../node_modules/@mediapipe/tasks-vision/wasm/", import.meta.url);
const to = new URL("../public/mediapipe/", import.meta.url);
rmSync(to, { recursive: true, force: true });
mkdirSync(to, { recursive: true });
for (const f of readdirSync(from)) {
  if (f.startsWith("vision_")) cpSync(new URL(f, from), new URL(f, to));
}
