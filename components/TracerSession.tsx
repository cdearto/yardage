"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { fastCamera } from "@/components/FilmHere";
import { TracerLine } from "@/components/TracerLine";
import { BAG_GROUPS, clubName } from "@/lib/arccos";
import { type Ball, contrast, fitBall } from "@/lib/balltrack";
import { findBall } from "@/lib/findball";
import { assumedSpin } from "@/lib/flight";
import { followFlight, grab } from "@/lib/followball";
import { type Trace, camera, fitTrace } from "@/lib/tracer";

// A hands-free session, set up the way a launch monitor is: the phone goes
// behind the ball pointing at the target, lined up once against guides on the
// screen. After that every shot is caught by itself: the ball is found where
// it sits, the strike is noticed when it leaves, and the flight is traced and
// shown, ready for the next ball.

/** Where the guides sit, as fractions of the picture. */
const HORIZON = 0.4; // the far ground goes on this line
const ZONE = { x0: 0.3, x1: 0.7, y0: 0.46, y1: 0.93 }; // the ball goes in here

const KEY = "yardage:tracer-shots";

export interface TracedShot {
  at: number; // when, ms
  club: number | null;
  carry: number; // yards
  mph: number;
  deg: number;
  side: number; // degrees right (+) or left (-) of where the phone pointed
}

type Status = "opening" | "looking" | "ready" | "away";

interface Job {
  clip: Blob;
  gone: number; // seconds into the clip when the ball left its spot
  ball: Ball;
  c0: number;
  club: number | null;
}

const sideWords = (side: number) => (Math.abs(side) < 0.75 ? "On line" : `${Math.abs(side).toFixed(0)}° ${side > 0 ? "right" : "left"}`);

