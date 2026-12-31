// Rounds, shots and stats: rounds tracked in Dead Country Club and rounds imported from Arccos.
//
// Arccos has no public export, so this reads the JSON files written by the
// community exporter (github.com/skhavari/arccos-export): `rounds.json` (round
// summaries) and `round_<id>.json` (holes and shots). Field names come from
// that format. Everything is parsed and kept in this browser (IndexedDB);
// nothing is uploaded.

const YD_PER_M = 1.0936133;

export type P = [number, number]; // [latitude, longitude]

export interface AShot {
  club: number | null; // Arccos clubType id (the same ids are used for tracked rounds)
  s: P;
  e: P | null; // null on a tracked round's last shot before putting
  pen: number;
  sand: boolean;
  tags?: string[]; // what happened: "Chunk", "Tree", ...
  d?: number; // yards to the pin at the start (tracked rounds; Arccos rounds use the pin position)
  len?: number; // yards hit (tracked rounds)
  launch?: { mph: number; deg: number }; // ball speed and launch angle measured from a video
}

export interface AHole {
  n: number;
  score: number;
  putts: number;
  gir: boolean;
  fw: "hit" | "left" | "right" | null;
  pin: P | null;
  shots: AShot[];
  ownPutts?: boolean; // tracked round: putts are a count, not entries in `shots`
  puttFt?: number | null; // tracked round: length of the first putt, in feet
}

export interface ARound {
  id: number;
  courseId: number | null;
  courseName: string;
  date: string; // ISO start time
  par: number | null;
  overUnder: number | null;
  holes: AHole[];
  source?: "yardage"; // absent = imported from Arccos
  gkCourseId?: string; // tracked rounds know their GolfKit course
  tee?: string;
}

/** Yards from where a shot was played to the pin, when known. */
export const toPin = (h: AHole, s: AShot): number | null =>
  s.d ?? (h.pin ? yards(s.s, h.pin) : null);

/** Yards a shot travelled, when known. */
export const shotLength = (s: AShot): number | null =>
  s.len ?? (s.e ? yards(s.s, s.e) : null);

/** Index of the first putt in `shots` (shots.length when putts aren't listed). */
export const firstPuttIndex = (h: AHole) =>
  h.ownPutts ? h.shots.length : Math.max(0, h.shots.length - h.putts);

// ---------- parsing ----------

const T = (v: unknown) => v === "T" || v === true;
const num = (v: unknown): number | null =>
  typeof v === "number" && Number.isFinite(v) ? v : null;
const point = (lat: unknown, lng: unknown): P | null => {
  const a = num(lat);
  const b = num(lng);
  return a != null && b != null && (a !== 0 || b !== 0) ? [a, b] : null;
};

type Raw = Record<string, unknown>;

function parseDetail(raw: Raw): ARound | null {
  const id = num(raw.roundId);
  if (id == null || !Array.isArray(raw.holes)) return null;
  const holes: AHole[] = [];
  for (const h of raw.holes as Raw[]) {
    if (!h || h.shouldIgnore === "T") continue;
    const n = num(h.holeId);
    if (n == null) continue;
    const shots: AShot[] = [];
    for (const s of (Array.isArray(h.shots) ? h.shots : []) as Raw[]) {
      if (!s || s.shouldIgnore === "T") continue;
      const start = point(s.startLat, s.startLong);
      const end = point(s.endLat, s.endLong);
      if (!start || !end) continue;
      shots.push({
        club: num(s.clubType),
        s: start,
        e: end,
        pen: num(s.noOfPenalties) ?? 0,
        sand: T(s.isSandUser),
      });
    }
    holes.push({
      n,
      score: num(h.noOfShots) ?? shots.length,
      putts: num(h.putts) ?? 0,
      gir: T(h.isGir),
      fw: T(h.isFairWay) ? "hit" : T(h.isFairWayLeft) ? "left" : T(h.isFairWayRight) ? "right" : null,
      pin: point(h.pinLat, h.pinLong),
      shots,
    });
  }
  if (!holes.length) return null;
  holes.sort((a, b) => a.n - b.n);
  return {
    id,
    courseId: num(raw.courseId),
    courseName: typeof raw.courseName === "string" ? raw.courseName : "Unknown course",
    date: typeof raw.startTime === "string" ? raw.startTime : "",
    par: num(raw.par),
    overUnder: num(raw.overUnder),
    holes,
  };
}

