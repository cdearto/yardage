"use client";

import { useEffect, useRef, useState } from "react";
import { DataView } from "@/components/DataView";
import { OwnSwing } from "@/components/OwnSwing";
import { BAG } from "@/lib/arccos";
import { GolfError, call } from "@/lib/golfkit";
import type { SwingReport } from "@/lib/swing";

interface Note {
  at: string;
  club: string;
  view: string;
  score: number;
  tempo: string;
  top: string; // the first finding
}

/** A swing analysed by GolfKit before analysis moved onto the device. */
interface Old {
  jobId: string;
  at: string;
  club: string;
  view: string;
}

const NOTES = "yardage:ownswings";
const OLD = "yardage:swings";
const VIEWS = { face_on: "Face on", down_the_line: "Down the line" } as const;
const SECTIONS: [string, string][] = [
  ["Swing score", "get_swing_score"],
  ["Findings", "get_swing_findings"],
  ["Coaching", "get_swing_coaching"],
  ["Key frames", "get_swing_frames"],
];

function read<T>(key: string): T[] {
  try {
    return JSON.parse(localStorage.getItem(key) ?? "[]");
  } catch {
    return [];
  }
}

function write(key: string, list: unknown[]) {
  try {
    localStorage.setItem(key, JSON.stringify(list));
  } catch {}
}

const when = (iso: string) =>
  new Date(iso).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

