// Swing analysis from body positions. A pose model (see lib/pose.ts) gives the
// joints in each frame; everything here is geometry on those points: finding
// the takeaway, top, impact and finish, measuring a handful of things a coach
// would look at, and turning them into findings. One camera gives a flat
// picture, so turns are approximations and anything towards or away from the
// camera can't be seen.

export interface Pt {
  x: number; // pixels
  y: number; // pixels, down the picture
  v: number; // 0 to 1: how sure the model is that the joint is in view
}

export interface PoseFrame {
  t: number; // seconds
  p: Pt[]; // the 33 MediaPipe pose landmarks
}

export type View = "face_on" | "down_the_line";
export type Hand = "right" | "left";

export interface Finding {
  title: string;
  detail: string;
  tip: string;
  major: boolean;
}

export interface SwingReport {
  score: number; // 0 to 100, this app's own scale
  phases: { address: number; top: number; impact: number; finish: number }; // frame indexes
  facts: [string, string][];
  findings: Finding[];
  good: string[];
}

const NOSE = 0, L_SH = 11, R_SH = 12, L_EL = 13, R_EL = 14, L_WR = 15, R_WR = 16, L_HIP = 23, R_HIP = 24, L_KNEE = 25, R_KNEE = 26, L_ANK = 27, R_ANK = 28;
// From behind the hands, the far side of the body is hidden: one of each pair is enough.
const PAIRS = [[L_SH, R_SH], [L_WR, R_WR], [L_HIP, R_HIP]];

type XY = [number, number];
const mid = (f: PoseFrame, a: number, b: number): XY => [(f.p[a].x + f.p[b].x) / 2, (f.p[a].y + f.p[b].y) / 2];
const dist = (a: XY, b: XY) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const median = (v: number[]) => [...v].sort((a, b) => a - b)[v.length >> 1];
const deg = (r: number) => (r * 180) / Math.PI;

/** Angle at joint b between a and c, in degrees. 180 is a straight limb. */
function joint(f: PoseFrame, a: number, b: number, c: number): number {
  const ux = f.p[a].x - f.p[b].x, uy = f.p[a].y - f.p[b].y;
  const vx = f.p[c].x - f.p[b].x, vy = f.p[c].y - f.p[b].y;
  return deg(Math.acos(Math.max(-1, Math.min(1, (ux * vx + uy * vy) / (Math.hypot(ux, uy) * Math.hypot(vx, vy) || 1)))));
}

/** Lean of the trunk (hips to shoulders) from upright, degrees; positive leans towards +x. */
function lean(f: PoseFrame): number {
  const h = mid(f, L_HIP, R_HIP);
  const s = mid(f, L_SH, R_SH);
  return deg(Math.atan2(s[0] - h[0], h[1] - s[1]));
}

export class SwingError extends Error {}

/**
 * Finds the swing in a run of frames from the height of the hands: low at
 * address, high at the top, low again at impact, high in the follow-through.
 * The top is their highest point before impact, and the takeaway is the last
 * time before the top that they were still where they sat at address.
 * `impactAt` (seconds) pins impact when something else already knows it.
 */
export function findPhases(frames: PoseFrame[], impactAt?: number): SwingReport["phases"] {
  const n = frames.length;
  if (n < 12) throw new SwingError("There isn't enough of the swing in this clip.");
  const seen = frames.filter((f) => PAIRS.every(([a, b]) => Math.max(f.p[a].v, f.p[b].v) > 0.5)).length;
  if (seen < n * 0.6) throw new SwingError("Couldn't see your whole body through the swing. Film from further back, with head, hands and feet in the picture.");

  const raw = frames.map((f) => mid(f, L_WR, R_WR));
  const hands = raw.map((_, i): XY => {
    const w = raw.slice(Math.max(0, i - 1), i + 2);
    return [median(w.map((p) => p[0])), median(w.map((p) => p[1]))];
  });
  const size = median(frames.map((f) => dist(mid(f, L_SH, R_SH), mid(f, L_HIP, R_HIP)))); // trunk length

  let impact: number;
  if (impactAt != null) {
    impact = frames.reduce((b, f, i) => (Math.abs(f.t - impactAt) < Math.abs(frames[b].t - impactAt) ? i : b), 0);
  } else {
    // Impact is the low point of the hands that has high hands on both sides
    // of it: the top of the backswing before, the follow-through after.
    const before: number[] = [];
    const after: number[] = new Array(n);
    for (let i = 0, m = Infinity; i < n; i++) before.push((m = Math.min(m, hands[i][1])));
    for (let i = n - 1, m = Infinity; i >= 0; i--) after[i] = m = Math.min(m, hands[i][1]);
    impact = 0;
    let depth = -Infinity;
    for (let i = 1; i < n - 1; i++) {
      const d = Math.min(hands[i][1] - before[i], hands[i][1] - after[i]);
      if (d > depth) { depth = d; impact = i; }
    }
  }

  let top = Math.max(0, impact - 1);
  for (let i = impact - 1; i >= 0; i--) if (hands[i][1] < hands[top][1]) top = i;
  if (top < 3 || hands[impact][1] - hands[top][1] < size * 0.5) {
    throw new SwingError("Couldn't find a full swing in this clip. It needs to start before the takeaway, with your hands in view at the top.");
  }

  // Address: where the hands sat, low, before going back.
  const low = Math.max(...hands.slice(0, top + 1).map((h) => h[1]));
  const still = hands.slice(0, top + 1).filter((h) => h[1] > low - size * 0.25);
  const home: XY = [median(still.map((h) => h[0])), median(still.map((h) => h[1]))];
  let address = 0;
  for (let i = top; i >= 0; i--) {
    if (dist(hands[i], home) < size * 0.12) { address = i; break; }
  }

  let finish = Math.min(n - 1, impact + 1);
  for (let i = impact + 1; i < n && frames[i].t - frames[impact].t < (frames[impact].t - frames[address].t) * 1.5; i++) {
    if (hands[i][1] < hands[finish][1]) finish = i;
  }
  return { address, top, impact, finish };
}

