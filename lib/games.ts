// Money games on a round: the games a group can play, how each is scored from
// the hole-by-hole scores, and the ledger that follows. Pure functions; the
// page keeps the rounds in this browser.
//
// Scores are gross. Points games (skins, Stableford, Hog, Bingo Bango Bongo)
// settle the difference in points between each pair of players.

export type GameKind =
  | "Skins" | "Match play" | "Nassau" | "Vegas" | "Stableford" | "Stroke play" | "Hog" | "Bingo Bango Bongo";

export interface GameInfo {
  unit: string; // what one wager buys
  short?: string; // the same, for a title
  blurb: string; // how it's played, in a line or two
  teams?: boolean; // two against two: needs four players and teams
  four?: boolean; // needs exactly four players
  pick?: boolean; // needs a choice on each hole
  stake: number; // a usual wager, as a starting point
}

export const GAMES: Record<GameKind, GameInfo> = {
  Skins: { stake: 2, unit: "a skin, from each other player", short: "a skin", blurb: "Win a hole outright and take a skin. A tied hole carries its skin to the next." },
  "Match play": { stake: 5, unit: "each, on the match", short: "each", teams: true, four: true, blurb: "Two against two. The better score of each pair wins the hole; most holes wins." },
  Nassau: { stake: 5, unit: "each, on each of three matches", short: "a match", teams: true, four: true, blurb: "Three matches in one: the front nine, the back nine and all 18. Two against two." },
  Vegas: { stake: 1, unit: "a point", teams: true, four: true, blurb: "Two against two. A pair's scores make a number, low score first (a 4 and a 5 make 45). The lower number wins the difference in points." },
  Stableford: { stake: 1, unit: "a point", blurb: "Points on every hole: 1 for a bogey, 2 for par, 3 for a birdie, 4 for an eagle. Most points wins the difference." },
  "Stroke play": { stake: 2, unit: "each, into the pot", short: "each", blurb: "Lowest total score takes the pot. A tie splits it." },
  Hog: { stake: 1, unit: "a point", four: true, pick: true, blurb: "A different player is the Hog on each hole, in an order set on the first tee. After all four tee shots, and before any second shot, the Hog says how the hole is played: Hog, one against the other three, or with a partner. Low ball wins. Playing it Hog and winning is 3 points; losing gives the other three 1 each. With a partner it is 1 point each to the winning pair. A tie scores nothing." },
  "Bingo Bango Bongo": { stake: 1, unit: "a point", pick: true, blurb: "Three points a hole: first on the green (bingo), closest to the pin once all are on (bango), first in the hole (bongo)." },
};

export const KINDS = Object.keys(GAMES) as GameKind[];

/** The three ways four players split into two pairs, by position in `players`. */
export const SPLITS = [[0, 1, 2, 3], [0, 2, 1, 3], [0, 3, 1, 2]] as const;

export interface Wager {
  kind: GameKind;
  stake: number; // dollars
}

export interface MoneyRound {
  id: number;
  date: string; // ISO
  course: string;
  players: string[]; // two to four names
  out: string[]; // playing, but not in the money games
  pars: number[]; // 18
  wagers: Wager[];
  order: string[]; // who is the Hog, hole by hole; set on the first tee
  teams: number; // index into SPLITS
  scores: Record<string, (number | null)[]>;
  hog: Record<number, string>; // how the Hog played each hole: "alone" or a partner's name
  bbb: Record<number, { bingo?: string; bango?: string; bongo?: string }>;
  started: boolean;
  done: boolean;
  courseId?: string; // the course it's played on, when started from a course
  roundId?: number; // your own tracked round of shots on that course
  me?: string; // which player is you
}

export interface Row {
  name: string;
  mid: string;
  cash?: number;
}

export interface Panel {
  kind: GameKind;
  title: string;
  status: string;
  how: string;
  rows: Row[];
  dollars: Record<string, number>;
}

