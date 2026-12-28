"use client";

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { BAG_GROUPS } from "@/lib/arccos";

// Films inside the page at the fastest frame rate the camera gives a browser.
// A web page can't put the phone's camera into its Slo-mo mode.

const MAX_FILM_MS = 90_000;

/** Opens the back camera at the highest frame rate it will give a web page. */
export async function fastCamera(): Promise<{ stream: MediaStream; fps: number }> {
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

type View = "face_on" | "down_the_line";

interface Props {
  view: View;
  onView: (v: View) => void;
  club: number | null;
  /** Without this the club is shown nowhere on the camera. */
  onClub?: (club: number | null) => void;
  onClip: (clip: Blob, fps: number) => void;
  onClose: () => void;
}

const clock = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;

/** The camera, taking over the whole screen, with its options laid over the picture. */
export function FilmHere({ view, onView, club, onClub, onClip, onClose }: Props) {
  const [cam, setCam] = useState<{ stream: MediaStream; fps: number } | null>(null);
  const [filming, setFilming] = useState(false);
  const [secs, setSecs] = useState(0);
  const [note, setNote] = useState<string | null>(null);
  const [mounted, setMounted] = useState(false);
  const live = useRef<HTMLVideoElement>(null);
  const recorder = useRef<MediaRecorder | null>(null);

  useEffect(() => {
    let stream: MediaStream | null = null;
    let gone = false;
    setMounted(true);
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
  }, [cam, mounted]);

  // The page behind stays put while the camera is up, and Escape leaves it.
  useEffect(() => {
    const was = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const key = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (recorder.current?.state === "recording") recorder.current.stop();
      else onClose();
    };
    window.addEventListener("keydown", key);
    return () => {
      document.body.style.overflow = was;
      window.removeEventListener("keydown", key);
    };
  }, [onClose]);

  useEffect(() => {
    if (!filming) return;
    const began = Date.now();
    const tick = setInterval(() => setSecs(Math.floor((Date.now() - began) / 1000)), 250);
    return () => clearInterval(tick);
  }, [filming]);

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
    setSecs(0);
    setFilming(true);
  }

  const hint = filming
    ? "Hit your shot, then come back and stop."
    : view === "down_the_line"
      ? "Stand a few steps behind the ball. Keep the ball and the sky above your target in the picture, and the phone still."
      : cam && cam.fps < 100
        ? "Stand side on, about 5 big steps back, with the ball near one edge and the phone still. The phone's own Slo-mo is more accurate."
        : "Stand side on with the ball near one edge of the picture, and keep the phone still.";

  // On the body, so nothing on the page can clip it or sit above it.
  if (!mounted) return null;
  return createPortal(
    <div className="cam" role="dialog" aria-modal="true" aria-label="Camera">
      {cam && <video ref={live} className="cam-live" autoPlay muted playsInline />}

      <div className="cam-top">
        {filming ? (
          <p className="cam-rec" role="timer"><span aria-hidden="true" />{clock(secs)}</p>
        ) : (
          <button type="button" className="cam-chip" onClick={onClose}>Cancel</button>
        )}
        {cam && <p className="cam-chip cam-fps">{Math.round(cam.fps)} <small>frames a second</small></p>}
      </div>

      {!cam && !note && <p className="cam-wait">Opening the camera…</p>}
      {note && <p className="cam-wait" role="alert">{note}</p>}

      <div className="cam-bottom">
        {cam && !filming && (
          <div className="cam-seg" role="group" aria-label="Filmed from">
            <button type="button" aria-pressed={view === "face_on"} onClick={() => onView("face_on")}>Side <small>speed and launch</small></button>
            <button type="button" aria-pressed={view === "down_the_line"} onClick={() => onView("down_the_line")}>Behind <small>shot tracer</small></button>
          </div>
        )}
        {cam && !filming && onClub && (
          <label className="cam-chip cam-club">
            <span>Club</span>
            <select value={club ?? ""} onChange={(e) => onClub(e.target.value ? Number(e.target.value) : null)}>
              <option value="">Not sure</option>
              {BAG_GROUPS.map((g) => (
                <optgroup key={g.label} label={g.label}>
                  {g.clubs.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
                </optgroup>
              ))}
            </select>
          </label>
        )}
        {cam && <p className="cam-hint" role="status">{hint}</p>}
        {cam && (
          <button
            type="button"
            className={filming ? "cam-shutter is-on" : "cam-shutter"}
            aria-label={filming ? "Stop filming" : "Start filming"}
            onClick={filming ? () => recorder.current?.stop() : start}
          >
            <span aria-hidden="true" />
          </button>
        )}
      </div>
    </div>,
    document.body,
  );
}
