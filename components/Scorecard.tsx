"use client";

import type { CardHole } from "@/lib/golfkit";
import { stableford } from "@/lib/whs";

interface Props {
  holes: CardHole[];
  strokes: Record<number, number> | null;
  scores: Record<number, number>;
  onScore: (hole: number, score: number | null) => void;
  selected: number | null;
  onSelect: (hole: number) => void;
  canSelect: boolean;
}

const sum = (ns: (number | null | undefined)[]) =>
  ns.reduce<number>((a, n) => a + (n ?? 0), 0);

function mark(score: number | undefined, par: number) {
  if (score == null) return "";
  const d = score - par;
  if (d <= -2) return "s-eagle";
  if (d === -1) return "s-birdie";
  if (d === 1) return "s-bogey";
  if (d >= 2) return "s-double";
  return "";
}

function relative(score: number, par: number) {
  const d = score - par;
  if (d <= -3) return `${-d} under par`;
  return (
    { "-2": "eagle", "-1": "birdie", "0": "par", "1": "bogey", "2": "double bogey" }[String(d)] ??
    `${d} over par`
  );
}

export function Scorecard({ holes, strokes, scores, onScore, selected, onSelect, canSelect }: Props) {
  // Split into nines when the card has a back nine.
  const nines = holes.length > 9 ? [holes.slice(0, 9), holes.slice(9)] : [holes];
  const played = (hs: CardHole[]) => hs.filter((h) => scores[h.number] != null);
  const gross = (hs: CardHole[]) => sum(played(hs).map((h) => scores[h.number]));
  const net = (hs: CardHole[]) =>
    sum(played(hs).map((h) => scores[h.number] - (strokes?.[h.number] ?? 0)));
  const points = (hs: CardHole[]) =>
    sum(played(hs).map((h) => stableford(scores[h.number], h.par, strokes?.[h.number] ?? 0)));
  const blank = (hs: CardHole[], n: number) => (played(hs).length ? n : "");

  return (
    <div className="card-stack">
      {nines.map((nine, i) => {
        const label = nines.length === 1 ? "Tot" : i === 0 ? "Out" : "In";
        const withTotal = nines.length === 2 && i === 1;
        return (
          <div className="card-scroll" key={i} tabIndex={0} role="group" aria-label={`Holes ${nine[0].number} to ${nine[nine.length - 1].number}`}>
            <table className="card">
              <thead>
                <tr>
                  <th scope="row">Hole</th>
                  {nine.map((h) => (
                    <th scope="col" key={h.number}>
                      {canSelect ? (
                        <button
                          type="button"
                          className="hole-btn"
                          aria-pressed={selected === h.number}
                          aria-label={`Show hole ${h.number} map`}
                          onClick={() => onSelect(h.number)}
                        >
                          {h.number}
                        </button>
                      ) : (
                        h.number
                      )}
                    </th>
                  ))}
                  <th scope="col" className="tot">{label}</th>
                  {withTotal && <th scope="col" className="tot">Tot</th>}
                </tr>
              </thead>
              <tbody>
                <tr>
                  <th scope="row">Yards</th>
                  {nine.map((h) => <td key={h.number}>{h.yards ?? "–"}</td>)}
                  <td className="tot">{sum(nine.map((h) => h.yards))}</td>
                  {withTotal && <td className="tot">{sum(holes.map((h) => h.yards))}</td>}
                </tr>
                <tr className="row-par">
                  <th scope="row">Par</th>
                  {nine.map((h) => <td key={h.number}>{h.par}</td>)}
                  <td className="tot">{sum(nine.map((h) => h.par))}</td>
                  {withTotal && <td className="tot">{sum(holes.map((h) => h.par))}</td>}
                </tr>
                <tr>
                  <th scope="row">Handicap</th>
                  {nine.map((h) => <td key={h.number}>{h.strokeIndex ?? "–"}</td>)}
                  <td className="tot" />
                  {withTotal && <td className="tot" />}
                </tr>
                {strokes && (
                  <tr className="row-strokes">
                    <th scope="row">Strokes</th>
                    {nine.map((h) => {
                      const s = strokes[h.number] ?? 0;
                      return (
                        <td key={h.number} aria-label={`${s}`}>
                          {s > 0 ? "●".repeat(Math.min(s, 3)) : s < 0 ? `+${-s}` : ""}
                        </td>
                      );
                    })}
                    <td className="tot">{sum(nine.map((h) => strokes[h.number]))}</td>
                    {withTotal && <td className="tot">{sum(holes.map((h) => strokes[h.number]))}</td>}
                  </tr>
                )}
                <tr className="row-score">
                  <th scope="row">Score</th>
                  {nine.map((h) => {
                    const v = scores[h.number];
                    return (
                      <td key={h.number}>
                        <span className={`score-cell ${mark(v, h.par)}`}>
                          <input
                            inputMode="numeric"
                            pattern="[0-9]*"
                            maxLength={2}
                            value={v ?? ""}
                            aria-label={`Hole ${h.number} score, par ${h.par}`}
                            aria-description={v != null ? relative(v, h.par) : undefined}
                            onFocus={(e) => e.currentTarget.select()}
                            onChange={(e) => {
                              const t = e.target.value.replace(/\D/g, "");
                              const n = Number(t);
                              onScore(h.number, t && n >= 1 && n <= 20 ? n : null);
                            }}
                          />
                        </span>
                      </td>
                    );
                  })}
                  <td className="tot strong">{blank(nine, gross(nine))}</td>
                  {withTotal && <td className="tot strong">{blank(holes, gross(holes))}</td>}
                </tr>
                {strokes && (
                  <>
                    <tr>
                      <th scope="row">Net</th>
                      {nine.map((h) => (
                        <td key={h.number}>
                          {scores[h.number] != null ? scores[h.number] - (strokes[h.number] ?? 0) : ""}
                        </td>
                      ))}
                      <td className="tot">{blank(nine, net(nine))}</td>
                      {withTotal && <td className="tot">{blank(holes, net(holes))}</td>}
                    </tr>
                    <tr>
                      <th scope="row">Points</th>
                      {nine.map((h) => (
                        <td key={h.number}>
                          {scores[h.number] != null
                            ? stableford(scores[h.number], h.par, strokes[h.number] ?? 0)
                            : ""}
                        </td>
                      ))}
                      <td className="tot">{blank(nine, points(nine))}</td>
                      {withTotal && <td className="tot">{blank(holes, points(holes))}</td>}
                    </tr>
                  </>
                )}
              </tbody>
            </table>
          </div>
        );
      })}
    </div>
  );
}
