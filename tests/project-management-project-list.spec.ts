// @playwright-project node-db
import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import { prisma } from "../lib/prisma";
import { listProjects } from "../lib/project-management/queries/project-list-queries";
import { actor, createAccountPerson } from "./helpers/project-management-canvas-security-fixtures";
import { createProjectListFixture } from "./helpers/project-list-fixtures";
import { ensureFallbackAdminFixture } from "./helpers/functional-fixtures";
import { createDeadlineTask } from "./helpers/current-node-deadline-fixtures";

test.beforeAll(async () => { await ensureFallbackAdminFixture(); });

test("项目列表只传草稿和进行中摘要，整体进度排除取消与软删除任务", async () => {
  const fixture = await createProjectListFixture();
  const result = await listProjects({ actor: actor(fixture.owner), input: { mine: true, query: fixture.prefix } });
  const project = result.items.find((entry) => entry.id === fixture.project.id);
  expect(project).toMatchObject({
    taskCount: 14, completionTaskTotalCount: 13, completedTaskCount: 1,
    taskStatusCounts: { ACTIVE: 8, DRAFT: 1, COMPLETED: 1, FAILED: 1, TIMEOUT: 1, ARCHIVED: 1 },
    updatedAt: fixture.project.updatedAt.toISOString(),
  });
  expect(project?.tasks).toHaveLength(9);
  expect(project?.owners.map((owner) => owner.personId).sort()).toEqual([fixture.owner.person.id, fixture.secondOwner.person.id].sort());
  expect(project?.tasks.find((task) => task.id === fixture.overdue.taskId)).toEqual({
    id: fixture.overdue.taskId, title: fixture.overdue.title, status: "ACTIVE",
    currentNodeDeadline: { nodeId: fixture.overdue.milestoneNodeId, nodeType: "MILESTONE", dueAt: fixture.overdue.dueAt.toISOString() },
  });
  expect(project?.tasks.find((task) => task.id === fixture.missing.taskId)?.currentNodeDeadline).toBeNull();
  expect(project?.tasks.find((task) => task.id === fixture.draftId)?.currentNodeDeadline).toBeNull();
  for (const task of [...fixture.hiddenTasks, fixture.deleted]) expect(project?.tasks.some((entry) => entry.id === task.taskId)).toBe(false);
  expect(project?.tasks.every((task) => Object.keys(task).sort().join() === "currentNodeDeadline,id,status,title")).toBe(true);
  const outsider = await createAccountPerson(`列表范围 ${randomUUID()}`);
  expect((await listProjects({ actor: actor(outsider), input: { mine: true, query: fixture.prefix } })).items).toEqual([]);
  expect((await listProjects({ actor: actor(outsider), input: { mine: false, query: fixture.prefix } })).items.map((entry) => entry.id)).toContain(fixture.project.id);
  expect((await listProjects({ actor: actor(fixture.owner), input: { status: "COMPLETED", query: fixture.prefix } })).items).toEqual([]);
  await prisma.project.update({ where: { id: fixture.project.id }, data: { deletedAt: new Date() } });
  expect((await listProjects({ actor: actor(fixture.owner), input: { query: fixture.prefix } })).items).toEqual([]);
});

test("项目列表保持更新时间游标分页，空项目安全返回零进度", async () => {
  const owner = await createAccountPerson(`列表分页 ${randomUUID()}`);
  const nowMs = Date.now();
  const ids = [];
  for (let index = 0; index < 3; index += 1) {
    const project = await prisma.project.create({ data: { name: `分页项目 ${index}`, description: "", status: "ACTIVE", requesterAccountId: owner.account.id, updatedAt: new Date(nowMs - index * 60_000) } });
    ids.push(project.id);
  }
  const first = await listProjects({ actor: actor(owner), input: { mine: true, limit: 2 } });
  expect(first.items.map((project) => project.id)).toEqual(ids.slice(0, 2));
  expect(first.nextCursor).not.toBeNull();
  const second = await listProjects({ actor: actor(owner), input: { mine: true, limit: 2, cursor: first.nextCursor! } });
  expect(second.items.map((project) => project.id)).toEqual(ids.slice(2));
  expect(second.nextCursor).toBeNull();
  expect(second.items[0]).toMatchObject({ taskCount: 0, completedTaskCount: 0, completionTaskTotalCount: 0, tasks: [] });
});

test("项目分页先按全部候选的有效逾期总时长排序，跨页不遗漏并保持任务摘要", async () => {
  const owner = await createAccountPerson(`项目风险分页 ${randomUUID()}`);
  const nowMs = Date.now();
  const dayMs = 86_400_000;
  const projects: Array<{ id: string }> = [];
  for (let index = 0; index < 4; index += 1) {
    projects.push(await prisma.project.create({ data: {
      name: `风险分页 ${index}`, description: "", status: "ACTIVE",
      requesterAccountId: owner.account.id,
      updatedAt: new Date(nowMs - index * 60_000),
      members: { create: { personId: owner.person.id, role: "OWNER", createdByAccountId: owner.account.id } },
    } }));
  }
  // 最旧项目的 3 天逾期排第一，随后是两个各 1 天逾期之和，再按更新时间。
  await createDeadlineTask(owner, { projectId: projects[3]!.id, dueAt: new Date(nowMs - 3 * dayMs) });
  const secondTasks = await Promise.all([1, 2].map((index) =>
    createDeadlineTask(owner, { projectId: projects[2]!.id, dueAt: new Date(nowMs - dayMs), title: `次页任务 ${index}` }),
  ));
  const draft = await createDeadlineTask(owner, { projectId: projects[0]!.id, dueAt: new Date(nowMs - 100 * dayMs) });
  await prisma.task.update({ where: { id: draft.taskId }, data: { status: "DRAFT" } });
  const deleted = await createDeadlineTask(owner, { projectId: projects[1]!.id, dueAt: new Date(nowMs - 100 * dayMs) });
  await prisma.task.update({ where: { id: deleted.taskId }, data: { deletedAt: new Date() } });

  const first = await listProjects({ actor: actor(owner), input: { mine: true, limit: 1 } });
  expect(first.items.map((project) => project.id)).toEqual([projects[3]!.id]);
  expect(first.items[0]!.owners[0]!.personId).toBe(owner.person.id);
  const second = await listProjects({ actor: actor(owner), input: { mine: true, limit: 1, cursor: first.nextCursor! } });
  expect(second.items.map((project) => project.id)).toEqual([projects[2]!.id]);
  expect(second.items[0]!.tasks.map((task) => task.id).sort()).toEqual(secondTasks.map((task) => task.taskId).sort());
  const rest = await listProjects({ actor: actor(owner), input: { mine: true, limit: 2, cursor: second.nextCursor! } });
  expect(rest.items.map((project) => project.id)).toEqual([projects[0]!.id, projects[1]!.id]);
  expect(rest.items[0]!.tasks[0]).toMatchObject({ id: draft.taskId, status: "DRAFT", currentNodeDeadline: null });
  expect(rest.items[1]!.tasks).toEqual([]);
  expect(rest.nextCursor).toBeNull();
  expect((await listProjects({ actor: actor(owner), input: { mine: true, limit: 1, cursor: "invalid" } })).items[0]!.id).toBe(projects[3]!.id);
});
