"use client";
// Authoritative hydration on subscribe/reconnect and coalesced room events.

import { useCallback, useEffect, useRef, useState } from "react";
import { useScopedState } from "@/lib/useScopedState";
import { serverNow } from "@/app/actions/serverTime";
import { answerTimerMs } from "@/lib/gameConfig";
import type { HydratedState } from "@/lib/db/types";
import { hydrate, subscribeToRoom } from "./channel";
import {
  isGetReadyPhase,
  measureClockOffset,
  remainingMs,
} from "./clock";
import { createReconciler } from "./reconcile";
import { ROOM_EVENTS } from "./events";

export interface RoomState {
  state: HydratedState | null;
  offset: number;
  error: string | null;
  loading: boolean;
  refresh: () => Promise<void>;
  /** False while the live room channel is down (null until it first connects). */
  connected: boolean | null;
}

export function useRoomState(
  code: string,
  token: string | null,
  // Optional side-channel for the player_joined payload (U9), routed through this
  // one room subscription so the lobby toast never opens a second channel on the
  // same topic (which can perturb this load-bearing hydration channel).
  onPlayerJoined?: (payload: Record<string, unknown>) => void,
): RoomState {
  const [state, setState] = useState<HydratedState | null>(null);
  const [offset, setOffset] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [connected, setConnected] = useState<boolean | null>(null);
  // Ref so a changing callback identity doesn't re-subscribe the channel.
  const onPlayerJoinedRef = useRef(onPlayerJoined);
  useEffect(() => { onPlayerJoinedRef.current = onPlayerJoined; }, [onPlayerJoined]);

  const reconcilerRef = useRef<ReturnType<typeof createReconciler> | null>(null);
  const refresh = useCallback(() => reconcilerRef.current?.immediate() ?? Promise.resolve(), []);

  useEffect(() => {
    if (!token) return;
    let active = true;
    measureClockOffset(() => serverNow())
      .then((o) => {
        if (active) setOffset(o);
      })
      .catch(() => {});
    const reconciler = createReconciler(async () => {
      try {
        const next = await hydrate(token);
        if (active) {
          setState(next);
          setError(null);
        }
      } catch (err) {
        if (active) setError(err instanceof Error ? err.message : "Failed to load game state");
      } finally {
        if (active) setLoading(false);
      }
    });
    reconcilerRef.current = reconciler;
    const reconcile = () => { void reconciler.immediate(); };
    reconcile();
    const unsubscribe = subscribeToRoom(
      code,
      {
        [ROOM_EVENTS.playerJoined]: (payload) => {
          reconciler.schedule();
          onPlayerJoinedRef.current?.(payload);
        },
        [ROOM_EVENTS.question]: reconcile,
        [ROOM_EVENTS.leaderboard]: reconciler.schedule,
        [ROOM_EVENTS.review]: reconcile,
        [ROOM_EVENTS.pause]: reconcile,
        [ROOM_EVENTS.resume]: reconcile,
        [ROOM_EVENTS.void]: reconcile,
        [ROOM_EVENTS.results]: reconcile,
        [ROOM_EVENTS.rematch]: reconcile,
      },
      // Re-hydrate on every (re)subscribe so a reconnect recovers missed deltas.
      reconcile,
      (up) => { if (active) setConnected(up); },
    );
    return () => {
      active = false;
      reconciler.dispose();
      reconcilerRef.current = null;
      unsubscribe();
    };
  }, [code, token]);

  return { state, offset, error, loading: !!token && loading, refresh, connected };
}

export interface JoinAnnouncement {
  key: number;
  username: string;
}

/**
 * U9/R2. Transient "X joined" announcements for the host lobby. A pure queue:
 * `announce` (wired to useRoomState's onPlayerJoined so it reuses the single room
 * channel, KTD6) pushes a toast that auto-expires after a short window, so rapid
 * joins stack instead of overwriting one another (R2.3). Rendering is gated to
 * the lobby by the caller.
 */
export function useJoinAnnouncements(): {
  items: JoinAnnouncement[];
  announce: (payload: Record<string, unknown>) => void;
} {
  const [items, setItems] = useState<JoinAnnouncement[]>([]);
  const seq = useRef(0);
  const timers = useRef<ReturnType<typeof setTimeout>[]>([]);

  const announce = useCallback((payload: Record<string, unknown>) => {
    const username = typeof payload.username === "string" ? payload.username : "A player";
    const key = ++seq.current;
    setItems((prev) => [...prev, { key, username }]);
    timers.current.push(
      setTimeout(() => setItems((prev) => prev.filter((it) => it.key !== key)), 1600),
    );
  }, []);

  useEffect(() => {
    const pending = timers.current;
    return () => {
      for (const t of pending) clearTimeout(t);
    };
  }, []);

  return { items, announce };
}

/**
 * Countdown for the current question, shared by the host and play views. Derives
 * the per-mode timer from the game and only ticks once a question is live
 * (current_index >= 0), server-anchored and offset-corrected (KTD9).
 */
/**
 * Ticking get-ready flag so parents re-render when the 3–2–1 interstitial ends.
 * A one-shot `isGetReadyPhase(...)` at render time never flips false on its own,
 * which left host/player stuck on GetReady after the countdown finished.
 */
export function useIsGetReady(
  revealAt: string | null | undefined,
  offset: number,
): boolean {
  const [getReady, setGetReady] = useScopedState(`${revealAt}:${offset}`, isGetReadyPhase(revealAt, offset));
  useEffect(() => {
    if (!revealAt) return;
    const id = setInterval(() => setGetReady(isGetReadyPhase(revealAt, offset)), 100);
    return () => clearInterval(id);
  }, [revealAt, offset, setGetReady]);
  return getReady;
}

export function useQuestionCountdown(
  game: HydratedState["game"] | null,
  offset: number,
  question?: HydratedState["current_question"],
): number | null {
  const active = !!game && game.current_index >= 0;
  // Hide the answer timer during the get-ready 3–2–1 interstitial (ticking).
  const inGetReady = useIsGetReady(active ? game?.reveal_at : null, offset);
  const timerMs =
    game && active && !inGetReady ? answerTimerMs(game, question) : null;
  return useCountdown(game?.reveal_at ?? null, timerMs, offset, game?.paused ?? false);
}

/** Ticking remaining-milliseconds for the current question, or null when no
 * timer is active (lobby, between questions, paused). */
export function useCountdown(
  revealAt: string | null,
  timerMs: number | null,
  offset: number,
  paused: boolean,
): number | null {
  const [remaining, setRemaining] = useScopedState<number | null>(`${revealAt}:${timerMs}:${offset}`,
    revealAt && timerMs !== null ? remainingMs(new Date(revealAt).getTime(), timerMs, offset) : null);

  useEffect(() => {
    if (!revealAt || timerMs === null) return;
    if (paused) {
      // Freeze the last displayed value: stop ticking without resetting.
      return;
    }
    const revealMs = new Date(revealAt).getTime();
    const tick = () => setRemaining(remainingMs(revealMs, timerMs, offset));
    const id = setInterval(tick, 250);
    return () => clearInterval(id);
  }, [revealAt, timerMs, offset, paused, setRemaining]);

  return !revealAt || timerMs === null ? null : remaining;
}