export interface Summary {
  id: number;
  par: number | null;
  overUnder: number | null;
  courseName: string | null;
  date: string | null;
}

export interface Parsed {
  rounds: ARound[];
  summaries: Summary[];
  skipped: string[]; // file names that weren't Arccos round data
}

/** Reads exporter files. Accepts round details, the rounds.json summary list, or both. */
export async function parseFiles(files: File[]): Promise<Parsed> {
  const out: Parsed = { rounds: [], summaries: [], skipped: [] };
  for (const file of files) {
    if (!file.name.toLowerCase().endsWith(".json")) continue;
    let json: unknown;
    try {
      json = JSON.parse(await file.text());
    } catch {
      out.skipped.push(file.name);
      continue;
    }
    const before = out.rounds.length + out.summaries.length;
    for (const item of Array.isArray(json) ? json : [json]) {
      if (!item || typeof item !== "object") continue;
      const raw = item as Raw;
      const detail = parseDetail(raw);
      if (detail) out.rounds.push(detail);
      else if (num(raw.roundId) != null) {
        out.summaries.push({
          id: raw.roundId as number,
          par: num(raw.par),
          overUnder: num(raw.overUnder),
          courseName: typeof raw.courseName === "string" ? raw.courseName : null,
          date: typeof raw.startTime === "string" ? raw.startTime : null,
        });
      }
    }
    if (out.rounds.length + out.summaries.length === before) out.skipped.push(file.name);
  }
  return out;
}

// ---------- storage (IndexedDB) ----------

function db(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open("yardage", 1);
    req.onupgradeneeded = () => {
      req.result.createObjectStore("rounds", { keyPath: "id" });
      req.result.createObjectStore("meta");
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function tx<R>(
  store: "rounds" | "meta",
  mode: IDBTransactionMode,
  run: (s: IDBObjectStore) => IDBRequest<R> | void,
): Promise<R> {
  return db().then(
    (d) =>
      new Promise<R>((resolve, reject) => {
        const t = d.transaction(store, mode);
        const req = run(t.objectStore(store));
        t.oncomplete = () => resolve(req ? req.result : (undefined as R));
        t.onerror = () => reject(t.error);
        t.onabort = () => reject(t.error);
      }),
  );
}

export async function loadRounds(): Promise<ARound[]> {
  const [rounds, summaries] = await Promise.all([
    tx<ARound[]>("rounds", "readonly", (s) => s.getAll()),
    getMeta<Record<number, Summary>>("summaries", {}),
  ]);
  // Round details don't carry par; the summary list does.
  return rounds
    .map((r) => {
      const s = summaries[r.id];
      return s ? { ...r, par: r.par ?? s.par, overUnder: r.overUnder ?? s.overUnder } : r;
    })
    .sort((a, b) => b.date.localeCompare(a.date));
}

export async function saveRound(r: ARound): Promise<void> {
  await tx("rounds", "readwrite", (s) => s.put(r));
}

export async function deleteRound(id: number): Promise<void> {
  await tx("rounds", "readwrite", (s) => s.delete(id));
}

export const getRound = (id: number) =>
  tx<ARound | undefined>("rounds", "readonly", (s) => s.get(id));

export async function saveParsed(p: Parsed): Promise<void> {
  if (p.rounds.length) {
    // Re-importing a round must not wipe the notes added to its shots here.
    const old = new Map((await tx<ARound[]>("rounds", "readonly", (s) => s.getAll())).map((r) => [r.id, r]));
    for (const r of p.rounds) {
      const prev = old.get(r.id);
      if (!prev) continue;
      for (const h of r.holes) {
        const ph = prev.holes.find((x) => x.n === h.n);
        if (ph && ph.shots.length === h.shots.length) {
          h.shots.forEach((sh, i) => ph.shots[i].tags?.length && (sh.tags = ph.shots[i].tags));
        }
      }
    }
    await tx("rounds", "readwrite", (s) => {
      p.rounds.forEach((r) => s.put(r));
    });
  }
  if (p.summaries.length) {
    const all = await getMeta<Record<number, Summary>>("summaries", {});
    p.summaries.forEach((s) => (all[s.id] = s));
    await setMeta("summaries", all);
  }
}

export async function clearAll(): Promise<void> {
  await tx("rounds", "readwrite", (s) => s.clear());
  await tx("meta", "readwrite", (s) => s.clear());
}

export const getMeta = <V,>(key: string, fallback: V): Promise<V> =>
  tx<V | undefined>("meta", "readonly", (s) => s.get(key)).then((v) => v ?? fallback);

export const setMeta = (key: string, value: unknown): Promise<void> =>
  tx<IDBValidKey>("meta", "readwrite", (s) => s.put(value, key)).then(() => undefined);

// ---------- geometry ----------

export function yards(a: P, b: P): number {
  const R = 6371000;
  const toRad = Math.PI / 180;
  const dLat = (b[0] - a[0]) * toRad;
  const dLng = (b[1] - a[1]) * toRad;
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(a[0] * toRad) * Math.cos(b[0] * toRad) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h)) * YD_PER_M;
}

