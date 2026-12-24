// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { QuestionHelp, type QuestionHelpProps } from "../QuestionHelp";

vi.mock("@/app/actions/reportRepeat", () => ({ reportRepeat: vi.fn() }));
afterEach(cleanup);

const question = { phase: "question" as const, voided: false };
const review = { phase: "review" as const, voided: false };
function props(over: Partial<QuestionHelpProps> = {}): QuestionHelpProps {
  return { phase: review, currentIndex: 2, playerToken: "player-token", spectating: false,
    challenging: false, challengeError: null, showAnswerDispute: false, onChallenge: vi.fn(), ...over };
}

describe("challenge and seen-before at the bottom of the screen", () => {
  it("offers both on review to anyone with a seat, including a host who plays", () => {
    render(<QuestionHelp {...props()} />);
    expect(screen.getByRole("button", { name: "Challenge this question" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Seen this question before?" })).toBeTruthy();
  });

  it("offers nothing to a host-only gamemaster, who holds no player token", () => {
    for (const phase of [question, review]) {
      const { container } = render(<QuestionHelp {...props({ phase, playerToken: null })} />);
      expect(container.innerHTML).toBe("");
      cleanup();
    }
  });

  it("lets a spectator report a repeat on review but not challenge", () => {
    render(<QuestionHelp {...props({ spectating: true })} />);
    expect(screen.queryByRole("button", { name: /challenge/i })).toBeNull();
    expect(screen.getByRole("button", { name: "Seen this question before?" })).toBeTruthy();
  });

  it("drops seen-before on a voided question", () => {
    render(<QuestionHelp {...props({ phase: { phase: "review", voided: true } })} />);
    expect(screen.queryByRole("button", { name: "Seen this question before?" })).toBeNull();
    expect(screen.getByRole("button", { name: "Challenge this question" })).toBeTruthy();
  });

  it("tucks the live-question challenge behind its disclosure, and hides it for spectators and voided questions", () => {
    const { container } = render(<QuestionHelp {...props({ phase: question })} />);
    expect(container.querySelector("details.challenge-disclosure")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Seen this question before?" })).toBeNull();
    cleanup();
    for (const over of [{ spectating: true }, { phase: { phase: "question" as const, voided: true } }]) {
      const again = render(<QuestionHelp {...props({ phase: question, ...over })} />);
      expect(again.container.innerHTML).toBe("");
      cleanup();
    }
  });

  it("shows nothing in other phases", () => {
    for (const phase of [{ phase: "paused" as const }, { phase: "get_ready" as const }, { phase: "lobby" as const }, { phase: "ended" as const }]) {
      const { container } = render(<QuestionHelp {...props({ phase })} />);
      expect(container.innerHTML).toBe("");
      cleanup();
    }
  });
});
