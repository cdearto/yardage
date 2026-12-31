"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useState } from "react";
import { type CourseSummary, searchCourses } from "@/lib/golfkit";

const SUGGESTIONS = ["Pebble Beach", "public courses Scottsdale AZ", "St Andrews", "Bandon Dunes"];

type State =
  | { kind: "idle" }
  | { kind: "loading" }
  | { kind: "done"; results: CourseSummary[]; label: string }
  | { kind: "error"; message: string };

function place(c: CourseSummary) {
  return [c.city, c.state, c.country].filter(Boolean).join(", ");
}

function Search() {
  const router = useRouter();
  const params = useSearchParams();
  const q = params.get("q") ?? "";
  const near = params.get("near");
  const [text, setText] = useState(q);
  const [state, setState] = useState<State>({ kind: "idle" });
  const [locating, setLocating] = useState(false);

  useEffect(() => {
    setText(q);
    let cancelled = false;
    let request: Promise<CourseSummary[]> | null = null;
    let label = "";
    if (near) {
      const [latitude, longitude] = near.split(",").map(Number);
      if (Number.isFinite(latitude) && Number.isFinite(longitude)) {
        request = searchCourses({ latitude, longitude, radiusKm: 40 });
        label = "near you";
      }
    } else if (q.trim()) {
      request = searchCourses({ query: q.trim() });
      label = `for “${q.trim()}”`;
    }
    if (!request) {
      setState({ kind: "idle" });
      return;
    }
    setState({ kind: "loading" });
    request.then(
      (results) => !cancelled && setState({ kind: "done", results, label }),
      (e: Error) => !cancelled && setState({ kind: "error", message: e.message }),
    );
    return () => {
      cancelled = true;
    };
  }, [q, near]);

  function go(query: string) {
    const t = query.trim();
    router.push(t ? `/?q=${encodeURIComponent(t)}` : "/");
  }

  function nearMe() {
    if (!navigator.geolocation) {
      setState({ kind: "error", message: "This browser can't share a location." });
      return;
    }
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setLocating(false);
        // Two decimals (~1 km) is plenty for a 40 km search.
        const { latitude, longitude } = pos.coords;
        router.push(`/?near=${latitude.toFixed(2)},${longitude.toFixed(2)}`);
      },
      () => {
        setLocating(false);
        setState({
          kind: "error",
          message: "Couldn't get your location. Search by name or city instead.",
        });
      },
      { timeout: 10_000, maximumAge: 300_000 },
    );
  }

  // The test copy on GitHub Pages has no server, so nothing can look courses up there.
  if (process.env.NEXT_PUBLIC_STATIC_SITE === "1") {
    return (
      <>
        <header className="course-head">
          <h1>Courses</h1>
        </header>
        <p className="notice">
          Course search isn't available on this test copy of Dead Country Club. Looking up courses needs the full app running on
          a server with a course-data key, and this copy is only the parts that run on your phone by themselves.
        </p>
        <p>
          What works here: <Link href="/swing">the shot tracer and swing analysis</Link> and <Link href="/games">money games</Link>.
        </p>
      </>
    );
  }

  return (
    <>
      <section className="hero">
        <h1>Find the course. Know your strokes.</h1>
        <p className="lede">
          Scorecards, ratings and hole maps for 30,000+ courses, with your handicap
          strokes marked on every hole.
        </p>
        <form
          className="search"
          role="search"
          onSubmit={(e) => {
            e.preventDefault();
            go(text);
          }}
        >
          <label htmlFor="q" className="sr-only">
            Course name or place
          </label>
          <input
            id="q"
            type="search"
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder="Course name or city"
            autoComplete="off"
            enterKeyHint="search"
          />
          <button type="submit" className="btn btn-primary">
            Search
          </button>
          <button type="button" className="btn" onClick={nearMe} disabled={locating}>
            {locating ? "Locating…" : "Near me"}
          </button>
        </form>
        {state.kind === "idle" && (
          <ul className="chips" aria-label="Try a search">
            {SUGGESTIONS.map((s) => (
              <li key={s}>
                <button type="button" className="chip" onClick={() => go(s)}>
                  {s}
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section aria-live="polite" className="results">
        {state.kind === "loading" && <p className="muted">Searching…</p>}
        {state.kind === "error" && <p className="notice notice-error">{state.message}</p>}
        {state.kind === "done" && state.results.length === 0 && (
          <p className="notice">
            No courses {state.label}. Try a shorter name, or add a city and state.
          </p>
        )}
        {state.kind === "done" && state.results.length > 0 && (
          <>
            <h2 className="results-title">
              {state.results.length} {state.results.length === 1 ? "course" : "courses"}{" "}
              {state.label}
            </h2>
            <ul className="course-list">
              {state.results.map((c) => (
                <li key={c.id}>
                  <Link href={`/course/${c.id}`} className="course-row">
                    <span className="course-row-main">
                      <span className="course-row-name">{c.name}</span>
                      <span className="muted">{place(c)}</span>
                    </span>
                    <span className="course-row-meta">
                      {c.distanceKm != null && (
                        <span className="tag">{(c.distanceKm * 0.621371).toFixed(1)} mi</span>
                      )}
                      {c.access && <span className="tag">{c.access}</span>}
                      {c.holeGeometryAvailable && <span className="tag tag-green">Hole maps</span>}
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          </>
        )}
      </section>
    </>
  );
}

export default function Home() {
  return (
    <Suspense>
      <Search />
    </Suspense>
  );
}