/** How the ball's own patch of the picture reads right now. */
function patchContrast(v: HTMLVideoElement, c: HTMLCanvasElement, ball: Ball) {
  const pad = Math.ceil(ball.r * 2.3) + 1;
  const px = Math.round(ball.x) - pad, py = Math.round(ball.y) - pad;
  return contrast(grab(v, c, px, py, pad * 2, pad * 2, pad * 2, pad * 2), { x: ball.x - px, y: ball.y - py, r: ball.r });
}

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
  const [replay, setReplay] = useState<{ trace: Trace; t: number | null } | null>(null);
  const live = useRef<HTMLVideoElement>(null);
  const again = useRef<HTMLVideoElement>(null); // the last clip, for working out and replaying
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

  // The whole session: watch for the ball, film while it's there, and work out each shot after it goes.
  useEffect(() => {
    const v = live.current;
    const clip = again.current;
    if (!cam || !v || !clip) return;
    const a: HTMLVideoElement = clip;
    v.srcObject = cam.stream;
    let dead = false;
    const scratch = document.createElement("canvas");
    const zoneCanvas = document.createElement("canvas");
    const type = ["video/mp4;codecs=avc1", "video/mp4", "video/webm;codecs=vp9", "video/webm"].find((t) => MediaRecorder.isTypeSupported(t));

    let lock: { ball: Ball; c0: number } | null = null;
    let goneSince: number | null = null; // when the ball left its spot, ms
    let rec: { r: MediaRecorder; chunks: Blob[]; began: number; keep: Job | null } | null = null;
    let seen: { ball: Ball; times: number } | null = null; // a ball seen in the same place on successive looks
    let shown: Status = "opening";
    const queue: Job[] = [];
    let busy = false;
    const say = (s: Status) => { if (s !== shown) { shown = s; setStatus(s); } };

    const film = () => {
      if (rec || !lock) return;
      try {
        const r = new MediaRecorder(cam.stream, { mimeType: type, videoBitsPerSecond: 12_000_000 });
        const mine = { r, chunks: [] as Blob[], began: performance.now(), keep: null as Job | null };
        r.ondataavailable = (e) => e.data.size && mine.chunks.push(e.data);
        r.onstop = () => {
          if (dead || !mine.keep || !mine.chunks.length) return;
          queue.push({ ...mine.keep, clip: new Blob(mine.chunks, { type: r.mimeType || type }) });
          void work();
        };
        r.start();
        rec = mine;
      } catch {
        setNote("This browser can't record here. Film a clip with the phone's camera and choose the video instead.");
      }
    };
    const cut = (keep: Job | null) => {
      if (!rec) return;
      rec.keep = keep;
      if (rec.r.state !== "inactive") rec.r.stop();
      rec = null;
    };

    const setLock = (b: Ball) => {
      const c0 = patchContrast(v, scratch, b);
      if (Math.abs(c0) < 8) return;
      cut(null);
      lock = { ball: b, c0 };
      goneSince = null;
      setBall(b);
      setMissed(false);
    };
    pick.current = (x, y) => {
      const span = Math.round(Math.min(240, Math.max(80, v.videoWidth * 0.12)));
      const sx = Math.round(x - span / 2), sy = Math.round(y - span / 2);
      const found = fitBall(grab(v, scratch, sx, sy, span, span, span, span), x - sx, y - sy);
      if (found) setLock({ x: found.x + sx, y: found.y + sy, r: found.r });
    };

    // Every frame: is the ball still in its spot?
    const frame = () => {
      if (dead) return;
      if (lock && v.videoWidth) {
        const now = performance.now();
        if (patchContrast(v, scratch, lock.ball) / lock.c0 >= 0.5) {
          goneSince = null;
          // Start afresh now and then so a long wait doesn't make a long clip.
          if (rec && now - rec.began > 20_000) cut(null);
          film();
          say("ready");
        } else {
          goneSince ??= now;
          // Hit, or only hidden by the club? Give the ball time to fly, then look at the clip.
          if (rec && now - goneSince > 2800) {
            cut({ clip: new Blob(), gone: (goneSince - rec.began) / 1000, ball: lock.ball, c0: lock.c0, club: clubRef.current });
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
      if (rec && goneSince != null) return; // a shot may be in the air
      const w = v.videoWidth, h = v.videoHeight;
      const zx = Math.round(ZONE.x0 * w), zy = Math.round(ZONE.y0 * h);
      const zw = Math.round((ZONE.x1 - ZONE.x0) * w), zh = Math.round((ZONE.y1 - ZONE.y0) * h);
      const found = findBall(grab(v, zoneCanvas, zx, zy, zw, zh, zw, zh), Math.max(3, Math.max(w, h) * 0.0025), Math.max(w, h) * 0.03);
      if (!found) return void (seen = null);
      const b = { x: found.x + zx, y: found.y + zy, r: found.r };
      seen = seen && Math.hypot(seen.ball.x - b.x, seen.ball.y - b.y) < b.r * 0.4 ? { ball: b, times: seen.times + 1 } : { ball: b, times: 1 };
      if (seen.times >= 3) {
        setLock(b);
        seen = null;
      }
    }, 300);

    const until = (el: HTMLVideoElement, event: string) => new Promise<void>((r) => el.addEventListener(event, () => r(), { once: true }));

    // One clip at a time: find the strike, follow the ball, fit the flight, show it.
    async function work() {
      if (busy) return;
      busy = true;
      while (queue.length && !dead) {
        const job = queue.shift()!;
        setWorking(true);
        const url = URL.createObjectURL(job.clip);
        try {
          a.src = url;
          await until(a, "loadeddata");
          // Start from a moment shortly before the ball went, with the ball in view.
          let from = Math.max(0.05, job.gone - 0.8), ok = false;
          for (let i = 0; i < 8 && !ok && !dead; i++, from += 0.1) {
            a.currentTime = from;
            await until(a, "seeked");
            ok = patchContrast(a, scratch, job.ball) / job.c0 >= 0.5;
          }
          const sighted = ok ? await followFlight(a, job.ball, () => {}, () => !dead) : null;
          if (dead) return;
          const w = a.videoWidth, h = a.videoHeight;
          const lens = camera(w, h, job.ball, { x: w / 2, y: h * HORIZON });
          const trace = sighted && fitTrace(sighted.samples.map((f) => ({ t: f.t - sighted.impact, blobs: f.blobs })), lens, (l) => assumedSpin(job.club, l), Math.max(8, Math.max(w, h) * 0.008));
          if (!sighted || !trace) {
            // Most often the club was over the ball at address; say nothing unless the ball really is gone.
            setMissed(true);
            continue;
          }
          const shot: TracedShot = { at: Date.now(), club: job.club, carry: trace.carry, mph: trace.mph, deg: trace.deg, side: trace.side - lens.aim };
          shotRef.current(shot);
          setLast(shot);
          setCount((n) => n + 1);
          setMissed(false);

          // Play it back with the tracer, then get out of the way.
          setReplay({ trace, t: -0.7 });
          a.playbackRate = 1;
          a.currentTime = Math.max(0, sighted.impact - 0.7);
          await until(a, "seeked");
          await a.play().catch(() => {});
          const began = performance.now();
          await new Promise<void>((done) => {
            const tick = () => {
              if (dead) return done();
              // The clip ends before the ball lands; the clock carries on.
              const t = a.ended || a.paused ? (performance.now() - began) / 1000 - 0.7 : a.currentTime - sighted.impact;
              setReplay({ trace, t });
              if (t > trace.time + 1.6) return done();
              requestAnimationFrame(tick);
            };
            requestAnimationFrame(tick);
          });
          a.pause();
          setReplay(null);
        } catch {
          setMissed(true);
        } finally {
          URL.revokeObjectURL(url);
          setWorking(false);
        }
      }
      busy = false;
    }

    const sized = () => setSize({ w: v.videoWidth, h: v.videoHeight });
    v.addEventListener("loadedmetadata", sized);
    v.addEventListener("resize", sized);
    if (v.videoWidth) sized();
    return () => {
      dead = true;
      clearInterval(looker);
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
      : working && !replay ? "Working out that shot…"
      : status === "ready" ? "Ball found. Hit when you're ready."
      : status === "away" ? (missed ? "Didn't catch a shot there. Set a ball down inside the box and go again." : "Watching…")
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
        <p className={status === "ready" && !note ? "cam-hint is-ready" : "cam-hint"} role="status">{message}</p>
      </div>
    </div>,
    document.body,
  );
}

/** The panel on the page: start a session, and the shots it has caught. */
export function TracerSession({ club, onClub }: { club: number | null; onClub: (c: number | null) => void }) {
  const [open, setOpen] = useState(false);
  const [shots, setShots] = useState<TracedShot[]>([]);

  useEffect(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(KEY) ?? "[]");
      if (Array.isArray(saved)) setShots(saved);
    } catch {}
  }, []);

  const keep = (next: TracedShot[]) => {
    setShots(next);
    try {
      localStorage.setItem(KEY, JSON.stringify(next));
    } catch {}
  };
  const add = useCallback((s: TracedShot) => {
    setShots((had) => {
      const next = [s, ...had].slice(0, 300);
      try {
        localStorage.setItem(KEY, JSON.stringify(next));
      } catch {}
      return next;
    });
  }, []);
  const close = useCallback(() => setOpen(false), []);

  return (
    <>
      <ol className="session-steps">
        <li>Stand the phone upright two or three big steps behind the ball, pointing at your target.</li>
        <li>Tilt the phone until the yellow line on the screen sits on the horizon, and set your ball down inside the box on the screen. That's the only setting up.</li>
        <li>Hit. Each shot is caught, traced and counted by itself; put down another ball and go again.</li>
      </ol>
      <div className="drop-actions">
        <button type="button" className="btn btn-primary" onClick={() => setOpen(true)}>Start a session</button>
      </div>
      {open && <Camera club={club} onClub={onClub} onShot={add} onClose={close} />}

      {shots.length > 0 && (
        <>
          <div className="table-scroll">
            <table className="data">
              <thead>
                <tr><th>When</th><th>Club</th><th>Carry</th><th>Ball speed</th><th>Launch</th><th>Started</th><th /></tr>
              </thead>
              <tbody>
                {shots.map((s) => (
                  <tr key={s.at}>
                    <td>{new Date(s.at).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}</td>
                    <td>{s.club == null ? "–" : clubName(s.club)}</td>
                    <td>{Math.round(s.carry)} yd</td>
                    <td>{Math.round(s.mph)} mph</td>
                    <td>{s.deg.toFixed(0)}°</td>
                    <td>{sideWords(s.side)}</td>
                    <td><button type="button" className="btn btn-small btn-quiet" onClick={() => keep(shots.filter((x) => x.at !== s.at))}>Delete</button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="muted small">
            Estimates from a phone camera: expect carry within about a fifth. It assumes the phone's main 1x camera, still air
            and level ground, and shows no curve. Only these numbers are kept, on this phone; the video isn't.
          </p>
        </>
      )}
    </>
  );
}
