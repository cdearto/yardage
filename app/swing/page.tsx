"use client";

import { useEffect, useRef, useState } from "react";
import { DataView } from "@/components/DataView";
import { BAG } from "@/lib/arccos";
import { GolfError, call } from "@/lib/golfkit";

interface Saved {
  jobId: string;
  at: string;
  club: string;
  view: string;
}

type Phase =
  | { kind: "idle" }
  | { kind: "uploading" }
  | { kind: "analyzing"; jobId: string }
  | { kind: "ready"; jobId: string }
  | { kind: "failed"; message: string };

interface Results {
  score?: unknown;
  findings?: unknown;
  coaching?: unknown;
  frames?: unknown;
}

const STORE = "yardage:swings";
const WAITING = new Set(["processing", "queued", "submitted", "pending", "awaiting_upload", "uploaded", "running"]);
const VIEWS = { face_on: "Face on", down_the_line: "Down the line" } as const;
const SECTIONS: [keyof Results, string, string][] = [
  ["score", "Swing score", "get_swing_score"],
  ["findings", "Findings", "get_swing_findings"],
  ["coaching", "Coaching", "get_swing_coaching"],
  ["frames", "Key frames", "get_swing_frames"],
];

const loadSaved = (): Saved[] => {
  try {
    return JSON.parse(localStorage.getItem(STORE) ?? "[]");
  } catch {
    return [];
  }
};

