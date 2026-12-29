"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { use, useEffect, useState } from "react";
import { HoleMap, type Track, useHoleFacts } from "@/components/HoleMap";
import { GameHole, GameStanding, tone } from "@/components/GameParts";
import { ShotList } from "@/components/ShotList";
import { type MoneyRound, loadGames, money, saveGames, tally, withMine } from "@/lib/games";
import { type AHole, type ARound, type AShot, type P, deleteRound, getRound, saveRound, yards } from "@/lib/arccos";
import { type Course, type Scorecard, type TeeRef, getCourse, getScorecard, listTees } from "@/lib/golfkit";

const activeKey = (id: string) => `yardage:active:${id}`;

const blankHole = (n: number): AHole => ({
  n, score: 0, putts: 0, gir: false, fw: null, pin: null, shots: [], ownPutts: true, puttFt: null,
});

/** Fills in what follows from the shots: where each one finished, how far it went, the score. */
function settle(h: AHole, par: number | null): AHole {
  const shots = h.shots.map((s, i): AShot => {
    const next = h.shots[i + 1];
    if (next) return { ...s, e: next.s, len: yards(s.s, next.s) };
    // Last shot before putting: it finished on the green, a first-putt length from the pin.
    const left = h.putts > 0 ? (h.puttFt ?? 0) / 3 : 0;
    return { ...s, e: null, len: s.d != null ? Math.max(0, s.d - left) : undefined };
  });
  const strokes = shots.length + shots.reduce((a, s) => a + s.pen, 0);
  return {
    ...h,
    shots,
    score: strokes + h.putts,
    gir: par != null && h.putts > 0 && strokes <= par - 2,
    fw: par != null && par >= 4 ? h.fw : null,
  };
}

