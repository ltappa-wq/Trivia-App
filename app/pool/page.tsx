"use client";
// Private review page for the hand-checked question pool. The owner approves
// or rejects questions the app has already asked; new games draw unused
// approved questions first (migration 0030). Every call is checked against
// QUESTION_POOL_PASSWORD on the server. The password stays in this page only.

import { useState } from "react";
import { listPool, setPoolStatus, writePoolQuestions, type PoolItem, type PoolPage, type PoolView } from "@/app/actions/questionPool";
import { CATEGORIES, DIFFICULTIES } from "@/lib/gameConfig";
import type { Difficulty, QuestionMode } from "@/lib/db/types";

const VIEWS: Array<{ id: PoolView; label: string }> = [
  { id: "unreviewed", label: "To review" },
  { id: "approved", label: "Approved" },
  { id: "rejected", label: "Rejected" },
];
const MODE_LABEL: Record<string, string> = { multiple_choice: "Multiple choice", type_answer: "Type the answer", true_false: "True or false" };

function answerOf(item: PoolItem): string {
  if (item.mode === "type_answer") return (item.accepted_variants ?? []).join(" / ");
  return item.options?.[item.correct_option ?? -1] ?? "";
}

export default function PoolReviewPage() {
  const [password, setPassword] = useState("");
  const [entered, setEntered] = useState<string | null>(null);
  const [view, setView] = useState<PoolView>("unreviewed");
  const [page, setPage] = useState<PoolPage | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [hasMore, setHasMore] = useState(false);
  const [category, setCategory] = useState("General Knowledge");
  const [difficulty, setDifficulty] = useState<Difficulty>("easy");
  const [mode, setMode] = useState<QuestionMode>("multiple_choice");
  const [count, setCount] = useState(10);
  const [writing, setWriting] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  async function write() {
    if (!entered) return;
    setWriting(true);
    setError(null);
    setNotice(null);
    try {
      const { written } = await writePoolQuestions(entered, { category, difficulty, mode, count });
      setNotice(written === 1 ? "1 new question is ready to review." : `${written} new questions are ready to review.`);
      await load(entered, "unreviewed");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not write questions");
    } finally {
      setWriting(false);
    }
  }

  async function load(pw: string, which: PoolView, offset = 0) {
    setBusy(true);
    setError(null);
    try {
      const next = await listPool(pw, which, offset);
      setPage((prev) => offset > 0 && prev ? { ...next, items: [...prev.items, ...next.items] } : next);
      setHasMore(next.items.length === 25);
      setEntered(pw);
      setView(which);
    } catch (err) {
      const message = err instanceof Error ? err.message : "Could not load questions";
      setError(message);
      if (message === "Wrong password") setEntered(null);
    } finally {
      setBusy(false);
    }
  }

  async function decide(item: PoolItem, status: "approved" | "rejected" | null) {
    if (!entered) return;
    setError(null);
    try {
      await setPoolStatus(entered, item.id, status);
      // The question leaves this list; counts refresh on the next load.
      setPage((prev) => prev && {
        ...prev,
        items: prev.items.filter((i) => i.id !== item.id),
        counts: adjustCounts(prev.counts, item, status),
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save that choice");
    }
  }

  if (!entered) {
    return (
      <main className="pool">
        <h1>Question pool</h1>
        <p>Have the AI write new questions nobody has been asked, then approve the good ones. New games use approved questions first, and each one only once.</p>
        <form onSubmit={(e) => { e.preventDefault(); if (password) void load(password, "unreviewed"); }}>
          <label htmlFor="pool-password">Review password</label>
          <input id="pool-password" type="password" autoComplete="current-password" value={password}
            onChange={(e) => setPassword(e.target.value)} />
          <button type="submit" disabled={!password || busy}>{busy ? "Opening…" : "Open"}</button>
        </form>
        {error && <p role="alert">{error}</p>}
      </main>
    );
  }

  return (
    <main className="pool" aria-busy={busy}>
      <h1>Question pool</h1>
      {page && (
        <p className="pool__counts">
          {page.counts.available} approved and unused · {page.counts.approved} approved in all · {page.counts.unreviewed} to review · {page.counts.rejected} rejected
        </p>
      )}
      <form className="pool__write" onSubmit={(e) => { e.preventDefault(); void write(); }}>
        <h2>Write new questions</h2>
        <label htmlFor="pool-category">Category</label>
        <input id="pool-category" list="pool-categories" value={category} maxLength={40}
          onChange={(e) => setCategory(e.target.value)} />
        <datalist id="pool-categories">
          {CATEGORIES.map((c) => <option key={c} value={c} />)}
        </datalist>
        <label htmlFor="pool-difficulty">Difficulty</label>
        <select id="pool-difficulty" value={difficulty} onChange={(e) => setDifficulty(e.target.value as Difficulty)}>
          {DIFFICULTIES.map((d) => <option key={d} value={d}>{d[0]!.toUpperCase() + d.slice(1)}</option>)}
        </select>
        <label htmlFor="pool-mode">Answer type</label>
        <select id="pool-mode" value={mode} onChange={(e) => setMode(e.target.value as QuestionMode)}>
          {Object.entries(MODE_LABEL).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select>
        <label htmlFor="pool-count">How many (up to 25)</label>
        <input id="pool-count" type="number" min={1} max={25} value={count}
          onChange={(e) => setCount(Math.max(1, Math.min(25, Number(e.target.value) || 1)))} />
        <button type="submit" disabled={writing || busy || !category.trim()}>{writing ? "Writing… this can take a minute" : "Write new questions"}</button>
        {notice && <p role="status">{notice}</p>}
      </form>
      <nav className="pool__tabs" aria-label="Which questions">
        {VIEWS.map((v) => (
          <button key={v.id} type="button" className={v.id === view ? undefined : "ghost"} aria-pressed={v.id === view}
            disabled={busy} onClick={() => void load(entered, v.id)}>{v.label}</button>
        ))}
      </nav>
      {error && <p role="alert">{error}</p>}
      {page && page.items.length === 0 && !busy && <p>No questions here.</p>}
      <ol className="pool__list">
        {page?.items.map((item) => (
          <li key={item.id} className="pool__item">
            <p className="pool__prompt">{item.prompt}</p>
            <p><strong>Answer:</strong> {answerOf(item)}</p>
            {item.mode === "multiple_choice" && item.options && (
              <p className="pool__meta">Choices: {item.options.join(" · ")}</p>
            )}
            {item.explanation && <p className="pool__meta">{item.explanation}</p>}
            <p className="pool__meta">
              {MODE_LABEL[item.mode] ?? item.mode} · {item.difficulty} · {item.categories.join(", ")}
              {item.pool_used_at ? " · used in a game" : ""}
              {item.repeat_reports > 0 ? " · reported as a repeat" : ""}
            </p>
            <div className="pool__actions">
              {view !== "approved" && <button type="button" onClick={() => void decide(item, "approved")}>Approve</button>}
              {view !== "rejected" && <button type="button" className="ghost" onClick={() => void decide(item, "rejected")}>Reject</button>}
              {view !== "unreviewed" && <button type="button" className="ghost" onClick={() => void decide(item, null)}>Undo</button>}
            </div>
          </li>
        ))}
      </ol>
      {page && hasMore && (
        <button type="button" className="ghost" disabled={busy} onClick={() => void load(entered, view, page.items.length)}>Load more</button>
      )}
    </main>
  );
}

function adjustCounts(counts: PoolPage["counts"], item: PoolItem, next: "approved" | "rejected" | null): PoolPage["counts"] {
  const out = { ...counts };
  const usable = !item.pool_used_at && item.repeat_reports === 0;
  const from = item.pool_status ?? "unreviewed";
  const to = next ?? "unreviewed";
  if (from === to) return out;
  out[from] = Math.max(0, out[from] - 1);
  out[to] += 1;
  if (from === "approved" && usable) out.available = Math.max(0, out.available - 1);
  if (to === "approved" && usable) out.available += 1;
  return out;
}
