// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { submitFeedback } from "@/app/actions/submitFeedback";
import { GameOver } from "../GameOver";
import type { LeaderboardEntry } from "@/lib/db/types";

// U7 / R6 / AE5. The end screen is now reached the same way by both roles: each
// page renders it in place when the phase is `ended`. Previously only the host
// did that, and players depended on a client-side redirect to /results — the
// single point of failure this unit removes.

vi.mock("@/app/actions/submitFeedback", () => ({
  submitFeedback: vi.fn(async () => undefined),
}));

const tipConfig = vi.hoisted(() => ({ venmo: null as string | null, stripe: null as string | null }));
vi.mock("@/lib/tipJar", () => ({ tipJar: tipConfig }));

afterEach(() => {
  cleanup();
  tipConfig.venmo = null;
  tipConfig.stripe = null;
});

const STANDINGS: LeaderboardEntry[] = [
  { id: "p1", username: "Ada", score: 3000 },
  { id: "p2", username: "Grace", score: 2000 },
  { id: "p3", username: "Alan", score: 1000 },
];

/** The full standings list, scoped past the podium (which repeats the top names). */
function standingsList(container: HTMLElement): HTMLElement {
  const list = container.querySelector(".results-list");
  if (!list) throw new Error("standings list not rendered");
  return list as HTMLElement;
}

function standingsOrder(container: HTMLElement): string[] {
  return within(standingsList(container))
    .getAllByRole("listitem")
    .map((li) => li.textContent ?? "");
}

describe("GameOver — standings (U7, R6)", () => {
  it("renders the final standings", () => {
    const { container } = render(
      <GameOver standings={STANDINGS} myPlayerId="p2" roomCode="ABC123" />,
    );
    expect(screen.getByRole("heading", { name: /final results/i })).toBeTruthy();
    const list = standingsList(container);
    expect(within(list).getByText(/Ada/)).toBeTruthy();
    expect(within(list).getByText(/Grace/)).toBeTruthy();
    expect(within(list).getByText(/Alan/)).toBeTruthy();
  });

  it("shows the same standings order regardless of which role is viewing", () => {
    // AE5's parity half: one leaderboard payload, one ordering.
    const player = render(<GameOver standings={STANDINGS} myPlayerId="p2" roomCode="ABC123" />);
    const asPlayer = standingsOrder(player.container);
    cleanup();

    const host = render(<GameOver standings={STANDINGS} myPlayerId={null} roomCode="ABC123" />);
    const asHost = standingsOrder(host.container);

    // Same order; only the "(you)" marker differs, which is a viewer affordance.
    expect(asPlayer.map((t) => t.replace(" (you)", ""))).toEqual(asHost);
  });

  it("sorts by score rather than trusting the payload order", () => {
    const unsorted: LeaderboardEntry[] = [
      { id: "p3", username: "Alan", score: 1000 },
      { id: "p1", username: "Ada", score: 3000 },
      { id: "p2", username: "Grace", score: 2000 },
    ];
    const { container } = render(<GameOver standings={unsorted} myPlayerId="p1" />);
    const order = standingsOrder(container);
    expect(order[0]).toContain("Ada");
    expect(order[2]).toContain("Alan");
  });
});

