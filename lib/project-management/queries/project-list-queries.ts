import type { Prisma, ProjectStatus } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { projectReadableWhere, taskReadableWhere } from "@/lib/project-management/authorization";
import { resolveCurrentNodeDeadline } from "@/lib/project-management/current-node-deadline";
import { summarizeProjectTaskCounts, type ProjectTaskSummaryItem } from "@/lib/project-management/project-task-summary";
import type { ProjectManagementActor } from "@/lib/project-management/identity";
import {
  decodeTimestampCursor,
  encodeTimestampCursor,
} from "@/lib/project-management/queries/project-query-support";
import { rankFuzzyMatches } from "@/lib/search/fuzzy-score";
import {
  normalizeSearchText,
  searchTerms,
} from "@/lib/search/normalize-search-text";

const projectCardInclude = {
  members: {
    where: { removedAt: null, role: "OWNER" },
    include: { person: { select: { displayName: true, avatar: true, status: true } } },
    orderBy: [{ role: "asc" as const }, { createdAt: "asc" as const }],
  },
  _count: { select: { members: { where: { removedAt: null, role: "PARTICIPANT" } } } },
} satisfies Prisma.ProjectInclude;

const currentDeadlineSelect = {
  status: true,
  activeMilestoneNodeId: true,
  currentPlanVersion: {
    select: {
      nodes: {
        where: { node: { deletedAt: null, status: "ACTIVE", type: { in: ["MILESTONE", "TERMINATION"] } } },
        select: {
          node: {
            select: {
              id: true, type: true, status: true,
              milestone: { select: { expectedCompletedAt: true } },
              termination: { select: { plannedAt: true } },
            },
          },
        },
      },
    },
  },
} satisfies Prisma.TaskSelect;

function currentDeadline(task: Prisma.TaskGetPayload<{ select: typeof currentDeadlineSelect }>) {
  return resolveCurrentNodeDeadline({
    taskStatus: task.status,
    activeMilestoneNodeId: task.activeMilestoneNodeId,
    nodes: task.currentPlanVersion.nodes.map((entry) => entry.node),
  });
}

export type ProjectListItem = {
  id: string;
  name: string;
  description: string;
  avatarPath: string | null;
  status: ProjectStatus;
  owners: Array<{ personId: string; displayName: string; avatar: string | null; status: "ACTIVE" | "INACTIVE" }>;
  participantCount: number;
  taskCount: number;
  completedTaskCount: number;
  completionTaskTotalCount: number;
  taskStatusCounts: ReturnType<typeof summarizeProjectTaskCounts>["taskStatusCounts"];
  tasks: ProjectTaskSummaryItem[];
  updatedAt: string;
};

