import assert from "node:assert/strict";
import test from "node:test";
import { nodeTimelineAt } from "../lib/project-management/domain/node-timeline-time";
import { inspectPlanChronology } from "../lib/project-management/domain/plan-chronology";
import { normalizeComposerSeed, reconcileComposerPlanState, renderAtMs, applyComposerBatchMove } from "../components/project-management/task-composer-plan-state";
import { validateComposer } from "../components/project-management/task-composer-validation";
import { sanitizeRecoveredComposerState } from "../components/project-management/task-composer-local-draft";
import type { TaskComposerSeed } from "../lib/project-management/composer-contract";

test("execution timelines move only completed early milestones and successful terminals", () => {
  const plannedAt = "2026-10-20T09:00:00.000Z";
  const early = "2026-10-15T09:00:00.123Z";
  const late = "2026-10-25T09:00:00.000Z";
  for (const completedAt of [early, plannedAt, late, null, "invalid"]) {
    const milestone = { expectedCompletedAt: plannedAt, completedAt };
    assert.equal(nodeTimelineAt({ status: "COMPLETED", milestone }), completedAt === early ? early : plannedAt);
    assert.equal(nodeTimelineAt({ status: "ACTIVE", milestone }), plannedAt);
  }
  for (const outcome of ["SUCCESS", "FAILED", "CANCELLED", "TIMEOUT", null]) {
    assert.equal(nodeTimelineAt({ status: "COMPLETED", termination: { plannedAt, confirmedAt: early, outcome } }), outcome === "SUCCESS" ? early : plannedAt);
  }
  assert.equal(nodeTimelineAt({ status: "COMPLETED", revision: { revisionAt: plannedAt } }), plannedAt);
});

test("a revised suffix follows actual early completion while planned baselines remain intact", () => {
  const nodes = [
    { sequence: 1, type: "MILESTONE" as const, status: "COMPLETED", expectedCompletedAt: "2026-10-20T09:00Z", completedAt: "2026-10-15T09:00:00.123Z", isCarryForward: true },
    { sequence: 2, type: "MILESTONE" as const, status: "COMPLETED", expectedCompletedAt: "2026-10-22T09:00Z", completedAt: "2026-10-15T09:00:00.123Z", isCarryForward: true },
    { sequence: 3, type: "MILESTONE" as const, status: "PENDING", expectedCompletedAt: "2026-10-16T09:00Z" },
    { sequence: 4, type: "TERMINATION" as const, plannedAt: "2026-10-17T09:00Z" },
  ];
  const plan = { plannedStartAt: "2026-10-10T09:00Z", nodes };
  const original = structuredClone(plan);
  assert.deepEqual(inspectPlanChronology(plan), []);
  assert.deepEqual(plan, original);
  for (const at of ["2026-10-15T09:00:00.122Z", "2026-10-15T09:00:00.123Z"]) {
    assert.ok(inspectPlanChronology({ ...plan, nodes: nodes.map((node) => node.sequence === 3 ? { ...node, expectedCompletedAt: at } : node) }).length);
  }
  assert.ok(inspectPlanChronology({ ...plan, nodes: nodes.map((node) => ({ ...node, status: "PENDING", completedAt: null })) }).length);
});

test("Revision composer keeps precise completed instants through validation, movement and draft recovery", () => {
  const raw: TaskComposerSeed = {
    draftId: "draft", title: "提前完成", description: "", team: "英雄", techGroup: "电控", priority: "MEDIUM",
    relatedTaskId: null, members: [], plannedStartAt: "2026-10-10T09:00", selectedEntityId: "revision",
    milestones: ["A", "B", "C"].map((id, index) => ({
      id, goal: id, completionCriteria: "完成", reviewRequirements: "验收", businessDescription: "",
      expectedCompletedAt: index === 2 ? "2026-10-16T09:00" : `2026-10-${20 + index}T09:00`,
    })),
    termination: { id: "terminal", name: "Terminal", plannedAt: "2026-10-18T09:00", plannedOutcomeCriteria: "完成", businessDescription: "" },
    revision: {
      markerId: "revision", reason: "提前计划", description: "说明", revisionAt: "2026-10-15T09:00",
      revisionAtInstant: "2026-10-15T01:00:00.124Z", reviewRound: 1, lockedMilestoneIds: ["A", "B"], carriedAnchors: [],
      lockedMilestoneTimes: Object.fromEntries(["A", "B"].map((id) => [id, { timelineAt: "2026-10-15T01:00:00.123Z", completedAt: "2026-10-15T01:00:00.123Z" }])),
    },
  };
  const state = normalizeComposerSeed(raw);
  assert.deepEqual(validateComposer(state), []);
  assert.equal(renderAtMs(state, "B"), Date.parse("2026-10-15T01:00:00.123Z"));
  assert.equal(renderAtMs(state, "revision"), Date.parse("2026-10-15T01:00:00.124Z"));
  const recovered = structuredClone(state);
  recovered.revision!.lockedMilestoneTimes!.B!.timelineAt = "2099-01-01T00:00:00Z";
  recovered.milestones[1]!.expectedCompletedAt = "2099-01-01T09:00";
  const restored = sanitizeRecoveredComposerState({ recovered, authoritative: state, mode: { kind: "CREATE_REVISION", taskId: "task", basePlanVersionId: "plan", baseVersionNo: 1, baseTaskLockVersion: 1 }, canManageMembers: false });
  assert.equal(renderAtMs(restored, "B"), renderAtMs(state, "B"));
  assert.equal(restored.milestones[1]!.expectedCompletedAt, "2026-10-21T09:00");
  const invalidInput = reconcileComposerPlanState({
    ...state,
    milestones: state.milestones.map((milestone) => milestone.id === "C"
      ? { ...milestone, expectedCompletedAt: "2026-10-14T09:00" }
      : milestone),
  });
  assert.equal(renderAtMs(invalidInput, "C"), renderAtMs(state, "C"), "invalid input must retain the last legal timeline position");
  assert.ok(validateComposer(invalidInput).some((issue) => issue.key === "expected-C"));
  const result = applyComposerBatchMove(state, { mode: "SELECTED", selectedEntityIds: ["C"], direction: "EARLIER", days: 1 });
  assert.equal(result.ok, false, "moving C before the precise completed boundary must fail");
});
