"use client";

import { useEffect, useState } from "react";
import { type Feature, type Hole, getHole, getShapes } from "@/lib/golfkit";
import { type XY, holeProjector } from "@/lib/geo";

interface Shapes {
  hole: Hole;
  fairway: Feature[];
  green: Feature[];
  bunkers: Feature[];
  water: Feature[];
  tees: Feature[];
}

type State =
  | { kind: "loading" }
  | { kind: "ready"; shapes: Shapes }
  | { kind: "error"; message: string };

function rings(f: Feature): number[][][] {
  return f.geometry.type === "Polygon" ? f.geometry.coordinates : f.geometry.coordinates.flat();
}

/** One played hole: its shots in order, as [latitude, longitude] pairs. */
export type Track = { s: [number, number]; e: [number, number] | null; putt: boolean }[];

export function HoleMap({
  courseId,
  hole,
  tracks = [],
  onPick,
}: {
  courseId: string;
  hole: number;
  tracks?: Track[];
  /** When set, tapping the map reports that spot as [latitude, longitude]. */
  onPick?: (at: [number, number]) => void;
}) {
  const [state, setState] = useState<State>({ kind: "loading" });

  useEffect(() => {
    let cancelled = false;
    setState({ kind: "loading" });
    getHole(courseId, hole)
      .then(async (h) => {
        const [fairway, green, bunkers, water, tees] = await Promise.all([
          getShapes("get_fairway", courseId, hole),
          getShapes("get_green_shape", courseId, hole),
          getShapes("get_bunkers", courseId, hole),
          getShapes("get_water", courseId, hole),
          getShapes("get_tee_boxes", courseId, hole),
        ]);
        if (!cancelled) {
          setState({ kind: "ready", shapes: { hole: h, fairway, green, bunkers, water, tees } });
        }
      })
      .catch((e: Error) => !cancelled && setState({ kind: "error", message: e.message }));
    return () => {
      cancelled = true;
    };
  }, [courseId, hole]);

  if (state.kind === "loading") {
    return <div className="hole-map hole-map-empty muted">Loading hole {hole}…</div>;
  }
  if (state.kind === "error") {
    return <div className="hole-map hole-map-empty muted">{state.message}</div>;
  }

  const { hole: h, fairway, green, bunkers, water, tees } = state.shapes;
  const project = holeProjector(h.tee, h.green.center);
  const pt = (p: { latitude: number; longitude: number }) => project(p.longitude, p.latitude);

  const path = (f: Feature) =>
    rings(f)
      .map((ring) => "M" + ring.map(([lng, lat]) => project(lng, lat).map((n) => n.toFixed(1)).join(" ")).join("L") + "Z")
      .join("");

  // Frame the playing corridor. Water is left out of the bounds because a
  // mapped ocean or lake can be many times the size of the hole.
  const framed: XY[] = [
    pt(h.tee),
    pt(h.green.front),
    pt(h.green.back),
    ...h.centerline.map(pt),
    ...[...fairway, ...green, ...bunkers, ...tees].flatMap((f) =>
      rings(f).flatMap((r) => r.map(([lng, lat]) => project(lng, lat))),
    ),
  ];
  // Shots can stray well off the hole, so only let them widen the frame a little.
  const reach = Math.hypot(...pt(h.green.center)) * 0.35 + 40;
  // A shot with no recorded finish (the last one before putting) is drawn to the green.
  const endOf = (sh: Track[number]) => sh.e ?? [h.green.center.latitude, h.green.center.longitude];
  const shotPts = tracks.flatMap((t) =>
    t.flatMap((sh) => [project(sh.s[1], sh.s[0]), project(endOf(sh)[1], endOf(sh)[0])]),
  );
  const [bx0, bx1, by0, by1] = [
    Math.min(...framed.map((p) => p[0])) - reach,
    Math.max(...framed.map((p) => p[0])) + reach,
    Math.min(...framed.map((p) => p[1])) - reach,
    Math.max(...framed.map((p) => p[1])) + reach,
  ];
  framed.push(...shotPts.filter(([x, y]) => x >= bx0 && x <= bx1 && y >= by0 && y <= by1));
  const xs = framed.map((p) => p[0]);
  const ys = framed.map((p) => p[1]);
  const pad = 22;
  const minX = Math.min(...xs) - pad;
  const minY = Math.min(...ys) - pad;
  const w = Math.max(...xs) - minX + pad;
  const ht = Math.max(...ys) - minY + pad;
  const unit = Math.max(w, ht) / 100;

  const line = h.centerline.map(pt);
  const [fx, fy] = pt(h.green.center);
  const [tx, ty] = pt(h.tee);
  const nothingMapped = fairway.length + green.length + bunkers.length + tees.length === 0;

  return (
    <figure className="hole-map">
      <svg
        viewBox={`${minX.toFixed(1)} ${minY.toFixed(1)} ${w.toFixed(1)} ${ht.toFixed(1)}`}
        role="img"
        aria-label={`Map of hole ${hole}, drawn playing up the page from tee to green`}
        preserveAspectRatio="xMidYMid meet"
        className={onPick ? "pickable" : undefined}
        onClick={
          onPick &&
          ((e) => {
            const svg = e.currentTarget;
            const m = svg.getScreenCTM();
            if (!m) return;
            const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(m.inverse());
            onPick(project.inverse(p.x, p.y));
          })
        }
      >
        <rect x={minX} y={minY} width={w} height={ht} className="m-rough" />
        {water.map((f, i) => <path key={`w${i}`} d={path(f)} className="m-water" fillRule="evenodd" />)}
        {fairway.map((f, i) => <path key={`f${i}`} d={path(f)} className="m-fairway" fillRule="evenodd" />)}
        {tees.map((f, i) => <path key={`t${i}`} d={path(f)} className="m-tee" fillRule="evenodd" />)}
        {green.map((f, i) => <path key={`g${i}`} d={path(f)} className="m-green" fillRule="evenodd" />)}
        {bunkers.map((f, i) => <path key={`b${i}`} d={path(f)} className="m-bunker" fillRule="evenodd" />)}
        <polyline
          points={line.map((p) => p.map((n) => n.toFixed(1)).join(",")).join(" ")}
          className="m-line"
          strokeWidth={unit * 0.45}
          strokeDasharray={`${unit * 1.6} ${unit * 1.6}`}
        />
        <circle cx={tx} cy={ty} r={unit * 1.3} className="m-teedot" strokeWidth={unit * 0.4} />
        {tracks.map((t, ti) => (
          <g key={`s${ti}`}>
            {t.map((sh, i) => {
              const [x1, y1] = project(sh.s[1], sh.s[0]);
              const [x2, y2] = project(endOf(sh)[1], endOf(sh)[0]);
              return (
                <g key={i}>
                  <line x1={x1} y1={y1} x2={x2} y2={y2} className="m-shot-case" strokeWidth={unit * (sh.putt ? 0.5 : 0.95)} />
                  <line x1={x1} y1={y1} x2={x2} y2={y2} className="m-shot" strokeWidth={unit * (sh.putt ? 0.22 : 0.45)} />
                  {!sh.putt && <circle cx={x1} cy={y1} r={unit * 0.85} className="m-shot-dot" strokeWidth={unit * 0.3} />}
                </g>
              );
            })}
          </g>
        ))}
        <g transform={`translate(${fx} ${fy})`}>
          <circle r={unit * 0.7} className="m-cup" />
          <path d={`M0 0V${-unit * 6}`} className="m-pin" strokeWidth={unit * 0.45} />
          <path d={`M0 ${-unit * 6}l${unit * 3.6} ${unit * 1.3}L0 ${-unit * 3.4}Z`} className="m-flag" />
        </g>
      </svg>
      <figcaption>
        {nothingMapped
          ? "Only the tee-to-green line is mapped for this hole. "
          : "Playing up the page. "}
        {tracks.length > 0 && "White lines are your shots. "}
        © OpenStreetMap contributors
      </figcaption>
    </figure>
  );
}

export function useHoleFacts(courseId: string, hole: number) {
  const [facts, setFacts] = useState<Hole | null>(null);
  useEffect(() => {
    let cancelled = false;
    setFacts(null);
    getHole(courseId, hole).then(
      (h) => !cancelled && setFacts(h),
      () => undefined,
    );
    return () => {
      cancelled = true;
    };
  }, [courseId, hole]);
  return facts;
}
