import { NextResponse } from "next/server";

// The browser never sees the GolfKit key: it calls this route, which forwards
// an allowlisted set of cheap, read-only tools. Anything else (swing analysis,
// paid game downloads, account tools) is refused here.
const ALLOWED = new Set([
  "search_courses",
  "get_course",
  "get_course_profile",
  "get_course_score",
  "list_tees",
  "get_tee_scorecard",
  "get_course_handicap",
  "get_hole",
  "get_green_shape",
  "get_fairway",
  "get_bunkers",
  "get_water",
  "get_tee_boxes",
  // Reading and deleting swing analyses. Starting one (the paid step) goes
  // through /api/swing, which has its own limits.
  "get_swing_status",
  "get_swing_score",
  "get_swing_findings",
  "get_swing_coaching",
  "get_swing_frames",
  "delete_swing_analysis",
]);

// Small per-client limiter so one visitor can't burn the key's 60/min quota.
const WINDOW_MS = 60_000;
const MAX_PER_WINDOW = 40;
const hits = new Map<string, number[]>();

function limited(client: string): boolean {
  const now = Date.now();
  const recent = (hits.get(client) ?? []).filter((t) => now - t < WINDOW_MS);
  if (recent.length >= MAX_PER_WINDOW) {
    hits.set(client, recent);
    return true;
  }
  recent.push(now);
  hits.set(client, recent);
  if (hits.size > 5000) hits.clear();
  return false;
}

function fail(status: number, code: string, message: string) {
  return NextResponse.json({ error: { code, message } }, { status });
}

export async function POST(
  req: Request,
  ctx: { params: Promise<{ tool: string }> },
) {
  const { tool } = await ctx.params;
  if (!ALLOWED.has(tool)) return fail(404, "not_found", "Unknown tool.");

  const key = process.env.GOLFKIT_API_KEY;
  if (!key) {
    return fail(
      500,
      "not_configured",
      "GOLFKIT_API_KEY is not set. Copy .env.example to .env.local and add your key.",
    );
  }

  const client = req.headers.get("x-forwarded-for")?.split(",")[0].trim() || "local";
  if (limited(client)) {
    return fail(429, "rate_limited", "Too many requests. Give it a minute.");
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return fail(400, "invalid_argument", "Body must be JSON.");
  }
  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    return fail(400, "invalid_argument", "Body must be a JSON object.");
  }

  let upstream: Response;
  try {
    upstream = await fetch(`https://api.golfkit.dev/v1/tools/${tool}`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${key}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(body),
      cache: "no-store",
      signal: AbortSignal.timeout(30_000),
    });
  } catch {
    return fail(502, "upstream_unreachable", "Couldn't reach GolfKit. Try again.");
  }

  const json = await upstream.json().catch(() => null);
  if (!json) return fail(502, "upstream_error", "GolfKit sent an unreadable reply.");

  // Pass data and errors through; drop account usage/balance figures.
  if (json.error) {
    return NextResponse.json(
      { error: { code: json.error.code, message: json.error.message } },
      { status: upstream.status },
    );
  }
  return NextResponse.json(
    { data: json.data },
    { status: upstream.status, headers: { "Cache-Control": "no-store" } },
  );
}
