"use client";
// U4 / U8. Gamemaster setup form. Host-facing view: targets a larger screen (UI
// conventions). Three states drive the submit lifecycle: the form, a brief
// "creating" state, and an error state offering Retry (re-run) and Back-to-edit
// (preserve the form).
//
// Submit is fast now (U8): it creates the room and nothing more. Question
// generation moved to the lobby's Start game, so the host can review the
// categories players suggest at join before the set is written (R9).

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { createGame } from "@/app/actions/createGame";
import { validateCustomCategory } from "@/app/actions/validateCategory";
import { SavedSetupControls } from "@/components/SavedSetupControls";
import { saveSetup, type SavedSetup } from "@/lib/savedSetup";
import { saveHostCredential } from "@/lib/clientSession";
import {
  ANSWER_MODES,
  CATEGORIES,
  CATEGORIES_MAX,
  CUSTOM_CATEGORY_MAX_LEN,
  DIFFICULTIES,
  isValidCategory,
  normalizeCategory,
  QUESTION_COUNT_MAX,
  QUESTION_COUNT_MIN,
} from "@/lib/gameConfig";
import type { AnswerMode, Difficulty } from "@/lib/db/types";
import { GameOptionsFields } from "@/components/GameOptionsFields";
import type { GameOptionsInput } from "@/lib/gameConfig";
import { formatNumber } from "@/lib/formatScore";

type Status = "editing" | "creating" | "error";

const MODE_LABELS: Record<AnswerMode, string> = {
  multiple_choice: "Multiple choice",
  type_answer: "Type the answer",
  mixed: "Mixed",
  true_false: "True/false only",
};

const DIFFICULTY_LABELS: Record<Difficulty, string> = {
  easy: "🙂 Easy",
  medium: "🔥 Medium",
  hard: "💀 Hard",
};

// Playful icons for built-in category chips (falls back to a neutral glyph).
const CATEGORY_ICONS: Record<string, string> = {
  "General Knowledge": "🧠",
  History: "🏛️",
  Science: "🧪",
  Geography: "🌍",
  Sports: "⚽",
  "Movies & TV": "🎬",
  Music: "🎵",
  "Art & Literature": "🎨",
  Technology: "💻",
  "Food & Drink": "🍔",
  "Nature & Animals": "🐾",
  "Pop Culture": "⭐",
  "Video Games": "🎮",
  "Comics & Superheroes": "🦸",
  "Anime & Manga": "🎌",
  Mythology: "⚡",
  "Religion & Philosophy": "🕊️",
  "Politics & World Affairs": "🗞️",
  "Business & Economics": "📈",
  "Math & Logic": "🔢",
  "Space & Astronomy": "🚀",
  "Medicine & Health": "🩺",
  "Language & Words": "📚",
  "Fashion & Style": "👗",
  "Travel & Places": "✈️",
  "Cars & Transportation": "🚗",
  Celebrities: "🌟",
  "Television Trivia": "📺",
  "Board Games & Puzzles": "🧩",
  "Holidays & Traditions": "🎄",
  "Weird Facts": "🤯",
  "Current Events": "📡",
};

const TAGLINES = [
  "Warms up faster than your group chat.",
  "Fewer arguments than family game night. (We tried.)",
  "AI writes it. You argue about it.",
  "No two games are ever the same.",
];

