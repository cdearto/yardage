// Stepping through a video element one frame at a time.

/** Seeks, and resolves with the time of the frame that came up; null if no new frame did. */
export function seekFrame(v: HTMLVideoElement, t: number): Promise<number | null> {
  if (t >= v.duration) return Promise.resolve(null);
  return new Promise((resolve) => {
    let done = false;
    let quiet: ReturnType<typeof setTimeout> | undefined;
    const finish = (m: number | null) => {
      if (done) return;
      done = true;
      clearTimeout(quiet);
      clearTimeout(guard);
      v.cancelVideoFrameCallback(handle);
      v.removeEventListener("seeked", onSeeked);
      resolve(m);
    };
    // A seek within the frame already showing presents nothing new.
    const onSeeked = () => { quiet = setTimeout(() => finish(null), 150); };
    const handle = v.requestVideoFrameCallback((_now, meta) => finish(meta.mediaTime));
    const guard = setTimeout(() => finish(null), 4000);
    v.addEventListener("seeked", onSeeked);
    v.currentTime = t;
  });
}
