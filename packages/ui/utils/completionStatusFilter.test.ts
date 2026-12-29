import { describe, expect, it } from "vitest";
import {
  ALL_COMPLETION_STATUSES,
  filterByCompletionStatus,
  getCompletionStatusLabel,
  type CompletionStatus,
} from "./completionStatusFilter";

const games: Array<{ completionStatus?: CompletionStatus; id: string }> = [
  { id: "1" },
  { id: "2", completionStatus: "not_started" },
  { id: "3", completionStatus: "in_progress" },
  { id: "4", completionStatus: "completed" },
  { id: "5", completionStatus: "abandoned" },
];

describe("getCompletionStatusLabel", () => {
  it("returns human-readable labels and defaults untagged games to Not Started", () => {
    expect(getCompletionStatusLabel()).toBe("Not Started");
    expect(getCompletionStatusLabel("not_started")).toBe("Not Started");
    expect(getCompletionStatusLabel("in_progress")).toBe("In Progress");
    expect(getCompletionStatusLabel("completed")).toBe("Completed");
    expect(getCompletionStatusLabel("abandoned")).toBe("Abandoned");
  });
});

describe("filterByCompletionStatus", () => {
  it("returns every game for ALL_COMPLETION_STATUSES", () => {
    expect(filterByCompletionStatus(games, ALL_COMPLETION_STATUSES)).toBe(games);
  });

  it("includes untagged games when filtering by not_started", () => {
    expect(filterByCompletionStatus(games, "not_started").map((g) => g.id)).toEqual(["1", "2"]);
  });

  it("matches only games with the selected status", () => {
    expect(filterByCompletionStatus(games, "in_progress").map((g) => g.id)).toEqual(["3"]);
    expect(filterByCompletionStatus(games, "completed").map((g) => g.id)).toEqual(["4"]);
    expect(filterByCompletionStatus(games, "abandoned").map((g) => g.id)).toEqual(["5"]);
  });
});
