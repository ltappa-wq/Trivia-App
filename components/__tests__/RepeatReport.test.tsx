// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
const report = vi.hoisted(() => vi.fn());
vi.mock("@/app/actions/reportRepeat", () => ({ reportRepeat: report }));
import { RepeatReport } from "../RepeatReport";
afterEach(() => { cleanup(); vi.clearAllMocks(); });

it("reports the question with the player's own token and thanks them", async () => {
  report.mockResolvedValue({ reported: true, count: 3 });
  render(<RepeatReport token="player-token" />);
  fireEvent.click(screen.getByRole("button", { name: "Seen this question before?" }));
  expect(await screen.findByText(/3 players have seen this one/)).toBeTruthy();
  expect(report).toHaveBeenCalledWith("player-token");
});
it("shows the server's refusal and keeps the button", async () => {
  report.mockRejectedValue(new Error("You can report a repeat on the review screen"));
  render(<RepeatReport token="t" />);
  fireEvent.click(screen.getByRole("button", { name: "Seen this question before?" }));
  expect(await screen.findByRole("alert")).toBeTruthy();
  expect(screen.getByRole("button", { name: "Seen this question before?" })).toBeTruthy();
});