export default function SetupPage() {
  const router = useRouter();
  const [status, setStatus] = useState<Status>("editing");
  const [error, setError] = useState<string | null>(null);
  const [taglineIdx, setTaglineIdx] = useState(0);

  const [gameOptions, setGameOptions] = useState<GameOptionsInput>({});
  const [hostPlays, setHostPlays] = useState(true);
  const [hostName, setHostName] = useState("");
  const [categories, setCategories] = useState<string[]>([]);
  const [customCategory, setCustomCategory] = useState("");
  const [customError, setCustomError] = useState<string | null>(null);
  const [customChecking, setCustomChecking] = useState(false);
  const [questionCount, setQuestionCount] = useState(10);
  const [answerMode, setAnswerMode] = useState<AnswerMode>("multiple_choice");
  const [difficulty, setDifficulty] = useState<Difficulty>("medium");

  const [restoringSettings, setRestoringSettings] = useState(false);
  function restoreSettings(settings: SavedSetup) {
    setGameOptions({
      answerTimerMs: settings.answerTimerMs ?? null,
      autoAdvanceMs: settings.autoAdvanceMs ?? null,
      doublePointsFinale: settings.doublePointsFinale ?? false,
      familyFriendly: settings.familyFriendly ?? false,
    });
    setCategories(settings.categories);
    setQuestionCount(settings.questionCount);
    setAnswerMode(settings.answerMode);
    setDifficulty(settings.difficulty);
    setHostPlays(settings.hostPlays);
    setHostName(settings.hostName);
  }

  // Rotate the one-liner under the title while editing.
  useEffect(() => {
    if (status !== "editing") return;
    const id = setInterval(
      () => setTaglineIdx((i) => (i + 1) % TAGLINES.length),
      2200,
    );
    return () => clearInterval(id);
  }, [status]);

  function toggleCategory(cat: string) {
    setCategories((prev) => {
      if (prev.includes(cat)) return prev.filter((c) => c !== cat);
      if (prev.length >= CATEGORIES_MAX) return prev;
      return [...prev, cat];
    });
  }

  async function addCustomCategory() {
    const c = normalizeCategory(customCategory);
    setCustomError(null);
    if (!c) {
      setCustomError("Enter a category name");
      return;
    }
    if (!isValidCategory(c)) {
      setCustomError(`Use up to ${CUSTOM_CATEGORY_MAX_LEN} letters, numbers, or simple punctuation`);
      return;
    }
    if (categories.includes(c)) {
      setCustomError("That category is already selected");
      return;
    }
    if (categories.length >= CATEGORIES_MAX) {
      setCustomError(`Up to ${CATEGORIES_MAX} categories per game`);
      return;
    }
    // AI depth check: only add when the topic can support enough unique questions.
    setCustomChecking(true);
    try {
      const result = await validateCustomCategory(c, gameOptions.familyFriendly ?? false);
      if (!result.ok) {
        setCustomError(result.error);
        return;
      }
      setCategories((prev) =>
        prev.includes(result.category) ? prev : [...prev, result.category],
      );
      setCustomCategory("");
    } catch (err) {
      setCustomError(err instanceof Error ? err.message : "Could not check that category");
    } finally {
      setCustomChecking(false);
    }
  }

  function removeCategory(cat: string) {
    setCategories((prev) => prev.filter((c) => c !== cat));
  }

  function adjustCount(delta: number) {
    setQuestionCount((c) =>
      Math.max(QUESTION_COUNT_MIN, Math.min(QUESTION_COUNT_MAX, c + delta)),
    );
  }

  async function submit() {
    setStatus("creating");
    setError(null);
    try {
      const result = await createGame(
        {
          ...gameOptions,
          categories,
          questionCount,
          answerMode,
          difficulty,
        },
        { plays: hostPlays, name: hostName },
      );
      saveSetup({ ...gameOptions, categories, questionCount, answerMode, difficulty, hostPlays, hostName });
      saveHostCredential({
        gameId: result.gameId,
        code: result.code,
        token: result.hostToken,
        playerToken: result.hostPlayerToken,
        username: result.username,
      });
      router.push(`/host?code=${result.code}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong");
      setStatus("error");
    }
  }

  // U8: creation no longer generates, so this is a brief round trip rather than
  // the long "AI is writing your game" wait. That wait now lives in the lobby,
  // where the host triggers it after reviewing player category suggestions.
  if (status === "creating") {
    return (
      <main aria-busy="true">
        <h1>Creating your room…</h1>
        <p>Almost there.</p>
      </main>
    );
  }

  if (status === "error") {
    return (
      <main>
        <h1>Couldn’t create the room</h1>
        <p role="alert">{error}</p>
        <button type="button" onClick={submit}>
          Retry
        </button>
        <button type="button" onClick={() => setStatus("editing")}>
          Back to edit
        </button>
      </main>
    );
  }

  const canSubmit =
    !restoringSettings && categories.length > 0 && (!hostPlays || hostName.trim().length > 0);
  const customSelected = categories.filter(
    (c) => !(CATEGORIES as readonly string[]).includes(c),
  );

  return (
    <main>
      <h1>Host a game</h1>
      <p className="tagline" aria-live="polite">
        {TAGLINES[taglineIdx]}
      </p>
      <SavedSetupControls onRestore={restoreSettings} onBusy={setRestoringSettings} />
      <form inert={restoringSettings}
        onSubmit={(e) => {
          e.preventDefault();
          if (canSubmit) void submit();
        }}
      >
        <label>
          <input
            type="checkbox"
            checked={hostPlays}
            onChange={(e) => setHostPlays(e.target.checked)}
          />
          I&rsquo;ll play too
        </label>

        {hostPlays && (
          <label>
            Your name
            <input
              value={hostName}
              onChange={(e) => setHostName(e.target.value)}
              maxLength={20}
              autoComplete="off"
              required
            />
          </label>
        )}

        <fieldset>
          <legend>Categories (pick up to {CATEGORIES_MAX})</legend>
          <p className="field__hint">
            {categories.length}/{CATEGORIES_MAX} selected — you can mix built-ins and custom.
          </p>
          {CATEGORIES.map((cat) => {
            const checked = categories.includes(cat);
            const atMax = !checked && categories.length >= CATEGORIES_MAX;
            return (
              <label key={cat} className={atMax ? "is-disabled" : undefined}>
                <input
                  type="checkbox"
                  checked={checked}
                  disabled={atMax}
                  onChange={() => toggleCategory(cat)}
                />
                <span aria-hidden="true">{CATEGORY_ICONS[cat] ?? "❓"}</span>
                {cat}
              </label>
            );
          })}
        </fieldset>

        <div className="field">
          <span className="field__label" id="custom-cat-label">
            Custom category
          </span>
          <span className="stepper">
            <input
              type="text"
              aria-labelledby="custom-cat-label"
              value={customCategory}
              maxLength={CUSTOM_CATEGORY_MAX_LEN}
              placeholder="e.g. 90s cartoons"
              autoComplete="off"
              disabled={customChecking}
              onChange={(e) => {
                setCustomCategory(e.target.value);
                setCustomError(null);
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  if (!customChecking) void addCustomCategory();
                }
              }}
            />
            <button
              type="button"
              disabled={
                customChecking ||
                !customCategory.trim() ||
                categories.length >= CATEGORIES_MAX
              }
              onClick={() => void addCustomCategory()}
            >
              {customChecking ? "Checking…" : "Add"}
            </button>
          </span>
          {customChecking && (
            <p className="field__hint" aria-live="polite">
              Asking AI if this topic has enough questions…
            </p>
          )}
          {customError && (
            <p role="alert" className="field__hint">
              {customError}
            </p>
          )}
          {customSelected.length > 0 && (
            <ul className="chip-list" aria-label="Custom categories">
              {customSelected.map((c) => (
                <li key={c}>
                  <button
                    type="button"
                    className="ghost"
                    onClick={() => removeCategory(c)}
                    aria-label={`Remove category ${c}`}
                  >
                    {c} ×
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="field">
          <span className="field__label" id="qcount-label">
            Number of questions
          </span>
          <span className="stepper">
            <button
              type="button"
              aria-label="Fewer questions"
              disabled={questionCount <= QUESTION_COUNT_MIN}
              onClick={() => adjustCount(-1)}
            >
              −
            </button>
            {/* Keeps a real, labeled number input (typing + e2e .fill) flanked by
                the +/- steppers. aria-label associates the accessible name with
                the input, not the sibling buttons in this wrapper. */}
            <input
              type="number"
              className="stepper__input"
              aria-label="Number of questions"
              min={QUESTION_COUNT_MIN}
              max={QUESTION_COUNT_MAX}
              value={questionCount}
              onChange={(e) =>
                setQuestionCount(
                  Math.max(
                    QUESTION_COUNT_MIN,
                    Math.min(
                      QUESTION_COUNT_MAX,
                      Number(e.target.value) || QUESTION_COUNT_MIN,
                    ),
                  ),
                )
              }
            />
            <button
              type="button"
              aria-label="More questions"
              disabled={questionCount >= QUESTION_COUNT_MAX}
              onClick={() => adjustCount(1)}
            >
              +
            </button>
          </span>
          <p className="field__hint">
            1–{formatNumber(QUESTION_COUNT_MAX)} questions
          </p>
        </div>

        <fieldset>
          <legend>Answer mode</legend>
          {ANSWER_MODES.map((mode) => (
            <label key={mode}>
              <input
                type="radio"
                name="answerMode"
                checked={answerMode === mode}
                onChange={() => setAnswerMode(mode)}
              />
              {MODE_LABELS[mode]}
            </label>
          ))}
        </fieldset>

        <div className="field" role="group" aria-label="Difficulty">
          <span className="field__label">Difficulty</span>
          <span className="segmented">
            {DIFFICULTIES.map((d) => (
              <button
                key={d}
                type="button"
                aria-pressed={difficulty === d}
                onClick={() => setDifficulty(d)}
              >
                {DIFFICULTY_LABELS[d]}
              </button>
            ))}
          </span>
        </div>

        {/* Basics stay in view; timing and extras fold away, with what's set
            shown on the summary so nothing changed is hidden. */}
        <details className="setup-more">
          <summary>More options <span className="setup-more__summary">· {optionsSummary(gameOptions)}</span></summary>
          <GameOptionsFields value={gameOptions} onChange={setGameOptions} answerMode={answerMode} />
        </details>

        <button type="submit" disabled={!canSubmit}>
          Create game
        </button>
      </form>
    </main>
  );
}

/** One line naming the non-default game options, for the folded summary. */
function optionsSummary(o: GameOptionsInput): string {
  const parts: string[] = [];
  if (o.familyFriendly) parts.push("family-friendly");
  if (o.answerTimerMs) parts.push(`${o.answerTimerMs / 1000}s timer`);
  if (o.autoAdvanceMs) parts.push(`auto-advance ${o.autoAdvanceMs / 1000}s`);
  if (o.doublePointsFinale) parts.push("double-points finale");
  return parts.length ? parts.join(", ") : "timer, auto-advance, family-friendly, double points";
}
