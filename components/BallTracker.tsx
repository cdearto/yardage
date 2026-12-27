"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { BALL_M, type Ball, type Gray, type Sample, type Track, contrast, findTrack, fitBall, movers, toGray } from "@/lib/balltrack";
import { OwnSwing } from "@/components/OwnSwing";
import { type Launch, analyze, estimate } from "@/lib/flight";
import { seekFrame } from "@/lib/video";

// Measures ball speed and launch angle from one side-on slow-motion clip, in
// the browser: the video is never uploaded. The ball is marked by hand while
// it's at rest; its size (or a marked length) sets the scale. The clip is then
// played to find the moment the ball leaves, and stepped frame by frame from
// there to follow it.

interface Props {
  club: number | null;
  /** Shows a save button on the result; called with the measured launch. */
  onSave?: (launch: Launch) => void;
  saveLabel?: string;
  /** Yards the shot actually went, when a round knows it. */
  actual?: number | null;
}

interface Raw {
  track: Track; // video pixels, video seconds
  frame: number; // seconds between frames in the file
}

type Phase =
  | { kind: "mark" }
  | { kind: "working"; note: string }
  | { kind: "done"; raw: Raw }
  | { kind: "failed"; message: string };

type Rate = "240" | "120" | "real";
type XY = [number, number];

const RATE_KEY = "yardage:tracker:rate";
const MAX_FILM_MS = 90_000;

/** Opens the back camera at the highest frame rate it will give a web page. */
async function fastCamera(): Promise<{ stream: MediaStream; fps: number }> {
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: false,
    video: { facingMode: { ideal: "environment" }, width: { ideal: 1920 }, height: { ideal: 1080 }, frameRate: { ideal: 240 } },
  });
  const cam = stream.getVideoTracks()[0];
  const rate = () => cam.getSettings().frameRate ?? 30;
  const max = cam.getCapabilities?.().frameRate?.max ?? 0;
  // Faster rates are often only offered at a smaller picture; speed matters more here.
  for (const [f, w, h] of [[240, 1920, 1080], [240, 1280, 720], [120, 1920, 1080], [120, 1280, 720], [60, 1920, 1080], [60, 1280, 720]]) {
    if (rate() >= f) break;
    if (max < f) continue;
    try {
      await cam.applyConstraints({ frameRate: { min: f, ideal: f }, width: { ideal: w }, height: { ideal: h } });
    } catch {}
  }
  return { stream, fps: rate() };
}

const AFTER = 28; // frames to follow after impact

class Stop extends Error {}

function grab(v: HTMLVideoElement, c: HTMLCanvasElement, sx: number, sy: number, sw: number, sh: number, dw: number, dh: number): Gray {
  c.width = dw;
  c.height = dh;
  const ctx = c.getContext("2d", { willReadFrequently: true })!;
  ctx.drawImage(v, sx, sy, sw, sh, 0, 0, dw, dh);
  return toGray(ctx.getImageData(0, 0, dw, dh).data, dw, dh);
}

