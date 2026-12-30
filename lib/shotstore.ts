// Clips of traced shots, kept in this browser (IndexedDB) so any shot in the
// history can be watched again with its tracer. Only the most recent clips
// are kept; the numbers stay in the list after a clip is dropped.

import type { Trace } from "./tracer.ts";

export interface ShotClip {
  at: number; // the shot's id: when it was hit, ms
  clip: Blob;
  impact: number; // seconds into the clip when the ball was struck
  trace: Trace | null; // null when the flight couldn't be traced
  w: number;
  h: number;
}

const KEEP = 40;

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open("yardage-tracer", 1);
    req.onupgradeneeded = () => req.result.createObjectStore("clips", { keyPath: "at" });
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function run<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return open().then(
    (db) =>
      new Promise<T>((resolve, reject) => {
        const req = fn(db.transaction("clips", mode).objectStore("clips"));
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      }),
  );
}

export const getClip = (at: number) => run<ShotClip | undefined>("readonly", (s) => s.get(at));
export const deleteClip = (at: number) => run("readwrite", (s) => s.delete(at));
export const clipIds = () => run<IDBValidKey[]>("readonly", (s) => s.getAllKeys()).then((k) => k.map(Number));

/** Saves a clip and drops the oldest beyond the limit. */
export async function putClip(c: ShotClip): Promise<void> {
  await run("readwrite", (s) => s.put(c));
  const ids = (await clipIds()).sort((a, b) => b - a);
  for (const old of ids.slice(KEEP)) await deleteClip(old);
}
