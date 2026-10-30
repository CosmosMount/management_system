type Instant = Date | string;

/** Completion changes the execution timeline, never the saved plan baseline. */
export function completedTimelineAt<T extends Instant>(
  plannedAt: T,
  completedAt: T | null | undefined,
  completed: boolean,
): T {
  return completed && completedAt != null &&
    new Date(completedAt).getTime() < new Date(plannedAt).getTime()
    ? completedAt
    : plannedAt;
}

export function nodeTimelineAt<T extends Instant>(node: {
  status: string;
  milestone?: { expectedCompletedAt: T; completedAt?: T | null } | null;
  termination?: { plannedAt: T; confirmedAt?: T | null; outcome?: string | null } | null;
  revision?: { revisionAt: T } | null;
}): T | null {
  if (node.milestone) {
    return completedTimelineAt(
      node.milestone.expectedCompletedAt,
      node.milestone.completedAt,
      node.status === "COMPLETED",
    );
  }
  if (node.termination) {
    return completedTimelineAt(
      node.termination.plannedAt,
      node.termination.confirmedAt,
      node.status === "COMPLETED" && node.termination.outcome === "SUCCESS",
    );
  }
  return node.revision?.revisionAt ?? null;
}
