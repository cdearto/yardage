import assert from "node:assert/strict";
import { test } from "node:test";
import { type PoseFrame, type Pt, analyzeSwing, findPhases } from "./swing.ts";

// A stick figure whose hands go address -> top -> impact -> finish, with
// optional faults. Times are real seconds; the picture is 1000 px tall.
interface Faults {
  headSway?: number; // px away from target at the top (face on)
  hipSway?: number; // px away from target at the top (face on)
  hipShift?: number; // px towards target at impact (face on)
  armBend?: boolean; // lead arm folds at the top (face on)
  thrust?: number; // px hips towards the ball at impact (down the line)
  rise?: number; // px the head lifts by impact
  back?: number; // backswing seconds
}

function swing(view: "face_on" | "down_the_line", f: Faults = {}): PoseFrame[] {
  const back = f.back ?? 0.75;
  const keys = [0, 0.5, 0.5 + back, 0.5 + back + 0.25, 0.5 + back + 0.75, 0.5 + back + 1.2];
  // How far through each stage: 0 address, 1 top, 2 impact, 3 finish.
  const stage = (t: number) => {
    if (t <= keys[1]) return 0;
    if (t <= keys[2]) return (t - keys[1]) / back;
    if (t <= keys[3]) return 1 + (t - keys[2]) / 0.25;
    if (t <= keys[4]) return 2 + (t - keys[3]) / 0.5;
    return 3;
  };
  const frames: PoseFrame[] = [];
  for (let t = 0; t <= keys[5]; t += 1 / 60) {
    const s = stage(t);
    const top = s <= 1 ? s : Math.max(0, 2 - s); // 1 at the top
    const hit = s <= 1 ? 0 : s <= 2 ? s - 1 : 1; // 1 from impact on
    const handY = s <= 1 ? 620 - 380 * s : s <= 2 ? 240 + 380 * (s - 1) : 620 - 420 * (s - 2);
    const p: Pt[] = Array.from({ length: 33 }, () => ({ x: 500, y: 500, v: 0.9 }));
    const set = (i: number, x: number, y: number) => { p[i] = { x, y, v: 0.9 }; };
    if (view === "face_on") {
      const hip = 500 - (f.hipSway ?? 0) * top + (f.hipShift ?? 60) * hit;
      const turn = 1 - 0.75 * top; // shoulders narrow as they turn
      set(23, hip + 45, 560); set(24, hip - 45, 560);
      set(11, 500 + 90 * turn, 360); set(12, 500 - 90 * turn, 360);
      set(0, 500 - (f.headSway ?? 0) * top, 290 - (f.rise ?? 0) * hit);
      set(15, 500 - 120 * top, handY); set(16, 500 - 130 * top, handY);
      set(13, f.armBend ? 500 + 90 * turn - 100 * top : (500 + 90 * turn + 500 - 120 * top) / 2, f.armBend ? 360 + 20 : (360 + handY) / 2);
    } else {
      const hip = 440 + (f.thrust ?? 0) * hit;
      set(23, hip, 560); set(24, hip, 560);
      set(11, hip + 130, 380); set(12, hip + 130, 380);
      set(0, hip + 175, 320 - (f.rise ?? 0) * hit);
      set(15, hip + 150 - 60 * top, handY); set(16, hip + 150 - 60 * top, handY);
      set(25, hip + 40, 720); set(26, hip + 40, 720); set(27, hip + 10, 880); set(28, hip + 10, 880);
    }
    frames.push({ t, p });
  }
  return frames;
}

const titles = (r: { findings: { title: string }[] }) => r.findings.map((f) => f.title);

test("finds the takeaway, top, impact and finish", () => {
  const frames = swing("face_on");
  const ph = findPhases(frames);
  const at = (i: number) => frames[i].t;
  assert.ok(Math.abs(at(ph.address) - 0.5) < 0.08, `address ${at(ph.address)}`);
  assert.ok(Math.abs(at(ph.top) - 1.25) < 0.04, `top ${at(ph.top)}`);
  assert.ok(Math.abs(at(ph.impact) - 1.5) < 0.04, `impact ${at(ph.impact)}`);
  assert.ok(Math.abs(at(ph.finish) - 2.0) < 0.06, `finish ${at(ph.finish)}`);
  // A known impact time is used as given.
  assert.ok(Math.abs(at(findPhases(frames, 1.48).impact) - 1.48) < 0.02);
});

test("a tidy face-on swing has good tempo and nothing to fix", () => {
  const r = analyzeSwing(swing("face_on"), "face_on", "right", { timed: true });
  assert.deepEqual(titles(r), []);
  assert.match(r.facts[0][1], /^(2\.[7-9]|3\.[0-3]) : 1$/);
  assert.equal(r.facts[1][0], "Backswing");
  assert.ok(r.score >= 90);
});

test("face-on faults are named", () => {
  const r = analyzeSwing(swing("face_on", { headSway: 90, hipSway: 60, hipShift: 0, armBend: true, rise: 45 }), "face_on", "right");
  for (const t of ["Head sways off the ball", "Hip sway", "No shift to the lead side", "Lead arm bends at the top", "Standing up through the ball"]) {
    assert.ok(titles(r).includes(t), `${t} in ${titles(r)}`);
  }
  assert.ok(r.score < 70);
  assert.ok(!r.facts.some(([k]) => k === "Backswing")); // no seconds when the clip's speed is unknown
  assert.ok(titles(analyzeSwing(swing("face_on", { back: 0.4 }), "face_on", "right")).includes("Quick backswing"));
});

test("a left-hander's swing is read the other way round", () => {
  const mirrored = swing("face_on", { headSway: 90 }).map((f) => ({ t: f.t, p: f.p.map((q) => ({ ...q, x: 1000 - q.x })) }));
  // Landmark sides swap in a mirror image.
  for (const f of mirrored) for (const [a, b] of [[11, 12], [13, 14], [15, 16], [23, 24]]) [f.p[a], f.p[b]] = [f.p[b], f.p[a]];
  assert.ok(titles(analyzeSwing(mirrored, "face_on", "left")).includes("Head sways off the ball"));
});

test("down the line: posture, early extension and standing up", () => {
  assert.deepEqual(titles(analyzeSwing(swing("down_the_line"), "down_the_line", "right")), []);
  const r = analyzeSwing(swing("down_the_line", { thrust: 60, rise: 40 }), "down_the_line", "right");
  assert.ok(titles(r).includes("Early extension"));
  assert.ok(titles(r).includes("Standing up through the ball"));
});

test("says so when there is no swing to read", () => {
  const still = swing("face_on").slice(0, 25);
  assert.throws(() => analyzeSwing(still, "face_on", "right"), /full swing/);
  const hidden = swing("face_on").map((f) => ({ t: f.t, p: f.p.map((q) => ({ ...q, v: 0.1 })) }));
  assert.throws(() => analyzeSwing(hidden, "face_on", "right"), /whole body/);
});
