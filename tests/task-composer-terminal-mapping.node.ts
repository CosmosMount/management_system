import assert from "node:assert/strict";
import test from "node:test";
import {
  parseLocalDraft,
} from "../components/project-management/task-composer-local-draft";
import {
  isTerminalMilestone,
  milestonePayload,
  normalizeComposerSeed,
  sortMilestones,
  terminationPayload,
} from "../components/project-management/task-composer-plan-state";
import { validateComposer } from "../components/project-management/task-composer-validation";
import {
  isoToShanghaiDateTimeLocal,
  shanghaiDateTimeLocalToIso,
} from "../lib/project-management/date-time";
import {
  DAY_MS,
  SHANGHAI_OFFSET_MS,
  snapTime,
} from "../lib/project-management/time-canvas/time-math";
import type { TaskComposerSeed } from "../lib/project-management/composer-contract";

test("Composer payload maps the sorted final Milestone to the unchanged termination shape", () => {
  const state = normalizeComposerSeed(composerSeed());
  const sorted = sortMilestones(state.milestones);
  assert.deepEqual(milestonePayload(sorted.slice(0, -1)), [
    {
      goal: "阶段一",
      completionCriteria: "阶段一完成",
      expectedCompletedAt: "2026-09-02T01:00:00.000Z",
      reviewRequirements: "验收阶段一",
      businessDescription: "阶段一说明",
    },
  ]);
  assert.deepEqual(terminationPayload(sorted.at(-1)!), {
    name: "交付完成",
    plannedAt: "2026-09-05T01:00:00.000Z",
    plannedOutcomeCriteria: "交付物完成",
    businessDescription: "终点说明",
  });
});

test("The sorted final Milestone changes naturally when the tail is deleted or added", () => {
  const state = normalizeComposerSeed(composerSeed());
  assert.equal(isTerminalMilestone(state, "terminal-1"), true);
  const withoutTail = normalizeComposerSeed({
    ...state,
    milestones: state.milestones.filter((milestone) => milestone.id !== "terminal-1"),
  });
  assert.equal(isTerminalMilestone(withoutTail, "milestone-1"), true);
  const withNewTail = normalizeComposerSeed({
    ...withoutTail,
    milestones: [
      ...withoutTail.milestones,
      {
        ...withoutTail.milestones[0]!,
        id: "milestone-3",
        goal: "追加终点",
        expectedCompletedAt: "2026-09-06T09:00",
      },
    ],
  });
  assert.equal(isTerminalMilestone(withNewTail, "milestone-3"), true);
  assert.equal(isTerminalMilestone(withNewTail, "milestone-1"), false);
  assert.equal(
    isTerminalMilestone(
      { ...withNewTail, milestones: [...withNewTail.milestones].reverse() },
      "milestone-3",
    ),
    true,
  );
});

test("Composer validation requires at least one Milestone", () => {
  const state = normalizeComposerSeed({ ...composerSeed(), milestones: [] });
  assert.deepEqual(validateComposer(state).filter((issue) => issue.key === "milestones"), [
    { key: "milestones", message: "计划至少需要 1 个 Milestone。" },
  ]);
});

test("Revision validation keeps the final Milestone after the Revision time", () => {
  const state = normalizeComposerSeed({
    ...composerSeed(),
    revision: {
      markerId: "revision-1",
      reason: "调整终点",
      description: "终点时间必须晚于 Revision。",
      revisionAt: "2026-09-06T09:00",
      reviewRound: 1,
      lockedMilestoneIds: [],
      carriedAnchors: [],
    },
  });
  assert.deepEqual(
    validateComposer(state).filter((issue) => issue.key === "expected-terminal-1"),
    [{
      key: "expected-terminal-1",
      entityId: "terminal-1",
      message: "终点不能早于 Revision 发起时间，请调整终点时间。",
    }],
  );
});

test("Legacy local drafts merge termination into the final Milestone", () => {
  const draftId = "00000000-0000-4000-8000-000000000001";
  const parsed = parseLocalDraft(JSON.stringify({
    schemaVersion: 4,
    draftId,
    savedAt: "2026-09-01T00:00:00.000Z",
    inspectorDraft: null,
    inspectorDirty: false,
    task: {
      draftId,
      title: "旧草稿",
      description: "",
      team: "重装",
      techGroup: "机械",
      priority: "MEDIUM",
      relatedTaskId: null,
      projectId: null,
      members: [],
      plannedStartAt: "2026-09-01T09:00",
      milestones: [{
        id: "00000000-0000-4000-8000-000000000002",
        goal: "阶段一",
        completionCriteria: "完成",
        expectedCompletedAt: "2026-09-02T09:00",
        reviewRequirements: "验收",
        businessDescription: "",
      }],
      termination: {
        id: "00000000-0000-4000-8000-000000000003",
        name: "交付完成",
        plannedAt: "2026-09-05T09:00",
        plannedOutcomeCriteria: "交付物完成",
        businessDescription: "终点说明",
      },
      selectedEntityId: null,
    },
  }));
  assert.ok(parsed);
  assert.equal("termination" in parsed.task, false);
  assert.deepEqual(parsed.task.milestones.at(-1), {
    id: "00000000-0000-4000-8000-000000000003",
    goal: "交付完成",
    completionCriteria: "交付物完成",
    expectedCompletedAt: "2026-09-05T09:00",
    reviewRequirements: "",
    businessDescription: "终点说明",
  });
});

test("Plan anchor day snapping uses Shanghai midnight and creates 23:59", () => {
  const clickedAt = Date.parse("2026-09-10T02:30:00.000Z");
  const snappedDay = snapTime(clickedAt, DAY_MS);
  assert.equal(snappedDay, Date.parse("2026-09-10T00:00:00.000Z") - SHANGHAI_OFFSET_MS);
  assert.equal(
    isoToShanghaiDateTimeLocal(new Date(snappedDay + DAY_MS - 60_000)),
    "2026-09-10T23:59",
  );
});

test("Shanghai minute-rounded default planned start never exceeds now", () => {
  const now = new Date("2026-09-10T15:30:45.123Z");
  const plannedStartAt = isoToShanghaiDateTimeLocal(now);
  assert.ok(Date.parse(shanghaiDateTimeLocalToIso(plannedStartAt)) <= now.getTime());
});

function composerSeed(): TaskComposerSeed {
  return {
    draftId: "mapping-test",
    title: "映射测试",
    description: "",
    team: "重装",
    techGroup: "机械",
    priority: "MEDIUM",
    relatedTaskId: null,
    projectId: null,
    members: [],
    plannedStartAt: "2026-09-01T09:00",
    milestones: [
      {
        id: "milestone-1",
        goal: "阶段一",
        completionCriteria: "阶段一完成",
        expectedCompletedAt: "2026-09-02T09:00",
        reviewRequirements: "验收阶段一",
        businessDescription: "阶段一说明",
      },
      {
        id: "terminal-1",
        goal: "交付完成",
        completionCriteria: "交付物完成",
        expectedCompletedAt: "2026-09-05T09:00",
        reviewRequirements: "",
        businessDescription: "终点说明",
      },
    ],
    selectedEntityId: null,
  };
}