export function BallTracker({ club, onSave, saveLabel = "Save this shot", actual = null }: Props) {
  const [url, setUrl] = useState<string | null>(null);
  const [size, setSize] = useState<{ w: number; h: number; dur: number } | null>(null);
  const [at, setAt] = useState(0);
  const [ball, setBall] = useState<Ball | null>(null);
  const [fitNote, setFitNote] = useState<string | null>(null);
  const [useRef_, setUseRef] = useState(false);
  const [ref, setRef] = useState<XY[]>([]);
  const [refIn, setRefIn] = useState("45");
  const [rate, setRate] = useState<Rate>("240");
  const [phase, setPhase] = useState<Phase>({ kind: "mark" });
  const [saved, setSaved] = useState(false);
  const video = useRef<HTMLVideoElement>(null);
  const loupe = useRef<HTMLCanvasElement>(null);
  const picker = useRef<HTMLInputElement>(null);
  const scratch = useRef<HTMLCanvasElement | null>(null);
  const run = useRef(0);
  const [hand, setHand] = useState<"right" | "left">("right");
  const [cutting, setCutting] = useState(false);
  const [drawing, setDrawing] = useState(false);
  const [lines, setLines] = useState<[XY, XY][]>([]);
  const [draft, setDraft] = useState<[XY, XY] | null>(null);
  const [cam, setCam] = useState<{ stream: MediaStream; fps: number } | null>(null);
  const [filming, setFilming] = useState(false);
  const [camNote, setCamNote] = useState<string | null>(null);
  const [filmedAt, setFilmedAt] = useState<number | null>(null); // frames a second, when filmed here
  const live = useRef<HTMLVideoElement>(null);
  const recorder = useRef<MediaRecorder | null>(null);
  const camRef = useRef<MediaStream | null>(null);

  useEffect(() => {
    try {
      if (localStorage.getItem("yardage:hand") === "left") setHand("left");
      const r = localStorage.getItem(RATE_KEY);
      if (r === "240" || r === "120" || r === "real") setRate(r);
    } catch {}
    return () => {
      run.current++;
      camRef.current?.getTracks().forEach((t) => t.stop());
    };
  }, []);

  useEffect(() => {
    camRef.current = cam?.stream ?? null;
    if (live.current) live.current.srcObject = cam?.stream ?? null;
  }, [cam]);

  function closeCamera() {
    camRef.current?.getTracks().forEach((t) => t.stop());
    setCam(null);
    setFilming(false);
  }

  async function openCamera() {
    setCamNote(null);
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
      return setCamNote("This browser can't film here. Film with the phone's camera in Slo-mo and choose the video instead.");
    }
    try {
      setCam(await fastCamera());
    } catch {
      setCamNote("Couldn't open the camera. Allow camera access for this site, or choose a video instead.");
    }
  }

  function startFilming() {
    if (!cam) return;
    const type = ["video/mp4;codecs=avc1", "video/mp4", "video/webm;codecs=vp9", "video/webm"].find((t) => MediaRecorder.isTypeSupported(t));
    const chunks: Blob[] = [];
    let rec: MediaRecorder;
    try {
      rec = new MediaRecorder(cam.stream, { mimeType: type, videoBitsPerSecond: 16_000_000 });
    } catch {
      return setCamNote("This browser can't record here. Film with the phone's camera in Slo-mo and choose the video instead.");
    }
    const limit = setTimeout(() => rec.state === "recording" && rec.stop(), MAX_FILM_MS);
    rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);
    rec.onstop = () => {
      clearTimeout(limit);
      const fps = cam.fps;
      closeCamera();
      if (chunks.length) choose(new Blob(chunks, { type: rec.mimeType || type }), fps);
    };
    recorder.current = rec;
    rec.start();
    setFilming(true);
  }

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
    setRef([]);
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
    if (useRef_ && ball && ref.length < 2) return setRef([...ref, [x, y]]);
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
    setRef([]);
  }

  async function track() {
    const v = video.current;
    if (!v || !size || !ball) return;
    if (!("requestVideoFrameCallback" in v)) {
      return setPhase({ kind: "failed", message: "This browser can't step through video frames. Try a current Safari or Chrome." });
    }
    const id = ++run.current;
    const live = () => { if (run.current !== id) throw new Stop(); };
    const canvas = (scratch.current ??= document.createElement("canvas"));
    setSaved(false);

    // The ball's own patch at full size, for watching it leave.
    const pad = Math.ceil(ball.r * 2.3) + 1;
    const px = Math.round(ball.x) - pad;
    const py = Math.round(ball.y) - pad;
    const local: Ball = { x: ball.x - px, y: ball.y - py, r: ball.r };
    const patch = () => contrast(grab(v, canvas, px, py, pad * 2, pad * 2, pad * 2, pad * 2), local);

    // Whole frames, shrunk for speed but keeping the ball a few pixels across.
    const longest = Math.max(size.w, size.h);
    const k = Math.min(1, Math.max(960 / longest, 3.5 / ball.r), 1600 / longest);
    const aw = Math.round(size.w * k);
    const ah = Math.round(size.h * k);
    const small: Ball = { x: ball.x * k, y: ball.y * k, r: ball.r * k };

    try {
      const c0 = patch();
      if (Math.abs(c0) < 8) {
        return setPhase({ kind: "failed", message: "The ball doesn't stand out from the ground there. Move to a moment before the swing with the ball in view, and mark it again." });
      }

      let from = v.currentTime;
      let reason = "Couldn't see the ball leave. Check that the circle is on the ball and the clip includes the strike.";
      for (let attempt = 0; attempt < 4; attempt++) {
        setPhase({ kind: "working", note: "Finding the strike…" });
        if (from > 0 && attempt > 0) await seekFrame(v, from);
        live();

        // Play until the ball has been gone from its spot for a quarter second
        // of video. A club waggled over the ball covers it only briefly.
        const hit = await new Promise<{ present: number; gone: number } | null>((resolve) => {
          let present: number | null = null;
          let gone: number | null = null;
          const end = (r: { present: number; gone: number } | null) => {
            v.removeEventListener("ended", onEnded);
            v.pause();
            resolve(r);
          };
          const onEnded = () => end(present != null && gone != null ? { present, gone } : null);
          const look = (_now: number, meta: VideoFrameCallbackMetadata) => {
            if (run.current !== id) return end(null);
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
        live();
        if (!hit) break;

        // Step through the strike one frame at a time.
        setPhase({ kind: "working", note: "Following the ball…" });
        const times: number[] = [];
        const grays: (Gray | null)[] = [];
        const take = async (t: number) => {
          const m = await seekFrame(v, t);
          live();
          if (m == null || (times.length && m <= times[times.length - 1] + 1e-6)) return null;
          times.push(m);
          grays.push(grab(v, canvas, 0, 0, size.w, size.h, aw, ah));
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
            live();
            setAt(v.currentTime);
            // The file's frame interval: the typical gap, averaged over the gaps near it.
            const gaps = times.slice(1).map((t, i) => t - times[i]);
            const mid = [...gaps].sort((a, b) => a - b)[gaps.length >> 1];
            const usual = gaps.filter((g) => Math.abs(g - mid) < mid * 0.4);
            return setPhase({ kind: "done", raw: { track: found, frame: usual.reduce((a, g) => a + g, 0) / usual.length } });
          }
          reason = "Found the strike but couldn't follow the ball. It needs to be filmed in slow motion from the side, with a few metres of flight in the picture.";
        }
        from = hit.gone + 0.3;
      }
      setPhase({ kind: "failed", message: reason });
    } catch (e) {
      v.pause();
      if (!(e instanceof Stop)) setPhase({ kind: "failed", message: "Couldn't read this video in the browser. Try exporting it as MP4." });
    }
  }

  const refLen = Number(refIn);
  const pxPerM =
    useRef_ && ref.length === 2 && refLen > 0
      ? Math.hypot(ref[1][0] - ref[0][0], ref[1][1] - ref[0][1]) / (refLen * 0.0254)
      : ball ? (ball.r * 2) / BALL_M : null;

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

  const busy = phase.kind === "working" || cutting;
  const step = raw?.frame ?? 1 / 30; // one frame, once the file's frame rate is known
  const stroke = size ? Math.max(2, size.w / 400) : 2;
  const plausible = result && result.mph >= 15 && result.mph <= 215 && result.deg > -5;

  return (
    <div className="bt">
      <input ref={picker} type="file" accept="video/mp4,video/quicktime,video/webm,.mov,.mp4" hidden onChange={(e) => choose(e.target.files?.[0] ?? null)} />
      {!url && cam ? (
        <>
          <video ref={live} className="swing-video" autoPlay muted playsInline />
          <p className="small" role="status">
            {filming
              ? "Filming. Hit your shot, then come back and stop. It stops by itself after a minute and a half."
              : `This camera gives the browser ${Math.round(cam.fps)} frames a second.`}
            {!filming && cam.fps < 100 && " That's enough for a rough reading: stand further back, about 5 big steps, so more of the flight is in view. The phone's own Slo-mo is more accurate."}
          </p>
          <div className="drop-actions swing-actions">
            {filming ? (
              <button type="button" className="btn btn-primary" onClick={() => recorder.current?.stop()}>Stop filming</button>
            ) : (
              <>
                <button type="button" className="btn btn-primary" onClick={startFilming}>Start filming</button>
                <button type="button" className="btn btn-quiet" onClick={closeCamera}>Cancel</button>
              </>
            )}
          </div>
          {camNote && <p className="notice notice-error">{camNote}</p>}
        </>
      ) : !url ? (
        <>
          <ul className="tips">
            <li>Side on: camera square to your target line, 3 to 5 big steps away, low to the ground.</li>
            <li>To have the swing analyzed from the same clip, film from the side you face with your whole body and the club in the picture.</li>
            <li>Prop the phone so it stays still, with the ball near the edge of the picture you're hitting away from, so the first few yards of flight are in view.</li>
            <li><b>Film here</b> uses the fastest frame rate your camera gives the browser. A clip from the phone's own camera in <b>Slo-mo</b> is usually faster and more accurate.</li>
          </ul>
          <div className="drop-actions swing-actions">
            <button type="button" className="btn btn-primary" onClick={openCamera}>Film here</button>
            <button type="button" className="btn" onClick={() => picker.current?.click()}>Choose a slo-mo video</button>
          </div>
          {camNote && <p className="notice notice-error">{camNote}</p>}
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
                {useRef_ && ref.map(([x, y], i) => <circle key={i} cx={x} cy={y} r={stroke * 2.5} fill="#ffd60a" stroke="#000" strokeWidth={stroke / 2} />)}
                {useRef_ && ref.length === 2 && <line x1={ref[0][0]} y1={ref[0][1]} x2={ref[1][0]} y2={ref[1][1]} stroke="#ffd60a" strokeWidth={stroke} />}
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
                    <label className="field-inline">
                      <input type="checkbox" checked={useRef_} onChange={(e) => { setUseRef(e.target.checked); setRef([]); }} />
                      <span>Set the scale from a known length instead</span>
                    </label>
                    {useRef_ && (
                      <div className="bt-ref">
                        <p className="small muted">
                          {ref.length < 2
                            ? `Tap ${ref.length ? "the other end" : "one end"} of something of known length lying along your target line by the ball, like a club.`
                            : "Length marked."}
                        </p>
                        <label className="field-inline">
                          <span>Its length</span>
                          <input className="ft-input" inputMode="decimal" value={refIn} onChange={(e) => setRefIn(e.target.value.replace(/[^\d.]/g, ""))} />
                          <span>in</span>
                        </label>
                        {ref.length > 0 && <button type="button" className="btn btn-small btn-quiet" onClick={() => setRef([])}>Mark it again</button>}
                      </div>
                    )}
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
                <button type="button" className="btn btn-primary" disabled={!ball || busy || (useRef_ && (ref.length < 2 || !(refLen > 0)))} onClick={track}>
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
              <FlightChart path={result.flight.path} carry={result.flight.carry} />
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
              {url && (
                <section className="bt-swing" aria-label="Swing analysis">
                  <h3>Analyze the swing too</h3>
                  <p className="small muted">
                    A swing score, the main faults and what to work on, from this same clip. It needs your whole body
                    in the picture, filmed from the side you face.
                  </p>
                  <label className="field-inline">
                    <span>You swing</span>
                    <select
                      value={hand}
                      disabled={cutting}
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
                  <OwnSwing key={`${url}|${hand}`} video={video} view="face_on" hand={hand} impactAt={raw.track.points[0].t} slowed={result.slowed} onBusy={setCutting} />
                </section>
              )}
            </div>
          )}
        </>
      )}
    </div>
  );
}

/** Side view of the modelled flight. */
export function FlightChart({ path, carry }: { path: [number, number][]; carry: number }) {
  const W = 600;
  const H = 150;
  const top = Math.max(...path.map((p) => p[1]), 1);
  const far = Math.max(carry, 1);
  // Same scale on both axes where it fits, so the shape of the flight is true.
  const s = Math.min((W - 20) / far, (H - 30) / (top / 3));
  const x = (yd: number) => 10 + yd * s;
  const y = (ft: number) => H - 20 - (ft / 3) * s;
  return (
    <svg className="bt-flight" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`Estimated flight: ${Math.round(carry)} yards of carry, ${Math.round(top)} feet high.`}>
      <line x1="0" y1={H - 20} x2={W} y2={H - 20} className="bt-ground" />
      <polyline points={path.map((p) => `${x(p[0]).toFixed(1)},${y(p[1]).toFixed(1)}`).join(" ")} className="bt-arc" />
      <circle cx={x(carry)} cy={H - 20} r="4" className="bt-land" />
      <text x={Math.min(W - 4, x(carry))} y={H - 4} textAnchor="end" className="bt-label">{Math.round(carry)} yd</text>
    </svg>
  );
}