// ---------- strokes gained ----------
//
// Expected strokes to hole out for a PGA Tour player, by lie and distance
// (Mark Broadie's published baseline; yards, except the green in feet).
// The export has no per-shot lie, so lies are inferred: the first shot is the
// tee, the last `putts` shots are on the green, sand comes from Arccos's flag,
// the second shot follows the fairway flag, and anything else is treated as
// rough. That makes these figures an estimate, not Arccos's own numbers.

type Lie = "tee" | "fairway" | "rough" | "sand" | "green";

const BASELINE: Record<Lie, [number, number][]> = {
  tee: [[100, 2.92], [120, 2.99], [140, 2.97], [160, 2.99], [180, 3.05], [200, 3.12], [220, 3.17], [240, 3.25], [260, 3.45], [280, 3.65], [300, 3.71], [320, 3.79], [340, 3.86], [360, 3.92], [380, 3.96], [400, 3.99], [420, 4.02], [440, 4.08], [460, 4.17], [480, 4.28], [500, 4.41], [520, 4.54], [540, 4.65], [560, 4.74], [580, 4.79], [600, 4.82]],
  fairway: [[10, 2.18], [20, 2.4], [30, 2.52], [40, 2.6], [50, 2.66], [60, 2.7], [70, 2.72], [80, 2.75], [90, 2.77], [100, 2.8], [120, 2.85], [140, 2.91], [160, 2.98], [180, 3.08], [200, 3.19], [220, 3.32], [240, 3.45], [260, 3.58], [280, 3.69], [300, 3.78], [320, 3.84], [340, 3.88], [360, 3.95], [380, 4.03], [400, 4.11], [440, 4.27], [480, 4.42], [520, 4.58], [560, 4.74], [600, 4.89]],
  rough: [[10, 2.34], [20, 2.59], [30, 2.7], [40, 2.78], [50, 2.87], [60, 2.91], [70, 2.93], [80, 2.96], [90, 2.99], [100, 3.02], [120, 3.08], [140, 3.15], [160, 3.23], [180, 3.31], [200, 3.42], [220, 3.53], [240, 3.64], [260, 3.74], [280, 3.83], [300, 3.9], [320, 3.95], [340, 4.02], [360, 4.11], [380, 4.21], [400, 4.3], [440, 4.49], [480, 4.68], [520, 4.87], [560, 5.06], [600, 5.25]],
  sand: [[10, 2.43], [20, 2.53], [30, 2.66], [40, 2.82], [50, 2.92], [60, 3.15], [70, 3.21], [80, 3.24], [90, 3.24], [100, 3.23], [120, 3.21], [140, 3.22], [160, 3.28], [180, 3.4], [200, 3.55], [220, 3.7], [240, 3.84], [260, 3.93], [280, 4.0], [300, 4.04], [340, 4.26], [380, 4.55], [420, 4.83], [460, 5.11], [500, 5.4], [560, 5.82], [600, 6.1]],
  green: [[1, 1.001], [2, 1.009], [3, 1.053], [4, 1.147], [5, 1.256], [6, 1.357], [7, 1.443], [8, 1.515], [9, 1.575], [10, 1.626], [12, 1.705], [15, 1.79], [20, 1.878], [25, 1.934], [30, 1.978], [35, 2.016], [40, 2.055], [45, 2.094], [50, 2.135], [60, 2.218], [70, 2.293], [80, 2.349], [90, 2.379], [100, 2.382]],
};

function expected(lie: Lie, dist: number): number {
  const t = BASELINE[lie];
  if (dist <= t[0][0]) return t[0][1];
  for (let i = 1; i < t.length; i++) {
    if (dist <= t[i][0]) {
      const [x0, y0] = t[i - 1];
      const [x1, y1] = t[i];
      return y0 + ((dist - x0) / (x1 - x0)) * (y1 - y0);
    }
  }
  return t[t.length - 1][1];
}

