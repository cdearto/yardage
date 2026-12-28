"use client";

import { useEffect, useMemo, useRef, useState, useCallback } from "react";
import { FilmHere } from "@/components/FilmHere";
import { OwnSwing } from "@/components/OwnSwing";
import { BALL_M, type Ball, fitBall } from "@/lib/balltrack";
import { type Launch, analyze, assumedSpin, estimate } from "@/lib/flight";
import { type Followed, FollowError, type Sighted, followBall, followFlight, grab } from "@/lib/followball";
import { camera, fitTrace } from "@/lib/tracer";
import type { SwingReport, View } from "@/lib/swing";

// Measures ball speed and launch angle from one side-on slow-motion clip, in
// the browser: the video is never uploaded. The ball is marked by hand while
// it's at rest, and its size sets the scale. lib/followball.ts then finds the
// strike and follows the ball.

interface Props {
  club: number | null;
  /** Lets the camera screen change the club. */
  onClub?: (club: number | null) => void;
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
  | { kind: "traced"; sighted: Sighted }
  | { kind: "failed"; message: string };

type Rate = "240" | "120" | "real";
type XY = [number, number];

const RATE_KEY = "yardage:tracker:rate";
const RATE_BEHIND_KEY = "yardage:tracker:rate-behind";

export function BallTracker({ club, onClub, onSave, saveLabel = "Save this shot", actual = null, onSwing }: Props) {
  const [url, setUrl] = useState<string | null>(null);
  const [size, setSize] = useState<{ w: number; h: number; dur: number } | null>(null);
  const [at, setAt] = useState(0);
  const [ball, setBall] = useState<Ball | null>(null);
  const [fitNote, setFitNote] = useState<string | null>(null);
  const [rateSide, setRateSide] = useState<Rate>("240");
  const [rateBehind, setRateBehind] = useState<Rate>("real"); // a tracer clip is usually ordinary video
  const [far, setFar] = useState<XY | null>(null); // where the shot was aimed, tapped on the far ground
  const [flightT, setFlightT] = useState<number | null>(null); // seconds after impact while the tracer plays
  const [phase, setPhase] = useState<Phase>({ kind: "mark" });
  const [saved, setSaved] = useState(false);
  const video = useRef<HTMLVideoElement>(null);
  const loupe = useRef<HTMLCanvasElement>(null);
  const picker = useRef<HTMLInputElement>(null);
  const scratch = useRef<HTMLCanvasElement | null>(null);
  const run = useRef(0);
  const playing = useRef(0);
  const [hand, setHand] = useState<"right" | "left">("right");
  const [view, setView] = useState<View>("face_on");
  const [reading, setReading] = useState(false); // the swing analysis is using the video
  const [drawing, setDrawing] = useState(false);
  const [lines, setLines] = useState<[XY, XY][]>([]);
  const [draft, setDraft] = useState<[XY, XY] | null>(null);
  const [filmHere, setFilmHere] = useState(false);
  const closeCamera = useCallback(() => setFilmHere(false), []);
  const [filmedAt, setFilmedAt] = useState<number | null>(null); // frames a second, when filmed here

  useEffect(() => {
    try {
      if (localStorage.getItem("yardage:hand") === "left") setHand("left");
      const r = localStorage.getItem(RATE_KEY);
      if (r === "240" || r === "120" || r === "real") setRateSide(r);
      const b = localStorage.getItem(RATE_BEHIND_KEY);
      if (b === "240" || b === "120" || b === "real") setRateBehind(b);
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
    setFar(null);
    setFlightT(null);
    playing.current++;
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
    if (behind && ball && !far) return setFar([x, y]);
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
      const note = (text: string) => mine() && setPhase({ kind: "working", note: text });
      if (behind) {
        const sighted = await followFlight(v, ball, note, mine);
        if (!sighted || !mine()) return;
        await new Promise<void>((r) => { v.addEventListener("seeked", () => r(), { once: true }); v.currentTime = sighted.impact; });
        setAt(v.currentTime);
        setFlightT(null);
        return setPhase({ kind: "traced", sighted });
      }
      const raw = await followBall(v, ball, note, mine);
      if (!raw || !mine()) return;
      setAt(v.currentTime);
      setPhase({ kind: "done", raw });
    } catch (e) {
      if (mine()) setPhase({ kind: "failed", message: e instanceof FollowError ? e.message : "Couldn't read this video in the browser. Try exporting it as MP4." });
    }
  }

  const behind = view === "down_the_line";
  const rate = behind ? rateBehind : rateSide;
  const pxPerM = ball ? (ball.r * 2) / BALL_M : null;
  // How many times slower than life a file with this frame gap plays.
  const slowBy = (frame: number) => {
    const measured = 1 / frame;
    const fileFps = [24, 25, 30, 50, 60, 120, 240].find((f) => Math.abs(f - measured) < f * 0.05) ?? measured;
    // A clip filmed here is in real time whatever its frame rate.
    return { fileFps, slowed: filmedAt != null || rate === "real" || fileFps >= Number(rate) * 0.75 ? 1 : Number(rate) / fileFps };
  };

  // From behind: the flight that fits where the ball was seen, through a camera
  // placed from the ball's size and the far point.
  const sighted = phase.kind === "traced" ? phase.sighted : null;
  const trace = useMemo(() => {
    if (!sighted || !size || !ball || !far) return null;
    const { fileFps, slowed } = slowBy(sighted.frame);
    const cam = camera(size.w, size.h, ball, { x: far[0], y: far[1] });
    const seen = sighted.samples.map((f) => ({ t: (f.t - sighted.impact) / slowed, blobs: f.blobs }));
    const fit = fitTrace(seen, cam, (l) => assumedSpin(club, l), Math.max(8, Math.max(size.w, size.h) * 0.008));
    return { fit, fileFps, slowed, aim: cam.aim, back: cam.back, up: cam.up };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sighted, size, ball, far, rate, club, filmedAt]);

  /** Plays the clip from just before the strike with the tracer drawing as the ball flies. */
  function playTracer() {
    const v = video.current;
    const fit = trace?.fit;
    if (!v || !sighted || !trace || !fit) return;
    const id = ++playing.current;
    const { slowed } = trace;
    let ended: number | null = null; // when the clip ran out, if it did before the ball landed
    const stop = () => { v.pause(); setFlightT(null); };
    const tick = (mediaTime: number) => {
      if (playing.current !== id) return;
      const t = ended != null ? ended + (performance.now() - endedAt) / 1000 : (mediaTime - sighted.impact) / slowed;
      setFlightT(t);
      if (t > fit.time + 1) return stop();
      if (ended != null) requestAnimationFrame(() => tick(0));
      else v.requestVideoFrameCallback((_n, meta) => tick(meta.mediaTime));
    };
    let endedAt = 0;
    v.addEventListener("ended", () => {
      if (playing.current !== id) return;
      ended = (v.duration - sighted.impact) / slowed;
      endedAt = performance.now();
      requestAnimationFrame(() => tick(0));
    }, { once: true });
    v.playbackRate = 1;
    v.currentTime = Math.max(0, sighted.impact - 0.7 * slowed);
    setFlightT(-0.7);
    v.play().then(() => v.requestVideoFrameCallback((_n, meta) => tick(meta.mediaTime)), stop);
  }

  const raw = phase.kind === "done" ? phase.raw : null;
  const result = useMemo(() => {
    if (!raw || !pxPerM) return null;
    const { fileFps, slowed } = slowBy(raw.frame);
    const { vx, vy } = raw.track;
    const mph = ((Math.hypot(vx, vy) * slowed) / pxPerM) * 2.2369363;
    const deg = (Math.atan2(-vy, Math.abs(vx)) * 180) / Math.PI;
    return { mph, deg, fileFps, slowed, flight: estimate(club, { mph, deg }) };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [raw, pxPerM, rate, club, filmedAt]);

  const busy = phase.kind === "working" || reading;
  const step = raw?.frame ?? sighted?.frame ?? 1 / 30; // one frame, once the file's frame rate is known
  const stroke = size ? Math.max(2, size.w / 400) : 2;
  const plausible = result && result.mph >= 15 && result.mph <= 215 && result.deg > -5;

  return (
    <div className="bt">
      <input ref={picker} type="file" accept="video/mp4,video/quicktime,video/webm,.mov,.mp4" hidden onChange={(e) => choose(e.target.files?.[0] ?? null)} />
      {!url && filmHere ? (
        <FilmHere view={view} onView={setView} club={club} onClub={onClub} onClip={(clip, fps) => { setFilmHere(false); choose(clip, fps); }} onClose={closeCamera} />
      ) : !url ? (
        <>
          <ul className="tips">
            <li>One clip gives you both the ball and the swing. Film side on: camera square to your target line, 3 to 5 big steps away, with your whole body and the club in the picture.</li>
            <li>For a shot tracer, film from behind instead: phone still, a few steps back, with the ball and the sky above your target in the picture. Ordinary video is fine.</li>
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
                {ball && phase.kind !== "done" && phase.kind !== "traced" && <circle cx={ball.x} cy={ball.y} r={ball.r} fill="none" stroke="#ff3b6b" strokeWidth={stroke} />}
                {behind && far && !trace?.fit && (
                  <g stroke="#ffd23f" strokeWidth={stroke} fill="none">
                    <circle cx={far[0]} cy={far[1]} r={stroke * 5} />
                    <line x1={far[0] - stroke * 9} y1={far[1]} x2={far[0] + stroke * 9} y2={far[1]} />
                    <line x1={far[0]} y1={far[1] - stroke * 9} x2={far[0]} y2={far[1] + stroke * 9} />
                  </g>
                )}
                {trace?.fit && (() => {
                  // The line so far, and the yards counted up beside its tip.
                  const all = trace.fit.points;
                  const shown = flightT == null ? all : all.filter((p) => p.t <= flightT);
                  if (!shown.length) return null;
                  const tip = shown[shown.length - 1];
                  const path = shown.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(" ");
                  const unit = size.w / 36;
                  const tx = Math.min(size.w - unit * 4, Math.max(unit, tip.x + unit * 1.2));
                  const ty = Math.min(size.h - unit, Math.max(unit * 3.2, tip.y));
                  return (
                    <g>
                      <polyline points={path} fill="none" stroke="#ff2d55" strokeOpacity=".35" strokeWidth={stroke * 3.2} strokeLinecap="round" strokeLinejoin="round" />
                      <polyline points={path} fill="none" stroke="#ff2d55" strokeWidth={stroke * 1.3} strokeLinecap="round" strokeLinejoin="round" />
                      <text x={tx} y={ty - unit * 1.9} fontSize={unit} fontWeight="700" fill="#fff" fillOpacity=".85" stroke="#000" strokeOpacity=".35" strokeWidth={unit / 14} paintOrder="stroke" letterSpacing={unit / 12}>YDS</text>
                      <text x={tx} y={ty} fontSize={unit * 2.1} fontWeight="800" fill="#fff" stroke="#000" strokeOpacity=".35" strokeWidth={unit / 9} paintOrder="stroke">{Math.round(tip.yd)}</text>
                    </g>
                  );
                })()}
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
                    {behind && (
                      <p className="notice">
                        {far ? "Aim point set. " : "Now tap where you aimed, on the ground far away: the flag, or the far end of the fairway. "}
                        {far && <button type="button" className="btn btn-small btn-quiet" onClick={() => setFar(null)}>Move it</button>}
                      </p>
                    )}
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
            <label className="field">
              <span>Filmed from</span>
              <select
                value={view}
                disabled={busy}
                onChange={(e) => {
                  setView(e.target.value === "down_the_line" ? "down_the_line" : "face_on");
                  setFar(null);
                  setFlightT(null);
                  playing.current++;
                  if (phase.kind === "done" || phase.kind === "traced") setPhase({ kind: "mark" });
                }}
              >
                <option value="face_on">The side (face on): ball speed and launch</option>
                <option value="down_the_line">Behind (down the line): shot tracer</option>
              </select>
            </label>
            {filmedAt != null ? (
              <p className="small muted">Filmed here at {Math.round(filmedAt)} frames a second.</p>
            ) : (
            <label className="field">
              <span>Filmed in</span>
              <select
                value={rate}
                onChange={(e) => {
                  const r = e.target.value as Rate;
                  (behind ? setRateBehind : setRateSide)(r);
                  try {
                    localStorage.setItem(behind ? RATE_BEHIND_KEY : RATE_KEY, r);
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
              {phase.kind !== "done" && phase.kind !== "traced" && (
                <button type="button" className="btn btn-primary" disabled={!ball || busy || (behind && !far)} onClick={track}>
                  {busy ? "Tracking…" : behind ? "Trace this shot" : "Track this shot"}
                </button>
              )}
              {trace?.fit && (
                <button type="button" className="btn btn-primary" disabled={busy} onClick={playTracer}>Play the tracer</button>
              )}
              {(phase.kind === "done" || phase.kind === "traced" || phase.kind === "failed") && (
                <button type="button" className="btn" onClick={() => { playing.current++; setFlightT(null); setPhase({ kind: "mark" }); setSaved(false); }}>Mark it again</button>
              )}
              <button type="button" className="btn btn-quiet" disabled={busy} onClick={() => choose(null)}>Another shot</button>
            </div>
          </div>

          <div aria-live="polite">
            {phase.kind === "working" && <p className="notice">{phase.note}</p>}
            {phase.kind === "failed" && <p className="notice notice-error">{phase.message}</p>}
          </div>

          {sighted && trace && !trace.fit && (
            <p className="notice notice-error">
              Found the strike but couldn't pick the ball out against the sky. It needs to be filmed from behind with the phone
              held still, the ball's flight in the picture, and a ball that stands out from the sky. Also check "Filmed in".
            </p>
          )}
          {trace?.fit && (
            <div className="bt-result">
              <dl className="round-stats">
                <div><dt>Carry, estimated</dt><dd>{Math.round(trace.fit.carry)} <small>yd</small></dd></div>
                <div><dt>Ball speed, estimated</dt><dd>{Math.round(trace.fit.mph)} <small>mph</small></dd></div>
                <div><dt>Launch</dt><dd>{trace.fit.deg.toFixed(0)}°</dd></div>
                <div>
                  <dt>Started</dt>
                  <dd>
                    {Math.abs(trace.fit.side - trace.aim) < 0.75 ? "on line" : <>{Math.abs(trace.fit.side - trace.aim).toFixed(0)}° <small>{trace.fit.side > trace.aim ? "right" : "left"}</small></>}
                  </dd>
                </div>
              </dl>
              <p className="muted small">
                The ball was found in {trace.fit.seen} frames, and the line is the flight that fits them, carried on to where it
                would land in still air on level ground. The phone was worked out to be {trace.back.toFixed(1)} m behind the ball
                and {trace.up.toFixed(1)} m up, from the ball's size and your aim point; if that's well off, so are these numbers.
                Expect the carry to be within about a fifth. It assumes the phone's main 1x camera{" "}
                {club == null ? "and no particular club" : "and this club's usual spin"}.
              </p>
            </div>
          )}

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
                impactAt={raw?.track.points[0].t ?? sighted?.impact}
                slowed={result?.slowed ?? trace?.slowed}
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