export default function SwingPage() {
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [club, setClub] = useState("7 Iron");
  const [hand, setHand] = useState<"right" | "left">("right");
  const [view, setView] = useState<keyof typeof VIEWS>("face_on");
  const [consent, setConsent] = useState(false);
  const [phase, setPhase] = useState<Phase>({ kind: "idle" });
  const [results, setResults] = useState<Results>({});
  const [saved, setSaved] = useState<Saved[]>([]);
  const cameraRef = useRef<HTMLInputElement>(null);
  const libraryRef = useRef<HTMLInputElement>(null);
  const alive = useRef(true);

  useEffect(() => {
    alive.current = true;
    setSaved(loadSaved());
    try {
      setHand(localStorage.getItem("yardage:hand") === "left" ? "left" : "right");
    } catch {}
    return () => {
      alive.current = false;
    };
  }, []);

  useEffect(() => {
    if (!file) return setPreview(null);
    const url = URL.createObjectURL(file);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);

  function remember(list: Saved[]) {
    setSaved(list);
    try {
      localStorage.setItem(STORE, JSON.stringify(list));
    } catch {}
  }

  async function loadResults(jobId: string) {
    setResults({});
    setPhase({ kind: "ready", jobId });
    await Promise.all(
      SECTIONS.map(([key, , tool]) =>
        call<unknown>(tool, { jobId }).then(
          (data) => alive.current && setResults((r) => ({ ...r, [key]: data })),
          () => undefined,
        ),
      ),
    );
  }

  // Each status call waits up to 20 s on GolfKit's side, so this is a slow poll.
  async function watch(jobId: string) {
    setPhase({ kind: "analyzing", jobId });
    for (let i = 0; i < 30 && alive.current; i++) {
      try {
        const st = await call<{ status?: string; message?: string }>("get_swing_status", { jobId }, { cache: false });
        if (!alive.current) return;
        if (st.status === "failed" || st.status === "deleted") {
          return setPhase({ kind: "failed", message: st.message ?? "The analysis didn't complete." });
        }
        if (st.status && !WAITING.has(st.status)) return loadResults(jobId);
      } catch (e) {
        if (!(e instanceof GolfError) || (e.status !== 409 && e.status < 500)) {
          return setPhase({ kind: "failed", message: e instanceof Error ? e.message : "Something went wrong." });
        }
        await new Promise((r) => setTimeout(r, 4000));
      }
    }
    if (alive.current) {
      setPhase({ kind: "failed", message: "This is taking longer than usual. It's saved under Your swings; open it again in a minute." });
    }
  }

  async function analyze() {
    if (!file || !consent) return;
    const type = file.type.split(";")[0] || (file.name.toLowerCase().endsWith(".mov") ? "video/quicktime" : "video/mp4");
    setPhase({ kind: "uploading" });
    setResults({});
    try {
      const q = new URLSearchParams({ club, handedness: hand, view });
      const res = await fetch(`/api/swing?${q}`, { method: "POST", headers: { "Content-Type": type }, body: file });
      const json = await res.json().catch(() => null);
      if (!res.ok || !json?.data?.jobId) {
        return setPhase({ kind: "failed", message: json?.error?.message ?? "The video didn't upload. Try again." });
      }
      const jobId: string = json.data.jobId;
      remember([{ jobId, at: new Date().toISOString(), club, view }, ...loadSaved()].slice(0, 50));
      setFile(null);
      watch(jobId);
    } catch {
      setPhase({ kind: "failed", message: "The video didn't upload. Check your connection and try again." });
    }
  }

  async function remove(jobId: string) {
    if (!confirm("Delete this swing? The video and its analysis are removed from GolfKit too.")) return;
    try {
      await call("delete_swing_analysis", { jobId }, { cache: false });
    } catch (e) {
      // Already gone on GolfKit's side is fine; anything else, keep it listed.
      if (!(e instanceof GolfError) || e.status !== 404) {
        return alert(e instanceof Error ? e.message : "Couldn't delete it. Try again.");
      }
    }
    remember(loadSaved().filter((s) => s.jobId !== jobId));
    if ((phase.kind === "ready" || phase.kind === "analyzing") && phase.jobId === jobId) setPhase({ kind: "idle" });
  }

  const busy = phase.kind === "uploading" || phase.kind === "analyzing";
  const anyResult = SECTIONS.some(([k]) => results[k] != null);

  return (
    <>
      <header className="course-head">
        <h1>Swing</h1>
        <p className="lede">Film one swing and get a score, the main faults, and what to work on.</p>
      </header>

      <section className="panel" aria-labelledby="film-title">
        <div className="panel-head">
          <h2 id="film-title">Film a swing</h2>
        </div>
        <div className="swing-grid">
          <div>
            {preview ? (
              <video className="swing-video" src={preview} controls playsInline muted />
            ) : (
              <div className="hole-map-empty swing-empty">
                <ul className="tips">
                  <li>Prop the phone up so it stays still.</li>
                  <li>Whole body and club in the picture, from setup to a held finish.</li>
                  <li>One swing per clip, about 3 to 10 seconds. Not putts.</li>
                  <li>Face on (camera facing your chest) or down the line (camera behind your hands).</li>
                </ul>
              </div>
            )}
            <div className="drop-actions swing-actions">
              <button type="button" className="btn btn-primary" disabled={busy} onClick={() => cameraRef.current?.click()}>
                {file ? "Film again" : "Film a swing"}
              </button>
              <button type="button" className="btn" disabled={busy} onClick={() => libraryRef.current?.click()}>
                Choose a video
              </button>
            </div>
            <input ref={cameraRef} type="file" accept="video/*" capture="environment" hidden onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
            <input ref={libraryRef} type="file" accept="video/mp4,video/quicktime,video/webm,.mov,.mp4" hidden onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
          </div>

          <div className="swing-form">
            <label className="field">
              <span>Club</span>
              <select value={club} onChange={(e) => setClub(e.target.value)}>
                {BAG.map(([id, name]) => <option key={id}>{name}</option>)}
              </select>
            </label>
            <label className="field">
              <span>Camera angle</span>
              <select value={view} onChange={(e) => setView(e.target.value as keyof typeof VIEWS)}>
                {Object.entries(VIEWS).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
              </select>
            </label>
            <label className="field">
              <span>You swing</span>
              <select
                value={hand}
                onChange={(e) => {
                  const v = e.target.value === "left" ? "left" : "right";
                  setHand(v);
                  try {
                    localStorage.setItem("yardage:hand", v);
                  } catch {}
                }}
              >
                <option value="right">Right-handed</option>
                <option value="left">Left-handed</option>
              </select>
            </label>
            <label className="consent">
              <input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} />
              <span>
                Send this video to GolfKit for analysis. Grassy, the company behind it, keeps the video
                and results and may use them to improve its models. You can delete a swing below at any time.
              </span>
            </label>
            <button type="button" className="btn btn-primary" disabled={!file || !consent || busy} onClick={analyze}>
              {phase.kind === "uploading" ? "Uploading…" : "Analyze this swing"}
            </button>
            <p className="muted small">
              Each analysis costs about 5 cents of GolfKit credit. A video that can't be analyzed
              (no swing found, body out of frame) is still charged.
            </p>
          </div>
        </div>
      </section>

      <div aria-live="polite">
        {phase.kind === "analyzing" && (
          <p className="notice">Analyzing your swing. This usually takes under a minute; you can leave this page and find it under Your swings.</p>
        )}
        {phase.kind === "failed" && <p className="notice notice-error">{phase.message}</p>}
      </div>

      {phase.kind === "ready" && (
        <section className="panel" aria-labelledby="result-title">
          <div className="panel-head">
            <h2 id="result-title">Analysis</h2>
            <button type="button" className="btn btn-small btn-quiet" onClick={() => remove(phase.jobId)}>Delete this swing</button>
          </div>
          {!anyResult && <p className="muted">Loading results…</p>}
          {SECTIONS.map(([key, title]) =>
            results[key] != null ? (
              <section className="result" key={key}>
                <h3>{title}</h3>
                <DataView value={results[key]} />
              </section>
            ) : null,
          )}
        </section>
      )}

      {saved.length > 0 && (
        <section className="panel" aria-labelledby="swings-title">
          <div className="panel-head">
            <h2 id="swings-title">Your swings</h2>
          </div>
          <div className="table-scroll">
            <table className="data">
              <thead>
                <tr>
                  <th scope="col">When</th>
                  <th scope="col">Club</th>
                  <th scope="col">Angle</th>
                  <th scope="col"><span className="sr-only">Actions</span></th>
                </tr>
              </thead>
              <tbody>
                {saved.map((s) => (
                  <tr key={s.jobId}>
                    <th scope="row" className="nowrap">
                      {new Date(s.at).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}
                    </th>
                    <td>{s.club}</td>
                    <td>{VIEWS[s.view as keyof typeof VIEWS] ?? s.view}</td>
                    <td className="num">
                      <button type="button" className="btn btn-small" disabled={busy} onClick={() => watch(s.jobId)}>Open</button>
                      <button type="button" className="btn btn-small btn-quiet" disabled={busy} onClick={() => remove(s.jobId)}>Delete</button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </>
  );
}
