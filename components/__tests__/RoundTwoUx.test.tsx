// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { AnswerBreakdown } from "../AnswerBreakdown";
import { PlayerLeaderboard } from "../PlayerLeaderboard";
import { ChallengeActions } from "../ChallengeActions";
import { Countdown } from "../Countdown";
import type { LeaderboardEntry, RevealedAnswer } from "@/lib/db/types";

afterEach(cleanup);

const REVEAL: RevealedAnswer = {
  index: 0, mode: "multiple_choice", options: ["Paris", "Rome", "Nice"],
  correct_option: 0, accepted_variants: null, correction: null,
};

describe("AnswerBreakdown: your pick vs the correct answer", () => {
  it("marks the correct option and a wrong pick", () => {
    render(<AnswerBreakdown reveal={REVEAL} myAnswer={{ raw_answer: "1", is_correct: false, points: 0, streak: 0 }} />);
    const items = within(screen.getByRole("list", { name: "Answer options" })).getAllByRole("listitem");
    expect(items[0].textContent).toContain("✓ Correct");
    expect(items[1].textContent).toContain("Your pick");
    expect(items[1].className).toContain("is-pick--wrong");
  });
  it("marks a right pick on the correct option", () => {
    render(<AnswerBreakdown reveal={REVEAL} myAnswer={{ raw_answer: "0", is_correct: true, points: 900, streak: 1 }} />);
    const first = screen.getAllByRole("listitem")[0];
    expect(first.textContent).toContain("Your pick");
    expect(first.className).toContain("is-pick--right");
  });
  it("says so when the player didn't answer, and shows a typed answer for type-answer", () => {
    render(<AnswerBreakdown reveal={REVEAL} myAnswer={null} />);
    expect(screen.getByText("You didn’t answer this one.")).toBeTruthy();
    cleanup();
    render(<AnswerBreakdown reveal={{ ...REVEAL, mode: "type_answer", options: null, correct_option: null }}
      myAnswer={{ raw_answer: "zero", is_correct: true, points: 500, streak: 1 }} />);
    expect(screen.getByText("Your answer: zero")).toBeTruthy();
  });
  it("leaves the correct mark to the corrected answer after an upheld challenge", () => {
    render(<AnswerBreakdown reveal={{ ...REVEAL, correction: "Accepted: Rome" }} myAnswer={null} />);
    expect(screen.queryByText("✓ Correct")).toBeNull();
  });
});

const BOARD: LeaderboardEntry[] = Array.from({ length: 9 }, (_, i) => ({ id: `p${i}`, username: `P${i}`, score: 1000 - i * 100 }));

describe("PlayerLeaderboard: top five plus you", () => {
  it("shows the top five and pins you underneath, with a show-all toggle", () => {
    render(<PlayerLeaderboard standings={BOARD} myPlayerId="p7" />);
    expect(screen.getAllByRole("listitem")).toHaveLength(6);
    expect(within(screen.getByRole("list", { name: "Your position" })).getByText(/P7/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Show all 9 players" }));
    expect(screen.getAllByRole("listitem")).toHaveLength(9);
    expect(screen.queryByRole("list", { name: "Your position" })).toBeNull();
  });
  it("shows everyone, with no toggle, in a small room", () => {
    render(<PlayerLeaderboard standings={BOARD.slice(0, 4)} myPlayerId="p1" />);
    expect(screen.getAllByRole("listitem")).toHaveLength(4);
    expect(screen.queryByRole("button")).toBeNull();
  });
});

describe("ChallengeActions collapsed during a live question", () => {
  it("sits behind a 'Problem with this question?' disclosure that opens on an error", () => {
    const { container } = render(<ChallengeActions collapsed challenging={false} challengeError={null} showAnswerDispute={false} onChallenge={vi.fn()} />);
    const details = container.querySelector("details.challenge-disclosure")!;
    expect(details.querySelector("summary")!.textContent).toBe("Problem with this question?");
    expect(details.hasAttribute("open")).toBe(false);
    cleanup();
    const again = render(<ChallengeActions collapsed challenging={false} challengeError="Too late" showAnswerDispute={false} onChallenge={vi.fn()} />);
    expect(again.container.querySelector("details")!.hasAttribute("open")).toBe(true);
  });
});

describe("Countdown", () => {
  it("is one timer with a ring and a slim bar", () => {
    const { container } = render(<Countdown remaining={2500} total={10000} />);
    expect(screen.getAllByRole("timer")).toHaveLength(1);
    expect(screen.getByRole("timer").getAttribute("aria-label")).toBe("3 seconds remaining");
    expect(container.querySelector(".countdown-ring__face")!.textContent).toBe("3s");
    expect(container.querySelector(".countdown-bar__label")!.textContent).toBe("3s");
    expect(screen.getByRole("timer").className).toContain("is-urgent");
  });
});
