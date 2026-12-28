"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";

/** The ball tracker now lives on the Swing page. */
export default function TrackerPage() {
  const router = useRouter();
  useEffect(() => router.replace("/swing"), [router]);
  return <p className="muted">The ball tracker has moved to Swing…</p>;
}
