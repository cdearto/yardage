"use client";

import { useState } from "react";
import { BallTracker } from "@/components/BallTracker";
import { estimate } from "@/lib/flight";
import { type AHole, type AShot, BAG_GROUPS, TAG_GROUPS, clubName, firstPuttIndex, shotLength, toPin } from "@/lib/arccos";

interface Props {
  hole: AHole;
  /** Called with the changed shot; the parent saves the round. */
  onChange: (index: number, shot: AShot) => void;
  onRemove?: (index: number) => void;
  /** Tracked rounds can change club and penalties; imported rounds only take tags. */
  editable?: boolean;
}

const PRESET = new Set(TAG_GROUPS.flatMap((g) => g.tags));

export function ShotList({ hole, onChange, onRemove, editable = false }: Props) {
  const [open, setOpen] = useState<number | null>(null);
  const [custom, setCustom] = useState("");
  const [measuring, setMeasuring] = useState(false);
  const shots = hole.shots.slice(0, firstPuttIndex(hole));
  if (!shots.length) return null;

  const toggle = (i: number, tag: string) => {
    const s = hole.shots[i];
    const tags = s.tags ?? [];
    onChange(i, { ...s, tags: tags.includes(tag) ? tags.filter((t) => t !== tag) : [...tags, tag] });
  };

  return (
    <ol className="shots">
      {shots.map((s, i) => {
        const from = toPin(hole, s);
        const len = shotLength(s);
        const isOpen = open === i;
        return (
          <li key={i} className="shot">
            <div className="shot-head">
              <span className="shot-n" aria-hidden="true">{i + 1}</span>
              <span className="shot-main">
                {editable ? (
                  <select
                    className="shot-club"
                    aria-label={`Shot ${i + 1} club`}
                    value={s.club ?? ""}
                    onChange={(e) => onChange(i, { ...s, club: e.target.value ? Number(e.target.value) : null })}
                  >
                    <option value="">Club…</option>
                    {BAG_GROUPS.map((g) => (
                      <optgroup key={g.label} label={g.label}>
                        {g.clubs.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
                      </optgroup>
                    ))}
                  </select>
                ) : (
                  <b>{s.club != null ? clubName(s.club) : "Shot"}</b>
                )}
                <span className="muted small">
                  {from != null && `${Math.round(from)} yd to pin`}
                  {from != null && len != null && " · "}
                  {len != null && `went ${Math.round(len)} yd`}
                  {s.pen > 0 && ` · ${s.pen} penalty`}
                </span>
                {s.launch && (
                  <span className="muted small">
                    {Math.round(s.launch.mph)} mph ball speed · {s.launch.deg.toFixed(1)}° launch · est. carry{" "}
                    {Math.round(estimate(s.club, s.launch).carry)} yd
                  </span>
                )}
              </span>
              <button
                type="button"
                className="btn btn-small"
                aria-expanded={isOpen}
                onClick={() => {
                  setOpen(isOpen ? null : i);
                  setCustom("");
                  setMeasuring(false);
                }}
              >
                {isOpen ? "Done" : s.tags?.length ? "Edit" : "What happened?"}
              </button>
            </div>
            {!isOpen && s.tags && s.tags.length > 0 && (
              <ul className="tag-row" aria-label={`Shot ${i + 1} notes`}>
                {s.tags.map((t) => <li key={t} className="tag tag-on">{t}</li>)}
              </ul>
            )}
            {isOpen && (
              <div className="shot-edit">
                {TAG_GROUPS.map((g) => (
                  <fieldset key={g.label} className="tag-group">
                    <legend>{g.label}</legend>
                    {g.tags.map((t) => (
                      <button key={t} type="button" className="chip" aria-pressed={!!s.tags?.includes(t)} onClick={() => toggle(i, t)}>
                        {t}
                      </button>
                    ))}
                  </fieldset>
                ))}
                {(s.tags ?? []).some((t) => !PRESET.has(t)) && (
                  <fieldset className="tag-group">
                    <legend>Your own</legend>
                    {(s.tags ?? []).filter((t) => !PRESET.has(t)).map((t) => (
                      <button key={t} type="button" className="chip" aria-pressed="true" onClick={() => toggle(i, t)}>
                        {t}
                      </button>
                    ))}
                  </fieldset>
                )}
                <form
                  className="tag-add"
                  onSubmit={(e) => {
                    e.preventDefault();
                    const t = custom.trim().slice(0, 30);
                    if (t && !s.tags?.includes(t)) toggle(i, t);
                    setCustom("");
                  }}
                >
                  <label className="sr-only" htmlFor={`tag-${hole.n}-${i}`}>Add your own reason</label>
                  <input id={`tag-${hole.n}-${i}`} value={custom} onChange={(e) => setCustom(e.target.value)} placeholder="Something else…" maxLength={30} />
                  <button type="submit" className="btn btn-small" disabled={!custom.trim()}>Add</button>
                </form>
                <div className="shot-launch">
                  {measuring ? (
                    <BallTracker
                      club={s.club}
                      onClub={editable ? (club) => onChange(i, { ...s, club }) : undefined}
                      saveLabel="Save to this shot"
                      actual={s.e ? len : null}
                      onSave={(launch) => {
                        onChange(i, { ...s, launch });
                        setMeasuring(false);
                      }}
                    />
                  ) : (
                    <div className="shot-extra">
                      <button type="button" className="btn btn-small" onClick={() => setMeasuring(true)}>
                        {s.launch ? "Measure again from a video" : "Measure ball speed from a video"}
                      </button>
                      {s.launch && (
                        <button type="button" className="btn btn-small btn-quiet" onClick={() => onChange(i, { ...s, launch: undefined })}>
                          Remove measurement
                        </button>
                      )}
                    </div>
                  )}
                </div>
                {editable && (
                  <div className="shot-extra">
                    <label className="field-inline">
                      <span>Penalty strokes</span>
                      <select value={s.pen} onChange={(e) => onChange(i, { ...s, pen: Number(e.target.value) })}>
                        <option value={0}>0</option>
                        <option value={1}>1</option>
                        <option value={2}>2</option>
                      </select>
                    </label>
                    <label className="field-inline">
                      <input type="checkbox" checked={s.sand} onChange={(e) => onChange(i, { ...s, sand: e.target.checked })} />
                      <span>From a bunker</span>
                    </label>
                    {onRemove && (
                      <button type="button" className="btn btn-small btn-quiet" onClick={() => { setOpen(null); onRemove(i); }}>
                        Remove shot
                      </button>
                    )}
                  </div>
                )}
              </div>
            )}
          </li>
        );
      })}
    </ol>
  );
}
