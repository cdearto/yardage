import { NextResponse } from "next/server";

// Uploads one swing video for analysis. The browser sends the video here; this
// route asks GolfKit for an upload slot, forwards the bytes (the storage host
// doesn't accept browser uploads directly), and submits it for analysis. Each
// submitted video is charged to the GolfKit account, so uploads are limited.

const API = "https://api.golfkit.dev/v1/tools/";
const TYPES = new Set(["video/mp4", "video/quicktime", "video/webm"]);
const MAX_BYTES = 150 * 1024 * 1024;

const WINDOW_MS = 10 * 60_000;
const MAX_UPLOADS = 5;
const uploads = new Map<string, number[]>();

function fail(status: number, code: string, message: string) {
  return NextResponse.json({ error: { code, message } }, { status });
}

async function tool(key: string, name: string, body: unknown) {
  const res = await fetch(API + name, {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify(body),
    cache: "no-store",
    signal: AbortSignal.timeout(30_000),
  });
  const json = await res.json().catch(() => null);
  return { status: res.status, data: json?.data, error: json?.error };
}

export async function POST(req: Request) {
  const key = process.env.GOLFKIT_API_KEY;
  if (!key) return fail(500, "not_configured", "GOLFKIT_API_KEY is not set.");

  const contentType = (req.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase();
  if (!TYPES.has(contentType)) {
    return fail(415, "unsupported_video", "Use an MP4, MOV or WebM video.");
  }

  const client = req.headers.get("x-forwarded-for")?.split(",")[0].trim() || "local";
  const now = Date.now();
  const recent = (uploads.get(client) ?? []).filter((t) => now - t < WINDOW_MS);
  if (recent.length >= MAX_UPLOADS) {
    return fail(429, "rate_limited", "That's a lot of swings. Try again in a few minutes.");
  }

  const declared = Number(req.headers.get("content-length"));
  if (declared > MAX_BYTES) return fail(413, "too_large", "That video is over 150 MB. Trim it to one swing.");
  const bytes = await req.arrayBuffer();
  if (!bytes.byteLength) return fail(400, "invalid_argument", "The video was empty.");
  if (bytes.byteLength > MAX_BYTES) return fail(413, "too_large", "That video is over 150 MB. Trim it to one swing.");

  const q = new URL(req.url).searchParams;
  const args: Record<string, unknown> = { contentType, sizeBytes: bytes.byteLength };
  const club = q.get("club")?.slice(0, 40);
  if (club) args.club = club;
  if (q.get("handedness") === "left" || q.get("handedness") === "right") args.handedness = q.get("handedness");
  if (q.get("view") === "face_on" || q.get("view") === "down_the_line") args.view = q.get("view");

  try {
    const started = await tool(key, "start_swing_analysis", args);
    if (started.error || !started.data?.upload?.url) {
      return fail(started.status >= 400 ? started.status : 502, started.error?.code ?? "upstream_error", started.error?.message ?? "Couldn't start the analysis.");
    }
    const { jobId, upload } = started.data;

    const put = await fetch(upload.url, {
      method: upload.method ?? "PUT",
      headers: upload.headers ?? { "Content-Type": contentType },
      body: bytes,
      signal: AbortSignal.timeout(120_000),
    });
    if (!put.ok) {
      // Nothing was submitted, so nothing is charged; drop the empty job.
      await tool(key, "delete_swing_analysis", { jobId }).catch(() => undefined);
      return fail(502, "upload_failed", "The video didn't upload. Try again.");
    }

    recent.push(now);
    uploads.set(client, recent);

    // This call submits the video, which is when the analysis is charged.
    const submitted = await tool(key, "get_swing_status", { jobId, submitOnly: true });
    if (submitted.error) {
      return NextResponse.json(
        { error: { code: submitted.error.code, message: submitted.error.message }, jobId },
        { status: submitted.status },
      );
    }
    return NextResponse.json({ data: { jobId, status: submitted.data?.status ?? "submitted" } });
  } catch {
    return fail(502, "upstream_unreachable", "Couldn't reach GolfKit. Try again.");
  }
}
