import { type ARound, getMeta, nameScore, roundLocation, setMeta } from "./arccos";
import { searchCourses } from "./golfkit";

export const matchKey = (r: ARound) => String(r.courseId ?? r.courseName);

/** Saved Arccos-course → GolfKit-course links (ids only). */
export const getMatches = () => getMeta<Record<string, string>>("matches", {});

/**
 * Finds the GolfKit course an Arccos round was played on: nearby courses
 * first, falling back to a name search. The link is remembered.
 */
export async function matchCourse(r: ARound): Promise<string | null> {
  if (r.gkCourseId) return r.gkCourseId;
  const matches = await getMatches();
  const key = matchKey(r);
  if (matches[key]) return matches[key];

  const loc = roundLocation(r);
  let candidates = loc
    ? await searchCourses({ latitude: loc[0], longitude: loc[1], radiusKm: 5 }).catch(() => [])
    : [];
  let best = candidates
    .map((c) => ({ c, score: nameScore(r.courseName, c.name) }))
    .sort((a, b) => b.score - a.score)[0];

  if (!best || best.score < 0.5) {
    candidates = await searchCourses({ query: r.courseName }).catch(() => []);
    const byName = candidates
      .map((c) => ({ c, score: nameScore(r.courseName, c.name) }))
      .sort((a, b) => b.score - a.score)[0];
    if (byName && (!best || byName.score > best.score)) best = byName;
  }
  if (!best || best.score < 0.5) return null;

  await setMeta("matches", { ...(await getMatches()), [key]: best.c.id });
  return best.c.id;
}

/** Whether a round was played on the given GolfKit course. */
export const playedOn = (r: ARound, courseId: string, matches: Record<string, string>) =>
  r.gkCourseId === courseId || (!r.gkCourseId && matches[matchKey(r)] === courseId);
