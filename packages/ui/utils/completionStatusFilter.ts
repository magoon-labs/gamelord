/** Completion status values for games in the library. */
export type CompletionStatus = "not_started" | "in_progress" | "completed" | "abandoned";

/** Select value meaning "don't filter by completion status". */
export const ALL_COMPLETION_STATUSES = "all";

/** Ordered completion status options for UI selectors and menus. */
export const COMPLETION_STATUS_OPTIONS: ReadonlyArray<{
  label: string;
  value: CompletionStatus;
}> = [
  { value: "not_started", label: "Not Started" },
  { value: "in_progress", label: "In Progress" },
  { value: "completed", label: "Completed" },
  { value: "abandoned", label: "Abandoned" },
];

const STATUS_LABELS: Record<CompletionStatus, string> = {
  not_started: "Not Started",
  in_progress: "In Progress",
  completed: "Completed",
  abandoned: "Abandoned",
};

/** Human-readable label for a completion status. Untagged games default to `"Not Started"`. */
export function getCompletionStatusLabel(status?: CompletionStatus): string {
  return status ? STATUS_LABELS[status] : STATUS_LABELS.not_started;
}

/**
 * Narrows `games` to the selected completion status. `ALL_COMPLETION_STATUSES`
 * returns `games` unchanged, and `"not_started"` includes untagged games.
 */
export function filterByCompletionStatus<T extends { completionStatus?: CompletionStatus }>(
  games: Array<T>,
  selectedStatus: string,
): Array<T> {
  if (selectedStatus === ALL_COMPLETION_STATUSES) {
    return games;
  }
  if (selectedStatus === "not_started") {
    return games.filter(
      (game) => game.completionStatus === undefined || game.completionStatus === "not_started",
    );
  }
  return games.filter((game) => game.completionStatus === selectedStatus);
}
