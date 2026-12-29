"use client";

import Link from "next/link";
import { use, useEffect, useMemo, useState } from "react";
import { HoleMap, type Track, useHoleFacts } from "@/components/HoleMap";
import { ShotList } from "@/components/ShotList";
import { type ARound, loadRounds, roundStats, saveRound } from "@/lib/arccos";
import { getMatches, playedOn } from "@/lib/match";
import { Scorecard } from "@/components/Scorecard";
import {
  type Course,
  type CourseProfile,
  type CourseScore,
  type Scorecard as Card,
  type TeeRating,
  type TeeRef,
  getCourse,
  getProfile,
  getRating,
  getScore,
  getScorecard,
  listTees,
} from "@/lib/golfkit";
import { courseHandicap, parseIndex, stableford, strokesByHole } from "@/lib/whs";

const teeKey = (t: TeeRef) => `${t.name}|${t.gender}`;
const teeLabel = (t: TeeRef, tees: TeeRef[]) =>
  tees.some((o) => o.name === t.name && o.gender !== t.gender)
    ? `${t.name} (${t.gender === "F" ? "Women" : "Men"})`
    : t.name;

function load<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}
function save(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Private mode or full storage: the round just won't survive a reload.
  }
}

export default function CoursePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);

  const [course, setCourse] = useState<Course | null>(null);
  const [courseError, setCourseError] = useState<string | null>(null);
  const [profile, setProfile] = useState<CourseProfile | null>(null);
  const [rated, setRated] = useState<CourseScore | null>(null);
  const [tees, setTees] = useState<TeeRef[] | null>(null);
  const [tee, setTee] = useState<TeeRef | null>(null);
  const [card, setCard] = useState<Card | null>(null);
  const [cardError, setCardError] = useState<string | null>(null);
  const [rating, setRating] = useState<TeeRating | null>(null);
  const [indexText, setIndexText] = useState("");
  const [scores, setScores] = useState<Record<number, number>>({});
  const [selected, setSelected] = useState<number | null>(null);
  const [myRounds, setMyRounds] = useState<ARound[]>([]);
  const [shown, setShown] = useState<number | "all" | null>(null);

  // Imported Arccos rounds that were matched to this course.
  useEffect(() => {
    let cancelled = false;
    Promise.all([loadRounds(), getMatches()]).then(
      ([rounds, matches]) => {
        if (cancelled) return;
        const here = rounds.filter((r) => playedOn(r, id, matches));
        setMyRounds(here);
        const asked = Number(new URLSearchParams(window.location.search).get("round"));
        setShown(here.some((r) => r.id === asked) ? asked : here.length ? "all" : null);
      },
      () => undefined,
    );
    return () => {
      cancelled = true;
    };
  }, [id]);

  // Course header. Designers and the golfer score are extras: a miss is fine.
  useEffect(() => {
    let cancelled = false;
    setCourse(null);
    setCourseError(null);
    getCourse(id).then(
      (c) => !cancelled && setCourse(c),
      (e: Error) => !cancelled && setCourseError(e.message),
    );
    getProfile(id).then((p) => !cancelled && setProfile(p), () => undefined);
    getScore(id).then((s) => !cancelled && setRated(s), () => undefined);
    listTees(id).then(
      (ts) => {
        if (cancelled) return;
        setTees(ts);
        const remembered = load<string | null>(`yardage:tee:${id}`, null);
        setTee(ts.find((t) => teeKey(t) === remembered) ?? ts[0] ?? null);
      },
      () => !cancelled && setTees([]),
    );
    setIndexText(load<string>("yardage:index", ""));
    return () => {
      cancelled = true;
    };
  }, [id]);

  // Scorecard and rating for the chosen tees, plus any round in progress on them.
  useEffect(() => {
    if (!tee) return;
    let cancelled = false;
    setCard(null);
    setCardError(null);
    setRating(null);
    setScores(load(`yardage:round:${id}:${teeKey(tee)}`, {}));
    getScorecard(id, tee).then(
      (c) => !cancelled && setCard(c),
      (e: Error) => !cancelled && setCardError(e.message),
    );
    getRating(id, tee).then((r) => !cancelled && setRating(r), () => undefined);
    return () => {
      cancelled = true;
    };
  }, [id, tee]);

  const index = parseIndex(indexText);
  const handicap =
    index != null && rating
      ? courseHandicap(index, rating.slopeRating, rating.courseRating, rating.par)
      : null;
  const strokes = useMemo(
    () => (handicap != null && card ? strokesByHole(handicap, card.holes) : null),
    [handicap, card],
  );

  function setScore(hole: number, score: number | null) {
    if (!tee) return;
    setScores((prev) => {
      const next = { ...prev };
      if (score == null) delete next[hole];
      else next[hole] = score;
      save(`yardage:round:${id}:${teeKey(tee)}`, next);
      return next;
    });
  }

  function copyRound(r: ARound) {
    if (!tee || !card) return;
    const next: Record<number, number> = {};
    for (const h of r.holes) {
      if (card.holes.some((c) => c.number === h.n) && h.score >= 1 && h.score <= 20) next[h.n] = h.score;
    }
    setScores(next);
    save(`yardage:round:${id}:${teeKey(tee)}`, next);
  }

  // The round whose shots are listed under the map (only when one round is picked).
  const focusRound = typeof shown === "number" ? myRounds.find((r) => r.id === shown) ?? null : null;

  function updateRound(next: ARound) {
    setMyRounds((rs) => rs.map((r) => (r.id === next.id ? next : r)));
    saveRound(next).catch(() => undefined);
  }

  const tracks: Track[] =
    selected == null || shown == null
      ? []
      : myRounds
          .filter((r) => shown === "all" || r.id === shown)
          .flatMap((r) => r.holes.filter((h) => h.n === selected))
          .map((h) => h.shots.map((s, i) => ({ s: s.s, e: s.e, putt: !h.ownPutts && i >= h.shots.length - h.putts })));

  function clearRound() {
    if (!tee) return;
    setScores({});
    save(`yardage:round:${id}:${teeKey(tee)}`, {});
  }

  if (courseError) {
    return (
      <>
        <p className="notice notice-error">{courseError}</p>
        <p>
          <Link href="/">Back to search</Link>
        </p>
      </>
    );
  }
  if (!course) return <p className="muted">Loading course…</p>;

  const place = [course.city, course.state, course.country].filter(Boolean).join(", ");
  const holeNumbers = card
    ? card.holes.map((h) => h.number)
    : Array.from({ length: course.holes ?? 0 }, (_, i) => i + 1);

  const played = card ? card.holes.filter((h) => scores[h.number] != null) : [];
  const gross = played.reduce((a, h) => a + scores[h.number], 0);
  const parPlayed = played.reduce((a, h) => a + h.par, 0);
  const toPar = gross - parPlayed;
  const net = strokes ? played.reduce((a, h) => a + scores[h.number] - (strokes[h.number] ?? 0), 0) : null;
  const points = strokes
    ? played.reduce((a, h) => a + stableford(scores[h.number], h.par, strokes[h.number] ?? 0), 0)
    : null;

  return (
    <>
      <p className="crumb">
        <Link href="/">← Search</Link>
      </p>

      <header className="course-head">
        <h1>{course.name}</h1>
        <p className="muted">{place}</p>
        <dl className="facts">
          {course.access && (
            <div>
              <dt>Access</dt>
              <dd>{course.access}</dd>
            </div>
          )}
          {course.holes && (
            <div>
              <dt>Holes</dt>
              <dd>{course.holes}</dd>
            </div>
          )}
          {course.yearOpened && (
            <div>
              <dt>Opened</dt>
              <dd>{course.yearOpened}</dd>
            </div>
          )}
          {profile?.architects?.length ? (
            <div>
              <dt>{profile.architects.length > 1 ? "Designers" : "Designer"}</dt>
              <dd>{profile.architects.join(", ")}</dd>
            </div>
          ) : null}
          {rated?.grassyScore != null && (
            <div>
              <dt>Golfer score</dt>
              <dd>
                {rated.grassyScore.toFixed(1)}
                <span className="muted"> / 10 · {rated.totalRatings} ratings</span>
              </dd>
            </div>
          )}
        </dl>
      </header>

      {tees && tees.length === 0 && (
        <p className="notice">There's no scorecard on record for this course yet.</p>
      )}

      {tees && tees.length > 0 && tee && (
        <section className="panel" aria-labelledby="card-title">
          <div className="panel-head">
            <h2 id="card-title">Scorecard</h2>
            <div className="controls">
              <label className="field">
                <span>Tees</span>
                <select
                  value={teeKey(tee)}
                  onChange={(e) => {
                    const t = tees.find((x) => teeKey(x) === e.target.value);
                    if (t) {
                      setTee(t);
                      save(`yardage:tee:${id}`, teeKey(t));
                    }
                  }}
                >
                  {tees.map((t) => (
                    <option key={teeKey(t)} value={teeKey(t)}>
                      {teeLabel(t, tees)}
                    </option>
                  ))}
                </select>
              </label>
              <label className="field">
                <span>Handicap Index</span>
                <input
                  className="index-input"
                  inputMode="decimal"
                  placeholder="14.2"
                  value={indexText}
                  aria-invalid={indexText.trim() !== "" && index == null}
                  onChange={(e) => {
                    setIndexText(e.target.value);
                    save("yardage:index", e.target.value);
                  }}
                />
              </label>
            </div>
          </div>

          <p className="rating-line">
            {rating ? (
              <>
                Rating <b>{rating.courseRating.toFixed(1)}</b> · Slope <b>{rating.slopeRating}</b> · Par{" "}
                <b>{rating.par}</b>
                {handicap != null && (
                  <>
                    {" "}
                    · Course handicap <b>{handicap < 0 ? `+${-handicap}` : handicap}</b>
                  </>
                )}
              </>
            ) : card ? (
              <span className="muted">No Course Rating on record for these tees, so strokes can't be worked out.</span>
            ) : null}
            {indexText.trim() !== "" && index == null && (
              <span className="field-error"> Enter an index between +10 and 54.</span>
            )}
          </p>

          {cardError && <p className="notice notice-error">{cardError}</p>}
          {!card && !cardError && <p className="muted">Loading scorecard…</p>}
          {card && (
            <>
              <Scorecard
                holes={card.holes}
                strokes={strokes}
                scores={scores}
                onScore={setScore}
                selected={selected}
                onSelect={(n) => setSelected((s) => (s === n ? null : n))}
                canSelect={course.holeGeometryAvailable}
              />
              <div className="round">
                <dl className="round-stats" aria-live="polite">
                  <div>
                    <dt>Thru</dt>
                    <dd>{played.length || "–"}</dd>
                  </div>
                  <div>
                    <dt>Gross</dt>
                    <dd>{played.length ? gross : "–"}</dd>
                  </div>
                  <div>
                    <dt>To par</dt>
                    <dd>{played.length ? (toPar === 0 ? "E" : toPar > 0 ? `+${toPar}` : toPar) : "–"}</dd>
                  </div>
                  {net != null && (
                    <div>
                      <dt>Net</dt>
                      <dd>{played.length ? net : "–"}</dd>
                    </div>
                  )}
                  {points != null && (
                    <div>
                      <dt>Stableford</dt>
                      <dd>{played.length ? points : "–"}</dd>
                    </div>
                  )}
                </dl>
                <button type="button" className="btn" onClick={clearRound} disabled={!played.length}>
                  Clear round
                </button>
              </div>
            </>
          )}
        </section>
      )}

      {myRounds.length > 0 && (
        <section className="panel" aria-labelledby="arccos-title">
          <div className="panel-head">
            <h2 id="arccos-title">Your rounds here</h2>
            {course.holeGeometryAvailable && (
              <label className="field">
                <span>Shots on hole maps</span>
                <select
                  value={String(shown ?? "none")}
                  onChange={(e) => {
                    const v = e.target.value;
                    setShown(v === "none" ? null : v === "all" ? "all" : Number(v));
                  }}
                >
                  <option value="all">All rounds</option>
                  {myRounds.map((r) => (
                    <option key={r.id} value={r.id}>
                      {new Date(r.date).toLocaleDateString()}
                    </option>
                  ))}
                  <option value="none">Hide shots</option>
                </select>
              </label>
            )}
          </div>
          <div className="table-scroll">
            <table className="data">
              <thead>
                <tr>
                  <th scope="col">Date</th>
                  <th scope="col" className="num">Score</th>
                  <th scope="col" className="num">Putts</th>
                  <th scope="col" className="num">Greens</th>
                  <th scope="col" className="num">Fairways</th>
                  <th scope="col"><span className="sr-only">Actions</span></th>
                </tr>
              </thead>
              <tbody>
                {myRounds.map((r) => {
                  const st = roundStats(r);
                  return (
                    <tr key={r.id}>
                      <th scope="row" className="nowrap">
                        {new Date(r.date).toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" })}
                      </th>
                      <td className="num strong">
                        {st.score}
                        {st.holes !== 18 && <span className="muted"> · {st.holes} holes</span>}
                      </td>
                      <td className="num">{st.putts}</td>
                      <td className="num">{st.gir}/{st.holes}</td>
                      <td className="num">{st.fwChances ? `${st.fwHit}/${st.fwChances}` : "—"}</td>
                      <td className="num">
                        <button type="button" className="btn btn-small" disabled={!card} onClick={() => copyRound(r)}>
                          Put on scorecard
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <p className="muted small">
            Putting a round on the scorecard replaces the scores above, so you can see its net
            and Stableford totals on the tees you pick.
          </p>
        </section>
      )}

      {course.holeGeometryAvailable ? (
        <section className="panel" aria-labelledby="holes-title">
          <div className="panel-head">
            <h2 id="holes-title">Hole maps</h2>
            <span className="drop-actions">
              <Link href={`/games?course=${id}`} className="btn btn-link">
                Play a money game here
              </Link>
              <Link href={`/play/${id}`} className="btn btn-primary btn-link">
                Track a round
              </Link>
            </span>
          </div>
          <div className="hole-picker" role="group" aria-label="Choose a hole">
            {holeNumbers.map((n) => (
              <button
                key={n}
                type="button"
                className="hole-btn"
                aria-pressed={selected === n}
                onClick={() => setSelected(n)}
              >
                {n}
              </button>
            ))}
          </div>
          {selected == null ? (
            <p className="muted">Pick a hole to see its fairway, green, bunkers and water.</p>
          ) : (
            <HoleDetail
              courseId={id}
              hole={selected}
              card={card}
              strokes={strokes}
              teeName={tee?.name ?? null}
              tracks={tracks}
              round={focusRound}
              onRound={updateRound}
            />
          )}
        </section>
      ) : (
        <p className="notice">Hole maps aren't available for this course yet.</p>
      )}
    </>
  );
}

function HoleDetail({
  courseId,
  hole,
  card,
  strokes,
  teeName,
  tracks,
  round,
  onRound,
}: {
  tracks: Track[];
  round: ARound | null;
  onRound: (r: ARound) => void;
  courseId: string;
  hole: number;
  card: Card | null;
  strokes: Record<number, number> | null;
  teeName: string | null;
}) {
  const facts = useHoleFacts(courseId, hole);
  const onCard = card?.holes.find((h) => h.number === hole);
  const s = strokes?.[hole];
  const played = round?.holes.find((h) => h.n === hole);
  return (
    <div className="hole-detail">
      <HoleMap courseId={courseId} hole={hole} tracks={tracks} />
      <div>
        <h3>
          Hole {hole}
          {(onCard?.par ?? facts?.par) != null && (
            <span className="muted"> · Par {onCard?.par ?? facts?.par}</span>
          )}
        </h3>
        <dl className="facts facts-stack">
          {onCard?.yards != null && (
            <div>
              <dt>{teeName ? `${teeName} tees` : "Card"}</dt>
              <dd>{onCard.yards} yd</dd>
            </div>
          )}
          {facts?.measuredYards != null && (
            <div>
              <dt>Mapped line</dt>
              <dd>{facts.measuredYards} yd</dd>
            </div>
          )}
          {facts?.green.depthYards != null && (
            <div>
              <dt>Green depth</dt>
              <dd>{facts.green.depthYards} yd</dd>
            </div>
          )}
          {onCard?.strokeIndex != null && (
            <div>
              <dt>Stroke index</dt>
              <dd>{onCard.strokeIndex}</dd>
            </div>
          )}
          {s != null && (
            <div>
              <dt>Your strokes</dt>
              <dd>{s === 0 ? "None" : s > 0 ? s : `Give back ${-s}`}</dd>
            </div>
          )}
        </dl>
        <ul className="legend" aria-label="Map key">
          <li><i className="k k-fairway" />Fairway</li>
          <li><i className="k k-green" />Green</li>
          <li><i className="k k-bunker" />Bunker</li>
          <li><i className="k k-water" />Water</li>
          <li><i className="k k-tee" />Tee box</li>
        </ul>
        {round && played && (
          <div className="hole-shots">
            <h4>
              Your shots · {new Date(round.date).toLocaleDateString()}
              <span className="muted"> · scored {played.score}</span>
            </h4>
            <ShotList
              hole={played}
              onChange={(i, shot) =>
                onRound({
                  ...round,
                  holes: round.holes.map((h) =>
                    h.n === hole ? { ...h, shots: h.shots.map((x, j) => (j === i ? shot : x)) } : h,
                  ),
                })
              }
            />
          </div>
        )}
        {!round && tracks.length > 0 && (
          <p className="muted small hole-shots">Pick one round under “Shots on hole maps” to note what happened on each shot.</p>
        )}
      </div>
    </div>
  );
}