export interface Tally {
  panels: Panel[];
  totals: Record<string, number>; // dollars across every game, as it stands
  played: number; // holes with every score in, from the first
  inGame: string[];
  full: boolean; // four players, all in the games
  sides: [string[], string[]] | null; // the two pairs, when there are four
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

export const label = (wagers: Wager[]) =>
  wagers.length ? wagers.map((w) => `$${w.stake} ${w.kind}`).join(" · ") : "No game";

/** Whether a round's wagers need anything settled on the first tee. */
export const needsTee = (r: MoneyRound) =>
  r.players.length === 4 && r.out.length === 0 && r.wagers.some((w) => w.kind === "Hog" || GAMES[w.kind].teams);

export function tally(r: MoneyRound): Tally {
  const P = r.players;
  const inGame = P.filter((n) => !r.out.includes(n));
  const full = P.length === 4 && inGame.length === 4;
  const zero = () => Object.fromEntries(P.map((n) => [n, 0])) as Record<string, number>;
  const score = (n: string, i: number) => r.scores[n]?.[i] ?? null;
  let played = 0;
  while (played < 18 && P.every((n) => score(n, played) != null)) played++;
  const best = (team: string[], i: number) => Math.min(...team.map((n) => score(n, i)!));
  const split = SPLITS[r.teams] ?? SPLITS[0];
  const A = [P[split[0]], P[split[1]]];
  const B = [P[split[2]], P[split[3]]];
  const pair = (t: string[]) => t.join(" & ");
  // Points games settle the difference in points with each other player.
  const byPoints = (pts: Record<string, number>, stake: number, who: string[]) => {
    const total = who.reduce((a, n) => a + pts[n], 0);
    return { ...zero(), ...Object.fromEntries(who.map((n) => [n, stake * (who.length * pts[n] - total)])) };
  };
  const leads = (who: string[], many: string, one: string) => `${who.join(" and ")} ${who.length > 1 ? many : one}`;
  const pointRows = (pts: Record<string, number>, word: string, d: Record<string, number>, who: string[]): Row[] =>
    P.map((n) => (who.includes(n) ? { name: n, mid: plural(pts[n], word), cash: d[n] } : { name: n, mid: "Not in the game" }));
  const needFour = "Needs four players, all in the game.";
  const panels: Panel[] = [];

  for (const w of r.wagers) {
    const info = GAMES[w.kind];
    const p: Panel = { kind: w.kind, title: `${w.kind} · $${w.stake} ${info.short ?? info.unit}`, how: info.blurb, dollars: zero(), rows: [], status: "" };
    const live = inGame.length > 1;

    if ((info.four || info.teams) && !full) {
      p.status = needFour;
    } else if (w.kind === "Skins") {
      const won = zero();
      let carry = 0;
      for (let i = 0; i < played && live; i++) {
        const row = inGame.map((n) => score(n, i)!);
        const low = Math.min(...row);
        if (row.filter((v) => v === low).length === 1) { won[inGame[row.indexOf(low)]] += carry + 1; carry = 0; } else carry++;
      }
      if (live) {
        p.dollars = byPoints(won, w.stake, inGame);
        p.status = `The next hole is worth ${plural(carry + 1, "skin")}: $${w.stake * (inGame.length - 1) * (carry + 1)} to the winner.`;
      } else p.status = "Needs at least two players in the game.";
      p.rows = pointRows(won, "skin", p.dollars, live ? inGame : []);
    } else if (w.kind === "Vegas") {
      const num = (t: string[], i: number) => { const [lo, hi] = t.map((n) => score(n, i)!).sort((a, b) => a - b); return lo * 10 + hi; };
      let pts = 0;
      for (let i = 0; i < played; i++) pts += num(B, i) - num(A, i);
      A.forEach((n) => (p.dollars[n] = pts * w.stake));
      B.forEach((n) => (p.dollars[n] = -pts * w.stake));
      p.status = `${pair(A)} v ${pair(B)}. ` + (pts === 0 ? `Level after ${plural(played, "hole")}.` : `${pair(pts > 0 ? A : B)} lead by ${plural(Math.abs(pts), "point")} after ${plural(played, "hole")}.`);
      p.rows = [A, B].map((t, k) => ({ name: pair(t), mid: "", cash: (k ? -pts : pts) * w.stake }));
    } else if (info.teams) {
      const match = (from: number, to: number) => {
        let up = 0, n = 0;
        for (let i = from; i < Math.min(to, played); i++) { n++; const a = best(A, i), b = best(B, i); up += a < b ? 1 : a > b ? -1 : 0; }
        const left = to - from - n;
        const over = n > 0 && (left === 0 || Math.abs(up) > left);
        const text = n === 0 ? "Not started" : up === 0 ? (over ? "Halved" : `All square thru ${n}`)
          : pair(up > 0 ? A : B) + (over ? ` won ${Math.abs(up)}${left ? ` & ${left}` : " up"}` : ` ${Math.abs(up)} up thru ${n}`);
        return { up, text };
      };
      const bets: [string, { up: number; text: string }][] = w.kind === "Nassau"
        ? [["Front nine", match(0, 9)], ["Back nine", match(9, 18)], ["All 18", match(0, 18)]]
        : [["The match", match(0, 18)]];
      for (const [, m] of bets) {
        const sgn = Math.sign(m.up);
        A.forEach((n) => (p.dollars[n] += sgn * w.stake));
        B.forEach((n) => (p.dollars[n] -= sgn * w.stake));
      }
      p.rows = bets.map(([name, m]) => ({ name, mid: m.text }));
      p.status = `${pair(A)} v ${pair(B)}. ${bets[bets.length - 1][1].text}${bets.length > 1 ? " overall" : ""}.`;
    } else if (w.kind === "Stableford") {
      const pts = zero();
      for (let i = 0; i < played; i++) for (const n of inGame) pts[n] += Math.max(0, 2 - (score(n, i)! - r.pars[i]));
      if (live) p.dollars = byPoints(pts, w.stake, inGame);
      const top = Math.max(0, ...inGame.map((n) => pts[n]));
      p.status = inGame.length ? `${leads(inGame.filter((n) => pts[n] === top), "lead", "leads")} with ${plural(top, "point")}.` : "";
      p.rows = pointRows(pts, "point", p.dollars, inGame);
    } else if (w.kind === "Stroke play") {
      const tot = zero();
      for (let i = 0; i < played; i++) for (const n of inGame) tot[n] += score(n, i)!;
      const low = Math.min(...inGame.map((n) => tot[n]));
      const lead = inGame.filter((n) => tot[n] === low);
      if (live && played) for (const n of inGame) p.dollars[n] = lead.includes(n) ? (w.stake * inGame.length) / lead.length - w.stake : -w.stake;
      p.status = played && live ? `${leads(lead, "share the lead", "leads")} on ${low} after ${plural(played, "hole")}. The pot is $${w.stake * inGame.length}.` : "Not started.";
      p.rows = P.map((n) => (inGame.includes(n) ? { name: n, mid: plural(tot[n], "stroke"), cash: p.dollars[n] } : { name: n, mid: "Not in the game" }));
    } else if (w.kind === "Hog") {
      const pts = zero();
      for (let i = 0; i < played; i++) {
        const hog = r.order[i % 4], how = r.hog[i];
        if (!how) continue; // the Hog hasn't said how the hole is played
        const side = how === "alone" ? [hog] : [hog, how];
        const rest = P.filter((n) => !side.includes(n));
        const a = best(side, i), b = best(rest, i);
        if (a < b) side.forEach((n) => (pts[n] += how === "alone" ? 3 : 1));
        else if (b < a) rest.forEach((n) => (pts[n] += 1));
      }
      p.dollars = byPoints(pts, w.stake, P);
      p.rows = pointRows(pts, "point", p.dollars, P);
      p.status = `Hog order: ${r.order.join(", ")}.`;
    } else if (w.kind === "Bingo Bango Bongo") {
      const pts = zero();
      for (let i = 0; i < 18; i++) for (const k of ["bingo", "bango", "bongo"] as const) { const n = r.bbb[i]?.[k]; if (n && inGame.includes(n)) pts[n] += 1; }
      if (live) p.dollars = byPoints(pts, w.stake, inGame);
      p.rows = pointRows(pts, "point", p.dollars, inGame);
      p.status = "Three points to hand out on every hole.";
    }
    panels.push(p);
  }

  const totals = zero();
  for (const p of panels) for (const n of P) totals[n] += p.dollars[n];
  return { panels, totals, played, inGame, full, sides: P.length === 4 ? [A, B] : null };
}

/** Each player's total across finished rounds. */
export function season(rounds: MoneyRound[]): Record<string, number> {
  const out: Record<string, number> = {};
  for (const r of rounds) {
    if (!r.done) continue;
    const t = tally(r);
    for (const n of t.inGame) out[n] = (out[n] ?? 0) + t.totals[n];
  }
  return out;
}

export interface Payment {
  from: string;
  to: string;
  amount: number;
}

/** A short list of payments that squares everyone: biggest debt to biggest credit. */
export function settle(totals: Record<string, number>): Payment[] {
  const up = Object.entries(totals).filter(([, v]) => v > 0.005).sort((a, b) => b[1] - a[1]).map(([n, v]) => ({ n, v }));
  const down = Object.entries(totals).filter(([, v]) => v < -0.005).sort((a, b) => a[1] - b[1]).map(([n, v]) => ({ n, v: -v }));
  const out: Payment[] = [];
  for (let i = 0, j = 0; i < down.length && j < up.length; ) {
    const amount = Math.min(down[i].v, up[j].v);
    out.push({ from: down[i].n, to: up[j].n, amount: Math.round(amount * 100) / 100 });
    if ((down[i].v -= amount) < 0.005) i++;
    if ((up[j].v -= amount) < 0.005) j++;
  }
  return out;
}

export const money = (n: number) =>
  Math.abs(n) < 0.005 ? "$0" : `${n < 0 ? "−$" : "+$"}${Math.abs(n) % 1 ? Math.abs(n).toFixed(2) : Math.abs(n)}`;

/** A new round, not yet started. */
export function newRound(course: string, players: string[], wagers: Wager[], pars?: number[]): MoneyRound {
  const r: MoneyRound = {
    id: Date.now(), date: new Date().toISOString(), course, players, out: [],
    pars: pars?.length === 18 ? pars : new Array(18).fill(4),
    wagers, order: [...players], teams: 0,
    scores: Object.fromEntries(players.map((n) => [n, new Array(18).fill(null)])),
    hog: {}, bbb: {}, started: false, done: false,
  };
  r.started = !needsTee(r);
  return r;
}

/**
 * Your own scores, from the round you're tracking shot by shot, put into the
 * game. `holes` are [hole number, strokes]; a hole not played yet is left as
 * it was, so a score typed in by hand survives until the shots say otherwise.
 */
export function withMine(r: MoneyRound, holes: [number, number][], roundId?: number): MoneyRound {
  if (!r.me || !r.scores[r.me]) return r;
  const mine = [...r.scores[r.me]];
  let changed = roundId != null && r.roundId !== roundId;
  for (const [n, strokes] of holes) {
    if (n < 1 || n > 18 || strokes <= 0 || mine[n - 1] === strokes) continue;
    mine[n - 1] = strokes;
    changed = true;
  }
  return changed ? { ...r, roundId: roundId ?? r.roundId, scores: { ...r.scores, [r.me]: mine } } : r;
}

/** What you won or lost in the games played on each tracked round, by that round's id. */
export function moneyByRound(rounds: MoneyRound[]): Map<number, number> {
  const out = new Map<number, number>();
  for (const r of rounds) {
    if (r.roundId == null || !r.me || !r.wagers.length) continue;
    const t = tally(r);
    if (t.inGame.includes(r.me)) out.set(r.roundId, (out.get(r.roundId) ?? 0) + t.totals[r.me]);
  }
  return out;
}

// Rounds are kept in this browser.
const ROUNDS = "yardage:games";

export function loadGames(): MoneyRound[] {
  try {
    const saved = JSON.parse(localStorage.getItem(ROUNDS) ?? "[]");
    return Array.isArray(saved) ? saved : [];
  } catch {
    return [];
  }
}

export function saveGames(list: MoneyRound[]) {
  try {
    localStorage.setItem(ROUNDS, JSON.stringify(list));
  } catch {}
}
