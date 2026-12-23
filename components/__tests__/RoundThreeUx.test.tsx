// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { ConnectionNotice } from "../ConnectionNotice";
import { RoundRecap } from "../RoundRecap";
import { ManagePlayers } from "../ManagePlayers";
import { renderHook } from "@testing-library/react";
import { useWakeLock } from "@/lib/useWakeLock";
import type { HydratedState } from "@/lib/db/types";

const actions = vi.hoisted(() => ({ list: vi.fn(), remove: vi.fn() }));
vi.mock("@/app/actions/managePlayers", () => ({ reviewParticipation: actions.list, removePlayer: actions.remove }));

afterEach(() => { cleanup(); vi.useRealTimers(); vi.clearAllMocks(); });

describe("ConnectionNotice", () => {
  it("says Reconnecting after a short drop, then Back online", () => {
    vi.useFakeTimers();
    const { rerender } = render(<ConnectionNotice connected={true} />);
    expect(screen.getByRole("status").textContent).toBe("");
    rerender(<ConnectionNotice connected={false} />);
    act(() => { vi.advanceTimersByTime(500); });
    expect(screen.getByRole("status").textContent).toBe("");
    act(() => { vi.advanceTimersByTime(1500); });
    expect(screen.getByRole("status").textContent).toBe("Reconnecting…");
    rerender(<ConnectionNotice connected={true} />);
    act(() => { vi.advanceTimersByTime(10); });
    expect(screen.getByRole("status").textContent).toBe("Back online");
    act(() => { vi.advanceTimersByTime(3000); });
    expect(screen.getByRole("status").textContent).toBe("");
  });

  it("ignores a blip shorter than the delay", () => {
    vi.useFakeTimers();
    const { rerender } = render(<ConnectionNotice connected={true} />);
    rerender(<ConnectionNotice connected={false} />);
    act(() => { vi.advanceTimersByTime(800); });
    rerender(<ConnectionNotice connected={true} />);
    act(() => { vi.advanceTimersByTime(5000); });
    expect(screen.getByRole("status").textContent).toBe("");
  });
});

describe("useWakeLock", () => {
  it("holds a screen wake lock while active and releases it after", async () => {
    const release = vi.fn(async () => {});
    const request = vi.fn(async () => ({ release, released: false }));
    Object.defineProperty(navigator, "wakeLock", { configurable: true, value: { request } });
    const { rerender } = renderHook(({ on }) => useWakeLock(on), { initialProps: { on: true } });
    await waitFor(() => expect(request).toHaveBeenCalledWith("screen"));
    rerender({ on: false });
    await waitFor(() => expect(release).toHaveBeenCalled());
    Reflect.deleteProperty(navigator, "wakeLock");
  });
  it("does nothing where the browser has no wake lock", () => {
    expect(() => renderHook(() => useWakeLock(true))).not.toThrow();
  });
});

describe("RoundRecap score burst", () => {
  const state = {
    role: "player", player: { id: "p", username: "Ada", score: 900 },
    leaderboard: [{ id: "p", username: "Ada", score: 900 }, { id: "q", username: "Bo", score: 500 }],
    game: { id: "g", code: "1", status: "active", answer_mode: "multiple_choice", difficulty: "easy",
      question_count: 3, current_index: 1, reveal_at: null, paused: false, reviewing: true },
    current_question: { index: 1, prompt: "Q", mode: "multiple_choice", options: ["A"], voided: false },
    my_answer: { raw_answer: "0", is_correct: true, points: 900, streak: 1 },
  } as HydratedState;
  it("shows a visual points burst beside the unchanged status line", () => {
    const { container } = render(<RoundRecap state={state} baseline={[{ id: "q", username: "Bo", score: 500 }, { id: "p", username: "Ada", score: 0 }]} />);
    const burst = container.querySelector(".points-burst")!;
    expect(burst.getAttribute("aria-hidden")).toBe("true");
    expect(burst.textContent).toContain("+900");
    expect(burst.textContent).toContain("↑1");
    expect(screen.getByRole("status").textContent).toBe("+900 pts · now 1st (↑1)");
  });
  it("shows no burst for zero points", () => {
    const { container } = render(<RoundRecap state={{ ...state, my_answer: { ...state.my_answer!, points: 0, is_correct: false } }} baseline={null} />);
    expect(container.querySelector(".points-burst")).toBeNull();
  });
});

describe("ManagePlayers", () => {
  it("lists players least engaged first and removes one after a confirm", async () => {
    actions.list.mockResolvedValue([
      { id: "b", username: "Bo", answeredCurrent: false, missedInARow: 3, noAnswersYet: false },
      { id: "h", username: "Host", answeredCurrent: true, missedInARow: 0, noAnswersYet: false },
    ]);
    actions.remove.mockResolvedValue({ removed: true });
    render(<ManagePlayers code="12345" token="host" reviewKey="g:1" hostPlayerId="h" />);
    expect(await screen.findByText("Missed the last 3")).toBeTruthy();
    expect(screen.queryByText("Host")).toBeNull();
    expect(screen.getByText(/1 didn’t answer/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Remove Bo" }));
    expect(actions.remove).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Confirm remove Bo" }));
    await waitFor(() => expect(actions.remove).toHaveBeenCalledWith("12345", "host", "b"));
    expect(await screen.findByText("Removed Bo.")).toBeTruthy();
  });
  it("shows the server's refusal", async () => {
    actions.list.mockResolvedValue([{ id: "b", username: "Bo", answeredCurrent: false, missedInARow: 1, noAnswersYet: false }]);
    actions.remove.mockRejectedValue(new Error("Players can be removed only on the review screen"));
    render(<ManagePlayers code="12345" token="host" reviewKey="g:1" />);
    fireEvent.click(await screen.findByRole("button", { name: "Remove Bo" }));
    fireEvent.click(screen.getByRole("button", { name: "Confirm remove Bo" }));
    expect(await screen.findByText(/only on the review screen/)).toBeTruthy();
  });
});
