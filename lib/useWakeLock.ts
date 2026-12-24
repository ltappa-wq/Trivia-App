"use client";
// Keeps a phone's screen on while a game is live, so it doesn't dim or lock
// mid-question. Uses the Screen Wake Lock API where supported; browsers drop the
// lock when the tab is hidden, so it is requested again when the page returns.
// Unsupported browsers and refusals (e.g. low battery) are ignored.

import { useEffect } from "react";

type Sentinel = { release: () => Promise<void>; released?: boolean };
type WakeLockNavigator = Navigator & { wakeLock?: { request: (type: "screen") => Promise<Sentinel> } };

export function useWakeLock(active: boolean) {
  useEffect(() => {
    if (!active || typeof navigator === "undefined") return;
    const api = (navigator as WakeLockNavigator).wakeLock;
    if (!api) return;
    let sentinel: Sentinel | null = null;
    let cancelled = false;
    const acquire = async () => {
      if (document.visibilityState !== "visible") return;
      if (sentinel && !sentinel.released) return;
      try {
        const next = await api.request("screen");
        if (cancelled) void next.release().catch(() => {});
        else sentinel = next;
      } catch { /* refused or unsupported: the screen just behaves normally */ }
    };
    void acquire();
    document.addEventListener("visibilitychange", acquire);
    return () => {
      cancelled = true;
      document.removeEventListener("visibilitychange", acquire);
      void sentinel?.release().catch(() => {});
    };
  }, [active]);
}
