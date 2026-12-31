"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { GameHole, GameStanding, tone } from "@/components/GameParts";
import { loadRounds } from "@/lib/arccos";
import { getCourse, getScorecard, listTees } from "@/lib/golfkit";
import { GAMES, type GameKind, KINDS, type MoneyRound, SPLITS, type Wager, label, money, newRound, season, settle, tally } from "@/lib/games";

// Money games: set up a round with games and wagers, keep everyone's score,
// see who is up, and keep a running ledger. Everything is kept in this browser
// for now, so one phone holds the round and enters the scores.

const ROUNDS = "yardage:games";
const GOLFERS = "yardage:golfers";
const PAID = "yardage:games:paid";
const ME = "yardage:me";

function read<T>(key: string, fallback: T): T {
  try {
    return JSON.parse(localStorage.getItem(key) ?? "null") ?? fallback;
  } catch {
    return fallback;
  }
}

function write(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {}
}

const day = (iso: string) => new Date(iso).toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" });

type View = { kind: "rounds" } | { kind: "ledger" } | { kind: "setup" } | { kind: "round"; id: number };

export default function GamesPage() {
  const [rounds, setRounds] = useState<MoneyRound[]>([]);
  const [view, setView] = useState<View>({ kind: "rounds" });
  const [ready, setReady] = useState(false);
  const [onCourse, setOnCourse] = useState<string | null>(null); // arriving from a course page to set a game up there
  const router = useRouter();

  useEffect(() => {
    setRounds(read<MoneyRound[]>(ROUNDS, []));
    setReady(true);
    const course = new URLSearchParams(window.location.search).get("course");
    if (course) {
      setOnCourse(course);
      setView({ kind: "setup" });
    }
  }, []);

  function save(list: MoneyRound[]) {
    setRounds(list);
    write(ROUNDS, list);
  }
  const update = (r: MoneyRound) => save(rounds.map((x) => (x.id === r.id ? r : x)));

  const open = view.kind === "round" ? rounds.find((r) => r.id === view.id) : undefined;
  if (open) {
    return open.started ? (
      <Score round={open} onChange={update} onLeave={() => setView({ kind: "rounds" })} />
    ) : (
      <FirstTee
        round={open}
        onChange={(r) => {
          update(r);
          if (r.started && r.courseId) router.push(`/play/${r.courseId}`); // on to the hole map
        }}
        onLeave={() => setView({ kind: "rounds" })}
      />
    );
  }
  if (view.kind === "setup") {
    return (
      <Setup
        courseId={onCourse}
        onCancel={() => (onCourse ? router.push(`/course/${onCourse}`) : setView({ kind: "rounds" }))}
        onStart={(r) => {
          save([r, ...rounds]);
          setOnCourse(null);
          if (r.started && r.courseId) router.push(`/play/${r.courseId}`);
          else setView({ kind: "round", id: r.id });
        }}
      />
    );
  }

  return (
    <>
      <header className="play-head">
        <div className="course-head">
          <h1>Games</h1>
          <p className="lede">Play for a few dollars, keep everyone's score, and keep a running tally of who owes whom.</p>
        </div>
        <button type="button" className="btn btn-primary" onClick={() => setView({ kind: "setup" })}>New round</button>
      </header>

      <div className="range" role="group" aria-label="Rounds or ledger">
        <button type="button" className="chip" aria-pressed={view.kind === "rounds"} onClick={() => setView({ kind: "rounds" })}>Rounds</button>
        <button type="button" className="chip" aria-pressed={view.kind === "ledger"} onClick={() => setView({ kind: "ledger" })}>Ledger</button>
      </div>

      {view.kind === "ledger" ? (
        <Ledger rounds={rounds} />
      ) : !ready ? null : rounds.length === 0 ? (
        <p className="notice">No rounds yet. Start one with "New round": pick the players, the games and the wagers.</p>
      ) : (
        rounds.map((r) => {
          const t = tally(r);
          return (
            <section className="panel" key={r.id} aria-label={`${r.course}, ${day(r.date)}`}>
              <div className="panel-head">
                <div>
                  <h2>{r.course || "Round"} · {day(r.date)}</h2>
                  <p className="muted small">{label(r.wagers)}</p>
                </div>
                <span className={`tag${r.done ? "" : " tag-green"}`}>{r.done ? "Played" : r.started ? `Thru ${t.played}` : "Not started"}</span>
              </div>
              <div className="g-slots">
                {r.players.map((n) => (
                  <span key={n} className="g-slot">
                    {n}
                    {r.wagers.length > 0 && t.inGame.includes(n) && <b className={tone(t.totals[n])}>{money(t.totals[n])}</b>}
                  </span>
                ))}
              </div>
              {r.out.length > 0 && <p className="muted small">Not in the money games: {r.out.join(", ")}</p>}
              <div className="drop-actions play-actions">
                <button type="button" className={`btn${r.done ? "" : " btn-primary"}`} onClick={() => setView({ kind: "round", id: r.id })}>
                  {r.done ? "Open" : r.started ? "Keep score" : "Start on the first tee"}
                </button>
                {r.courseId && r.started && (
                  <Link className="btn btn-link" href={r.done ? `/course/${r.courseId}${r.roundId ? `?round=${r.roundId}` : ""}` : `/play/${r.courseId}`}>
                    {r.done ? (r.roundId ? "Your shots on the course" : "The course") : "Score on the hole map"}
                  </Link>
                )}
                <button
                  type="button"
                  className="btn btn-quiet"
                  onClick={() => confirm("Delete this round? It comes off the ledger too.") && save(rounds.filter((x) => x.id !== r.id))}
                >
                  Delete
                </button>
              </div>
            </section>
          );
        })
      )}
      <p className="muted small">Rounds and the ledger are kept on this phone. One person keeps the round and enters the scores.</p>
    </>
  );
}

