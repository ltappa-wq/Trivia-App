"use client";
// Host review-screen panel for dropping a player who isn't taking part. Lists
// active players, least engaged first, with how many questions they've missed.
// Removing takes two presses (Remove, then Confirm) because it can't be undone:
// the player's seat, answers and score are deleted.

import { useEffect, useState } from "react";
import { removePlayer, reviewParticipation } from "@/app/actions/managePlayers";
import { participationLabel, type PlayerParticipation } from "@/lib/participation";

export function ManagePlayers({ code, token, reviewKey, hostPlayerId }: {
  code: string;
  token: string;
  /** Changes for each review screen, so the list reloads per question. */
  reviewKey: string;
  /** The host's own player row when they play; never offered for removal. */
  hostPlayerId?: string | null;
}) {
  const [loaded, setLoaded] = useState<{ key: string; rows: PlayerParticipation[] } | null>(null);
  const [confirming, setConfirming] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [reload, setReload] = useState(0);

  useEffect(() => {
    let active = true;
    reviewParticipation(code, token)
      .then((rows) => { if (active) setLoaded({ key: reviewKey, rows }); })
      .catch(() => { if (active) setLoaded({ key: reviewKey, rows: [] }); });
    return () => { active = false; };
  }, [code, token, reviewKey, reload]);

  const rows = loaded?.key === reviewKey
    ? loaded.rows.filter((r) => r.id !== hostPlayerId)
    : null;
  const idle = rows?.filter((r) => !r.answeredCurrent).length ?? 0;

  async function remove(p: PlayerParticipation) {
    setBusy(true);
    setMessage(null);
    try {
      const { removed } = await removePlayer(code, token, p.id);
      setMessage(removed ? `Removed ${p.username}.` : `${p.username} had already left.`);
      setConfirming(null);
      setReload((n) => n + 1);
    } catch (err) {
      setMessage(err instanceof Error ? err.message : "Could not remove the player");
    } finally {
      setBusy(false);
    }
  }

  return (
    <details className="manage-players">
      <summary>
        Manage players{rows && idle > 0 ? ` (${idle} didn’t answer)` : ""}
      </summary>
      <p className="field__hint">Removing a player deletes their seat and score. It can’t be undone.</p>
      {message && <p role="status">{message}</p>}
      {rows === null ? (
        <p>Loading players…</p>
      ) : rows.length === 0 ? (
        <p>No other players.</p>
      ) : (
        <ul className="manage-players__list">
          {rows.map((p) => (
            <li key={p.id} className="manage-players__row">
              <span className="manage-players__name">{p.username}</span>
              <span className="manage-players__status">{participationLabel(p)}</span>
              {confirming === p.id ? (
                <span className="manage-players__confirm">
                  <button type="button" className="reject" disabled={busy}
                    onClick={() => void remove(p)}>
                    Confirm remove {p.username}
                  </button>
                  <button type="button" className="ghost" disabled={busy}
                    onClick={() => setConfirming(null)}>
                    Keep
                  </button>
                </span>
              ) : (
                <button type="button" className="ghost" disabled={busy}
                  aria-label={`Remove ${p.username}`}
                  onClick={() => setConfirming(p.id)}>
                  Remove
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
    </details>
  );
}
