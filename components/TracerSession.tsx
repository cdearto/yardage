"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { fastCamera } from "@/components/FilmHere";
import { OwnSwing } from "@/components/OwnSwing";
import { TracerLine } from "@/components/TracerLine";
import { BAG_GROUPS, clubName } from "@/lib/arccos";
import { type Ball, type Gray, type Sample, contrast, fitBall } from "@/lib/balltrack";
import { findBall } from "@/lib/findball";
import { assumedSpin, speedRange } from "@/lib/flight";
import { grab } from "@/lib/followball";
import { type ShotClip, clipIds, deleteClip, getClip, putClip } from "@/lib/shotstore";
import { type Trace, camera, fitTrace, specks } from "@/lib/tracer";

// A hands-free session, set up the way a launch monitor is: the phone goes
// behind the ball pointing at the target, lined up once against guides on the
// screen. After that every shot is caught by itself: the ball is found where
// it sits, the strike is noticed when it leaves, and the flight is read from
// the camera as it happens, so the result is up a moment after the ball lands
// out of view. Each shot's clip is kept so it can be watched again.

/** Where the guides sit, as fractions of the picture. */
const HORIZON = 0.4; // the far ground goes on this line
const ZONE = { x0: 0.3, x1: 0.7, y0: 0.46, y1: 0.93 }; // the ball goes in here

const KEY = "yardage:tracer-shots";
const FLIGHT_S = 2.6; // how long the ball is watched after the strike

export interface TracedShot {
  at: number; // when, ms
  club: number | null;
  carry: number; // yards
  mph: number;
  deg: number;
  side: number; // degrees right (+) or left (-) of where the phone pointed
  missed?: boolean; // filmed, but the flight couldn't be traced
}

type Status = "opening" | "looking" | "ready" | "away";

const sideWords = (side: number) => (Math.abs(side) < 0.75 ? "On line" : `${Math.abs(side).toFixed(0)}° ${side > 0 ? "right" : "left"}`);
const when = (at: number) => new Date(at).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

/** How the ball's own patch of the picture reads right now. */
function patchContrast(v: HTMLVideoElement, c: HTMLCanvasElement, ball: Ball) {
  const pad = Math.ceil(ball.r * 2.3) + 1;
  const px = Math.round(ball.x) - pad, py = Math.round(ball.y) - pad;
  return contrast(grab(v, c, px, py, pad * 2, pad * 2, pad * 2, pad * 2), { x: ball.x - px, y: ball.y - py, r: ball.r });
}

/** Resolves on the event, or after `ms` if it never comes. */
const until = (el: HTMLVideoElement, event: string, ms = 2500) =>
  new Promise<boolean>((resolve) => {
    const done = (ok: boolean) => { clearTimeout(timer); el.removeEventListener(event, yes); resolve(ok); };
    const yes = () => done(true);
    const timer = setTimeout(() => done(false), ms);
    el.addEventListener(event, yes);
  });

