// @vitest-environment jsdom
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { Podium } from "../Podium";
afterEach(() => { cleanup(); vi.useRealTimers(); });
it("preserves reveals for identical hydration and restarts for rescored standings", () => {
  vi.useFakeTimers();
  const standings = [{ id: "a", username: "Ada", score: 100 }];
  const { container, rerender } = render(<Podium standings={standings} />);
  act(() => vi.advanceTimersByTime(900));
  expect(container.querySelectorAll(".is-revealed")).toHaveLength(1);
  rerender(<Podium standings={standings.map(p => ({ ...p }))} />);
  expect(container.querySelectorAll(".is-revealed")).toHaveLength(1);
  rerender(<Podium standings={[{ ...standings[0]!, score: 200 }]} />);
  expect(container.querySelectorAll(".is-revealed")).toHaveLength(0);
  act(() => vi.advanceTimersByTime(900));
  expect(container.querySelectorAll(".is-revealed")).toHaveLength(1);
});

it("gives each place its medal above the names, 1st in the middle column", () => {
  const { container, getByRole } = render(<Podium standings={[
    { id: "c", username: "Cy", score: 100 },
    { id: "a", username: "Ada", score: 300 },
    { id: "b", username: "Bo", score: 200 },
  ]} />);
  const steps = [...container.querySelectorAll(".podium-step")];
  // Reading order is 1st, 2nd, 3rd; CSS places 2nd left, 1st centre, 3rd right.
  expect(steps.map((s) => s.className.match(/podium-step--(\d)/)?.[1])).toEqual(["1", "2", "3"]);
  expect(steps.map((s) => s.querySelector(".podium-medal")?.className)).toEqual([
    "podium-medal podium-medal--gold",
    "podium-medal podium-medal--silver",
    "podium-medal podium-medal--bronze",
  ]);
  for (const step of steps) {
    const kids = [...step.children].map((el) => el.className);
    expect(kids.indexOf("podium-step__names")).toBeGreaterThan(kids.findIndex((c) => c.startsWith("podium-medal")));
  }
  expect(getByRole("list", { name: "Top finishers" })).toBeTruthy();
  expect(steps[0]!.querySelector(".sr-only")?.textContent).toBe("1st place, gold medal: ");
});

it("puts tied players on one step with one medal", () => {
  const { container } = render(<Podium standings={[
    { id: "a", username: "Ada", score: 300 },
    { id: "b", username: "Bo", score: 300 },
    { id: "c", username: "Cy", score: 100 },
  ]} />);
  const gold = container.querySelector(".podium-step--1")!;
  expect(gold.querySelectorAll(".podium-step__name")).toHaveLength(2);
  expect(gold.querySelectorAll(".podium-medal")).toHaveLength(1);
  expect(container.querySelector(".podium-step--2 .podium-medal--silver")?.closest("li")?.textContent).toContain("Cy");
  expect(container.querySelector(".podium-step--3")).toBeNull();
});
