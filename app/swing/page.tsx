"use client";

import { useEffect, useState } from "react";
import { DataView } from "@/components/DataView";
import { BallTracker } from "@/components/BallTracker";
import { TracerSession } from "@/components/TracerSession";
import { BAG_GROUPS, clubName } from "@/lib/arccos";
import { GolfError, call } from "@/lib/golfkit";
import type { SwingReport } from "@/lib/swing";

interface Note {
  at: string;
  club: string;
  view: string;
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
  const [club, setClub] = useState<number | null>(null);
  const [notes, setNotes] = useState<Note[]>([]);
  const [old, setOld] = useState<Old[]>([]);
  const [opened, setOpened] = useState<{ jobId: string; results: Record<string, unknown>; error?: string } | null>(null);

  useEffect(() => {
    setNotes(read<Note>(NOTES));
    setOld(read<Old>(OLD));
  }, []);

  function done(report: SwingReport, view: string) {
    const note: Note = {
      at: new Date().toISOString(),
      club: club != null ? clubName(club) : "–",
      view,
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
        <h1>Swing and ball</h1>
        <p className="lede">Set the phone behind the ball and hit: every shot is traced by itself. Or take one clip apart by hand for ball speed and your swing. The video stays on your phone.</p>
      </header>

      <section className="panel" aria-labelledby="session-title">
        <div className="panel-head">
          <h2 id="session-title">Shot tracer</h2>
        </div>
        <TracerSession club={club} onClub={setClub} />
      </section>

      <section className="panel" aria-labelledby="shot-title">
        <div className="panel-head">
          <h2 id="shot-title">One clip, by hand</h2>
          <label className="field">
            <span>Club, for the carry estimate</span>
            <select value={club ?? ""} onChange={(e) => setClub(e.target.value ? Number(e.target.value) : null)}>
              <option value="">Not sure</option>
              {BAG_GROUPS.map((g) => (
                <optgroup key={g.label} label={g.label}>
                  {g.clubs.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
                </optgroup>
              ))}
            </select>
          </label>
        </div>
        <BallTracker club={club} onClub={setClub} onSwing={done} />
        <p className="muted small">
          Playing a round? Track it from the course page, then open a shot and choose "Measure ball speed from a
          video" to keep the numbers with that shot.
        </p>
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