export const SG_CATEGORIES = ["Driving", "Approach", "Short game", "Putting"] as const;
export type SGCategory = (typeof SG_CATEGORIES)[number];
export type SG = Record<SGCategory, number>;

const zeroSG = (): SG => ({ Driving: 0, Approach: 0, "Short game": 0, Putting: 0 });

/** Par guessed from tee-to-pin distance; neither source stores per-hole par. */
function likelyPar(h: AHole): number | null {
  const d = h.shots.length ? toPin(h, h.shots[0]) : null;
  if (d == null) return null;
  return d <= 245 ? 3 : d <= 470 ? 4 : 5;
}

export interface ShotSG {
  gained: number;
  cat: SGCategory;
}

/**
 * Strokes gained for each entry in `shots`, plus putting as one figure when
 * putts are only a count. Null when the hole lacks the positions needed.
 */
export function shotSG(h: AHole): { shots: ShotSG[]; putting: number } | null {
  const n = h.shots.length;
  if (!n) return null;
  const firstPutt = firstPuttIndex(h);
  const par = likelyPar(h);
  const dist: number[] = [];
  for (const s of h.shots) {
    const d = toPin(h, s);
    if (d == null) return null;
    dist.push(d);
  }
  const lieOf = (i: number): Lie =>
    i === 0 ? "tee"
    : i >= firstPutt ? "green"
    : h.shots[i].sand ? "sand"
    : i === 1 && h.fw === "hit" ? "fairway"
    : "rough";
  const exp = (i: number) => {
    const lie = lieOf(i);
    // The tee table starts at 100 yd; a short par 3 reads better off the fairway table.
    if (lie === "green") return expected("green", dist[i] * 3);
    return expected(lie === "tee" && dist[i] < 100 ? "fairway" : lie, dist[i]);
  };
  // What's left after the last listed shot: nothing if it went in, otherwise the putts.
  let after = 0;
  let putting = 0;
  if (h.ownPutts && h.putts > 0) {
    if (h.puttFt == null) return null;
    after = expected("green", h.puttFt);
    putting = after - h.putts;
  }
  const shots = h.shots.map((s, i): ShotSG => {
    const lie = lieOf(i);
    const cat: SGCategory =
      lie === "green" ? "Putting"
      : lie === "tee" && par != null && par >= 4 ? "Driving"
      : dist[i] <= 50 ? "Short game"
      : "Approach";
    return { gained: exp(i) - (i + 1 < n ? exp(i + 1) : after) - 1 - s.pen, cat };
  });
  return { shots, putting };
}

function holeSG(h: AHole): SG | null {
  const r = shotSG(h);
  if (!r) return null;
  const sg = zeroSG();
  r.shots.forEach((x) => (sg[x.cat] += x.gained));
  sg.Putting += r.putting;
  return sg;
}

// ---------- round and career stats ----------

export interface RoundStats {
  holes: number;
  score: number;
  toPar: number | null;
  putts: number;
  gir: number;
  fwHit: number;
  fwChances: number;
  penalties: number;
  sg: SG | null;
  sgTotal: number | null;
}

export function roundStats(r: ARound): RoundStats {
  const st: RoundStats = {
    holes: r.holes.length, score: 0, toPar: r.overUnder, putts: 0, gir: 0,
    fwHit: 0, fwChances: 0, penalties: 0, sg: zeroSG(), sgTotal: 0,
  };
  let sgHoles = 0;
  for (const h of r.holes) {
    st.score += h.score;
    st.putts += h.putts;
    if (h.gir) st.gir++;
    const par = likelyPar(h);
    if (h.fw != null || (par != null && par >= 4)) {
      st.fwChances++;
      if (h.fw === "hit") st.fwHit++;
    }
    st.penalties += h.shots.reduce((a, s) => a + s.pen, 0);
    const sg = holeSG(h);
    if (sg) {
      sgHoles++;
      for (const c of SG_CATEGORIES) st.sg![c] += sg[c];
    }
  }
  if (sgHoles < r.holes.length) {
    // Holes without shot positions would understate the total; don't report a partial figure.
    st.sg = null;
    st.sgTotal = null;
  } else {
    st.sgTotal = SG_CATEGORIES.reduce((a, c) => a + st.sg![c], 0);
  }
  return st;
}

