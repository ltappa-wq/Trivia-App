// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { QuestionResults } from "../QuestionResults";
import type { QuestionResults as Data } from "@/lib/db/types";

afterEach(cleanup);

const base: Data = {
  index: 2, voided: false, player_count: 4, correct_count: 2, wrong_count: 1,
  unanswered_count: 1, correct_players: ["Ada", "Grace"],
};

describe("QuestionResults", () => {
  it("names who got it right and counts right, wrong and unanswered", () => {
    render(<QuestionResults results={base} />);
    const group = screen.getByRole("group", { name: "Question results" });
    expect(group.textContent).toContain("2 right");
    expect(group.textContent).toContain("1 wrong");
    expect(group.textContent).toContain("1 no answer");
    expect(group.textContent).toContain("Got it right: Ada, Grace");
  });

  it("never names wrong answerers and hides the no-answer pill at zero", () => {
    render(<QuestionResults results={{ ...base, unanswered_count: 0 }} />);
    expect(screen.queryByText(/no answer/)).toBeNull();
  });

  it("says when nobody got it", () => {
    render(<QuestionResults results={{ ...base, correct_count: 0, correct_players: [] }} />);
    expect(screen.getByText("Nobody got this one.")).toBeTruthy();
  });

  it("collapses a long list of names", () => {
    const names = Array.from({ length: 15 }, (_, i) => `P${i + 1}`);
    render(<QuestionResults results={{ ...base, correct_count: 15, correct_players: names }} />);
    expect(screen.getByText(/P12 \+3 more/)).toBeTruthy();
  });

  it("renders nothing before results load or for a voided question", () => {
    const { container } = render(<QuestionResults results={null} />);
    expect(container.innerHTML).toBe("");
    render(<QuestionResults results={{ ...base, voided: true }} />);
    expect(screen.queryByRole("group")).toBeNull();
  });
});
