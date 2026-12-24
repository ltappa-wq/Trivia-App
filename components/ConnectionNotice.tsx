"use client";
// Tells players and the host when the live room connection drops and when it is
// back. The room channel reconnects (and re-hydrates) on its own; this only makes
// the outage visible, so a phone that slept or lost Wi-Fi doesn't silently sit
// on a stale question. Short blips are ignored to avoid flicker.

import { useEffect, useState, useSyncExternalStore } from "react";

const SHOW_AFTER_MS = 1500;
const BACK_ONLINE_MS = 2500;

const subscribeOnline = (cb: () => void) => {
  window.addEventListener("online", cb);
  window.addEventListener("offline", cb);
  return () => {
    window.removeEventListener("online", cb);
    window.removeEventListener("offline", cb);
  };
};
const readOnline = () => navigator.onLine !== false;

export function ConnectionNotice({ connected }: { connected: boolean | null | undefined }) {
  const online = useSyncExternalStore(subscribeOnline, readOnline, () => true);
  // Only a channel that has connected before can be "lost"; the first connect
  // is covered by the page's own loading state.
  const down = !online || connected === false;
  const [shown, setShown] = useState<"none" | "down" | "back">("none");

  useEffect(() => {
    if (down) {
      const t = setTimeout(() => setShown("down"), SHOW_AFTER_MS);
      return () => clearTimeout(t);
    }
    if (shown === "down") {
      const flip = setTimeout(() => setShown("back"), 0);
      return () => clearTimeout(flip);
    }
    if (shown === "back") {
      const t = setTimeout(() => setShown("none"), BACK_ONLINE_MS);
      return () => clearTimeout(t);
    }
  }, [down, shown]);

  return (
    <div className={`connection-notice${shown === "none" ? "" : ` connection-notice--${shown}`}`}
      role="status" aria-live="polite">
      {shown === "down" ? (online ? "Reconnecting…" : "You’re offline. Reconnecting when you’re back…")
        : shown === "back" ? "Back online" : ""}
    </div>
  );
}