const pct = (v: number) => `${Math.round(Math.abs(v) * 100)}%`;

/**
 * Measures a swing and says what stands out. `timed` is false when the clip's
 * real speed isn't known (slow motion of unknown rate): the tempo ratio still
 * holds, but times in seconds are left out.
 */
export function analyzeSwing(frames: PoseFrame[], view: View, hand: Hand, opts: { impactAt?: number; timed?: boolean } = {}): SwingReport {
  const phases = findPhases(frames, opts.impactAt);
  const A = frames[phases.address], T = frames[phases.top], I = frames[phases.impact];
  const size = dist(mid(A, L_SH, R_SH), mid(A, L_HIP, R_HIP));
  const facts: SwingReport["facts"] = [];
  const findings: Finding[] = [];
  const good: string[] = [];
  const add = (major: boolean, title: string, detail: string, tip: string) => findings.push({ major, title, detail, tip });

  // Tempo
  const back = T.t - A.t;
  const down = I.t - T.t;
  if (down > 0 && back > 0) {
    const ratio = back / down;
    facts.push(["Tempo", `${ratio.toFixed(1)} : 1`]);
    if (opts.timed) facts.push(["Backswing", `${back.toFixed(2)} s`], ["Downswing", `${down.toFixed(2)} s`]);
    if (ratio < 2.2) add(false, "Quick backswing", `Your backswing takes ${ratio.toFixed(1)} times as long as your downswing; most good swings are close to 3 to 1.`, "Count \"one, two, three\" going back and \"one\" coming down, and let the club finish the backswing before you start down.");
    else if (ratio > 3.9) add(false, "Slow backswing or rushed downswing", `Your backswing takes ${ratio.toFixed(1)} times as long as your downswing; most good swings are close to 3 to 1.`, "Keep the backswing moving without a pause, and start down smoothly from the ground up rather than snatching from the top.");
    else good.push(`Tempo is ${ratio.toFixed(1)} to 1, close to the 3 to 1 most good swings have.`);
  }

  const head = (f: PoseFrame): XY => [f.p[NOSE].x, f.p[NOSE].y];
  const rise = (head(A)[1] - head(I)[1]) / size; // + is up

  if (view === "face_on") {
    const g = hand === "right" ? 1 : -1; // towards the target, across the picture
    const lead = hand === "right" ? [L_SH, L_EL, L_WR] : [R_SH, R_EL, R_WR];
    const hipX = (f: PoseFrame) => mid(f, L_HIP, R_HIP)[0];

    const headBack = ((head(T)[0] - head(A)[0]) * g) / size;
    facts.push(["Head at the top", Math.abs(headBack) < 0.05 ? "steady" : `${pct(headBack)} of trunk ${headBack < 0 ? "away from" : "towards"} target`]);
    if (headBack < -0.3) add(true, "Head sways off the ball", `Your head moves ${pct(headBack)} of your trunk length away from the target in the backswing.`, "Turn around your spine instead of sliding: feel your trail hip turn behind you while your head stays over the ball.");
    else good.push("Your head stays centred going back.");

    const hipBack = ((hipX(T) - hipX(A)) * g) / size;
    const hipThrough = ((hipX(I) - hipX(A)) * g) / size;
    facts.push(["Hips at impact", `${pct(hipThrough)} of trunk ${hipThrough >= 0 ? "towards" : "away from"} target`]);
    if (hipBack < -0.18) add(true, "Hip sway", `Your hips slide ${pct(hipBack)} of your trunk length away from the target going back, instead of turning.`, "Practise with your trail foot's outside edge against something solid, and turn the trail hip back rather than out.");
    if (hipThrough < 0.03) add(true, "No shift to the lead side", "At impact your hips are no nearer the target than they were at address, so your weight is staying back.", "Start the downswing by pressing into your lead foot before your arms move; finish with your belt buckle facing the target.");
    else if (hipBack >= -0.18) good.push("Your hips turn going back and move towards the target coming down.");

    const tilt = lean(T) * g;
    facts.push(["Upper body at the top", `${Math.abs(tilt).toFixed(0)}° ${tilt > 0 ? "towards" : "away from"} target`]);
    if (tilt > 6) add(true, "Reverse spine angle", `At the top your upper body leans ${tilt.toFixed(0)}° towards the target.`, "Feel your lead shoulder turn down and behind the ball, with your spine tilted slightly away from the target at the top.");

    const arm = joint(T, lead[0], lead[1], lead[2]);
    facts.push(["Lead arm at the top", `${arm.toFixed(0)}°`]);
    if (arm < 145) add(false, "Lead arm bends at the top", `Your lead arm is bent to about ${arm.toFixed(0)}° at the top (straight is 180°).`, "Shorten the backswing to where the lead arm stays long; width matters more than length.");
    else good.push("Your lead arm stays long at the top.");

    const width = (f: PoseFrame) => Math.abs(f.p[L_SH].x - f.p[R_SH].x);
    const turn = deg(Math.acos(Math.max(0, Math.min(1, width(T) / (width(A) || 1)))));
    facts.push(["Shoulder turn, roughly", `${Math.round(turn / 5) * 5}°`]);
    if (turn < 55) add(false, "Short shoulder turn", `Your shoulders look to turn about ${Math.round(turn / 5) * 5}° going back. A single camera only gives a rough figure.`, "Turn your lead shoulder under your chin until your back faces the target, even if your arms don't go as far.");
  } else {
    const b = hand === "right" ? 1 : -1; // towards the ball, across the picture
    const posture = lean(A) * b;
    const atImpact = lean(I) * b;
    facts.push(["Forward bend at address", `${posture.toFixed(0)}°`], ["Forward bend at impact", `${atImpact.toFixed(0)}°`]);
    if (posture < 22) add(false, "Standing tall at address", `You bend forward ${posture.toFixed(0)}° from the hips at address; 30 to 45° is usual.`, "Push your hips back as if closing a door behind you until your arms hang freely under your shoulders.");
    else if (posture > 52) add(false, "Bent over at address", `You bend forward ${posture.toFixed(0)}° from the hips at address; 30 to 45° is usual.`, "Stand a little taller with your weight over the middle of your feet.");
    else good.push("Your posture at address is in the usual range.");

    const lost = posture - atImpact;
    const thrust = ((mid(I, L_HIP, R_HIP)[0] - mid(A, L_HIP, R_HIP)[0]) * b) / size;
    facts.push(["Hips towards the ball at impact", pct(Math.max(0, thrust)) + " of trunk"]);
    if (thrust > 0.2) add(true, "Early extension", `Your hips look to move ${pct(thrust)} of your trunk length towards the ball by impact${lost > 8 ? `, and you lose ${lost.toFixed(0)}° of forward bend` : ""}.`, "Rehearse swings with your backside brushing a chair or wall behind you, and keep it there through impact.");
    else if (lost > 12) add(true, "Losing posture", `You stand up ${lost.toFixed(0)}° between address and impact.`, "Keep your chest pointing at the ball through the strike; feel your lead hip clear behind you rather than towards the ball.");
    else good.push("You hold your posture into impact.");

    const knee = Math.min(joint(A, L_HIP, L_KNEE, L_ANK), joint(A, R_HIP, R_KNEE, R_ANK));
    facts.push(["Knee flex at address", `${knee.toFixed(0)}°`]);
    if (knee > 174) add(false, "Straight legs at address", "Your knees are almost locked at address.", "Soften your knees just enough that you could jump from there.");
  }

  facts.push(["Head at impact", Math.abs(rise) < 0.06 ? "level" : `${pct(rise)} of trunk ${rise > 0 ? "higher" : "lower"}`]);
  if (rise > 0.14) add(true, "Standing up through the ball", `Your head is ${pct(rise)} of your trunk length higher at impact than at address.`, "Keep your eyes on the back of the ball until it has gone, and feel your chest stay down.");
  else if (rise < -0.18) add(false, "Dipping into the ball", `Your head drops ${pct(rise)} of your trunk length by impact.`, "Keep your knee flex constant in the backswing; a tee held in the teeth pointing at the ball shows the dip.");
  else good.push("Your head height stays level into impact.");

  findings.sort((a, b) => Number(b.major) - Number(a.major));
  const score = Math.max(40, 96 - findings.reduce((a, f) => a + (f.major ? 11 : 6), 0));
  return { score, phases, facts, findings, good };
}

/** Pairs of landmarks to join when drawing the body. */
export const BONES: [number, number][] = [
  [L_SH, R_SH], [L_SH, L_EL], [L_EL, L_WR], [R_SH, R_EL], [R_EL, R_WR], [L_SH, L_HIP], [R_SH, R_HIP],
  [L_HIP, R_HIP], [L_HIP, L_KNEE], [L_KNEE, L_ANK], [R_HIP, R_KNEE], [R_KNEE, R_ANK],
];