export interface Career {
  rounds: number;
  holes: number;
  scoringAvg: number | null; // 18-hole rounds only
  girPct: number | null;
  fwPct: number | null;
  puttsPer18: number | null;
  penaltiesPer18: number | null;
  sgPer18: SG | null;
  sgRounds: number;
}

export function career(rounds: ARound[]): Career {
  const all = rounds.map(roundStats);
  const sum = (f: (s: RoundStats) => number) => all.reduce((a, s) => a + f(s), 0);
  const holes = sum((s) => s.holes);
  const full = all.filter((s) => s.holes === 18);
  const withSG = all.filter((s) => s.sg);
  const sgHoles = withSG.reduce((a, s) => a + s.holes, 0);
  const fwChances = sum((s) => s.fwChances);
  const sg = zeroSG();
  for (const s of withSG) for (const c of SG_CATEGORIES) sg[c] += s.sg![c];
  for (const c of SG_CATEGORIES) sg[c] = sgHoles ? (sg[c] / sgHoles) * 18 : 0;
  return {
    rounds: rounds.length,
    holes,
    scoringAvg: full.length ? full.reduce((a, s) => a + s.score, 0) / full.length : null,
    girPct: holes ? (sum((s) => s.gir) / holes) * 100 : null,
    fwPct: fwChances ? (sum((s) => s.fwHit) / fwChances) * 100 : null,
    puttsPer18: holes ? (sum((s) => s.putts) / holes) * 18 : null,
    penaltiesPer18: holes ? (sum((s) => s.penalties) / holes) * 18 : null,
    sgPer18: sgHoles ? sg : null,
    sgRounds: withSG.length,
  };
}

// ---------- clubs ----------

// Arccos clubType ids. The common ones are taken from community tools that
// checked them against real bags; ids not listed show as "Club type N" and can
// be renamed on the stats page.
const CLUB_NAMES: Record<number, string> = {
  1: "Driver", 2: "3 Wood", 3: "5 Wood", 4: "Hybrid", 36: "Hybrid", 37: "Hybrid",
  35: "Driving Iron", 5: "4 Iron", 6: "5 Iron", 7: "6 Iron", 8: "7 Iron", 9: "8 Iron",
  10: "9 Iron", 11: "Pitching Wedge", 44: "50° Wedge", 42: "54° Wedge", 45: "58° Wedge",
  12: "Putter", 14: "Putter",
  // Dead Country Club's own ids, for clubs Arccos's list above has no known id for.
  101: "2 Wood", 102: "4 Wood", 103: "7 Wood", 104: "9 Wood",
  111: "2 Hybrid", 112: "3 Hybrid", 113: "4 Hybrid", 114: "5 Hybrid", 115: "6 Hybrid",
  122: "2 Iron", 123: "3 Iron",
  131: "48° Wedge", 132: "52° Wedge", 133: "56° Wedge", 134: "60° Wedge", 135: "62° Wedge", 136: "64° Wedge",
};
const PUTTERS = new Set([12, 14]);

/** Clubs offered when picking one, grouped as they sit in a bag. */
export const BAG_GROUPS: { label: string; clubs: [number, string][] }[] = [
  { label: "Woods", clubs: [1, 101, 2, 102, 3, 103, 104].map((id) => [id, CLUB_NAMES[id]]) },
  { label: "Hybrids", clubs: [[111, "2 Hybrid"], [112, "3 Hybrid"], [113, "4 Hybrid"], [114, "5 Hybrid"], [115, "6 Hybrid"], [4, "Hybrid, other"]] },
  { label: "Irons", clubs: [35, 122, 123, 5, 6, 7, 8, 9, 10].map((id) => [id, CLUB_NAMES[id]]) },
  { label: "Wedges", clubs: [11, 131, 44, 132, 42, 133, 45, 134, 135, 136].map((id) => [id, CLUB_NAMES[id]]) },
];

/** The same clubs as one list, as [clubType id, name]. */
export const BAG: [number, string][] = BAG_GROUPS.flatMap((g) => g.clubs);

export const clubName = (type: number, custom: Record<number, string> = {}) =>
  custom[type] || CLUB_NAMES[type] || `Club type ${type}`;

export interface ClubRow {
  type: number;
  shots: number;
  typical: number; // median
  good: number; // 75th percentile
  longest: number;
}

