"use client";

import { useEffect, useRef, useState } from "react";

// Films inside the page at the fastest frame rate the camera gives a browser.
// A web page can't put the phone's camera into its Slo-mo mode.

const MAX_FILM_MS = 90_000;

/** Opens the back camera at the highest frame rate it will give a web page. */
async function fastCamera(): Promise<{ stream: MediaStream; fps: number }> {
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: false,
    video: { facingMode: { ideal: "environment" }, width: { ideal: 1920 }, height: { ideal: 1080 }, frameRate: { ideal: 240 } },
  });
  const cam = stream.getVideoTracks()[0];
  const rate = () => cam.getSettings().frameRate ?? 30;
  const max = cam.getCapabilities?.().frameRate?.max ?? 0;
  // Faster rates are often only offered at a smaller picture; speed matters more here.
  for (const [f, w, h] of [[240, 1920, 1080], [240, 1280, 720], [120, 1920, 1080], [120, 1280, 720], [60, 1920, 1080], [60, 1280, 720]]) {
    if (rate() >= f) break;
    if (max < f) continue;
    try {
      await cam.applyConstraints({ frameRate: { min: f, ideal: f }, width: { ideal: w }, height: { ideal: h } });
    } catch {}
  }
  return { stream, fps: rate() };
}

export function FilmHere({ onClip, onClose }: { onClip: (clip: Blob, fps: number) => void; onClose: () => void }) {
  const [cam, setCam] = useState<{ stream: MediaStream; fps: number } | null>(null);
  const [filming, setFilming] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const live = useRef<HTMLVideoElement>(null);
  const recorder = useRef<MediaRecorder | null>(null);

  useEffect(() => {
    let stream: MediaStream | null = null;
    let gone = false;
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
      setNote("This browser can't film here. Film with the phone's camera in Slo-mo and choose the video instead.");
      return;
    }
    fastCamera().then(
      (c) => {
        stream = c.stream;
        if (gone) return stream.getTracks().forEach((t) => t.stop());
        setCam(c);
      },
      () => setNote("Couldn't open the camera. Allow camera access for this site, or choose a video instead."),
    );
    return () => {
      gone = true;
      stream?.getTracks().forEach((t) => t.stop());
    };
  }, []);

  useEffect(() => {
    if (live.current) live.current.srcObject = cam?.stream ?? null;
  }, [cam]);

  function start() {
    if (!cam) return;
    const type = ["video/mp4;codecs=avc1", "video/mp4", "video/webm;codecs=vp9", "video/webm"].find((t) => MediaRecorder.isTypeSupported(t));
    const chunks: Blob[] = [];
    let rec: MediaRecorder;
    try {
      rec = new MediaRecorder(cam.stream, { mimeType: type, videoBitsPerSecond: 16_000_000 });
    } catch {
      return setNote("This browser can't record here. Film with the phone's camera in Slo-mo and choose the video instead.");
    }
    const limit = setTimeout(() => rec.state === "recording" && rec.stop(), MAX_FILM_MS);
    rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);
    rec.onstop = () => {
      clearTimeout(limit);
      if (chunks.length) onClip(new Blob(chunks, { type: rec.mimeType || type }), cam.fps);
      else onClose();
    };
    recorder.current = rec;
    rec.start();
    setFilming(true);
  }

  return (
    <>
      {cam && <video ref={live} className="swing-video" autoPlay muted playsInline />}
      {cam && (
        <p className="small" role="status">
          {filming
            ? "Filming. Hit your shot, then come back and stop. It stops by itself after a minute and a half."
            : `This camera gives the browser ${Math.round(cam.fps)} frames a second.`}
          {!filming && cam.fps < 100 && " That's enough for a rough reading: stand further back, about 5 big steps, so more of the flight is in view. The phone's own Slo-mo is more accurate."}
        </p>
      )}
      {!cam && !note && <p className="muted">Opening the camera…</p>}
      {note && <p className="notice notice-error">{note}</p>}
      <div className="drop-actions swing-actions">
        {filming ? (
          <button type="button" className="btn btn-primary" onClick={() => recorder.current?.stop()}>Stop filming</button>
        ) : (
          <>
            {cam && <button type="button" className="btn btn-primary" onClick={start}>Start filming</button>}
            <button type="button" className="btn btn-quiet" onClick={onClose}>Cancel</button>
          </>
        )}
      </div>
    </>
  );
}
