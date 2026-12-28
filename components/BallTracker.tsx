"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { FilmHere } from "@/components/FilmHere";
import { OwnSwing } from "@/components/OwnSwing";
import { BALL_M, type Ball, fitBall } from "@/lib/balltrack";
import { type Launch, analyze, estimate } from "@/lib/flight";
import { type Followed, FollowError, followBall, grab } from "@/lib/followball";
import type { SwingReport, View } from "@/lib/swing";

// Measures ball speed and launch angle from one side-on slow-motion clip, in
// the browser: the video is never uploaded. The ball is marked by hand while
// it's at rest, and its size sets the scale. lib/followball.ts then finds the
// strike and follows the ball.

interface Props {
  club: number | null;
  /** Shows a save button on the result; called with the measured launch. */
  onSave?: (launch: Launch) => void;
  saveLabel?: string;
  /** Yards the shot actually went, when a round knows it. */
  actual?: number | null;
  /** Called when a swing analysis finishes. */
  onSwing?: (report: SwingReport, view: View) => void;
}

type Phase =
  | { kind: "mark" }
  | { kind: "working"; note: string }
  | { kind: "done"; raw: Followed }
  | { kind: "failed"; message: string };

type Rate = "240" | "120" | "real";
type XY = [number, number];

const RATE_KEY = "yardage:tracker:rate";

