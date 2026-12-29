import assert from "node:assert/strict";
import { test } from "node:test";
import { type GameKind, type MoneyRound, KINDS, moneyByRound, needsTee, newRound, season, settle, tally, withMine } from "./games.ts";

// Four holes played by four golfers, pars 4, 4, 3, 5.
function sample(kinds: GameKind[], stake = 1): MoneyRound {
  const r = newRound("Test", ["Ann", "Bo", "Cy", "Di"], kinds.map((kind) => ({ kind, stake })), [4, 4, 3, 5, ...new Array(14).fill(4)]);
  const played = { Ann: [4, 5, 3, 5], Bo: [5, 4, 3, 6], Cy: [4, 5, 4, 5], Di: [5, 5, 3, 5] } as Record<string, number[]>;
  for (const n of r.players) played[n].forEach((v, i) => (r.scores[n][i] = v));
  r.started = true;
  return r;
}
const sum = (d: Record<string, number>) => Object.values(d).reduce((a, b) => a + b, 0);
const panel = (r: MoneyRound) => tally(r).panels[0];

test("skins: outright low score wins, ties carry", () => {
  const p = panel(sample(["Skins"], 2));
  assert.deepEqual(p.dollars, { Ann: -4, Bo: 12, Cy: -4, Di: -4 }); // Bo wins hole 2 with one carried
  assert.match(p.status, /worth 3 skins: \$18/);
});

test("match play and Nassau: two against two, best ball", () => {
  const m = panel(sample(["Match play"], 5));
  assert.match(m.status, /Ann & Bo v Cy & Di\. Ann & Bo 1 up thru 4\./);
  assert.deepEqual(m.dollars, { Ann: 5, Bo: 5, Cy: -5, Di: -5 });
  const n = panel(sample(["Nassau"], 5));
  assert.deepEqual(n.rows.map((r) => r.mid), ["Ann & Bo 1 up thru 4", "Not started", "Ann & Bo 1 up thru 4"]);
  assert.deepEqual(n.dollars, { Ann: 10, Bo: 10, Cy: -10, Di: -10 });
  const other = sample(["Match play"], 5);
  other.teams = 2; // Ann & Di v Bo & Cy
  assert.match(panel(other).status, /Ann & Di v Bo & Cy/);
});

test("Vegas: pairs' scores make numbers", () => {
  // 45 v 45, 45 v 55, 33 v 34, 56 v 55: Ann & Bo are 10 points better
  assert.deepEqual(panel(sample(["Vegas"])).dollars, { Ann: 10, Bo: 10, Cy: -10, Di: -10 });
});

test("Stableford and stroke play", () => {
  const s = panel(sample(["Stableford"]));
  assert.deepEqual(s.rows.map((r) => r.mid), ["7 points", "6 points", "6 points", "6 points"]);
  assert.deepEqual(s.dollars, { Ann: 3, Bo: -1, Cy: -1, Di: -1 });
  const k = panel(sample(["Stroke play"], 2));
  assert.deepEqual(k.dollars, { Ann: 6, Bo: -2, Cy: -2, Di: -2 });
  assert.match(k.status, /Ann leads on 17 after 4 holes\. The pot is \$8\./);
});

test("Hog: the Hog rotates in the set order and says how the hole is played", () => {
  const r = sample(["Hog"]);
  r.hog = { 0: "Cy", 1: "alone", 2: "alone", 3: "Ann" };
  // 1: Ann with Cy (4) beat Bo, Di (5). 2: Bo, Hog, 4 beats 5: 3 points.
  // 3: Cy, Hog, 4 loses to 3: 1 each to the others. 4: Di with Ann, 5 v 5: nothing.
  assert.deepEqual(panel(r).rows.map((x) => x.mid), ["2 points", "4 points", "1 point", "1 point"]);
  assert.deepEqual(panel(r).dollars, { Ann: 0, Bo: 8, Cy: -4, Di: -4 });
  // A different order makes a different player the Hog on each hole.
  r.order = ["Bo", "Ann", "Cy", "Di"];
  r.hog = { 0: "alone" }; // Bo, Hog on hole 1: 5 loses to 4
  assert.deepEqual(panel(r).rows.map((x) => x.mid), ["1 point", "0 points", "1 point", "1 point"]);
  // A hole with no choice yet scores nothing.
  r.hog = {};
  assert.equal(sum(Object.fromEntries(panel(r).rows.map((x) => [x.name, x.cash ?? 0]))), 0);
});

