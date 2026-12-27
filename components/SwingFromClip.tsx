"use client";

import { type RefObject, useEffect, useRef, useState } from "react";
import { DataView } from "@/components/DataView";
import { clubName } from "@/lib/arccos";
import { GolfError, call } from "@/lib/golfkit";

// Sends a clip already loaded in the ball tracker for GolfKit's swing analysis.
// The analysis wants one swing at normal speed in a short clip, so a long or
// slowed clip is first cut down to the seconds around the strike by playing
// that stretch into a recorder.

interface Props {
  video: RefObject<HTMLVideoElement | null>;
  clip: Blob;
  club: number | null;
  strike: number; // video time of impact, seconds
  slowed: number; // how many times slower than life the clip plays
  onBusy: (busy: boolean) => void;
}

type Phase =
  | { kind: "idle" }
  | { kind: "working"; note: string }
  | { kind: "ready"; jobId: string }
  | { kind: "failed"; message: string };

const MAX_BYTES = 150 * 1024 * 1024;
const TYPES = ["video/mp4", "video/quicktime", "video/webm"];
const WAITING = new Set(["processing", "queued", "submitted", "pending", "awaiting_upload", "uploaded", "running"]);
const SECTIONS: [string, string][] = [
  ["Swing score", "get_swing_score"],
  ["Findings", "get_swing_findings"],
  ["Coaching", "get_swing_coaching"],
  ["Key frames", "get_swing_frames"],
];

/** Records the stretch of `v` from `from` to `to`, played at `rate`, as a new clip. */
async function cut(v: HTMLVideoElement, from: number, to: number, rate: number): Promise<Blob> {
  const canvas = document.createElement("canvas");
  if (typeof MediaRecorder === "undefined" || !("captureStream" in canvas)) {
    throw new Error("This browser can't trim the clip. Trim it to one swing in your photos app and use the Swing page.");
  }
  from = Math.max(0, from);
  to = Math.min(v.duration - 0.05, to);
  const k = Math.min(1, 1280 / Math.max(v.videoWidth, v.videoHeight));
  canvas.width = Math.round((v.videoWidth * k) / 2) * 2;
  canvas.height = Math.round((v.videoHeight * k) / 2) * 2;
  const ctx = canvas.getContext("2d")!;
  const draw = () => ctx.drawImage(v, 0, 0, canvas.width, canvas.height);

  await new Promise<void>((resolve) => {
    v.addEventListener("seeked", () => resolve(), { once: true });
    v.currentTime = from;
  });
  draw();

  const type = ["video/mp4;codecs=avc1", "video/mp4", "video/webm;codecs=vp9", "video/webm"].find((t) => MediaRecorder.isTypeSupported(t));
  const stream = canvas.captureStream(30);
  const rec = new MediaRecorder(stream, { mimeType: type, videoBitsPerSecond: 8_000_000 });
  const chunks: Blob[] = [];
  rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);
  const made = new Promise<Blob>((resolve) => {
    rec.onstop = () => resolve(new Blob(chunks, { type: rec.mimeType || type }));
  });
  rec.start();

  await new Promise<void>((resolve) => {
    const guard = setTimeout(resolve, ((to - from) / rate) * 1000 + 8000);
    const end = () => {
      clearTimeout(guard);
      resolve();
    };
    const tick = () => {
      draw();
      if (v.currentTime >= to || v.ended) return end();
      v.requestVideoFrameCallback(tick);
    };
    v.addEventListener("ended", end, { once: true });
    v.requestVideoFrameCallback(tick);
    try {
      v.playbackRate = rate; // a slowed clip is played back up to life speed
    } catch {}
    v.play().catch(end);
  });
  v.pause();
  v.playbackRate = 1;
  await new Promise((r) => setTimeout(r, 150)); // let the last frame reach the recorder
  rec.stop();
  const blob = await made;
  stream.getTracks().forEach((t) => t.stop());
  return blob;
}