/** Full-swing distances per club: putts, penalties and shots inside 50 yd are left out. */
export function clubDistances(rounds: ARound[]): ClubRow[] {
  const by = new Map<number, number[]>();
  for (const r of rounds) {
    for (const h of r.holes) {
      const firstPutt = firstPuttIndex(h);
      h.shots.forEach((s, i) => {
        if (s.club == null || PUTTERS.has(s.club) || i >= firstPutt || s.pen) return;
        if (s.club === 1 && i !== 0) return; // driver: tee shots only
        const from = toPin(h, s);
        if (from != null && from <= 50) return;
        if (s.tags?.some((t) => MISHITS.has(t))) return; // a topped 7 iron isn't your 7 iron distance
        const d = shotLength(s);
        if (d == null || d < 30 || d > 450) return;
        by.set(s.club, [...(by.get(s.club) ?? []), d]);
      });
    }
  }
  const q = (xs: number[], p: number) => xs[Math.min(xs.length - 1, Math.floor(p * xs.length))];
  return [...by.entries()]
    .map(([type, ds]) => {
      ds.sort((a, b) => a - b);
      return { type, shots: ds.length, typical: q(ds, 0.5), good: q(ds, 0.75), longest: ds[ds.length - 1] };
    })
    .filter((c) => c.shots >= 3)
    .sort((a, b) => b.typical - a.typical);
}

// ---------- what happened on a shot ----------

export const TAG_GROUPS: { label: string; tags: string[] }[] = [
  { label: "Contact", tags: ["Chunk", "Thin", "Top", "Shank", "Toe", "Heel", "Sky"] },
  { label: "Direction", tags: ["Slice", "Hook", "Push", "Pull"] },
  { label: "Trouble", tags: ["Tree", "Bunker", "Water", "Out of bounds", "Lost ball", "Bad lie"] },
  { label: "Decision", tags: ["Wrong club", "Bad aim", "Rushed", "Wind"] },
  { label: "Result", tags: ["Good shot", "Short", "Long"] },
];
const MISHITS = new Set(["Chunk", "Thin", "Top", "Shank", "Sky"]);

export interface TagRow {
  tag: string;
  shots: number;
  per18: number;
  avgGained: number | null; // strokes gained per shot with this tag
  club: number | null; // club it happens with most
}

/** How often each tag comes up, what it costs, and which club it happens with. */
export function tagStats(rounds: ARound[]): { rows: TagRow[]; tagged: number; total: number } {
  const by = new Map<string, { shots: number; gained: number; gainedN: number; clubs: Map<number, number> }>();
  let tagged = 0;
  let total = 0;
  let holes = 0;
  for (const r of rounds) {
    for (const h of r.holes) {
      holes++;
      const sg = shotSG(h);
      h.shots.forEach((s, i) => {
        if (i >= firstPuttIndex(h)) return;
        total++;
        if (!s.tags?.length) return;
        tagged++;
        for (const t of s.tags) {
          const row = by.get(t) ?? { shots: 0, gained: 0, gainedN: 0, clubs: new Map() };
          row.shots++;
          if (sg) {
            row.gained += sg.shots[i].gained;
            row.gainedN++;
          }
          if (s.club != null) row.clubs.set(s.club, (row.clubs.get(s.club) ?? 0) + 1);
          by.set(t, row);
        }
      });
    }
  }
  const rows = [...by.entries()]
    .map(([tag, v]): TagRow => ({
      tag,
      shots: v.shots,
      per18: holes ? (v.shots / holes) * 18 : 0,
      avgGained: v.gainedN ? v.gained / v.gainedN : null,
      club: [...v.clubs.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null,
    }))
    .sort((a, b) => b.shots - a.shots);
  return { rows, tagged, total };
}

// ---------- matching Arccos courses to GolfKit ----------

const words = (s: string) =>
  new Set(
    s.toLowerCase().replace(/[^a-z0-9 ]/g, " ").split(/\s+/)
      .filter((w) => w && !["golf", "club", "course", "the", "links", "country", "cc", "gc", "at", "of"].includes(w)),
  );

/** 0..1 overlap of the distinctive words in two course names. */
export function nameScore(a: string, b: string): number {
  const A = words(a);
  const B = words(b);
  if (!A.size || !B.size) return 0;
  let hit = 0;
  A.forEach((w) => B.has(w) && hit++);
  return hit / Math.min(A.size, B.size);
}

/** A point on the course, for a nearby search. */
export function roundLocation(r: ARound): P | null {
  for (const h of r.holes) if (h.pin) return h.pin;
  return r.holes[0]?.shots[0]?.s ?? null;
}