export default function PlayPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const router = useRouter();
  const [course, setCourse] = useState<Course | null>(null);
  const [card, setCard] = useState<Scorecard | null>(null);
  const [tee, setTee] = useState<TeeRef | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [round, setRound] = useState<ARound | null>(null);
  const [ready, setReady] = useState(false);
  const [n, setN] = useState(1);
  const [locating, setLocating] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const facts = useHoleFacts(id, n);
  const [game, setGame] = useState<MoneyRound | null>(null); // a money game being played on this course

  function keepGame(g: MoneyRound) {
    setGame(g);
    saveGames(loadGames().map((x) => (x.id === g.id ? g : x)));
  }

  useEffect(() => {
    setGame(loadGames().find((g) => g.courseId === id && g.started && !g.done) ?? null);
  }, [id]);

  // The game takes the course's pars, and your score from the shots you've tracked.
  useEffect(() => {
    if (!game) return;
    let next = round ? withMine(game, round.holes.map((h) => [h.n, h.score]), round.id) : game;
    if (card) {
      const pars = next.pars.map((p, i) => card.holes.find((h) => h.number === i + 1)?.par ?? p);
      if (pars.some((p, i) => p !== next.pars[i])) next = { ...next, pars };
    }
    if (next !== game) keepGame(next);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [game, round, card]);

  useEffect(() => {
    let cancelled = false;
    getCourse(id).then((c) => !cancelled && setCourse(c), (e: Error) => !cancelled && setError(e.message));
    listTees(id)
      .then((tees) => {
        let saved: string | null = null;
        try {
          saved = JSON.parse(localStorage.getItem(`yardage:tee:${id}`) ?? "null");
        } catch {}
        const t = tees.find((x) => `${x.name}|${x.gender}` === saved) ?? tees[0];
        if (!t || cancelled) return;
        setTee(t);
        return getScorecard(id, t).then((c) => !cancelled && setCard(c));
      })
      .catch(() => undefined); // No scorecard: tracking still works, without par.
    const active = Number(localStorage.getItem(activeKey(id)));
    (active ? getRound(active) : Promise.resolve(undefined))
      .then((r) => {
        if (cancelled) return;
        if (r) {
          setRound(r);
          const last = [...r.holes].reverse().find((h) => h.score > 0);
          if (last) setN(last.n);
        }
      })
      .catch(() => undefined)
      .finally(() => !cancelled && setReady(true));
    return () => {
      cancelled = true;
    };
  }, [id]);

  const holeCount = card?.holes.length ?? course?.holes ?? 18;
  const parOf = (num: number) => card?.holes.find((h) => h.number === num)?.par ?? null;
  const par = parOf(n);
  const cardHole = card?.holes.find((h) => h.number === n);
  const hole = round?.holes.find((h) => h.n === n) ?? blankHole(n);

  function commit(next: AHole) {
    const settled = settle(next, par);
    const base: ARound = round ?? {
      id: Date.now(),
      courseId: null,
      courseName: course?.name ?? "Round",
      date: new Date().toISOString(),
      par: null,
      overUnder: null,
      holes: [],
      source: "yardage",
      gkCourseId: id,
      tee: tee?.name,
    };
    const holes = [...base.holes.filter((h) => h.n !== n), settled].sort((a, b) => a.n - b.n);
    const updated = { ...base, holes };
    setRound(updated);
    if (!round) localStorage.setItem(activeKey(id), String(updated.id));
    saveRound(updated).catch(() => setNote("Couldn't save in this browser. Private browsing can block storage."));
    // Taking every shot off a hole takes your score off it in the game too.
    if (game?.me && game.scores[game.me] && settled.score === 0 && n <= 18 && game.scores[game.me][n - 1] != null) {
      const mine = [...game.scores[game.me]];
      mine[n - 1] = null;
      keepGame({ ...game, scores: { ...game.scores, [game.me]: mine } });
    }
  }

  function addShot(at: P) {
    if (!facts) return;
    setNote(null);
    const pin: P = [facts.green.center.latitude, facts.green.center.longitude];
    commit({ ...hole, shots: [...hole.shots, { club: null, s: at, e: null, pen: 0, sand: false, d: yards(at, pin) }] });
  }

  function fromLocation() {
    if (!navigator.geolocation) return setNote("This browser can't share a location. Tap the map instead.");
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setLocating(false);
        if (!facts) return;
        const at: P = [pos.coords.latitude, pos.coords.longitude];
        const tee: P = [facts.tee.latitude, facts.tee.longitude];
        if (yards(at, tee) > 1500) return setNote("You don't seem to be on this hole. Tap the map to place the shot instead.");
        addShot(at);
      },
      () => {
        setLocating(false);
        setNote("Couldn't get your location. Tap the map to place the shot instead.");
      },
      { enableHighAccuracy: true, timeout: 15_000, maximumAge: 0 },
    );
  }

  async function finish() {
    if (!round) return;
    const played = round.holes.filter((h) => h.score > 0);
    if (!played.length) return;
    const pars = played.map((h) => parOf(h.n));
    const known = pars.every((p) => p != null);
    await saveRound({
      ...round,
      holes: played,
      par: known ? pars.reduce<number>((a, p) => a + p!, 0) : null,
      overUnder: known ? played.reduce((a, h, i) => a + h.score - pars[i]!, 0) : null,
    });
    localStorage.removeItem(activeKey(id));
    if (game) keepGame({ ...game, roundId: round.id, done: true }); // settled as it stands, and onto the ledger
    router.push("/stats");
  }

  async function discard() {
    if (!round || !confirm("Discard this round and its shots?")) return;
    await deleteRound(round.id).catch(() => undefined);
    localStorage.removeItem(activeKey(id));
    router.push(`/course/${id}`);
  }

  if (error) return <p className="notice notice-error">{error}</p>;
  if (!course || !ready) return <p className="muted">Loading…</p>;
  if (!course.holeGeometryAvailable) {
    return (
      <>
        <p className="notice">
          {course.name} has no hole maps yet, so shots can't be placed. You can still keep score on its scorecard.
        </p>
        <p><Link href={`/course/${id}`}>Back to the course</Link></p>
      </>
    );
  }

  const tracks: Track[] = hole.shots.length ? [hole.shots.map((s) => ({ s: s.s, e: s.e, putt: false }))] : [];
  const total = round?.holes.reduce((a, h) => a + h.score, 0) ?? 0;
  const thru = round?.holes.filter((h) => h.score > 0).length ?? 0;

  return (
    <>
      <p className="crumb"><Link href={`/course/${id}`}>← {course.name}</Link></p>

      <header className="play-head">
        <div>
          <h1>Hole {n}</h1>
          <p className="muted">
            {[par != null && `Par ${par}`, cardHole?.yards != null && `${cardHole.yards} yd`, tee && `${tee.name} tees`].filter(Boolean).join(" · ")}
          </p>
        </div>
        <dl className="round-stats">
          <div><dt>This hole</dt><dd>{hole.score || "–"}</dd></div>
          <div><dt>Round</dt><dd>{total || "–"}</dd></div>
          <div><dt>Thru</dt><dd>{thru || "–"}</dd></div>
          {game?.me && game.wagers.length > 0 && (
            <div><dt>Money</dt><dd className={tone(tally(game).totals[game.me] ?? 0)}>{money(tally(game).totals[game.me] ?? 0)}</dd></div>
          )}
        </dl>
      </header>

      <div className="hole-picker" role="group" aria-label="Choose a hole">
        {Array.from({ length: holeCount }, (_, i) => i + 1).map((num) => (
          <button
            key={num}
            type="button"
            className={`hole-btn${round?.holes.some((h) => h.n === num && h.score > 0) ? " hole-done" : ""}`}
            aria-pressed={num === n}
            onClick={() => { setN(num); setNote(null); }}
          >
            {num}
          </button>
        ))}
      </div>

      <div className="hole-detail">
        <div>
          <HoleMap courseId={id} hole={n} tracks={tracks} onPick={facts ? addShot : undefined} />
        </div>
        <section className="play-panel" aria-label={`Shots on hole ${n}`}>
          <p className="muted small">
            Mark where you hit each shot from: tap the map, or use your location when you're standing at the ball.
            Filmed a shot in slo-mo? Open it under "What happened?" to measure its ball speed.
          </p>
          <div className="drop-actions play-actions">
            {hole.shots.length === 0 && (
              <button type="button" className="btn btn-primary" disabled={!facts} onClick={() => facts && addShot([facts.tee.latitude, facts.tee.longitude])}>
                Tee shot from the tee
              </button>
            )}
            <button type="button" className={`btn${hole.shots.length ? " btn-primary" : ""}`} disabled={!facts || locating} onClick={fromLocation}>
              {locating ? "Locating…" : "Shot from my location"}
            </button>
          </div>
          {note && <p className="notice notice-error" role="status">{note}</p>}

          <ShotList
            hole={hole}
            editable
            onChange={(i, shot) => commit({ ...hole, shots: hole.shots.map((s, j) => (j === i ? shot : s)) })}
            onRemove={(i) => commit({ ...hole, shots: hole.shots.filter((_, j) => j !== i) })}
          />

          <div className="putts">
            <div className="stepper" role="group" aria-label="Putts">
              <span className="stepper-label">Putts</span>
              <button type="button" className="btn btn-small" aria-label="One fewer putt" disabled={hole.putts === 0} onClick={() => commit({ ...hole, putts: hole.putts - 1 })}>−</button>
              <output aria-live="polite">{hole.putts}</output>
              <button type="button" className="btn btn-small" aria-label="One more putt" disabled={hole.putts >= 9} onClick={() => commit({ ...hole, putts: hole.putts + 1 })}>+</button>
            </div>
            {hole.putts > 0 && (
              <label className="field-inline">
                <span>First putt</span>
                <input
                  className="ft-input"
                  inputMode="numeric"
                  placeholder="20"
                  value={hole.puttFt ?? ""}
                  onChange={(e) => {
                    const v = Number(e.target.value.replace(/\D/g, ""));
                    commit({ ...hole, puttFt: v >= 1 && v <= 200 ? v : null });
                  }}
                />
                <span>ft</span>
              </label>
            )}
          </div>

          {par != null && par >= 4 && hole.shots.length > 0 && (
            <div className="stepper" role="group" aria-label="Tee shot">
              <span className="stepper-label">Fairway</span>
              {(["left", "hit", "right"] as const).map((v) => (
                <button key={v} type="button" className="chip" aria-pressed={hole.fw === v} onClick={() => commit({ ...hole, fw: hole.fw === v ? null : v })}>
                  {v === "hit" ? "Hit" : v === "left" ? "Missed left" : "Missed right"}
                </button>
              ))}
            </div>
          )}

          {game && n <= 18 ? (
            <section className="play-game" aria-labelledby="game-title">
              <h2 id="game-title">Money game · hole {n}</h2>
              <GameHole round={game} hole={n} onChange={keepGame} mineTracked={hole.score > 0} />
              {game.wagers.length > 0 && (
                <details>
                  <summary>Money so far</summary>
                  <GameStanding round={game} />
                </details>
              )}
            </section>
          ) : !game && (
            <p className="muted small">
              Playing for a few dollars? <Link href={`/games?course=${id}`}>Add a money game to this round</Link>: everyone's
              score goes in here hole by hole, and yours comes from your shots.
            </p>
          )}

          <div className="play-nav">
            <button type="button" className="btn" disabled={n <= 1} onClick={() => setN(n - 1)}>← Previous</button>
            {n < holeCount ? (
              <button type="button" className="btn btn-primary" onClick={() => setN(n + 1)}>Next hole →</button>
            ) : (
              <button type="button" className="btn btn-primary" disabled={!thru} onClick={finish}>Finish round</button>
            )}
          </div>
        </section>
      </div>

      <div className="play-end">
        <button type="button" className="btn" disabled={!thru} onClick={finish}>{game ? "Finish round and settle up" : "Finish round and see stats"}</button>
        <button type="button" className="btn btn-quiet" disabled={!round} onClick={discard}>Discard round</button>
      </div>
    </>
  );
}