function Camera({ club, onClub, onShot, onClose }: { club: number | null; onClub: (c: number | null) => void; onShot: (s: TracedShot) => void; onClose: () => void }) {
  const [cam, setCam] = useState<{ stream: MediaStream; fps: number } | null>(null);
  const [size, setSize] = useState<{ w: number; h: number } | null>(null);
  const [status, setStatus] = useState<Status>("opening");
  const [ball, setBall] = useState<Ball | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [working, setWorking] = useState(false);
  const [last, setLast] = useState<TracedShot | null>(null);
  const [count, setCount] = useState(0);
  const [missed, setMissed] = useState(false);
  const [shaky, setShaky] = useState(false);
  const [replay, setReplay] = useState<{ trace: Trace; t: number | null } | null>(null);
  const live = useRef<HTMLVideoElement>(null);
  const again = useRef<HTMLVideoElement>(null); // the last clip, replayed
  const clubRef = useRef(club);
  clubRef.current = club;
  const shotRef = useRef(onShot);
  shotRef.current = onShot;
  const pick = useRef<((x: number, y: number) => void) | null>(null);

  useEffect(() => {
    let stream: MediaStream | null = null;
    let gone = false;
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
      setNote("This browser can't run a session. Film a clip with the phone's camera and choose the video instead.");
      return;
    }
    fastCamera().then(
      (c) => {
        stream = c.stream;
        if (gone) return stream.getTracks().forEach((t) => t.stop());
        setCam(c);
      },
      () => setNote("Couldn't open the camera. Allow camera access for this site, or choose a video instead."),
    );
    return () => {
      gone = true;
      stream?.getTracks().forEach((t) => t.stop());
    };
  }, []);

  useEffect(() => {
    const was = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const key = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", key);
    return () => {
      document.body.style.overflow = was;
      window.removeEventListener("keydown", key);
    };
  }, [onClose]);

  // The whole session: watch for the ball, film while it's there, read the flight as it happens.
  useEffect(() => {
    const v = live.current;
    const clip = again.current;
    if (!cam || !v || !clip) return;
    const a: HTMLVideoElement = clip;
    v.srcObject = cam.stream;
    let dead = false;
    const scratch = document.createElement("canvas");
    const zoneCanvas = document.createElement("canvas");
    const whole = document.createElement("canvas");
    const type = ["video/mp4;codecs=avc1", "video/mp4", "video/webm;codecs=vp9", "video/webm"].find((t) => MediaRecorder.isTypeSupported(t));

    interface Flight { impact: number; samples: Sample[]; ball: Ball; ref: Gray; k: number; thresh: number; maxArea: number }
    interface Take { at: number; club: number | null; trace: Trace | null; impact: number; ball: Ball; w: number; h: number }

    let lock: { ball: Ball; c0: number } | null = null;
    let goneSince: number | null = null; // when the ball left its spot, ms
    let lastSeen = 0; // the last frame the ball was in its spot, ms
    let ref: { g: Gray; at: number; k: number } | null = null; // the whole picture with the ball at rest
    let flight: Flight | null = null;
    let rec: { r: MediaRecorder; chunks: Blob[]; began: number; keep: Take | null } | null = null;
    let seen: { ball: Ball; times: number } | null = null; // a ball seen in the same place on successive looks
    let held: (Take & { clip: Blob }) | null = null; // a clip with no traced flight, kept back until it's clear the ball really went
    let heldTimer: ReturnType<typeof setTimeout> | undefined;
    let relocks: number[] = [];
    let shown: Status = "opening";
    let replaying = 0;
    const say = (s: Status) => { if (s !== shown) { shown = s; setStatus(s); } };

    // The picture as brightness, a little smaller than life: the ball in flight is only a pixel or two.
    const picture = () => {
      const k = Math.min(1, 1600 / Math.max(v.videoWidth, v.videoHeight));
      return { g: grab(v, whole, 0, 0, v.videoWidth, v.videoHeight, Math.round(v.videoWidth * k), Math.round(v.videoHeight * k)), k };
    };

    const film = () => {
      if (rec || !lock) return;
      try {
        const r = new MediaRecorder(cam.stream, { mimeType: type, videoBitsPerSecond: 8_000_000 });
        const mine = { r, chunks: [] as Blob[], began: performance.now(), keep: null as Take | null };
        r.ondataavailable = (e) => e.data.size && mine.chunks.push(e.data);
        r.onstop = () => {
          if (dead || !mine.keep || !mine.chunks.length) return;
          void filmed({ ...mine.keep, clip: new Blob(mine.chunks, { type: r.mimeType || type }) });
        };
        r.start();
        rec = mine;
      } catch {
        setNote("This browser can't record here. Film a clip with the phone's camera and choose the video instead.");
      }
    };
    const cut = (keep: Take | null) => {
      if (!rec) return;
      rec.keep = keep;
      if (rec.r.state !== "inactive") rec.r.stop();
      rec = null;
    };

    const setLock = (b: Ball) => {
      const c0 = patchContrast(v, scratch, b);
      if (Math.abs(c0) < 8) return;
      // A ball that keeps being found afresh means the picture is moving.
      const now = performance.now();
      relocks = [...relocks.filter((t) => now - t < 12_000), now];
      setShaky(relocks.length >= 4);
      cut(null);
      lock = { ball: b, c0 };
      goneSince = null;
      flight = null;
      ref = null;
      setBall(b);
      setMissed(false);
    };
    pick.current = (x, y) => {
      const span = Math.round(Math.min(240, Math.max(80, v.videoWidth * 0.12)));
      const sx = Math.round(x - span / 2), sy = Math.round(y - span / 2);
      const found = fitBall(grab(v, scratch, sx, sy, span, span, span, span), x - sx, y - sy);
      if (found) setLock({ x: found.x + sx, y: found.y + sy, r: found.r });
    };

    const save = (t: Take & { clip: Blob }) => {
      putClip({ at: t.at, clip: t.clip, impact: t.impact, trace: t.trace, w: t.w, h: t.h }).catch(() => undefined);
      if (!t.trace) shotRef.current({ at: t.at, club: t.club, carry: 0, mph: 0, deg: 0, side: 0, missed: true });
    };
    const letGo = (keep: boolean) => {
      clearTimeout(heldTimer);
      if (held && keep) save(held);
      held = null;
    };

    // The flight is over: fit it, show it, and hand the clip on.
    const land = (f: Flight, now: number) => {
      const w = v.videoWidth, h = v.videoHeight;
      const lens = camera(w, h, f.ball, { x: w / 2, y: h * HORIZON });
      const club = clubRef.current;
      setWorking(true);
      // Let the screen say so before the sums start.
      setTimeout(() => {
        if (dead) return;
        // The strike is only known to within a frame, so the fit is left to find the moment.
        const gaps = f.samples.slice(1).map((s, i) => s.t - f.samples[i].t).sort((a, b) => a - b);
        const gap = gaps.length ? gaps[gaps.length >> 1] : 1 / 30;
        const trace = fitTrace(f.samples, lens, (l) => assumedSpin(club, l), Math.max(8, Math.max(w, h) * 0.008), { slack: Math.min(0.05, gap), mph: speedRange(club) });
        setWorking(false);
        const at = Date.now();
        if (trace) {
          const shot: TracedShot = { at, club, carry: trace.carry, mph: trace.mph, deg: trace.deg, side: trace.side - lens.aim };
          shotRef.current(shot);
          setLast(shot);
          setCount((n) => n + 1);
          setMissed(false);
        } else {
          setMissed(true);
        }
        // The clip, with where the strike falls in it.
        const began = rec?.began ?? now;
        cut({ at, club, trace, impact: Math.max(0, (f.impact - began) / 1000), ball: f.ball, w, h });
      }, 30);
    };

    // Every frame: is the ball still in its spot? Once it has gone, note every small thing that moved.
    const frame = (stamp: number, meta: VideoFrameCallbackMetadata) => {
      if (dead) return;
      if (lock && v.videoWidth) {
        const now = (meta as { captureTime?: number }).captureTime ?? stamp;
        if (patchContrast(v, scratch, lock.ball) / lock.c0 >= 0.5) {
          goneSince = null;
          flight = null; // it came back: only the club passing over it
          lastSeen = now;
          if (held) letGo(false); // and so was the last one
          if (!ref || now - ref.at > 250) ref = { ...picture(), at: now };
          // Start afresh now and then so a long wait doesn't make a long clip.
          if (rec && performance.now() - rec.began > 20_000) cut(null);
          film();
          say("ready");
        } else {
          goneSince ??= now;
          if (!flight && ref && rec && now - lastSeen < 200) {
            const k = ref.k;
            flight = {
              impact: (lastSeen + now) / 2, samples: [], ball: lock.ball, ref: ref.g, k,
              // Close to the camera the ball is a streak several balls long, and those first frames matter most.
              thresh: Math.max(10, 0.12 * Math.abs(lock.c0)), maxArea: Math.max(40, Math.PI * (lock.ball.r * k) ** 2 * 8),
            };
          }
          if (flight) {
            const f = flight;
            const cur = picture().g;
            if (cur.w === f.ref.w && cur.h === f.ref.h) {
              f.samples.push({ t: (now - f.impact) / 1000, blobs: specks(cur, f.ref, f.thresh, f.maxArea).map((b) => ({ x: b.x / f.k, y: b.y / f.k, area: b.area / (f.k * f.k) })) });
            }
            if (now - f.impact > FLIGHT_S * 1000) {
              flight = null;
              land(f, performance.now());
            }
          }
          if (now - goneSince > 300) say("away");
        }
      }
      v.requestVideoFrameCallback(frame);
    };
    v.requestVideoFrameCallback(frame);

    // A few times a second, when no ball is in view: look for one in the zone.
    const looker = setInterval(() => {
      if (dead || !v.videoWidth) return;
      if (!lock) say("looking");
      if (lock && goneSince == null) return; // the ball is where it was
      if (flight) return; // a shot is in the air
      const w = v.videoWidth, h = v.videoHeight;
      const zx = Math.round(ZONE.x0 * w), zy = Math.round(ZONE.y0 * h);
      const zw = Math.round((ZONE.x1 - ZONE.x0) * w), zh = Math.round((ZONE.y1 - ZONE.y0) * h);
      const found = findBall(grab(v, zoneCanvas, zx, zy, zw, zh, zw, zh), Math.max(3, Math.max(w, h) * 0.0025), Math.max(w, h) * 0.03);
      if (!found) return void (seen = null);
      const b = { x: found.x + zx, y: found.y + zy, r: found.r };
      seen = seen && Math.hypot(seen.ball.x - b.x, seen.ball.y - b.y) < b.r * 0.4 ? { ball: b, times: seen.times + 1 } : { ball: b, times: 1 };
      if (seen.times >= 3) {
        if (held) letGo(true); // a new ball is down, so the last one really was hit
        setLock(b);
        seen = null;
      }
    }, 300);

    // The clip of a shot has arrived: keep it, and play it back with the tracer.
    async function filmed(t: Take & { clip: Blob }) {
      if (!t.trace) {
        // No flight found. If the ball shows again it was only the club over it; if not, keep the clip to look at.
        letGo(true);
        held = t;
        heldTimer = setTimeout(() => letGo(true), 6000);
        return;
      }
      save(t);
      const mine = ++replaying;
      const url = URL.createObjectURL(t.clip);
      try {
        a.src = url;
        if (!(await until(a, "loadeddata", 4000)) || dead || mine !== replaying) return;
        a.currentTime = Math.max(0, t.impact - 0.7);
        await until(a, "seeked", 1500);
        setReplay({ trace: t.trace, t: -0.7 });
        await a.play().catch(() => {});
        const began = performance.now();
        const trace = t.trace;
        await new Promise<void>((done) => {
          const tick = () => {
            if (dead || mine !== replaying) return done();
            // The clip ends before the ball lands; the clock carries on.
            const clock = (performance.now() - began) / 1000 - 0.7;
            const now = a.ended || a.paused || !Number.isFinite(a.currentTime) ? clock : a.currentTime - t.impact;
            setReplay({ trace, t: Math.max(now, a.ended ? clock : now) });
            if (clock > trace.time + 1.4) return done();
            requestAnimationFrame(tick);
          };
          requestAnimationFrame(tick);
        });
      } finally {
        if (mine === replaying) {
          a.pause();
          setReplay(null);
        }
        URL.revokeObjectURL(url);
      }
    }

    const sized = () => setSize({ w: v.videoWidth, h: v.videoHeight });
    v.addEventListener("loadedmetadata", sized);
    v.addEventListener("resize", sized);
    if (v.videoWidth) sized();
    return () => {
      dead = true;
      clearInterval(looker);
      letGo(true);
      cut(null);
      pick.current = null;
      v.removeEventListener("loadedmetadata", sized);
      v.removeEventListener("resize", sized);
      a.pause();
    };
  }, [cam]);

  const message =
    note ??
    (status === "opening" ? "Opening the camera…"
      : working ? "Working out that shot…"
      : shaky ? "The picture keeps moving. Prop the phone so it stays still."
      : status === "ready" ? "Ball found. Hit when you're ready."
      : status === "away" ? (missed ? "Filmed that one but couldn't trace the ball. It's in your history to watch. Set a ball down inside the box to go again." : "Watching…")
      : "Point the phone at your target. Tilt it until the yellow line sits on the horizon, then set a ball down inside the box.");

  return createPortal(
    <div className="cam" role="dialog" aria-modal="true" aria-label="Shot tracer session">
      {cam && <video ref={live} className="cam-live" autoPlay muted playsInline />}
      <video ref={again} className={replay ? "cam-live cam-again is-on" : "cam-live cam-again"} muted playsInline />
      {size && (
        <svg
          className="cam-guides"
          viewBox={`0 0 ${size.w} ${size.h}`}
          preserveAspectRatio="xMidYMid meet"
          aria-hidden="true"
          onClick={(e) => {
            if (replay) return;
            const m = e.currentTarget.getScreenCTM();
            if (m) pick.current?.((e.clientX - m.e) / m.a, (e.clientY - m.f) / m.d);
          }}
        >
          {replay ? (
            <TracerLine trace={replay.trace} upTo={replay.t} w={size.w} h={size.h} />
          ) : (
            <g fill="none" strokeWidth={Math.max(2, size.w / 360)}>
              <line x1={0} y1={size.h * HORIZON} x2={size.w} y2={size.h * HORIZON} stroke="#ffd23f" strokeOpacity=".9" />
              <line x1={size.w / 2} y1={size.h * (HORIZON - 0.06)} x2={size.w / 2} y2={size.h * ZONE.y1} stroke="#ffd23f" strokeOpacity=".55" strokeDasharray={`${size.w / 60} ${size.w / 60}`} />
              <rect
                x={size.w * ZONE.x0} y={size.h * ZONE.y0} width={size.w * (ZONE.x1 - ZONE.x0)} height={size.h * (ZONE.y1 - ZONE.y0)} rx={size.w / 40}
                stroke={status === "ready" ? "#4ade80" : "#fff"} strokeOpacity={status === "ready" ? 0.95 : 0.6}
              />
              {ball && status === "ready" && <circle cx={ball.x} cy={ball.y} r={ball.r * 1.6} stroke="#4ade80" />}
              <g stroke="#000" strokeOpacity=".45" strokeWidth={Math.max(size.w, size.h) / 320} paintOrder="stroke" fontSize={Math.max(size.w, size.h) / 48} fontWeight="700">
                <text x={size.w * 0.03} y={size.h * HORIZON - Math.max(size.w, size.h) / 110} fill="#ffd23f">Horizon goes here</text>
                {status !== "ready" && (
                  <text x={size.w / 2} y={size.h * ZONE.y0 + Math.max(size.w, size.h) / 34} fill="#fff" textAnchor="middle">Ball goes in here</text>
                )}
              </g>
            </g>
          )}
        </svg>
      )}

      <div className="cam-top">
        <button type="button" className="cam-chip" onClick={onClose}>Done</button>
        <p className="cam-chip cam-fps">{count} <small>{count === 1 ? "shot" : "shots"}</small></p>
      </div>

      <div className="cam-bottom">
        {last && (
          <dl className="cam-last" aria-label="Last shot">
            <div><dt>Carry</dt><dd>{Math.round(last.carry)}<small> yd</small></dd></div>
            <div><dt>Ball speed</dt><dd>{Math.round(last.mph)}<small> mph</small></dd></div>
            <div><dt>Launch</dt><dd>{last.deg.toFixed(0)}°</dd></div>
            <div><dt>Started</dt><dd className="cam-last-words">{sideWords(last.side)}</dd></div>
          </dl>
        )}
        <label className="cam-chip cam-club">
          <span>Club</span>
          <select value={club ?? ""} onChange={(e) => onClub(e.target.value ? Number(e.target.value) : null)}>
            <option value="">Not sure</option>
            {BAG_GROUPS.map((g) => (
              <optgroup key={g.label} label={g.label}>
                {g.clubs.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
              </optgroup>
            ))}
          </select>
        </label>
        <p className={status === "ready" && !note && !working && !shaky ? "cam-hint is-ready" : "cam-hint"} role="status">{message}</p>
      </div>
    </div>,
    document.body,
  );
}