// ---------- setting up a round ----------

function Setup({ courseId: fromCourse, onStart, onCancel }: { courseId?: string | null; onStart: (r: MoneyRound) => void; onCancel: () => void }) {
  const [course, setCourse] = useState("");
  const [courseId, setCourseId] = useState<string | null>(fromCourse ?? null);
  const [pars, setPars] = useState<number[] | null>(null);
  const [tracked, setTracked] = useState<{ id: string; name: string }[]>([]); // courses you've tracked a round on
  const [me, setMe] = useState(0);
  const [names, setNames] = useState<string[]>(["", "", "", ""]);
  const [out, setOut] = useState<number[]>([]);
  const [wagers, setWagers] = useState<{ kind: GameKind; stake: string }[]>([{ kind: "Skins", stake: "2" }]);
  const [picking, setPicking] = useState(false);

  useEffect(() => {
    const last = read<string[]>(GOLFERS, []);
    if (last.length) setNames([0, 1, 2, 3].map((i) => last[i] ?? ""));
    const i = last.indexOf(read<string>(ME, ""));
    if (i >= 0) setMe(i);
    loadRounds().then((all) => {
      const seen = new Map<string, string>();
      for (const r of all) if (r.gkCourseId && !seen.has(r.gkCourseId)) seen.set(r.gkCourseId, r.courseName);
      setTracked([...seen].map(([id, name]) => ({ id, name })));
    }, () => undefined);
  }, []);

  // A course brings its name and its real pars.
  useEffect(() => {
    if (!courseId) return setPars(null);
    let cancelled = false;
    getCourse(courseId).then((c) => !cancelled && setCourse(c.name), () => undefined);
    listTees(courseId)
      .then((tees) => {
        const saved = read<string | null>(`yardage:tee:${courseId}`, null);
        const t = tees.find((x) => `${x.name}|${x.gender}` === saved) ?? tees[0];
        return t ? getScorecard(courseId, t) : null;
      })
      .then((card) => {
        if (cancelled || !card) return;
        const list = Array.from({ length: 18 }, (_, i) => card.holes.find((h) => h.number === i + 1)?.par ?? 4);
        setPars(list);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [courseId]);

  const players = names.map((n) => n.trim()).filter(Boolean);
  const unique = new Set(players.map((n) => n.toLowerCase())).size === players.length;
  const four = players.length === 4;
  const left = KINDS.filter((k) => !wagers.some((w) => w.kind === k));
  const blocked = wagers.filter((w) => GAMES[w.kind].four && !four).map((w) => w.kind);
  const problem =
    players.length < 2 ? "Add at least two players."
    : !unique ? "Two players have the same name."
    : blocked.length ? `${blocked.join(" and ")} need${blocked.length === 1 ? "s" : ""} four players.`
    : null;

  function start() {
    if (problem) return;
    write(GOLFERS, players);
    const list: Wager[] = wagers.map((w) => ({ kind: w.kind, stake: Number(w.stake) || 0 })).filter((w) => w.stake > 0);
    const r = newRound(course.trim(), players, list, pars ?? undefined);
    if (courseId) r.courseId = courseId;
    r.me = names[me]?.trim() || players[0];
    write(ME, r.me);
    r.out = names.map((n, i) => (out.includes(i) ? n.trim() : "")).filter(Boolean);
    r.started = r.started || r.out.length > 0; // nothing to settle on the tee when someone sits out
    onStart(r);
  }

  return (
    <>
      <header className="course-head">
        <h1>New round</h1>
      </header>

      <section className="panel" aria-labelledby="who-title">
        <h2 id="who-title">Where and who</h2>
        <label className="field">
          <span>Course</span>
          <input value={course} onChange={(e) => { setCourse(e.target.value); setCourseId(null); }} placeholder="Rancho Park" maxLength={60} />
        </label>
        {tracked.length > 0 && !fromCourse && (
          <label className="field">
            <span>Or a course you've tracked a round on</span>
            <select value={courseId ?? ""} onChange={(e) => setCourseId(e.target.value || null)}>
              <option value="">Not one of these</option>
              {tracked.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </label>
        )}
        {courseId && (
          <p className="muted small">
            {pars ? "Pars come from this course's scorecard." : "Looking up this course's pars…"} You'll keep score on its hole
            maps, and your own score is taken from the shots you track.
          </p>
        )}
        {names.map((n, i) => (
          <div className="g-player" key={i}>
            <label className="field">
              <span>Player {i + 1}{i > 1 ? " (optional)" : ""}</span>
              <input value={n} maxLength={20} onChange={(e) => setNames(names.map((x, j) => (j === i ? e.target.value : x)))} />
            </label>
            {n.trim() && (
              <label className="field-inline">
                <input type="radio" name="g-me" checked={me === i} onChange={() => setMe(i)} />
                <span>This is me</span>
              </label>
            )}
            {n.trim() && (
              <label className="field-inline">
                <input type="checkbox" checked={!out.includes(i)} onChange={(e) => setOut(e.target.checked ? out.filter((x) => x !== i) : [...out, i])} />
                <span>In the money games</span>
              </label>
            )}
          </div>
        ))}
      </section>

      <section className="panel" aria-labelledby="games-title">
        <h2 id="games-title">Games on this round</h2>
        {wagers.length === 0 && <p>No game yet: just the round.</p>}
        {wagers.map((w, i) => (
          <div className="g-wager" key={w.kind}>
            <div className="g-row">
              <b>{w.kind}</b>
              <span className="g-stake">
                $
                <input
                  aria-label={`Wager in dollars for ${w.kind}`}
                  inputMode="numeric"
                  value={w.stake}
                  onChange={(e) => setWagers(wagers.map((x, j) => (j === i ? { ...x, stake: e.target.value.replace(/\D/g, "").slice(0, 3) } : x)))}
                />
              </span>
              <button type="button" className="btn btn-small btn-quiet" onClick={() => setWagers(wagers.filter((_, j) => j !== i))}>Remove</button>
            </div>
            <p className="muted small">${w.stake || 0} {GAMES[w.kind].unit}. {GAMES[w.kind].blurb}</p>
          </div>
        ))}
        {left.length > 0 && (
          <button type="button" className="btn g-add" aria-expanded={picking} onClick={() => setPicking(!picking)}>
            {picking ? "Close the list" : "Add a game"}
          </button>
        )}
        {picking && left.map((k) => (
          <button
            type="button"
            key={k}
            className="g-pick"
            onClick={() => {
              setWagers([...wagers, { kind: k, stake: String(GAMES[k].stake) }]);
              setPicking(false);
            }}
          >
            <b>
              {k}
              <span className="muted small"> {GAMES[k].teams ? "· two against two" : GAMES[k].four ? "· four players" : ""}{GAMES[k].pick ? " · a choice each hole" : ""}</span>
            </b>
            <span className="muted small">{GAMES[k].blurb}</span>
          </button>
        ))}
      </section>

      {problem && <p className="notice" role="status">{problem}</p>}
      <div className="drop-actions play-actions">
        <button type="button" className="btn btn-primary" disabled={!!problem} onClick={start}>Start the round</button>
        <button type="button" className="btn btn-quiet" onClick={onCancel}>Cancel</button>
      </div>
    </>
  );
}

// ---------- on the first tee ----------

/** A list of names that can be dragged into order, with arrows as a second way. */
function OrderList({ order, onChange }: { order: string[]; onChange: (order: string[]) => void }) {
  const [held, setHeld] = useState<{ name: string; dy: number } | null>(null);
  const drag = useRef<{ name: string; y: number; step: number } | null>(null);
  const latest = useRef(order);
  latest.current = order;

  const swap = (i: number, j: number) => {
    const o = [...latest.current];
    [o[i], o[j]] = [o[j], o[i]];
    onChange(o);
  };

  return (
    <ol className="g-order">
      {order.map((name, i) => (
        <li key={name} className={held?.name === name ? "g-held" : undefined} style={held?.name === name ? { transform: `translateY(${held.dy}px)` } : undefined}>
          <div
            className="g-grip"
            onPointerDown={(e) => {
              const row = e.currentTarget.parentElement!;
              e.currentTarget.setPointerCapture(e.pointerId);
              drag.current = { name, y: e.clientY, step: row.getBoundingClientRect().height + 8 };
              setHeld({ name, dy: 0 });
            }}
            onPointerMove={(e) => {
              // The row follows the finger and swaps places as it passes a neighbour.
              const d = drag.current;
              if (!d) return;
              const o = [...latest.current];
              let at = o.indexOf(d.name);
              let dy = e.clientY - d.y;
              while (dy > d.step / 2 && at < o.length - 1) { [o[at], o[at + 1]] = [o[at + 1], o[at]]; at++; d.y += d.step; dy -= d.step; }
              while (dy < -d.step / 2 && at > 0) { [o[at], o[at - 1]] = [o[at - 1], o[at]]; at--; d.y -= d.step; dy += d.step; }
              if (o.join("\n") !== latest.current.join("\n")) onChange(o);
              setHeld({ name: d.name, dy });
            }}
            onPointerUp={() => { drag.current = null; setHeld(null); }}
            onPointerCancel={() => { drag.current = null; setHeld(null); }}
          >
            <svg aria-hidden="true" width="14" height="22" viewBox="0 0 14 22"><g fill="currentColor"><circle cx="3" cy="4" r="2" /><circle cx="11" cy="4" r="2" /><circle cx="3" cy="11" r="2" /><circle cx="11" cy="11" r="2" /><circle cx="3" cy="18" r="2" /><circle cx="11" cy="18" r="2" /></g></svg>
            <span className="shot-n" aria-hidden="true">{i + 1}</span>
            <span className="shot-main">
              <b>{name}</b>
              <span className="muted small">Holes {[0, 4, 8, 12, 16].map((k) => k + i + 1).filter((k) => k <= 18).join(", ")}</span>
            </span>
          </div>
          <button type="button" className="btn btn-small" aria-label={`Move ${name} earlier`} disabled={i === 0} onClick={() => swap(i, i - 1)}>↑</button>
          <button type="button" className="btn btn-small" aria-label={`Move ${name} later`} disabled={i === order.length - 1} onClick={() => swap(i, i + 1)}>↓</button>
        </li>
      ))}
    </ol>
  );
}

function FirstTee({ round, onChange, onLeave }: { round: MoneyRound; onChange: (r: MoneyRound) => void; onLeave: () => void }) {
  const P = round.players;
  const teamGames = round.wagers.filter((w) => GAMES[w.kind].teams).map((w) => w.kind);
  return (
    <>
      <header className="course-head">
        <h1>On the first tee</h1>
        <p className="lede">{round.course || "Round"} · {label(round.wagers)}</p>
        <p>Settle these before anyone hits. They stay the same for the whole round.</p>
      </header>

      {round.wagers.some((w) => w.kind === "Hog") && (
        <section className="panel" aria-labelledby="order-title">
          <h2 id="order-title">Hog order</h2>
          <p className="muted small">Drag a player to change the order, or use the arrows. The first is the Hog on hole 1, the second on hole 2, and so on, round and round.</p>
          <OrderList order={round.order} onChange={(order) => onChange({ ...round, order })} />
        </section>
      )}

      {teamGames.length > 0 && (
        <section className="panel" aria-labelledby="teams-title">
          <h2 id="teams-title">Teams</h2>
          <p className="muted small">For {teamGames.join(", ")}.</p>
          <div className="g-stack" role="group" aria-label="Teams">
            {SPLITS.map((s, i) => (
              <button type="button" key={i} className="btn g-choice" aria-pressed={round.teams === i} onClick={() => onChange({ ...round, teams: i })}>
                {P[s[0]]} & {P[s[1]]} v {P[s[2]]} & {P[s[3]]}
              </button>
            ))}
          </div>
        </section>
      )}

      <div className="drop-actions play-actions">
        <button type="button" className="btn btn-primary" onClick={() => onChange({ ...round, started: true })}>Start the round</button>
        <button type="button" className="btn btn-quiet" onClick={onLeave}>Back to rounds</button>
      </div>
    </>
  );
}

// ---------- keeping score ----------

function Score({ round, onChange, onLeave }: { round: MoneyRound; onChange: (r: MoneyRound) => void; onLeave: () => void }) {
  const P = round.players;
  const t = tally(round);
  const [hole, setHole] = useState(() => Math.min(18, t.played + 1));
  const h = hole - 1;
  const locked = round.done;
  const par = round.pars[h];

  return (
    <>
      <header className="course-head">
        <h1>{locked ? "Final" : "Keep score"}</h1>
        <p className="lede">{round.course || "Round"} · {day(round.date)}</p>
        {round.courseId && !locked && (
          <p><Link className="btn btn-link" href={`/play/${round.courseId}`}>Score on the hole map</Link></p>
        )}
      </header>

      <section className="panel" aria-label={`Hole ${hole}`}>
        <div className="g-hole">
          <button type="button" className="btn btn-small" aria-label="Previous hole" disabled={hole === 1} onClick={() => setHole(hole - 1)}>‹</button>
          <div>
            <h2>Hole {hole}</h2>
            <label className="field-inline">
              <span>Par</span>
              <select value={par} disabled={locked} onChange={(e) => onChange({ ...round, pars: round.pars.map((p, i) => (i === h ? Number(e.target.value) : p)) })}>
                <option value={3}>3</option>
                <option value={4}>4</option>
                <option value={5}>5</option>
              </select>
            </label>
          </div>
          <button type="button" className="btn btn-small" aria-label="Next hole" disabled={hole === 18} onClick={() => setHole(hole + 1)}>›</button>
        </div>
        <GameHole round={round} hole={hole} onChange={onChange} />
      </section>

      {round.wagers.length > 0 && (
        <section className="panel" aria-labelledby="money-title">
          <h2 id="money-title">{locked ? "Result" : "Money so far"}</h2>
          <GameStanding round={round} />
        </section>
      )}

      <div className="drop-actions play-actions">
        {locked ? (
          <button type="button" className="btn" onClick={() => onChange({ ...round, done: false })}>Reopen to fix a score</button>
        ) : (
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => {
              if (t.played < 18 && !confirm(`Only ${t.played} holes have every score in. Finish anyway and settle the games as they stand?`)) return;
              onChange({ ...round, done: true });
              onLeave();
            }}
          >
            Finish and add to the ledger
          </button>
        )}
        <button type="button" className="btn btn-quiet" onClick={onLeave}>Back to rounds</button>
      </div>
    </>
  );
}

// ---------- the ledger ----------

function Ledger({ rounds }: { rounds: MoneyRound[] }) {
  const [paid, setPaid] = useState<Record<string, boolean>>({});
  useEffect(() => setPaid(read<Record<string, boolean>>(PAID, {})), []);

  const totals = season(rounds);
  const people = Object.entries(totals).sort((a, b) => b[1] - a[1]);
  const finished = rounds.filter((r) => r.done).length;
  if (!people.length) return <p className="notice">Nothing on the ledger yet. Finished rounds with a game on them show up here.</p>;

  return (
    <>
      <section className="panel" aria-labelledby="season-title">
        <h2 id="season-title">So far</h2>
        {people.map(([name, n]) => (
          <div className="g-row g-line" key={name}>
            <b>{name}</b>
            <span className={`g-total ${tone(n)}`}>{money(n)}</span>
          </div>
        ))}
        <p className="muted small">{finished} finished round{finished === 1 ? "" : "s"}.</p>
      </section>
      <section className="panel" aria-labelledby="settle-title">
        <h2 id="settle-title">Settle up</h2>
        <p className="muted small">A short list of payments that squares everyone. Dead Country Club keeps the tally; you pay each other however you already do.</p>
        {settle(totals).map((p) => {
          const text = `${p.from} pays ${p.to} $${p.amount % 1 ? p.amount.toFixed(2) : p.amount}`;
          return (
            <div className="g-row" key={text}>
              <span className={paid[text] ? "g-paid" : undefined}>{text}</span>
              <button
                type="button"
                className="btn btn-small"
                aria-pressed={!!paid[text]}
                onClick={() => {
                  const next = { ...paid, [text]: !paid[text] };
                  setPaid(next);
                  write(PAID, next);
                }}
              >
                {paid[text] ? "Paid" : "Mark as paid"}
              </button>
            </div>
          );
        })}
      </section>
    </>
  );
}