export default function SwingPage() {
  const [url, setUrl] = useState<string | null>(null);
  const [club, setClub] = useState("7 Iron");
  const [hand, setHand] = useState<"right" | "left">("right");
  const [view, setView] = useState<keyof typeof VIEWS>("face_on");
  const [busy, setBusy] = useState(false);
  const [notes, setNotes] = useState<Note[]>([]);
  const [old, setOld] = useState<Old[]>([]);
  const [opened, setOpened] = useState<{ jobId: string; results: Record<string, unknown>; error?: string } | null>(null);
  const video = useRef<HTMLVideoElement>(null);
  const cameraRef = useRef<HTMLInputElement>(null);
  const libraryRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setNotes(read<Note>(NOTES));
    setOld(read<Old>(OLD));
    try {
      setHand(localStorage.getItem("yardage:hand") === "left" ? "left" : "right");
    } catch {}
  }, []);

  useEffect(() => () => { if (url) URL.revokeObjectURL(url); }, [url]);

  const choose = (file: File | null | undefined) => setUrl(file ? URL.createObjectURL(file) : null);

  function done(report: SwingReport) {
    const note: Note = {
      at: new Date().toISOString(),
      club,
      view,
      score: report.score,
      tempo: report.facts.find(([k]) => k === "Tempo")?.[1] ?? "–",
      top: report.findings[0]?.title ?? "Nothing stood out",
    };
    const list = [note, ...read<Note>(NOTES)].slice(0, 100);
    write(NOTES, list);
    setNotes(list);
  }

  async function openOld(jobId: string) {
    setOpened({ jobId, results: {} });
    await Promise.all(
      SECTIONS.map(([title, tool]) =>
        call<unknown>(tool, { jobId }).then(
          (data) => setOpened((o) => (o?.jobId === jobId ? { ...o, results: { ...o.results, [title]: data } } : o)),
          (e) => setOpened((o) => (o?.jobId === jobId && !Object.keys(o.results).length ? { ...o, error: e instanceof Error ? e.message : "Couldn't load it." } : o)),
        ),
      ),
    );
  }

  async function removeOld(jobId: string) {
    if (!confirm("Delete this swing? The video and its analysis are removed from GolfKit too.")) return;
    try {
      await call("delete_swing_analysis", { jobId }, { cache: false });
    } catch (e) {
      // Already gone on GolfKit's side is fine; anything else, keep it listed.
      if (!(e instanceof GolfError) || e.status !== 404) {
        return alert(e instanceof Error ? e.message : "Couldn't delete it. Try again.");
      }
    }
    const list = read<Old>(OLD).filter((s) => s.jobId !== jobId);
    write(OLD, list);
    setOld(list);
    if (opened?.jobId === jobId) setOpened(null);
  }

  return (
    <>
      <header className="course-head">
        <h1>Swing</h1>
        <p className="lede">Film one swing and get a score, the main faults, and what to work on. The video stays on your phone.</p>
      </header>

      <section className="panel" aria-labelledby="film-title">
        <div className="panel-head">
          <h2 id="film-title">Film a swing</h2>
        </div>
        <div className="swing-grid">
          <div>
            {url ? (
              <video ref={video} className="swing-video" src={url} controls={!busy} playsInline muted preload="auto" />
            ) : (
              <div className="hole-map-empty swing-empty">
                <ul className="tips">
                  <li>Prop the phone up so it stays still.</li>
                  <li>Whole body and club in the picture, from setup to a held finish.</li>
                  <li>One swing per clip, with a second or two either side. Not putts.</li>
                  <li>Face on (camera facing your chest) or down the line (camera behind your hands).</li>
                </ul>
              </div>
            )}
            <div className="drop-actions swing-actions">
              <button type="button" className="btn btn-primary" disabled={busy} onClick={() => cameraRef.current?.click()}>
                {url ? "Film again" : "Film a swing"}
              </button>
              <button type="button" className="btn" disabled={busy} onClick={() => libraryRef.current?.click()}>
                Choose a video
              </button>
            </div>
            <input ref={cameraRef} type="file" accept="video/*" capture="environment" hidden onChange={(e) => choose(e.target.files?.[0])} />
            <input ref={libraryRef} type="file" accept="video/mp4,video/quicktime,video/webm,.mov,.mp4" hidden onChange={(e) => choose(e.target.files?.[0])} />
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
              <select value={view} disabled={busy} onChange={(e) => setView(e.target.value as keyof typeof VIEWS)}>
                {Object.entries(VIEWS).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
              </select>
            </label>
            <label className="field">
              <span>You swing</span>
              <select
                value={hand}
                disabled={busy}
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
            <p className="muted small">
              The swing is read on this device. Nothing is uploaded and it costs nothing.
            </p>
          </div>
        </div>
        {url && <OwnSwing key={`${url}|${view}|${hand}`} video={video} view={view} hand={hand} onBusy={setBusy} onDone={done} />}
      </section>

      {notes.length > 0 && (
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
                  <th scope="col" className="num">Score</th>
                  <th scope="col" className="num">Tempo</th>
                  <th scope="col">Main finding</th>
                  <th scope="col"><span className="sr-only">Actions</span></th>
                </tr>
              </thead>
              <tbody>
                {notes.map((s) => (
                  <tr key={s.at}>
                    <th scope="row" className="nowrap">{when(s.at)}</th>
                    <td>{s.club}</td>
                    <td>{VIEWS[s.view as keyof typeof VIEWS] ?? s.view}</td>
                    <td className="num">{s.score}</td>
                    <td className="num">{s.tempo}</td>
                    <td>{s.top}</td>
                    <td className="num">
                      <button
                        type="button"
                        className="btn btn-small btn-quiet"
                        onClick={() => {
                          const list = read<Note>(NOTES).filter((x) => x.at !== s.at);
                          write(NOTES, list);
                          setNotes(list);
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
        </section>
      )}

      {old.length > 0 && (
        <section className="panel" aria-labelledby="old-title">
          <div className="panel-head">
            <h2 id="old-title">Earlier swings held by GolfKit</h2>
          </div>
          <p className="muted small">
            These were uploaded to GolfKit before swing analysis moved onto your device. Deleting one removes the video and
            its analysis from GolfKit.
          </p>
          <div className="table-scroll">
            <table className="data">
              <tbody>
                {old.map((s) => (
                  <tr key={s.jobId}>
                    <th scope="row" className="nowrap">{when(s.at)}</th>
                    <td>{s.club}</td>
                    <td>{VIEWS[s.view as keyof typeof VIEWS] ?? s.view}</td>
                    <td className="num">
                      <button type="button" className="btn btn-small" onClick={() => openOld(s.jobId)}>Open</button>
                      <button type="button" className="btn btn-small btn-quiet" onClick={() => removeOld(s.jobId)}>Delete</button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {opened && (
            <div aria-live="polite">
              {opened.error && <p className="notice notice-error">{opened.error}</p>}
              {!opened.error && !Object.keys(opened.results).length && <p className="muted">Loading…</p>}
              {SECTIONS.map(([title]) =>
                opened.results[title] != null ? (
                  <section className="result" key={title}>
                    <h3>{title}</h3>
                    <DataView value={opened.results[title]} />
                  </section>
                ) : null,
              )}
            </div>
          )}
        </section>
      )}
    </>
  );
}
