"use client";
// Review-screen "Seen this one before?" control. One tap reports the question as
// a repeat for this person; the question is then kept out of future games.

import { useState } from "react";
import { reportRepeat } from "@/app/actions/reportRepeat";

export function RepeatReport({ token }: { token: string }) {
  const [state, setState] = useState<"idle" | "sending" | "done" | "error">("idle");
  const [message, setMessage] = useState<string | null>(null);

  async function report() {
    setState("sending");
    setMessage(null);
    try {
      const { count } = await reportRepeat(token);
      setState("done");
      setMessage(count > 1
        ? `Thanks. ${count} players have seen this one, so it won’t come up again.`
        : "Thanks. This question won’t come up in future games.");
    } catch (err) {
      setState("error");
      setMessage(err instanceof Error ? err.message : "Could not send that");
    }
  }

  return (
    <div className="repeat-report">
      {state === "done" ? (
        <p role="status">{message}</p>
      ) : (
        <>
          <button type="button" className="ghost" disabled={state === "sending"} onClick={() => void report()}>
            {state === "sending" ? "Sending…" : "Seen this question before?"}
          </button>
          {state === "error" && message && <p role="alert">{message}</p>}
        </>
      )}
    </div>
  );
}
