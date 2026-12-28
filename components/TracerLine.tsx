import type { Trace } from "@/lib/tracer";

/** The tracer so far, with the yards counted up beside its tip. Goes inside an svg in video pixels. */
export function TracerLine({ trace, upTo, w, h }: { trace: Trace; upTo: number | null; w: number; h: number }) {
  const shown = upTo == null ? trace.points : trace.points.filter((p) => p.t <= upTo);
  if (!shown.length) return null;
  const tip = shown[shown.length - 1];
  const path = shown.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(" ");
  const stroke = Math.max(2, w / 400);
  const unit = w / 36;
  const tx = Math.min(w - unit * 4, Math.max(unit, tip.x + unit * 1.2));
  const ty = Math.min(h - unit, Math.max(unit * 3.2, tip.y));
  return (
    <g>
      <polyline points={path} fill="none" stroke="#ff2d55" strokeOpacity=".35" strokeWidth={stroke * 3.2} strokeLinecap="round" strokeLinejoin="round" />
      <polyline points={path} fill="none" stroke="#ff2d55" strokeWidth={stroke * 1.3} strokeLinecap="round" strokeLinejoin="round" />
      <text x={tx} y={ty - unit * 1.9} fontSize={unit} fontWeight="700" fill="#fff" fillOpacity=".85" stroke="#000" strokeOpacity=".35" strokeWidth={unit / 14} paintOrder="stroke" letterSpacing={unit / 12}>YDS</text>
      <text x={tx} y={ty} fontSize={unit * 2.1} fontWeight="800" fill="#fff" stroke="#000" strokeOpacity=".35" strokeWidth={unit / 9} paintOrder="stroke">{Math.round(tip.yd)}</text>
    </g>
  );
}