test("Bingo Bango Bongo: three points handed out by hand", () => {
  const r = sample(["Bingo Bango Bongo"]);
  r.bbb = { 0: { bingo: "Ann", bango: "Ann", bongo: "Bo" }, 1: { bingo: "Cy" } };
  assert.deepEqual(panel(r).rows.map((x) => x.mid), ["2 points", "1 point", "1 point", "0 points"]);
});

test("every game is zero-sum, alone and together", () => {
  for (const k of KINDS) assert.ok(Math.abs(sum(panel(sample([k], 3)).dollars)) < 1e-9, k);
  const all = sample(KINDS, 2);
  all.hog = { 0: "Cy", 1: "alone" };
  all.bbb = { 0: { bingo: "Ann", bango: "Bo", bongo: "Cy" } };
  const t = tally(all);
  assert.equal(t.panels.length, 8);
  assert.ok(Math.abs(sum(t.totals)) < 1e-9);
});

test("sitting out and short groups", () => {
  const r = sample(["Skins", "Nassau", "Hog"], 2);
  r.out = ["Di"];
  const t = tally(r);
  assert.equal(t.totals.Di, 0);
  assert.match(t.panels[1].status, /Needs four players/);
  assert.match(t.panels[2].status, /Needs four players/);
  assert.deepEqual(t.panels[0].rows[3], { name: "Di", mid: "Not in the game" });
  assert.equal(needsTee(r), false);
  assert.equal(needsTee(sample(["Hog"])), true);
  assert.equal(needsTee(sample(["Skins"])), false);

  const two = newRound("Test", ["Ann", "Bo"], [{ kind: "Skins", stake: 5 }, { kind: "Match play", stake: 5 }]);
  two.scores.Ann[0] = 4; two.scores.Bo[0] = 5;
  assert.equal(two.started, true);
  assert.deepEqual(tally(two).panels[0].dollars, { Ann: 5, Bo: -5 });
  assert.match(tally(two).panels[1].status, /Needs four players/);
});

test("only holes with every score in count", () => {
  const r = sample(["Stroke play"], 2);
  r.scores.Ann[4] = 3; // hole 5: only Ann so far
  assert.equal(tally(r).played, 4);
  assert.match(panel(r).status, /on 17 after 4 holes/);
});

test("the ledger adds finished rounds and settles in few payments", () => {
  const a = sample(["Skins"], 2);
  a.done = true;
  const b = sample(["Stableford"]);
  assert.deepEqual(season([a, b]), { Ann: -4, Bo: 12, Cy: -4, Di: -4 }); // b isn't finished
  b.done = true;
  assert.deepEqual(season([a, b]), { Ann: -1, Bo: 11, Cy: -5, Di: -5 });
  assert.deepEqual(settle({ Mike: 42, You: 18, Sam: -6, Dave: -23, Chris: -31 }), [
    { from: "Chris", to: "Mike", amount: 31 }, { from: "Dave", to: "Mike", amount: 11 },
    { from: "Dave", to: "You", amount: 12 }, { from: "Sam", to: "You", amount: 6 },
  ]);
  assert.deepEqual(settle({ A: 0, B: 0 }), []);
});

test("your tracked scores go into the game, and the winnings come back by round", () => {
  const r = { ...sample(["Skins"], 2), me: "Ann" };
  // Tracking says Ann made 3 on the first hole and has now played the fifth; hole six isn't played.
  const linked = withMine(r, [[1, 3], [5, 4], [6, 0]], 77);
  assert.equal(linked.roundId, 77);
  assert.deepEqual(linked.scores.Ann.slice(0, 6), [3, 5, 3, 5, 4, null]);
  assert.deepEqual(linked.scores.Bo, r.scores.Bo);
  assert.equal(withMine(linked, [[1, 3], [5, 4]], 77), linked); // nothing new: the same object back
  assert.equal(withMine({ ...r, me: undefined }, [[1, 3]], 77).roundId, undefined);
  // Ann wins the first hole outright with that 3: one skin from each of three others.
  const won = moneyByRound([linked, sample(["Skins"])]);
  assert.equal(won.size, 1);
  assert.equal(won.get(77), tally(linked).totals.Ann);
  assert.ok(won.get(77)! > 0);
});