export function BallTracker({ club, onSave, saveLabel = "Save this shot", actual = null, onSwing }: Props) {
  const [url, setUrl] = useState<string | null>(null);
  const [size, setSize] = useState<{ w: number; h: number; dur: number } | null>(null);
  const [at, setAt] = useState(0);
  const [ball, setBall] = useState<Ball | null>(null);
  const [fitNote, setFitNote] = useState<string | null>(null);
  const [rate, setRate] = useState<Rate>("240");
  const [phase, setPhase] = useState<Phase>({ kind: "mark" });
  const [saved, setSaved] = useState(false);
  const video = useRef<HTMLVideoElement>(null);
  const loupe = useRef<HTMLCanvasElement>(null);
  const picker = useRef<HTMLInputElement>(null);
  const scratch = useRef<HTMLCanvasElement | null>(null);
  const run = useRef(0);
  const [hand, setHand] = useState<"right" | "left">("right");
  const [view, setView] = useState<View>("face_on");
  const [reading, setReading] = useState(false); // the swing analysis is using the video
  const [drawing, setDrawing] = useState(false);
  const [lines, setLines] = useState<[XY, XY][]>([]);
  const [draft, setDraft] = useState<[XY, XY] | null>(null);
  const [filmHere, setFilmHere] = useState(false);
  const [filmedAt, setFilmedAt] = useState<number | null>(null); // frames a second, when filmed here

  useEffect(() => {
    try {
      if (localStorage.getItem("yardage:hand") === "left") setHand("left");
      const r = localStorage.getItem(RATE_KEY);
      if (r === "240" || r === "120" || r === "real") setRate(r);
    } catch {}
    return () => {
      run.current++;
    };
  }, []);

  useEffect(() => () => { if (url) URL.revokeObjectURL(url); }, [url]);

  // The zoomed view of the marked ball, so the circle can be checked on a phone.
  useEffect(() => {
    const v = video.current;
    const c = loupe.current;
    if (!v || !c || !ball || phase.kind !== "mark") return;
    const span = ball.r * 6;
    const ctx = c.getContext("2d")!;
    ctx.drawImage(v, ball.x - span / 2, ball.y - span / 2, span, span, 0, 0, c.width, c.height);
    ctx.strokeStyle = "#ff3b6b";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(c.width / 2, c.height / 2, (ball.r / span) * c.width, 0, Math.PI * 2);
    ctx.stroke();
  }, [ball, phase.kind, at]);

  function choose(file: Blob | null, filmedHere: number | null = null) {
    run.current++;
    setFilmedAt(file ? filmedHere : null);
    setUrl(file ? URL.createObjectURL(file) : null);
    setSize(null);
    setBall(null);
    setFitNote(null);
    setSaved(false);
    setAt(0);
    setLines([]);
    setDraft(null);
    setPhase({ kind: "mark" });
  }

  const spot = (e: React.MouseEvent<SVGSVGElement>): XY => {
    const box = e.currentTarget.getBoundingClientRect();
    return [((e.clientX - box.left) / box.width) * size!.w, ((e.clientY - box.top) / box.height) * size!.h];
  };

  function seek(t: number) {
    const v = video.current;
    if (!v || !size) return;
    const to = Math.min(Math.max(0, t), size.dur - 0.05);
    setAt(to);
    v.currentTime = to;
  }

  function tap(e: React.MouseEvent<SVGSVGElement>) {
    const v = video.current;
    if (!v || !size || phase.kind !== "mark" || drawing) return;
    const [x, y] = spot(e);
    const span = Math.round(Math.min(240, Math.max(80, size.w * 0.12)));
    const sx = Math.round(x - span / 2);
    const sy = Math.round(y - span / 2);
    scratch.current ??= document.createElement("canvas");
    let found: Ball | null = null;
    try {
      found = fitBall(grab(v, scratch.current, sx, sy, span, span, span, span), x - sx, y - sy);
    } catch {}
    setBall(found ? { x: found.x + sx, y: found.y + sy, r: found.r } : { x, y, r: Math.max(4, size.w * 0.007) });
    setFitNote(found ? null : "Couldn't outline the ball there. Tap it again, or size the circle to fit it.");
  }

  async function track() {
    const v = video.current;
    if (!v || !ball) return;
    if (!("requestVideoFrameCallback" in v)) {
      return setPhase({ kind: "failed", message: "This browser can't step through video frames. Try a current Safari or Chrome." });
    }
    const id = ++run.current;
    const mine = () => run.current === id;
    setSaved(false);
    try {
      const raw = await followBall(v, ball, (note) => mine() && setPhase({ kind: "working", note }), mine);
      if (!raw || !mine()) return;
      setAt(v.currentTime);
      setPhase({ kind: "done", raw });
    } catch (e) {
      if (mine()) setPhase({ kind: "failed", message: e instanceof FollowError ? e.message : "Couldn't read this video in the browser. Try exporting it as MP4." });
    }
  }

  const pxPerM = ball ? (ball.r * 2) / BALL_M : null;

  const raw = phase.kind === "done" ? phase.raw : null;
  const result = useMemo(() => {
    if (!raw || !pxPerM) return null;
    const measured = 1 / raw.frame;
    const fileFps = [24, 25, 30, 50, 60, 120, 240].find((f) => Math.abs(f - measured) < f * 0.05) ?? measured;
    // A clip filmed here is in real time whatever its frame rate.
    const slowed = filmedAt != null || rate === "real" || fileFps >= Number(rate) * 0.75 ? 1 : Number(rate) / fileFps;
    const { vx, vy } = raw.track;
    const mph = ((Math.hypot(vx, vy) * slowed) / pxPerM) * 2.2369363;
    const deg = (Math.atan2(-vy, Math.abs(vx)) * 180) / Math.PI;
    return { mph, deg, fileFps, slowed, flight: estimate(club, { mph, deg }) };
  }, [raw, pxPerM, rate, club, filmedAt]);

  const busy = phase.kind === "working" || reading;
  const step = raw?.frame ?? 1 / 30; // one frame, once the file's frame rate is known
  const stroke = size ? Math.max(2, size.w / 400) : 2;
  const plausible = result && result.mph >= 15 && result.mph <= 215 && result.deg > -5;

  return (
    <div className="bt">
      <input ref={picker} type="file" accept="video/mp4,video/quicktime,video/webm,.mov,.mp4" hidden onChange={(e) => choose(e.target.files?.[0] ?? null)} />
      {!url && filmHere ? (
        <FilmHere onClip={(clip, fps) => { setFilmHere(false); choose(clip, fps); }} onClose={() => setFilmHere(false)} />
      ) : !url ? (
        <>
          <ul className="tips">
            <li>One clip gives you both the ball and the swing. Film side on: camera square to your target line, 3 to 5 big steps away, with your whole body and the club in the picture.</li>
            <li>For the swing alone, a clip from down the line (behind your hands) works too.</li>
            <li>Prop the phone so it stays still, with the ball near the edge of the picture you're hitting away from, so the first few yards of flight are in view.</li>
            <li><b>Film here</b> uses the fastest frame rate your camera gives the browser. A clip from the phone's own camera in <b>Slo-mo</b> is usually faster and more accurate.</li>
          </ul>
          <div className="drop-actions swing-actions">
            <button type="button" className="btn btn-primary" onClick={() => setFilmHere(true)}>Film here</button>
            <button type="button" className="btn" onClick={() => picker.current?.click()}>Choose a video</button>
          </div>
          <p className="muted small">The video stays on your phone. It's measured in this browser and never uploaded.</p>
        </>
      ) : (
        <>
          <div className="bt-stage" style={size ? { width: `min(100%, calc(70vh * ${size.w / size.h}))`, aspectRatio: `${size.w} / ${size.h}` } : undefined}>
            <video
              ref={video}
              src={url}
              muted
              playsInline
              preload="auto"
              onLoadedMetadata={(e) => {
                const v = e.currentTarget;
                const ready = () => {
                  setSize({ w: v.videoWidth, h: v.videoHeight, dur: v.duration });
                  v.currentTime = 0.001; // makes phones draw the first frame
                };
                if (Number.isFinite(v.duration)) return ready();
                // Some recordings made in the browser don't state their length until played to the end.
                const known = () => {
                  if (!Number.isFinite(v.duration)) return;
                  v.removeEventListener("durationchange", known);
                  ready();
                };
                v.addEventListener("durationchange", known);
                v.currentTime = 1e9;
              }}
              onSeeked={(e) => !busy && setAt(e.currentTarget.currentTime)}
              onError={() => setPhase({ kind: "failed", message: "This browser can't play that video. Try exporting it as MP4." })}
            />
            {size && (
              <svg
                viewBox={`0 0 ${size.w} ${size.h}`}
                onClick={tap}
                onPointerDown={(e) => {
                  if (!drawing || busy) return;
                  e.currentTarget.setPointerCapture(e.pointerId);
                  const p = spot(e);
                  setDraft([p, p]);
                }}
                onPointerMove={(e) => draft && setDraft([draft[0], spot(e)])}
                onPointerUp={() => {
                  if (draft && Math.hypot(draft[1][0] - draft[0][0], draft[1][1] - draft[0][1]) > size.w * 0.02) setLines([...lines, draft]);
                  setDraft(null);
                }}
                onPointerCancel={() => setDraft(null)}
                className={drawing ? "drawing" : phase.kind === "mark" ? "pickable" : undefined}
                role="img"
                aria-label={drawing ? "Video frame. Drag to draw a line." : "Video frame. Tap the ball to mark it."}
              >
                {ball && phase.kind !== "done" && <circle cx={ball.x} cy={ball.y} r={ball.r} fill="none" stroke="#ff3b6b" strokeWidth={stroke} />}
                {raw && ball && (() => {
                  const pts = raw.track.points;
                  const end = pts[pts.length - 1];
                  return (
                    <g>
                      <line x1={ball.x} y1={ball.y} x2={end.x} y2={end.y} stroke="#000" strokeOpacity=".5" strokeWidth={stroke * 2.2} strokeLinecap="round" />
                      <line x1={ball.x} y1={ball.y} x2={end.x} y2={end.y} stroke="#ff3b6b" strokeWidth={stroke * 1.2} strokeLinecap="round" />
                      {pts.map((p) => <circle key={p.t} cx={p.x} cy={p.y} r={ball.r} fill="none" stroke="#fff" strokeWidth={stroke * 0.8} />)}
                      <circle cx={ball.x} cy={ball.y} r={ball.r} fill="none" stroke="#ff3b6b" strokeWidth={stroke} />
                    </g>
                  );
                })()}
                {[...lines, ...(draft ? [draft] : [])].map(([a, b], i) => {
                  // Angle from level, 0 to 90 degrees.
                  const tilt = (Math.atan2(Math.abs(b[1] - a[1]), Math.abs(b[0] - a[0])) * 180) / Math.PI;
                  return (
                    <g key={i}>
                      <line x1={a[0]} y1={a[1]} x2={b[0]} y2={b[1]} stroke="#000" strokeOpacity=".55" strokeWidth={stroke * 2.2} strokeLinecap="round" />
                      <line x1={a[0]} y1={a[1]} x2={b[0]} y2={b[1]} stroke="#ffd60a" strokeWidth={stroke * 1.1} strokeLinecap="round" />
                      <text x={(a[0] + b[0]) / 2} y={(a[1] + b[1]) / 2 - stroke * 5} textAnchor="middle" fontSize={size.w / 32} fontWeight="700" fill="#ffd60a" stroke="#000" strokeWidth={size.w / 320} paintOrder="stroke">
                        {Math.round(tilt)}°
                      </text>
                    </g>
                  );
                })}
              </svg>
            )}
          </div>

          {size && !busy && (
            <div className="bt-controls">
              <div className="bt-scrub">
                <button type="button" className="btn btn-small" aria-label="Back one frame" onClick={() => seek(at - step)}>‹</button>
                <label className="field">
                  <span>{phase.kind === "mark" && !drawing ? "Find a moment before the swing, ball at rest" : "Move through the video"}</span>
                  <input type="range" min={0} max={Math.max(0.01, size.dur - 0.05)} step={0.001} value={at} onChange={(e) => seek(Number(e.target.value))} />
                </label>
                <button type="button" className="btn btn-small" aria-label="Forward one frame" onClick={() => seek(at + step)}>›</button>
              </div>
              <div className="drop-actions swing-actions">
                <button type="button" className="chip" aria-pressed={drawing} onClick={() => { setDrawing(!drawing); setDraft(null); }}>
                  {drawing ? "Drawing lines: drag on the picture" : "Draw lines"}
                </button>
                {lines.length > 0 && (
                  <>
                    <button type="button" className="btn btn-small btn-quiet" onClick={() => setLines(lines.slice(0, -1))}>Undo line</button>
                    <button type="button" className="btn btn-small btn-quiet" onClick={() => setLines([])}>Clear lines</button>
                  </>
                )}
              </div>
              {drawing && (
                <p className="muted small">
                  Lines stay put as you move through the video, so you can check the club, your spine or your head against them. Each shows its angle from level.
                </p>
              )}
            </div>
          )}

          {phase.kind === "mark" && size && !drawing && (
            <div className="bt-controls">
              {!ball ? (
                <p className="notice">Now tap the ball in the picture.</p>
              ) : (
                <div className="bt-mark">
                  <canvas ref={loupe} width={160} height={160} className="bt-loupe" aria-label="Close-up of the marked ball" />
                  <div className="bt-mark-side">
                    <p className="small">{fitNote ?? "The circle should sit on the edge of the ball. Its size sets the scale, so a snug fit matters."}</p>
                    <div className="stepper" role="group" aria-label="Circle size">
                      <button type="button" className="btn btn-small" aria-label="Smaller circle" onClick={() => setBall({ ...ball, r: Math.max(2, ball.r * 0.95) })}>−</button>
                      <span className="stepper-label">Circle size</span>
                      <button type="button" className="btn btn-small" aria-label="Bigger circle" onClick={() => setBall({ ...ball, r: ball.r * 1.05 })}>+</button>
                    </div>
                  </div>
                </div>
              )}
            </div>
          )}

          <div className="bt-controls">
            {filmedAt != null ? (
              <p className="small muted">Filmed here at {Math.round(filmedAt)} frames a second.</p>
            ) : (
            <label className="field">
              <span>Filmed in</span>
              <select
                value={rate}
                onChange={(e) => {
                  const r = e.target.value as Rate;
                  setRate(r);
                  try {
                    localStorage.setItem(RATE_KEY, r);
                  } catch {}
                }}
              >
                <option value="240">Slo-mo, 240 frames a second</option>
                <option value="120">Slo-mo, 120 frames a second</option>
                <option value="real">Regular video, not slowed</option>
              </select>
            </label>
            )}
            <div className="drop-actions swing-actions">
              {phase.kind !== "done" && (
                <button type="button" className="btn btn-primary" disabled={!ball || busy} onClick={track}>
                  {busy ? "Tracking…" : "Track this shot"}
                </button>
              )}
              {(phase.kind === "done" || phase.kind === "failed") && (
                <button type="button" className="btn" onClick={() => { setPhase({ kind: "mark" }); setSaved(false); }}>Mark it again</button>
              )}
              <button type="button" className="btn btn-quiet" disabled={busy} onClick={() => choose(null)}>Another shot</button>
            </div>
          </div>

          <div aria-live="polite">
            {phase.kind === "working" && <p className="notice">{phase.note}</p>}
            {phase.kind === "failed" && <p className="notice notice-error">{phase.message}</p>}
          </div>

          {result && raw && (
            <div className="bt-result">
              <dl className="round-stats">
                <div><dt>Ball speed</dt><dd>{Math.round(result.mph)} <small>mph</small></dd></div>
                <div><dt>Launch</dt><dd>{result.deg.toFixed(1)}°</dd></div>
                <div><dt>Carry, estimated</dt><dd>{Math.round(result.flight.carry)} <small>yd</small></dd></div>
                <div><dt>Peak height</dt><dd>{Math.round(result.flight.apex)} <small>ft</small></dd></div>
              </dl>
              {!plausible && (
                <p className="notice notice-error">
                  That doesn't look like a golf shot. Check {filmedAt != null ? "" : '"Filmed in" above matches how the clip was shot, and '}that the circle fits the ball.
                </p>
              )}
              {plausible && (
                <section className="bt-reading" aria-label="What this shot says">
                  <h3>What this shot says</h3>
                  <ul className="tips">
                    {analyze(club, result, actual).map((line) => <li key={line}>{line}</li>)}
                  </ul>
                </section>
              )}
              <p className="muted small">
                Speed and launch angle are measured from {raw.track.points.length} frames of ball flight. The file plays at{" "}
                {Math.round(result.fileFps)} frames a second{result.slowed > 1.01 ? `, read as slowed ${+result.slowed.toFixed(1)}×` : ""}. Carry is
                worked out for still air and level ground, assuming {result.flight.spin.toLocaleString()} rpm of backspin
                {club == null ? " (no club chosen)" : " for this club"}; a camera can't see spin or curve.
              </p>
              {onSave && plausible && (
                <div className="drop-actions swing-actions">
                  <button type="button" className="btn btn-primary" disabled={saved} onClick={() => { onSave({ mph: Math.round(result.mph * 10) / 10, deg: Math.round(result.deg * 10) / 10 }); setSaved(true); }}>
                    {saved ? "Saved" : saveLabel}
                  </button>
                </div>
              )}
            </div>
          )}

          {size && (
            <section className="bt-swing" aria-label="Swing analysis">
              <h3>The swing</h3>
              <p className="small muted">
                The main faults and what to work on, from this same clip. It needs your whole body in the picture.
                {raw ? " The strike the tracker found is used as impact." : " It works without tracking the ball, and from either camera angle."}
              </p>
              <div className="controls">
                <label className="field">
                  <span>Camera angle</span>
                  <select value={view} disabled={reading} onChange={(e) => setView(e.target.value === "down_the_line" ? "down_the_line" : "face_on")}>
                    <option value="face_on">Face on (side on to the target line)</option>
                    <option value="down_the_line">Down the line (behind your hands)</option>
                  </select>
                </label>
                <label className="field">
                  <span>You swing</span>
                  <select
                    value={hand}
                    disabled={reading}
                    onChange={(e) => {
                      const h = e.target.value === "left" ? "left" : "right";
                      setHand(h);
                      try {
                        localStorage.setItem("yardage:hand", h);
                      } catch {}
                    }}
                  >
                    <option value="right">Right-handed</option>
                    <option value="left">Left-handed</option>
                  </select>
                </label>
              </div>
              <OwnSwing
                key={`${url}|${hand}|${view}`}
                video={video}
                view={view}
                hand={hand}
                impactAt={raw?.track.points[0].t}
                slowed={result?.slowed}
                onBusy={setReading}
                onDone={(report) => onSwing?.(report, view)}
              />
            </section>
          )}
        </>
      )}
    </div>
  );
}
