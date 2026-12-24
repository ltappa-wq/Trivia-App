import { describe, expect, it } from "vitest";
import { participationFrom, participationLabel } from "@/lib/participation";

const players = [{ id: "a", username: "Ada" }, { id: "b", username: "Bo" }, { id: "c", username: "Cy" }];
const questions = [0, 1, 2, 3].map((i) => ({ id: `q${i}`, index: i }));

describe("participationFrom", () => {
  it("counts missed questions since a player's last answer, least engaged first", () => {
    const rows = participationFrom(players, questions, [
      { question_id: "q0", player_id: "a" }, { question_id: "q3", player_id: "a" },
      { question_id: "q1", player_id: "b" },
    ], 3);
    expect(rows.map((r) => r.username)).toEqual(["Cy", "Bo", "Ada"]);
    const [cy, bo, ada] = rows;
    expect(cy).toMatchObject({ noAnswersYet: true, missedInARow: 0, answeredCurrent: false });
    expect(bo).toMatchObject({ noAnswersYet: false, missedInARow: 2, answeredCurrent: false });
    expect(ada).toMatchObject({ answeredCurrent: true, missedInARow: 0 });
    expect(participationLabel(cy)).toBe("No answers yet");
    expect(participationLabel(bo)).toBe("Missed the last 2");
    expect(participationLabel(ada)).toBe("Answered");
  });

  it("says a single miss plainly and ignores answers to other games' questions", () => {
    const rows = participationFrom([players[0]], questions, [
      { question_id: "q2", player_id: "a" }, { question_id: "other", player_id: "a" },
    ], 3);
    expect(participationLabel(rows[0])).toBe("Didn’t answer this one");
  });
});