describe("GameOver — layout", () => {
  it("leads with the podium, then one column of actions, and has no sound button", () => {
    const { container } = render(
      <GameOver standings={STANDINGS} myPlayerId="p2" roomCode="ABC123"
        playAgain={<section><button type="button">Play again (same players)</button></section>} />,
    );
    expect(screen.queryByRole("button", { name: /Sounds & Haptics/ })).toBeNull();
    const podium = screen.getByRole("list", { name: "Top finishers" });
    const actions = container.querySelector(".game-over__actions")!;
    // Podium comes before the actions, which come before the full standings.
    expect(podium.compareDocumentPosition(actions) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(actions.compareDocumentPosition(standingsList(container)) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    const labels = [...actions.querySelectorAll("button, a")].map((el) => el.textContent);
    expect(labels).toEqual(["Play again (same players)", "Share result", "Start a new game"]);
  });
});

describe("GameOver — personal placement (U7, R6)", () => {
  it("shows a placement card to a player who is in the standings", () => {
    render(<GameOver standings={STANDINGS} myPlayerId="p2" />);
    expect(screen.getByText(/You placed 2nd/i)).toBeTruthy();
  });

  it("congratulates the winner rather than reporting a placement", () => {
    render(<GameOver standings={STANDINGS} myPlayerId="p1" />);
    expect(screen.getByText(/You won/i)).toBeTruthy();
  });

  it("shows a spectator the standings and NO personal placement card", () => {
    // A spectator joined mid-game and is absent from the leaderboard.
    const { container } = render(<GameOver standings={STANDINGS} myPlayerId="spectator-id" />);
    expect(within(standingsList(container)).getByText(/Ada/)).toBeTruthy();
    expect(container.querySelector(".placement-card")).toBeNull();
  });

  it("shows a host-only gamemaster the standings and no placement card", () => {
    const { container } = render(<GameOver standings={STANDINGS} myPlayerId={null} />);
    expect(within(standingsList(container)).getByText(/Grace/)).toBeTruthy();
    expect(container.querySelector(".placement-card")).toBeNull();
  });
});

describe("GameOver — degenerate payloads (U7)", () => {
  it("reports no winner rather than rendering a broken podium when nobody scored", () => {
    render(<GameOver standings={[]} myPlayerId={null} />);
    expect(screen.getByText(/No winner/i)).toBeTruthy();
  });

  it("names joint winners on a tie", () => {
    const tied: LeaderboardEntry[] = [
      { id: "p1", username: "Ada", score: 2000 },
      { id: "p2", username: "Grace", score: 2000 },
    ];
    render(<GameOver standings={tied} myPlayerId="p1" />);
    expect(screen.getAllByText(/winner/i).length).toBeGreaterThan(1);
  });
});

describe("GameOver — optional tip jar", () => {
  it("renders no section when unconfigured or invalid", () => {
    render(<GameOver standings={STANDINGS} />);
    expect(screen.queryByRole("region", { name: "Tip jar" })).toBeNull();
    expect(screen.queryByText("Enjoyed the game?")).toBeNull();
  });

  it.each(["venmo", "stripe", "both"])("renders %s configuration directly after feedback", config => {
    if (config !== "stripe") tipConfig.venmo = "https://venmo.com/u/buzzr-demo";
    if (config !== "venmo") tipConfig.stripe = "https://buy.stripe.com/test_buzzr_demo_not_real";
    const { container } = render(<GameOver standings={STANDINGS} roomCode="PRIVATE" myPlayerId="p2" recapToken={null} />);
    const section = screen.getByRole("region", { name: "Tip jar" });
    expect(container.querySelector(".feedback-form")?.nextElementSibling).toBe(section);
    expect(within(section).getByRole("heading", { name: "Enjoyed the game?" })).toBeTruthy();
    const links = within(section).getAllByRole("link");
    expect(links).toHaveLength(config === "both" ? 2 : 1);
    for (const [destination, name] of [[tipConfig.venmo, "Tip with Venmo (opens Venmo)"], [tipConfig.stripe, "Tip with card (opens Stripe)"]]) {
      if (!destination) {
        expect(within(section).queryByRole("link", { name: name! })).toBeNull();
        continue;
      }
      const link = within(section).getByRole("link", { name: name! });
      expect(link.getAttribute("href")).toBe(destination);
      expect(link.getAttribute("target")).toBe("_blank");
      expect(link.getAttribute("rel")).toBe("noopener noreferrer");
    }
  });
});

describe("GameOver — feedback sender", () => {
  it("shows who the feedback is from and sends the submitter's own token", async () => {
    render(<GameOver recapToken="player-token" standings={STANDINGS} myPlayerId="p2" roomCode="ABC123" />);
    expect(screen.getByText(/Sending as/).textContent).toBe("Sending as Grace");
    fireEvent.change(screen.getByLabelText("Your feedback"), { target: { value: "Great game" } });
    fireEvent.click(screen.getByRole("button", { name: "Submit feedback" }));
    await waitFor(() => expect(submitFeedback).toHaveBeenCalledWith({
      message: "Great game", roomCode: "ABC123", token: "player-token",
    }));
  });

  it("shows no sender line for a host who did not play", () => {
    render(<GameOver recapToken="host-token" standings={STANDINGS} roomCode="ABC123" />);
    expect(screen.queryByText(/Sending as/)).toBeNull();
  });
});
