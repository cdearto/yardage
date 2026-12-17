// Renders an analysis result of unknown shape as readable sections: GolfKit's
// swing results are nested data, and this shows whatever comes back without
// assuming field names.

const SKIP = new Set(["terms", "next", "usage", "jobId", "dataUse", "agentGuidance", "status"]);

const label = (key: string) =>
  key
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/[_-]+/g, " ")
    .replace(/^./, (c) => c.toUpperCase());

function imageSrc(v: string): string | null {
  if (v.startsWith("data:image/")) return v;
  if (v.length > 2000 && /^[A-Za-z0-9+/=\s]+$/.test(v.slice(0, 400))) {
    return `data:image/${v.startsWith("iVBOR") ? "png" : "jpeg"};base64,${v}`;
  }
  return null;
}

const isPlain = (v: unknown): v is string | number | boolean =>
  typeof v === "string" || typeof v === "number" || typeof v === "boolean";

function Leaf({ value }: { value: string | number | boolean }) {
  if (typeof value === "boolean") return <>{value ? "Yes" : "No"}</>;
  if (typeof value === "number") return <>{Number.isInteger(value) ? value : Number(value.toFixed(2))}</>;
  const src = imageSrc(value);
  if (src) return <img className="dv-img" src={src} alt="" loading="lazy" />;
  return <>{value}</>;
}

export function DataView({ value, depth = 0 }: { value: unknown; depth?: number }) {
  if (value == null || value === "") return null;
  if (isPlain(value)) return <p className="dv-text"><Leaf value={value} /></p>;

  if (Array.isArray(value)) {
    if (!value.length) return null;
    if (value.every(isPlain)) {
      return (
        <ul className="dv-list">
          {value.map((v, i) => <li key={i}><Leaf value={v} /></li>)}
        </ul>
      );
    }
    return (
      <div className="dv-cards">
        {value.map((v, i) => (
          <div className="dv-card" key={i}><DataView value={v} depth={depth + 1} /></div>
        ))}
      </div>
    );
  }

  const entries = Object.entries(value as Record<string, unknown>).filter(
    ([k, v]) => !SKIP.has(k) && v != null && v !== "" && !(Array.isArray(v) && !v.length),
  );
  const short = entries.filter(([, v]) => isPlain(v) && !(typeof v === "string" && (v.length > 60 || imageSrc(v))));
  const rest = entries.filter((e) => !short.includes(e));
  return (
    <div className="dv">
      {short.length > 0 && (
        <dl className="dv-facts">
          {short.map(([k, v]) => (
            <div key={k}>
              <dt>{label(k)}</dt>
              <dd><Leaf value={v as string | number | boolean} /></dd>
            </div>
          ))}
        </dl>
      )}
      {rest.map(([k, v]) => (
        <div className="dv-section" key={k}>
          {depth === 0 ? <h4>{label(k)}</h4> : <h5>{label(k)}</h5>}
          <DataView value={v} depth={depth + 1} />
        </div>
      ))}
    </div>
  );
}