export function SwingFromClip({ video, clip, club, strike, slowed, onBusy }: Props) {
  const [consent, setConsent] = useState(false);
  const [hand, setHand] = useState<"right" | "left">("right");
  const [phase, setPhase] = useState<Phase>({ kind: "idle" });
  const [results, setResults] = useState<Record<string, unknown>>({});
  const alive = useRef(true);

  useEffect(() => {
    alive.current = true;
    try {
      setHand(localStorage.getItem("yardage:hand") === "left" ? "left" : "right");
    } catch {}
    return () => {
      alive.current = false;
    };
  }, []);

  // Each status call waits up to 20 s on GolfKit's side, so this is a slow poll.
  async function watch(jobId: string) {
    setPhase({ kind: "working", note: "Analyzing your swing. This usually takes under a minute." });
    for (let i = 0; i < 30 && alive.current; i++) {
      try {
        const st = await call<{ status?: string; message?: string }>("get_swing_status", { jobId }, { cache: false });
        if (!alive.current) return;
        if (st.status === "failed" || st.status === "deleted") {
          return setPhase({ kind: "failed", message: st.message ?? "The analysis didn't complete." });
        }
        if (st.status && !WAITING.has(st.status)) {
          setPhase({ kind: "ready", jobId });
          return void Promise.all(
            SECTIONS.map(([title, tool]) =>
              call<unknown>(tool, { jobId }).then(
                (data) => alive.current && setResults((r) => ({ ...r, [title]: data })),
                () => undefined,
              ),
            ),
          );
        }
      } catch (e) {
        if (!(e instanceof GolfError) || (e.status !== 409 && e.status < 500)) {
          return setPhase({ kind: "failed", message: e instanceof Error ? e.message : "Something went wrong." });
        }
        await new Promise((r) => setTimeout(r, 4000));
      }
    }
    if (alive.current) {
      setPhase({ kind: "failed", message: "This is taking longer than usual. It's saved under Your swings on the Swing page; open it there in a minute." });
    }
  }

  async function analyze() {
    const v = video.current;
    if (!v || !consent) return;
    setResults({});
    try {
      let body = clip;
      const type = () => body.type.split(";")[0];
      // Send the clip as it is when it's already one short swing at life speed.
      if (v.duration / slowed > 10 || slowed > 1.01 || clip.size > MAX_BYTES || !TYPES.includes(type())) {
        setPhase({ kind: "working", note: "Cutting the clip down to the swing…" });
        onBusy(true);
        const back = v.currentTime;
        try {
          body = await cut(v, strike - 3.5 * slowed, strike + 2 * slowed, slowed);
        } finally {
          v.currentTime = back;
          onBusy(false);
        }
      }
      if (!alive.current) return;
      if (!body.size || !TYPES.includes(type())) throw new Error("Couldn't prepare this clip for analysis. Use the Swing page with a video trimmed to one swing.");

      setPhase({ kind: "working", note: "Uploading…" });
      const name = club != null ? clubName(club) : "";
      const q = new URLSearchParams({ handedness: hand, view: "face_on", ...(name ? { club: name } : {}) });
      const res = await fetch(`/api/swing?${q}`, { method: "POST", headers: { "Content-Type": type() }, body });
      const json = await res.json().catch(() => null);
      if (!res.ok || !json?.data?.jobId) throw new Error(json?.error?.message ?? "The video didn't upload. Try again.");
      const jobId: string = json.data.jobId;
      try {
        // The same list the Swing page keeps, so the swing can be reopened or deleted there.
        const list = JSON.parse(localStorage.getItem("yardage:swings") ?? "[]");
        localStorage.setItem("yardage:swings", JSON.stringify([{ jobId, at: new Date().toISOString(), club: name || "–", view: "face_on" }, ...list].slice(0, 50)));
      } catch {}
      if (alive.current) watch(jobId);
    } catch (e) {
      if (alive.current) setPhase({ kind: "failed", message: e instanceof Error ? e.message : "Something went wrong." });
    }
  }

  const working = phase.kind === "working";

  return (
    <section className="bt-swing" aria-label="Swing analysis">
      <h3>Analyze the swing too</h3>
      {phase.kind !== "ready" && (
        <>
          <p className="small muted">
            Gets a swing score, the main faults and what to work on from this same clip. It needs your whole body and the
            club in the picture, filmed from the side you face.
          </p>
          <label className="field-inline">
            <span>You swing</span>
            <select
              value={hand}
              disabled={working}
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
          <label className="consent">
            <input type="checkbox" checked={consent} disabled={working} onChange={(e) => setConsent(e.target.checked)} />
            <span>
              Send the swing from this video to GolfKit for analysis. Grassy, the company behind it, keeps the video and
              results and may use them to improve its models. You can delete it on the Swing page at any time.
            </span>
          </label>
          <div className="drop-actions swing-actions">
            <button type="button" className="btn" disabled={!consent || working} onClick={analyze}>
              {working ? "Working…" : "Analyze this swing"}
            </button>
          </div>
          <p className="muted small">
            Each analysis costs about 5 cents of GolfKit credit, including a video that can't be analyzed.
          </p>
        </>
      )}
      <div aria-live="polite">
        {working && <p className="notice">{phase.note}</p>}
        {phase.kind === "failed" && <p className="notice notice-error">{phase.message}</p>}
      </div>
      {phase.kind === "ready" && (
        <>
          {!Object.keys(results).length && <p className="muted">Loading results…</p>}
          {SECTIONS.map(([title]) =>
            results[title] != null ? (
              <section className="result" key={title}>
                <h3>{title}</h3>
                <DataView value={results[title]} />
              </section>
            ) : null,
          )}
        </>
      )}
    </section>
  );
}
