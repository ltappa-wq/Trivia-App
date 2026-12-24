// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import PlayPage from "../page";
import type { HydratedState } from "@/lib/db/types";

const mocks = vi.hoisted(() => ({ state: null as HydratedState | null, challenge: vi.fn(async () => {}),
  progress: vi.fn(async () => ({ data: { answered_count: 1, active_count: 2, answered_player_ids: [] }, error: null })) }));
vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams("code=ABC123") }));
vi.mock("@/lib/clientSession", () => ({ loadPlayerCredential: () => ({ token: "player", username: "Ada" }) }));
vi.mock("@/lib/realtime/hooks", () => ({
  useRoomState: () => ({ state: mocks.state, loading: false, offset: 0 }),
  useQuestionCountdown: () => 5000, useIsGetReady: () => false,
}));
vi.mock("@/lib/realtime/channel", () => ({ revealAnswer: vi.fn(async () => null), questionResults: vi.fn(async () => null) }));
vi.mock("@/lib/supabase/browser", () => ({ getBrowserClient: () => ({ rpc: mocks.progress }) }));
vi.mock("@/app/actions/challenge", () => ({ challenge: mocks.challenge }));
vi.mock("@/app/actions/submitAnswer", () => ({ submitAnswer: vi.fn() }));
vi.mock("@/components/Fireworks", () => ({ Fireworks: () => null }));
afterEach(() => { cleanup(); vi.clearAllMocks(); });

function state(): HydratedState {
  return {
    role: "player", player: { id: "p", username: "Ada", score: 0 }, leaderboard: [],
    game: { id: "g", code: "ABC123", status: "active", answer_mode: "multiple_choice",
      difficulty: "medium", question_count: 5, current_index: 0,
      reveal_at: new Date(Date.now() - 5000).toISOString(), paused: false, reviewing: false },
    current_question: { index: 0, prompt: "Capital?", options: ["Paris", "Rome"], mode: "multiple_choice", voided: false },
    my_answer: { raw_answer: "1", is_correct: false, points: 0, streak: 0 },
  };
}

describe("reload dispute", () => {
  it("restores the wrongly-marked dispute alongside live progress and submits with the player token", async () => {
    mocks.state = state();
    render(<PlayPage />);
    fireEvent.click(await screen.findByRole("button", { name: "My answer was wrongly marked" }));
    expect(mocks.challenge).toHaveBeenCalledWith("player", "answer");
    expect(screen.getByText(/Answer locked in/)).toBeTruthy();
    expect(await screen.findByText("1 of 2 answered")).toBeTruthy();
    expect(mocks.progress).toHaveBeenCalledWith("answer_progress", { p_token: "player" });
  });
  it("does not offer an answer dispute for correct answers or unanswered questions", async () => {
    mocks.state = state();
    mocks.state.my_answer = { raw_answer: "0", is_correct: true, points: 900, streak: 2 };
    const { rerender } = render(<PlayPage />);
    expect(screen.queryByText("My answer was wrongly marked")).toBeNull();
    mocks.state = { ...mocks.state, my_answer: null };
    rerender(<PlayPage />);
    await screen.findByText("1 of 2 answered");
    expect(screen.queryByText("My answer was wrongly marked")).toBeNull();
  });
});

describe("question first on a phone", () => {
  it("puts the question above answer progress, with a compact header and the question counter", async () => {
    mocks.state = state();
    mocks.state.my_answer = null;
    const { container } = render(<PlayPage />);
    const prompt = await screen.findByRole("heading", { name: "Capital?" });
    const progress = await screen.findByText("1 of 2 answered");
    // The prompt comes before answer progress in document order.
    expect(prompt.compareDocumentPosition(progress) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(container.querySelector("header.play-header--compact")).toBeTruthy();
    expect(screen.getByText("Question 1 of 5")).toBeTruthy();
  });
});

describe("lobby roster", () => {
  it("shows a waiting player who else has joined", async () => {
    mocks.state = state();
    mocks.state.game = { ...mocks.state.game, status: "lobby", current_index: -1 };
    mocks.state.leaderboard = [{ id: "p", username: "Ada", score: 0 }, { id: "q", username: "Bo", score: 0 }];
    render(<PlayPage />);
    const roster = await screen.findByRole("list", { name: "Players in the room" });
    expect(roster.textContent).toContain("Ada (you)");
    expect(roster.textContent).toContain("Bo");
    expect(screen.getByText("2 players in the room")).toBeTruthy();
  });
});

describe("removed seat", () => {
  it("explains that the player is no longer in the game", async () => {
    mocks.state = null;
    render(<PlayPage />);
    expect(await screen.findByRole("heading", { name: "You’re no longer in this game" })).toBeTruthy();
  });
});

describe("game screen layout", () => {
  it("shows the room and question count in the header with a settings gear, and no sound button outside it", async () => {
    mocks.state = state();
    mocks.state.my_answer = null;
    const { container } = render(<PlayPage />);
    await screen.findByRole("heading", { name: "Capital?" });
    const header = container.querySelector("header")!;
    expect(header.textContent).toContain("Room ABC123");
    expect(header.textContent).toContain("Question 1 of 5");
    expect(screen.getByRole("button", { name: "Settings" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Sounds & Haptics/ })).toBeNull();
  });

  it("puts the answers in a colored quadrant right under the question", async () => {
    mocks.state = state();
    mocks.state.my_answer = null;
    const { container } = render(<PlayPage />);
    await screen.findByRole("heading", { name: "Capital?" });
    const quad = container.querySelector(".stage--question > ul.answer-quad");
    expect(quad?.querySelectorAll("li button")).toHaveLength(2);
  });

  it("puts challenge and seen-before at the very bottom of the answer screen", async () => {
    mocks.state = state();
    mocks.state.game = { ...mocks.state.game, reviewing: true };
    mocks.state.leaderboard = [{ id: "p", username: "Ada", score: 0 }];
    render(<PlayPage />);
    const seen = await screen.findByRole("button", { name: "Seen this question before?" });
    const challenge = screen.getByRole("button", { name: "Challenge this question" });
    const board = screen.getByRole("heading", { name: "Leaderboard" });
    expect(board.compareDocumentPosition(challenge) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(challenge.compareDocumentPosition(seen) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
});
