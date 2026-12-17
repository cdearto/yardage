// Browser-side client for the /api/golf proxy.
//
// GolfKit's terms allow caching for the end user's session, up to 24 hours,
// so responses are kept in sessionStorage and nothing is persisted beyond it.

export type Access = "Public" | "Private" | "Semi-Private" | string | null;

export interface CourseSummary {
  id: string;
  name: string;
  city: string | null;
  state: string | null;
  country: string | null;
  latitude: number | null;
  longitude: number | null;
  access: Access;
  holeGeometryAvailable: boolean;
  distanceKm?: number;
}

export interface Course extends CourseSummary {
  facilityName: string | null;
  holes: number | null;
  nineHoleCardRepeated: boolean;
  yearOpened: number | null;
  url: string | null;
}

export interface CourseProfile {
  architects: string[] | null;
  venueType: string | null;
  region: { id: string; name: string } | null;
}

export interface CourseScore {
  grassyScore: number | null;
  totalRatings: number;
}

export interface TeeRef {
  name: string;
  gender: "M" | "F";
}

export interface CardHole {
  number: number;
  par: number;
  yards: number | null;
  strokeIndex: number | null;
}

export interface Scorecard {
  tee: TeeRef;
  holes: CardHole[];
  totals: {
    par: number;
    yards: number | null;
    outPar?: number;
    outYards?: number;
    inPar?: number;
    inYards?: number;
  };
}

export interface TeeRating {
  courseRating: number;
  slopeRating: number;
  par: number;
}

export interface LatLng {
  latitude: number;
  longitude: number;
}

export interface Hole {
  hole: number;
  par: number | null;
  yards: number | null;
  measuredYards: number | null;
  tee: LatLng;
  green: { front: LatLng; center: LatLng; back: LatLng; depthYards: number | null };
  centerline: LatLng[];
  attribution?: string;
  licenseUrl?: string;
}

export interface Feature {
  type: "Feature";
  properties: {
    kind: string;
    penalty?: string | null;
    order?: number;
    yardsToGreenCenter?: number;
    teeSets?: string[];
  };
  geometry:
    | { type: "Polygon"; coordinates: number[][][] }
    | { type: "MultiPolygon"; coordinates: number[][][][] };
}

export class GolfError extends Error {
  code: string;
  status: number;
  constructor(code: string, message: string, status: number) {
    super(message);
    this.code = code;
    this.status = status;
  }
}

const TTL_MS = 24 * 60 * 60 * 1000;
const inflight = new Map<string, Promise<unknown>>();

function readCache<T>(key: string): T | undefined {
  try {
    const raw = sessionStorage.getItem(key);
    if (!raw) return undefined;
    const { at, data } = JSON.parse(raw);
    if (Date.now() - at > TTL_MS) {
      sessionStorage.removeItem(key);
      return undefined;
    }
    return data as T;
  } catch {
    return undefined;
  }
}

function writeCache(key: string, data: unknown) {
  try {
    sessionStorage.setItem(key, JSON.stringify({ at: Date.now(), data }));
  } catch {
    // Storage full or unavailable: carry on uncached.
  }
}

export async function call<T>(
  tool: string,
  args: Record<string, unknown>,
  opts: { cache?: boolean } = {},
): Promise<T> {
  const key = `gk:${tool}:${JSON.stringify(args)}`;
  const useCache = opts.cache !== false;
  const cached = useCache ? readCache<T>(key) : undefined;
  if (cached !== undefined) return cached;

  const pending = inflight.get(key);
  if (pending) return pending as Promise<T>;

  const p = (async () => {
    const res = await fetch(`/api/golf/${tool}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(args),
    });
    const json = await res.json().catch(() => null);
    if (!res.ok || !json || json.error) {
      throw new GolfError(
        json?.error?.code ?? "error",
        json?.error?.message ?? "Something went wrong.",
        res.status,
      );
    }
    if (useCache) writeCache(key, json.data);
    return json.data as T;
  })();
  inflight.set(key, p);
  try {
    return await p;
  } finally {
    inflight.delete(key);
  }
}

export const searchCourses = (
  args: { query: string } | { latitude: number; longitude: number; radiusKm?: number },
) =>
  call<{ results: CourseSummary[] }>("search_courses", { ...args, limit: 20 }).then(
    (d) => d.results,
  );

export const getCourse = (courseId: string) => call<Course>("get_course", { courseId });

export const getProfile = (courseId: string) =>
  call<CourseProfile>("get_course_profile", { courseId });

export const getScore = (courseId: string) =>
  call<CourseScore>("get_course_score", { courseId });

export const listTees = (courseId: string) =>
  call<{ tees: TeeRef[] }>("list_tees", { courseId }).then((d) => d.tees);

export const getScorecard = (courseId: string, tee: TeeRef) =>
  call<Scorecard>("get_tee_scorecard", { courseId, tee: tee.name, gender: tee.gender });

// get_course_handicap returns the tee's Course Rating, Slope and par alongside
// the handicap, so one call at index 0 gives us the rating; the handicap for
// the golfer's own index is then worked out locally (lib/whs.ts).
export const getRating = (courseId: string, tee: TeeRef) =>
  call<TeeRating>("get_course_handicap", {
    courseId,
    tee: tee.name,
    gender: tee.gender,
    handicapIndex: 0,
  });

export const getHole = (courseId: string, hole: number) =>
  call<Hole>("get_hole", { courseId, hole });

export type ShapeTool =
  | "get_green_shape"
  | "get_fairway"
  | "get_bunkers"
  | "get_water"
  | "get_tee_boxes";

// Shapes that aren't mapped come back empty or as a 404; both mean "nothing to draw".
export const getShapes = (tool: ShapeTool, courseId: string, hole: number) =>
  call<{ features?: { features: Feature[] } }>(tool, { courseId, hole })
    .then((d) => d.features?.features ?? [])
    .catch((e) => {
      if (e instanceof GolfError && e.status === 404) return [] as Feature[];
      throw e;
    });