export async function listProjects({
  actor,
  input,
}: {
  actor: ProjectManagementActor;
  input?: { status?: ProjectStatus; mine?: boolean; query?: string; limit?: number; cursor?: string };
}) {
  const limit = Math.min(Math.max(input?.limit ?? 50, 1), 100);
  const query = normalizeSearchText(input?.query ?? "");
  const where: Prisma.ProjectWhereInput = {
    AND: [
      projectReadableWhere(actor),
      input?.status ? { status: input.status } : {},
      input?.mine
        ? {
            OR: [
              { requesterAccountId: actor.accountId },
              { members: { some: { personId: actor.personId, removedAt: null } } },
            ],
          }
        : {},
    ],
  };
  let hasMoreByQuery = false;
  let hasMoreUnfiltered = false;
  let sortAfterEnrichment = false;
  const cursor = decodeTimestampCursor(input?.cursor);
  let ids: string[];
  if (query) {
    const direct = await prisma.project.findMany({
      where: {
        AND: [
          where,
          ...searchTerms(query).map((term) => ({
            OR: [
              { name: { contains: term, mode: "insensitive" as const } },
              { description: { contains: term, mode: "insensitive" as const } },
            ],
          })),
        ],
      },
      select: { id: true, name: true, description: true, status: true },
      take: 501,
      orderBy: [{ name: "asc" }, { id: "asc" }],
    });
    const fallback = direct.length < 50
      ? await prisma.project.findMany({ where, select: { id: true, name: true, description: true, status: true }, take: 501, orderBy: [{ name: "asc" }, { id: "asc" }] })
      : [];
    const candidates = [...new Map([...direct, ...fallback].map((item) => [item.id, item])).values()];
    const ranked = rankFuzzyMatches(candidates, query, (item) => [{ text: item.name, weight: 2, pinyin: true }, { text: item.description, weight: 1 }], (left, right) => Number(right.status === "ACTIVE") - Number(left.status === "ACTIVE") || left.name.localeCompare(right.name, "zh-CN") || left.id.localeCompare(right.id));
    ids = ranked.slice(0, Math.min(limit, 50)).map(({ item }) => item.id);
    hasMoreByQuery = ranked.length > ids.length || direct.length === 501 || fallback.length === 501;
  } else {
    const pageRows = await prisma.project.findMany({
      where,
      select: { id: true, updatedAt: true },
      orderBy: [{ updatedAt: "desc" }, { id: "asc" }],
      take: 501,
    });
    // 一页能装下时直接复用展示所需的任务期限，避免为小数据重复查关系。
    sortAfterEnrichment = pageRows.length <= limit;
    if (sortAfterEnrichment) {
      ids = pageRows.map((row) => row.id);
    } else {
      // 多页候选只取排序所需的当前期限；所有者、统计和任务展示只装配最终页。
      const overdueTasks = await prisma.task.findMany({
        where: { AND: [taskReadableWhere(actor), {
          projectId: { in: pageRows.map((row) => row.id) },
          deletedAt: null,
          status: "ACTIVE",
        }] },
        select: { projectId: true, ...currentDeadlineSelect },
      });
      const nowMs = Date.now();
      const overdueByProject = new Map<string, number>();
      for (const task of overdueTasks) {
        const deadline = currentDeadline(task);
        if (!task.projectId || !deadline) continue;
        const overdueMs = nowMs - Date.parse(deadline.dueAt);
        if (overdueMs > 0) {
          overdueByProject.set(task.projectId, (overdueByProject.get(task.projectId) ?? 0) + overdueMs);
        }
      }
      pageRows.sort((left, right) =>
        (overdueByProject.get(right.id) ?? 0) - (overdueByProject.get(left.id) ?? 0) ||
        right.updatedAt.getTime() - left.updatedAt.getTime() ||
        left.id.localeCompare(right.id),
      );
      const cursorIndex = cursor ? pageRows.findIndex((row) => row.id === cursor.id) : -1;
      const start = cursorIndex >= 0 ? cursorIndex + 1 : 0;
      hasMoreUnfiltered = pageRows.length > start + limit;
      ids = pageRows.slice(start, start + limit).map((row) => row.id);
    }
  }
  const unordered = ids.length ? await prisma.project.findMany({
    where: { AND: [where, { id: { in: ids } }] },
    include: projectCardInclude,
  }) : [];
  const byId = new Map(unordered.map((row) => [row.id, row]));
  let rows = ids.flatMap((id) => byId.get(id) ?? []);
  const taskWhere: Prisma.TaskWhereInput = { AND: [taskReadableWhere(actor), { projectId: { in: rows.map((row) => row.id) }, deletedAt: null }] };
  const [counts, tasks] = rows.length ? await Promise.all([
    prisma.task.groupBy({ by: ["projectId", "status"], where: taskWhere, _count: { _all: true } }),
    prisma.task.findMany({
      where: { AND: [taskWhere, { status: { in: ["DRAFT", "ACTIVE"] } }] },
      select: {
        id: true, projectId: true, title: true, ...currentDeadlineSelect,
      },
    }),
  ]) : [[], []];
  const countsByProject = new Map<string, Array<{ status: (typeof counts)[number]["status"]; count: number }>>();
  for (const entry of counts) {
    if (!entry.projectId) continue;
    const projectCounts = countsByProject.get(entry.projectId) ?? [];
    projectCounts.push({ status: entry.status, count: entry._count._all });
    countsByProject.set(entry.projectId, projectCounts);
  }
  const tasksByProject = new Map<string, ProjectTaskSummaryItem[]>();
  for (const task of tasks) {
    if (!task.projectId || (task.status !== "DRAFT" && task.status !== "ACTIVE")) continue;
    const projectTasks = tasksByProject.get(task.projectId) ?? [];
    projectTasks.push({
      id: task.id, title: task.title, status: task.status,
      currentNodeDeadline: currentDeadline(task),
    });
    tasksByProject.set(task.projectId, projectTasks);
  }
  if (sortAfterEnrichment) {
    const nowMs = Date.now();
    const overdueByProject = new Map(rows.map((row) => [row.id,
      (tasksByProject.get(row.id) ?? []).reduce((total, task) => {
        const dueAt = task.currentNodeDeadline?.dueAt;
        return dueAt && task.status === "ACTIVE"
          ? total + Math.max(0, nowMs - Date.parse(dueAt))
          : total;
      }, 0),
    ]));
    rows.sort((left, right) =>
      (overdueByProject.get(right.id) ?? 0) - (overdueByProject.get(left.id) ?? 0) ||
      right.updatedAt.getTime() - left.updatedAt.getTime() ||
      left.id.localeCompare(right.id),
    );
    const cursorIndex = cursor ? rows.findIndex((row) => row.id === cursor.id) : -1;
    const start = cursorIndex >= 0 ? cursorIndex + 1 : 0;
    hasMoreUnfiltered = rows.length > start + limit;
    rows = rows.slice(start, start + limit);
  }
  const lastProject = rows.at(-1);
  return {
    items: rows.map((project) => projectListItem(project, summarizeProjectTaskCounts(countsByProject.get(project.id) ?? []), tasksByProject.get(project.id) ?? [])),
    hasMoreByQuery,
    nextCursor:
      !query && hasMoreUnfiltered && lastProject
        ? encodeTimestampCursor(lastProject.updatedAt, lastProject.id)
        : null,
  };
}

function projectListItem(project: Prisma.ProjectGetPayload<{ include: typeof projectCardInclude }>, counts: ReturnType<typeof summarizeProjectTaskCounts>, tasks: ProjectTaskSummaryItem[]): ProjectListItem {
  return { id: project.id, name: project.name, description: project.description, avatarPath: project.avatarPath, status: project.status, owners: project.members.map((member) => ({ personId: member.personId, displayName: member.person.displayName, avatar: member.person.avatar, status: member.person.status })), participantCount: project._count.members, ...counts, tasks, updatedAt: project.updatedAt.toISOString() };
}
