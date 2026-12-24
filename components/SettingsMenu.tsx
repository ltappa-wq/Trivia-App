"use client";
// The gear in the top-right corner of the host and player screens. Sounds &
// Haptics is for everyone; the host adds the TV display controls as children.
// The panel is hidden rather than unmounted when closed, so a TV link the host
// just made is still there when they open it again.

import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { SoundToggle } from "@/components/GameFeedback";

export function SettingsMenu({ children }: { children?: ReactNode }) {
  const [open, setOpen] = useState(false);
  const panelId = useId();
  const root = useRef<HTMLDivElement>(null);
  const toggle = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    panel.current?.querySelector<HTMLElement>("button, a[href]")?.focus({ preventScroll: true });
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      setOpen(false);
      toggle.current?.focus({ preventScroll: true });
    };
    const onPointer = (event: PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("keydown", onKey);
    document.addEventListener("pointerdown", onPointer);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("pointerdown", onPointer);
    };
  }, [open]);

  return (
    <div className="settings" ref={root}>
      <button ref={toggle} type="button" className="settings__toggle" aria-label="Settings"
        aria-expanded={open} aria-controls={panelId} onClick={() => setOpen((o) => !o)}>
        <span aria-hidden="true">⚙</span>
      </button>
      <div ref={panel} id={panelId} className="settings__panel" role="group" aria-label="Settings" hidden={!open}>
        <p className="settings__title">Settings</p>
        <SoundToggle />
        {children}
      </div>
    </div>
  );
}
