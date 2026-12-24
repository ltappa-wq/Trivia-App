import { beforeEach, expect, it, vi } from "vitest";
const m = vi.hoisted(() => ({ rpc: vi.fn(), single: vi.fn(), eq: vi.fn(), select: vi.fn(), from: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ getServiceClient: () => ({ rpc: m.rpc, from: m.from }) }));
import { reportRepeat } from "../reportRepeat";
beforeEach(() => {
  vi.clearAllMocks();
  m.from.mockReturnValue({ select: m.select });
  m.select.mockReturnValue({ eq: m.eq });
  m.eq.mockReturnValue({ single: m.single });
});

it("records the report with only the caller's token, then marks the bank by normalized prompt", async () => {
  m.rpc.mockImplementation(async (name: string) => name === "report_question_repeat"
    ? { data: { reported: true, count: 2, question_id: "q1" }, error: null }
    : { data: 3, error: null });
  m.single.mockResolvedValue({ data: { prompt: "What is the capital of Australia?", mode: "multiple_choice",
    options: ["Sydney", "Canberra, ACT"], correct_option: 1, accepted_variants: null }, error: null });
  await expect(reportRepeat("tok")).resolves.toEqual({ reported: true, count: 2 });
  expect(m.rpc).toHaveBeenNthCalledWith(1, "report_question_repeat", { p_token: "tok" });
  expect(m.eq).toHaveBeenCalledWith("id", "q1");
  expect(m.rpc).toHaveBeenNthCalledWith(2, "mark_bank_repeat", {
    p_question_id: "q1", p_prompt_norm: "what is the capital of australia", p_answer_norm: "canberra act" });
});

it("marks nothing a second time when the person already reported it", async () => {
  m.rpc.mockResolvedValue({ data: { reported: false, count: 1, question_id: "q1" }, error: null });
  await expect(reportRepeat("tok")).resolves.toEqual({ reported: false, count: 1 });
  expect(m.rpc).toHaveBeenCalledTimes(1);
  expect(m.from).not.toHaveBeenCalled();
});

it("falls back to the older RPC before migration 0029", async () => {
  m.rpc.mockImplementation(async (name: string) => name === "report_question_repeat"
    ? { data: null, error: { message: "Could not find the function public.report_question_repeat(p_token) in the schema cache" } }
    : { data: { reported: true, count: 1 }, error: null });
  await expect(reportRepeat("tok")).resolves.toEqual({ reported: true, count: 1 });
  expect(m.rpc).toHaveBeenLastCalledWith("report_repeat", { p_token: "tok" });
  expect(m.from).not.toHaveBeenCalled();
});

it("keeps the saved report when the bank mark fails", async () => {
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  m.rpc.mockImplementation(async (name: string) => name === "report_question_repeat"
    ? { data: { reported: true, count: 1, question_id: "q1" }, error: null }
    : { data: null, error: { message: "boom" } });
  m.single.mockResolvedValue({ data: { prompt: "P?", mode: "type_answer", options: null, correct_option: null, accepted_variants: ["Canberra"] }, error: null });
  await expect(reportRepeat("tok")).resolves.toEqual({ reported: true, count: 1 });
  expect(log).toHaveBeenCalledWith(expect.stringContaining("boom"));
  log.mockRestore();
});

it("surfaces a refusal", async () => {
  m.rpc.mockResolvedValue({ data: null, error: { message: "Not authorized" } });
  await expect(reportRepeat("bad")).rejects.toThrow("Not authorized");
});
