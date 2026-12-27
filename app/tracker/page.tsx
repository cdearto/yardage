"use client";

import { useState } from "react";
import { BallTracker } from "@/components/BallTracker";
import { BAG } from "@/lib/arccos";

export default function TrackerPage() {
  const [club, setClub] = useState<number | null>(8);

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
        <BallTracker club={club} />
        <p className="muted small">
          Playing a round? Track it from the course page, then open a shot and choose "Measure ball speed from a
          video" to keep the numbers with that shot, next to how far it actually went.
        </p>
      </section>
    </>
  );
}
