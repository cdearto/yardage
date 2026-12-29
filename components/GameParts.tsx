"use client";

import { useState } from "react";
import { type GameKind, type MoneyRound, money, tally } from "@/lib/games";

// The parts of a money game that are about one hole and about the standing,
// shared by the Games page and the hole map of a tracked round.

export const tone = (n: number) => (n < -0.005 ? "g-down" : n > 0.005 ? "g-up" : "");

interface HoleProps {
  round: MoneyRound;
  hole: number; // 1 to 18
  onChange: (r: MoneyRound) => void;
  /** Your score on this hole comes from your tracked shots, so it isn't typed here. */
  mineTracked?: boolean;
}

/** Everyone's score on one hole, and the choices the games ask for on it. */
export function GameHole({ round, hole, onChange, mineTracked = false }: HoleProps) {
  const P = round.players;
  const t = tally(round);
  const h = hole - 1;
  const locked = round.done;
  const par = round.pars[h];
  const waiting = P.filter((n) => round.scores[n][h] == null);
  const hasHog = t.full && round.wagers.some((w) => w.kind === "Hog");
  const hasBBB = t.inGame.length > 1 && round.wagers.some((w) => w.kind === "Bingo Bango Bongo");
  const hog = round.order[h % 4];
  const how = round.hog[h];

  function setScore(name: string, fn: (v: number) => number) {
    const scores = { ...round.scores, [name]: [...round.scores[name]] };
    scores[name][h] = Math.max(1, fn(scores[name][h] ?? par));
    onChange({ ...round, scores });
  }
  const setHog = (v: string) => onChange({ ...round, hog: { ...round.hog, [h]: v } });

  return (
    <>
      {P.map((name) => {
        const v = round.scores[name][h];
        const fromShots = mineTracked && name === round.me;
        return (
          <div className="g-row" key={name}>
            <b className="g-name">{name}{name === round.me && <span className="muted small"> (you)</span>}</b>
            {fromShots ? (
              <span className="g-mine"><b>{v ?? "–"}</b> <span className="muted small">from your shots</span></span>
            ) : (
              <div className="stepper" role="group" aria-label={`${name}'s score`}>
                <button type="button" className="btn btn-small" aria-label={`One fewer stroke for ${name}`} disabled={locked} onClick={() => setScore(name, (x) => x - 1)}>−</button>
                <button type="button" className="btn g-score" aria-label={`Par for ${name}`} disabled={locked} onClick={() => setScore(name, () => par)}>{v ?? "–"}</button>
                <button type="button" className="btn btn-small" aria-label={`One more stroke for ${name}`} disabled={locked} onClick={() => setScore(name, (x) => x + 1)}>+</button>
              </div>
            )}
          </div>
        );
      })}
      <p className="muted small" aria-live="polite">
        {waiting.length === 0 ? "All scores are in for this hole." : waiting.length === P.length ? "Tap a number for par, or − and + to set it." : `Still to enter: ${waiting.join(", ")}.`}
      </p>

      {(hasHog || hasBBB) && (
        <div className="g-decide">
          {hasHog && (
            <>
              <p><b>{hog} is the Hog on this hole.</b> After the tee shots, how is {hog} playing it?</p>
              <button type="button" className="btn g-choice" aria-pressed={how === "alone"} disabled={locked} onClick={() => setHog("alone")}>Hog: 1 v 3</button>
              <div className="g-pickrow" role="group" aria-label="Partner">
                <span className="stepper-label">Partner:</span>
                {P.filter((n) => n !== hog).map((n) => (
                  <button type="button" key={n} className="btn g-choice" aria-pressed={how === n} disabled={locked} onClick={() => setHog(n)}>{n}</button>
                ))}
              </div>
            </>
          )}
          {hasBBB && ([["bingo", "Bingo: first on the green"], ["bango", "Bango: closest once all are on"], ["bongo", "Bongo: first in the hole"]] as const).map(([k, ask]) => (
            <div className="g-pickrow" role="group" aria-label={ask} key={k}>
              <span className="stepper-label">{ask}</span>
              {t.inGame.map((n) => (
                <button
                  type="button"
                  key={n}
                  className="btn g-choice"
                  aria-pressed={round.bbb[h]?.[k] === n}
                  disabled={locked}
                  onClick={() => onChange({ ...round, bbb: { ...round.bbb, [h]: { ...round.bbb[h], [k]: n } } })}
                >
                  {n}
                </button>
              ))}
            </div>
          ))}
        </div>
      )}
    </>
  );
}

/** Who is up and down, and how each game stands. */
export function GameStanding({ round }: { round: MoneyRound }) {
  const [chip, setChip] = useState<GameKind | null>(null);
  const t = tally(round);
  const shown = t.panels.find((p) => p.kind === chip) ?? t.panels[0];
  if (!round.wagers.length) return null;
  return (
    <>
      {round.players.map((n) => (
        <div className="g-row g-line" key={n}>
          <b>{n}</b>
          {t.inGame.includes(n) ? <span className={`g-total ${tone(t.totals[n])}`}>{money(t.totals[n])}</span> : <span className="muted">Not in the games</span>}
        </div>
      ))}
      <p className="muted small">Every game on this round added up, as it stands through {t.played} {t.played === 1 ? "hole" : "holes"}. Scores are gross; handicap strokes aren't applied.</p>
      {shown && (
        <>
          <div className="range" role="group" aria-label="Choose a game to look at">
            {t.panels.map((p) => (
              <button type="button" key={p.kind} className="chip" aria-pressed={p === shown} onClick={() => setChip(p.kind)}>{p.kind}</button>
            ))}
          </div>
          <div>
            <h3>{shown.title}</h3>
            <p>{shown.status}</p>
          </div>
          {shown.rows.map((r) => (
            <div className="g-row g-line" key={r.name}>
              <b>{r.name}</b>
              <span className="muted">{r.mid}</span>
              {r.cash != null && <b className={tone(r.cash)}>{money(r.cash)}</b>}
            </div>
          ))}
          <p className="muted small">How it works: {shown.how}</p>
        </>
      )}
    </>
  );
}
