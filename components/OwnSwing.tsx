"use client";

import { type RefObject, useEffect, useRef, useState } from "react";
import { posesAt, snapshot } from "@/lib/pose";
import { type Hand, type PoseFrame, type SwingReport, SwingError, type View, analyzeSwing } from "@/lib/swing";
import { seekFrame } from "@/lib/video";

// Swing analysis worked out on this device from a video already on the page.

interface Props {
  video: RefObject<HTMLVideoElement | null>;
  view: View;
  hand: Hand;
  /** Video time of impact, when the ball tracker has found it. */
  impactAt?: number;
  /** How many times slower than life the clip plays; leave out when unknown. */
  slowed?: number;
  onBusy?: (busy: boolean) => void;
  onDone?: (report: SwingReport) => void;
}

type Phase =
  | { kind: "idle" }
  | { kind: "working"; note: string }
  | { kind: "ready"; report: SwingReport; shots: [string, string][] }
  | { kind: "failed"; message: string };

const SHOTS: [keyof SwingReport["phases"], string][] = [["address", "Address"], ["top", "Top"], ["impact", "Impact"], ["finish", "Finish"]];

export function OwnSwing({ video, view, hand, impactAt, slowed, onBusy, onDone }: Props) {
  const [phase, setPhase] = useState<Phase>({ kind: "idle" });
  const run = useRef(0);

  useEffect(() => () => { run.current++; }, []);

  async function analyze() {
    const v = video.current;
    if (!v) return;
    if (!("requestVideoFrameCallback" in v)) {
      return setPhase({ kind: "failed", message: "This browser can't step through video frames. Try a current Safari or Chrome." });
    }
    const id = ++run.current;
    const alive = () => run.current === id;
    const back = v.currentTime;
    const slow = slowed ?? 1;
    onBusy?.(true);
    v.pause();
    try {
      // With impact known, read the few seconds around it; otherwise the whole clip.
      const from = impactAt != null ? Math.max(0, impactAt - 3.5 * slow) : 0;
      const to = Math.min(v.duration - 0.05, impactAt != null ? impactAt + 2 * slow : v.duration);
      if (to - from > 24 * slow) {
        throw new SwingError("This clip is long. Trim it to one swing, a few seconds either side, and try again.");
      }
      const step = Math.max(slow / 30, (to - from) / 150);
      const times: number[] = [];
      for (let t = from; t < to; t += step) times.push(t);
      const real = (t: number) => t / slow;
      const opts = { impactAt: impactAt != null ? real(impactAt) : undefined, timed: slowed != null };

      setPhase({ kind: "working", note: "Loading the body tracker…" });
      let frames: PoseFrame[] = await posesAt(v, times, real, (p) => alive() && setPhase({ kind: "working", note: `Reading your swing… ${Math.round(p * 90)}%` }), alive);
      if (!alive()) return;
      let report = analyzeSwing(frames, view, hand, opts);

      // The downswing is over in a quarter of a second: look again between the
      // frames around it so the top and impact are placed more finely.
      const a = frames[Math.max(0, report.phases.top - 2)].t * slow;
      const b = frames[Math.min(frames.length - 1, report.phases.impact + 2)].t * slow;
      const extra = times.filter((t) => t >= a && t < b).map((t) => t + step / 2);
      if (extra.length && extra.length < 80) {
        const more = await posesAt(v, extra, real, () => undefined, alive);
        if (!alive()) return;
        const known = new Set(frames.map((f) => f.t));
        frames = [...frames, ...more.filter((f) => !known.has(f.t))].sort((x, y) => x.t - y.t);
        report = analyzeSwing(frames, view, hand, opts);
      }

      const shots: [string, string][] = [];
      for (const [key, label] of SHOTS) {
        const f = frames[report.phases[key]];
        await seekFrame(v, f.t * slow + 1e-4);
        if (!alive()) return;
        shots.push([label, snapshot(v, f.p)]);
      }
      setPhase({ kind: "ready", report, shots });
      onDone?.(report);
    } catch (e) {
      if (alive()) {
        setPhase({
          kind: "failed",
          message: e instanceof SwingError ? e.message : "Couldn't read this swing here. The body tracker may not have loaded; check your connection and try again.",
        });
      }
    } finally {
      if (alive()) {
        v.currentTime = back;
        onBusy?.(false);
      }
    }
  }

  const working = phase.kind === "working";
  const report = phase.kind === "ready" ? phase.report : null;

  return (
    <div className="own-swing">
      {phase.kind !== "ready" && (
        <div className="drop-actions swing-actions">
          <button type="button" className="btn btn-primary" disabled={working} onClick={analyze}>
            {working ? "Working…" : "Analyze this swing"}
          </button>
        </div>
      )}
      <div aria-live="polite">
        {working && <p className="notice">{phase.note}</p>}
        {phase.kind === "failed" && <p className="notice notice-error">{phase.message}</p>}
      </div>
      {report && phase.kind === "ready" && (
        <>
          <dl className="round-stats">
            <div><dt>Swing score</dt><dd>{report.score}</dd></div>
            {report.facts.slice(0, 1).map(([k, val]) => <div key={k}><dt>{k}</dt><dd>{val}</dd></div>)}
          </dl>
          <div className="own-shots">
            {phase.shots.map(([label, src]) => (
              <figure key={label}>
                <img src={src} alt={`${label}, with your body position drawn on`} />
                <figcaption>{label}</figcaption>
              </figure>
            ))}
          </div>
          <section className="result">
            <h3>What to work on</h3>
            {report.findings.length ? (
              <ol className="own-findings">
                {report.findings.map((f) => (
                  <li key={f.title}>
                    <b>{f.title}</b>
                    <span>{f.detail}</span>
                    <span className="own-tip">Try: {f.tip}</span>
                  </li>
                ))}
              </ol>
            ) : (
              <p>Nothing stood out in what this camera angle can show.</p>
            )}
          </section>
          {report.good.length > 0 && (
            <section className="result">
              <h3>What's working</h3>
              <ul className="tips">{report.good.map((g) => <li key={g}>{g}</li>)}</ul>
            </section>
          )}
          <section className="result">
            <h3>Measurements</h3>
            <dl className="facts facts-stack">
              {report.facts.map(([k, val]) => <div key={k}><dt>{k}</dt><dd>{val}</dd></div>)}
            </dl>
          </section>
          <p className="muted small">
            Worked out on this device from the positions of your joints; the video wasn't sent anywhere. The score is this
            app's own scale: it starts high and comes down for each finding. One camera gives a flat picture, so turns are
            rough and anything towards or away from the camera can't be seen.
          </p>
          <div className="drop-actions swing-actions">
            <button type="button" className="btn btn-small" onClick={() => setPhase({ kind: "idle" })}>Analyze again</button>
          </div>
        </>
      )}
    </div>
  );
}
