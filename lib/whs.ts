// World Handicap System arithmetic, done locally so changing the Handicap
// Index never costs an API call.

/** Course Handicap = Index x Slope / 113 + (Course Rating - Par), rounded (.5 up). */
export function courseHandicap(
  index: number,
  slope: number,
  rating: number,
  par: number,
): number {
  const raw = (index * slope) / 113 + (rating - par);
  return Math.floor(raw + 0.5);
}

/**
 * Strokes received per hole, keyed by hole number. Strokes go to the lowest
 * stroke index first; a plus handicap gives strokes back from the highest.
 */
export function strokesByHole(
  handicap: number,
  holes: { number: number; strokeIndex: number | null }[],
): Record<number, number> {
  const out: Record<number, number> = {};
  const n = holes.length;
  if (n === 0) return out;
  const ranked = [...holes].sort(
    (a, b) => (a.strokeIndex ?? 99) - (b.strokeIndex ?? 99) || a.number - b.number,
  );
  if (handicap >= 0) {
    const base = Math.floor(handicap / n);
    const extra = handicap % n;
    ranked.forEach((h, i) => (out[h.number] = base + (i < extra ? 1 : 0)));
  } else {
    const give = -handicap;
    const base = Math.floor(give / n);
    const extra = give % n;
    ranked.forEach((h, i) => (out[h.number] = -(base + (i >= n - extra ? 1 : 0))));
  }
  return out;
}

/** Stableford points for a gross score on a hole. */
export function stableford(gross: number, par: number, strokes: number): number {
  return Math.max(0, 2 + par - (gross - strokes));
}

/** Parses "14.2", "+2.4" (plus handicap) or "-2.4"; null when blank or out of range. */
export function parseIndex(text: string): number | null {
  const t = text.trim();
  if (!t) return null;
  const plus = t.startsWith("+");
  const n = Number(plus ? t.slice(1) : t);
  if (!Number.isFinite(n)) return null;
  const v = plus ? -n : n;
  return v >= -10 && v <= 54 ? v : null;
}