/** One shot from the history: its clip with the tracer over it, and the swing in it. */
function ShotViewer({ shot, onClose }: { shot: TracedShot; onClose: () => void }) {
  const [saved, setSaved] = useState<ShotClip | null | undefined>(undefined);
  const [url, setUrl] = useState<string | null>(null);
  const [t, setT] = useState<number | null>(null);
  const [hand, setHand] = useState<"right" | "left">("right");
  const video = useRef<HTMLVideoElement>(null);

  useEffect(() => {
    let made: string | null = null;
    setSaved(undefined);
    setUrl(null);
    setT(null);
    getClip(shot.at).then(
      (c) => {
        setSaved(c ?? null);
        if (c) setUrl((made = URL.createObjectURL(c.clip)));
      },
      () => setSaved(null),
    );
    return () => {
      if (made) URL.revokeObjectURL(made);
    };
  }, [shot.at]);

  // The tracer follows the video's clock, and carries on to the landing after the clip runs out.
  useEffect(() => {
    const v = video.current;
    if (!v || !saved || !url) return;
    let stop = false;
    let endedAt: number | null = null;
    const tick = () => {
      if (stop) return;
      if (v.ended) {
        endedAt ??= performance.now();
        setT(v.currentTime - saved.impact + (performance.now() - endedAt) / 1000);
      } else {
        endedAt = null;
        setT(v.currentTime - saved.impact);
      }
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
    return () => {
      stop = true;
    };
  }, [saved, url]);

  function play() {
    const v = video.current;
    if (!v || !saved) return;
    v.currentTime = Math.max(0, saved.impact - 1);
    void v.play().catch(() => {});
  }

  return (
    <section className="shot-view" aria-label={`Shot from ${when(shot.at)}`}>
      <div className="panel-head">
        <h3>{when(shot.at)}{shot.club != null && ` · ${clubName(shot.club)}`}</h3>
        <button type="button" className="btn btn-small" onClick={onClose}>Close</button>
      </div>
      {saved === undefined && <p className="muted">Loading the clip…</p>}
      {saved === null && <p className="notice">This shot's clip is no longer kept; only the most recent clips are. Its numbers are still in the list.</p>}
      {saved && url && (
        <>
          <div className="shot-stage" style={{ aspectRatio: `${saved.w} / ${saved.h}` }}>
            <video ref={video} src={url} muted playsInline preload="auto" onLoadedData={play} />
            <svg viewBox={`0 0 ${saved.w} ${saved.h}`} aria-hidden="true">
              {saved.trace && t != null && t > 0 && <TracerLine trace={saved.trace} upTo={t} w={saved.w} h={saved.h} />}
            </svg>
          </div>
          <div className="drop-actions">
            <button type="button" className="btn btn-primary" onClick={play}>Play again</button>
            <a className="btn btn-link" href={url} download={`yardage-shot-${shot.at}.${saved.clip.type.includes("mp4") ? "mp4" : "webm"}`}>Save the clip</a>
          </div>
          {shot.missed ? (
            <p className="notice">The ball couldn't be traced on this one, so there are no numbers. The clip is here to watch.</p>
          ) : (
            <dl className="round-stats">
              <div><dt>Carry, estimated</dt><dd>{Math.round(shot.carry)} <small>yd</small></dd></div>
              <div><dt>Ball speed</dt><dd>{Math.round(shot.mph)} <small>mph</small></dd></div>
              <div><dt>Launch</dt><dd>{shot.deg.toFixed(0)}°</dd></div>
              <div><dt>Started</dt><dd>{sideWords(shot.side)}</dd></div>
            </dl>
          )}
          <div className="bt-swing">
            <h4>The swing in this clip</h4>
            <label className="field-inline">
              <input type="checkbox" checked={hand === "left"} onChange={(e) => setHand(e.target.checked ? "left" : "right")} />
              <span>I swing left-handed</span>
            </label>
            <OwnSwing video={video} view="down_the_line" hand={hand} impactAt={saved.impact} slowed={1} />
          </div>
        </>
      )}
    </section>
  );
}

/** The panel on the page: start a session, and the shots it has caught. */
export function TracerSession({ club, onClub }: { club: number | null; onClub: (c: number | null) => void }) {
  const [open, setOpen] = useState(false);
  const [shots, setShots] = useState<TracedShot[]>([]);
  const [clips, setClips] = useState<Set<number>>(new Set());
  const [watching, setWatching] = useState<number | null>(null);

  const refresh = useCallback(() => {
    clipIds().then((ids) => setClips(new Set(ids)), () => undefined);
  }, []);

  useEffect(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(KEY) ?? "[]");
      if (Array.isArray(saved)) setShots(saved);
    } catch {}
    refresh();
  }, [refresh]);

  const keep = (next: TracedShot[]) => {
    setShots(next);
    try {
      localStorage.setItem(KEY, JSON.stringify(next));
    } catch {}
  };
  const add = useCallback((s: TracedShot) => {
    setShots((had) => {
      const next = [s, ...had.filter((x) => x.at !== s.at)].slice(0, 300);
      try {
        localStorage.setItem(KEY, JSON.stringify(next));
      } catch {}
      return next;
    });
  }, []);
  const close = useCallback(() => {
    setOpen(false);
    setTimeout(refresh, 400); // the last clip may still be on its way into storage
  }, [refresh]);
  const shown = shots.find((s) => s.at === watching);

  return (
    <>
      <ol className="session-steps">
        <li>Stand the phone upright two or three big steps behind the ball, pointing at your target. Prop it so it can't move.</li>
        <li>Tilt the phone until the yellow line on the screen sits on the horizon, and set your ball down inside the box on the screen. That's the only setting up.</li>
        <li>Hit. Each shot is caught, traced and counted by itself; put down another ball and go again.</li>
      </ol>
      <div className="drop-actions">
        <button type="button" className="btn btn-primary" onClick={() => { setWatching(null); setOpen(true); }}>Start a session</button>
      </div>
      {open && <Camera club={club} onClub={onClub} onShot={add} onClose={close} />}

      {shots.length > 0 && (
        <>
          <h3 className="session-history">Your shots</h3>
          {shown && <ShotViewer shot={shown} onClose={() => setWatching(null)} />}
          <div className="table-scroll">
            <table className="data">
              <thead>
                <tr><th>When</th><th>Club</th><th>Carry</th><th>Ball speed</th><th>Launch</th><th>Started</th><th><span className="sr-only">Actions</span></th></tr>
              </thead>
              <tbody>
                {shots.map((s) => (
                  <tr key={s.at} aria-current={s.at === watching ? "true" : undefined}>
                    <td>{when(s.at)}</td>
                    <td>{s.club == null ? "–" : clubName(s.club)}</td>
                    {s.missed ? (
                      <td colSpan={4} className="muted">Filmed, not traced</td>
                    ) : (
                      <>
                        <td>{Math.round(s.carry)} yd</td>
                        <td>{Math.round(s.mph)} mph</td>
                        <td>{s.deg.toFixed(0)}°</td>
                        <td>{sideWords(s.side)}</td>
                      </>
                    )}
                    <td>
                      {clips.has(s.at) && (
                        <button type="button" className="btn btn-small" onClick={() => setWatching(s.at)}>Watch</button>
                      )}
                      <button
                        type="button"
                        className="btn btn-small btn-quiet"
                        onClick={() => {
                          if (watching === s.at) setWatching(null);
                          deleteClip(s.at).then(refresh, () => undefined);
                          keep(shots.filter((x) => x.at !== s.at));
                        }}
                      >
                        Delete
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="muted small">
            Estimates from a phone camera: expect carry within about a fifth. It assumes the phone's main 1x camera, still air
            and level ground, and shows no curve. The numbers and the most recent 40 clips are kept on this phone only.
          </p>
        </>
      )}
    </>
  );
}
