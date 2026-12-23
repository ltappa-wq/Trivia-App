"use client";
// Counts a number up from zero for a little end-of-round energy. Purely visual:
// callers keep the real value in accessible text elsewhere. Shows the final
// value at once when the user prefers reduced motion or matchMedia is missing.

import { useEffect, useState } from "react";
import { formatNumber } from "@/lib/formatScore";

const DURATION_MS = 800;

function prefersReducedMotion(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return true;
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

export function CountUp({ value }: { value: number }) {
  const [shown, setShown] = useState(() => (prefersReducedMotion() ? value : 0));
  useEffect(() => {
    if (prefersReducedMotion() || typeof requestAnimationFrame !== "function") {
      const id = setTimeout(() => setShown(value), 0);
      return () => clearTimeout(id);
    }
    let frame = 0;
    const start = performance.now();
    const tick = (now: number) => {
      const t = Math.min(1, (now - start) / DURATION_MS);
      // Ease out so the last digits settle rather than snap.
      setShown(Math.round(value * (1 - Math.pow(1 - t, 3))));
      if (t < 1) frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [value]);
  return <>{formatNumber(shown)}</>;
}
