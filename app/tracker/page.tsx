"use client";

import { useEffect, useState } from "react";
import { BallTracker } from "@/components/BallTracker";
import { BAG, clubName } from "@/lib/arccos";
import { type Launch, estimate } from "@/lib/flight";

interface Saved extends Launch {
  at: string;
  club: number | null;
}

const STORE = "yardage:launches";

const load = (): Saved[] => {
  try {
    return JSON.parse(localStorage.getItem(STORE) ?? "[]");
  } catch {
    return [];
  }
};

export default function TrackerPage() {
  const [club, setClub] = useState<number | null>(8);
  const [saved, setSaved] = useState<Saved[]>([]);

  useEffect(() => setSaved(load()), []);

  function remember(list: Saved[]) {
    setSaved(list);
    try {
      localStorage.setItem(STORE, JSON.stringify(list));
    } catch {}
  }

  return (
    <>
      <header className="course-head">
        <h1>Ball tracker</h1>
        <p className="lede">
          Film a shot in slow motion and get its ball speed, launch angle and an estimate of how far it carried.
        </p>
      </header>

      <section className="panel" aria-labelledby="track-title">
        <div className="panel-head">
          <h2 id="track-title">Measure a shot</h2>
          <label className="field">
            <span>Club</span>
            <select value={club ?? ""} onChange={(e) => setClub(e.target.value ? Number(e.target.value) : null)}>
              <option value="">Not sure</option>
              {BAG.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
            </select>
          </label>
        </div>
        <BallTracker
          club={club}
          onSave={(l) => remember([{ ...l, at: new Date().toISOString(), club }, ...load()].slice(0, 200))}
        />
        <p className="muted small">
          Playing a round? Track it from the course page, then open a shot and choose "Measure ball speed from a
          video" to keep the numbers with that shot, next to how far it actually went.
        </p>
      </section>

      {saved.length > 0 && (
        <section className="panel" aria-labelledby="shots-title">
          <div className="panel-head">
            <h2 id="shots-title">Your shots</h2>
          </div>
          <div className="table-scroll">
            <table className="data">
              <thead>
                <tr>
                  <th scope="col">When</th>
                  <th scope="col">Club</th>
                  <th scope="col" className="num">Ball speed</th>
                  <th scope="col" className="num">Launch</th>
                  <th scope="col" className="num">Est. carry</th>
                  <th scope="col"><span className="sr-only">Actions</span></th>
                </tr>
              </thead>
              <tbody>
                {saved.map((s) => (
                  <tr key={s.at}>
                    <th scope="row" className="nowrap">
                      {new Date(s.at).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}
                    </th>
                    <td>{s.club != null ? clubName(s.club) : "–"}</td>
                    <td className="num">{Math.round(s.mph)} mph</td>
                    <td className="num">{s.deg.toFixed(1)}°</td>
                    <td className="num">{Math.round(estimate(s.club, s).carry)} yd</td>
                    <td className="num">
                      <button type="button" className="btn btn-small btn-quiet" onClick={() => remember(load().filter((x) => x.at !== s.at))}>Delete</button>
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
