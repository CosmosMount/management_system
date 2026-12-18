// @playwright-project ui
import { expect, test, type Dialog, type Page } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { prisma } from "../lib/prisma";
import { activateTask, createTaskDraft } from "../lib/project-management/application/lifecycle-service";
import { isoToShanghaiDateTimeLocal, shanghaiDateTimeLocalToIso } from "../lib/project-management/date-time";
import { expectHealthyPage, loginAsTestUser } from "./helpers/functional-fixtures";
import { openTaskComposerDisclosure } from "./helpers/project-management-plan-mutation-fixtures";

import {
  actor,
  createAccountPerson,
  grantRole,
  milestoneInput,
  terminationInput,
} from "./helpers/project-management-ui-fixtures";

test.describe("project management UI project-management-ui-composer", () => {
  test("composer timeline follows project selection and protects unsaved navigation", async ({ context, page, baseURL }) => {
    const creator = await createAccountPerson(`时间线创建者 ${randomUUID()}`);
    const initialProject = await prisma.project.create({
      data: { name: `初始表头项目 ${randomUUID()}`, description: "", requesterAccountId: creator.account.id, status: "ACTIVE" },
    });
    await loginAsTestUser(context, baseURL, { openId: creator.openId, name: creator.person.displayName });
    await page.goto(`/progress/tasks/new?projectId=${initialProject.id}`);
    const header = page.getByTestId("time-canvas-row-header-task-composer-plan-row");
    await expect(header.getByRole("link", { name: initialProject.name, exact: true })).toHaveAttribute("href", `/progress/projects/${initialProject.id}`);
    await page.getByLabel("Task 名称").fill("尚未保存的表头任务");
    await expect(header).toContainText("尚未保存的表头任务");
    await expect(header.getByRole("link")).toHaveCount(1);
    const nextProject = await prisma.project.create({
      data: { name: `异步表头项目 ${randomUUID()}`, description: "", requesterAccountId: creator.account.id, status: "ACTIVE" },
    });
    const picker = page.getByRole("combobox", { name: "选择所属项目", exact: true });
    await picker.fill(nextProject.name);
    await page.getByRole("option", { name: new RegExp(nextProject.name) }).click();
    const projectLink = header.getByRole("link", { name: nextProject.name, exact: true });
    await expect(projectLink).toHaveAttribute("href", `/progress/projects/${nextProject.id}`);
    await projectLink.click();
    await expect(page.getByRole("dialog", { name: "离开 Task Composer？" })).toBeVisible();
    await page.getByRole("button", { name: "继续编辑", exact: true }).click();
    await expect(page.getByLabel("Task 名称")).toHaveValue("尚未保存的表头任务");
    await page.getByRole("button", { name: "清空选择所属项目", exact: true }).click();
    await expect(header.getByRole("link")).toHaveCount(0);
    await expect(header).not.toContainText("/");
    await expectHealthyPage(page);
  });

  test.beforeAll(async () => {
      const administrator = await createAccountPerson(
        `S5 UI Global Approval Administrator ${randomUUID()}`,
      );
      await grantRole(administrator.account.id, "PROJECT_ADMINISTRATOR");
    });

  test("datetime-local helpers preserve Shanghai business wall-clock", () => {
      expect(shanghaiDateTimeLocalToIso("2026-08-10T00:00")).toBe(
        "2026-08-09T16:00:00.000Z",
      );
      expect(shanghaiDateTimeLocalToIso("2026-08-10T00:00:30.123")).toBe(
        "2026-08-09T16:00:30.123Z",
      );
      expect(isoToShanghaiDateTimeLocal("2026-08-09T16:00:00.000Z")).toBe(
        "2026-08-10T00:00",
      );
    });

  test("Task Composer restores a scoped local draft and creates exactly one Task on the shared frontend", async ({
      context,
      page,
      baseURL,
    }, testInfo) => {
      test.setTimeout(90_000);
      const creator = await createAccountPerson(
        `S5 Composer Creator ${testInfo.project.name} ${randomUUID()}`,
      );
      const participant = await createAccountPerson(
        `S5 Composer Participant ${testInfo.project.name} ${randomUUID()}`,
      );
      await loginAsTestUser(context, baseURL, {
        openId: creator.openId,
        name: creator.person.displayName,
      });
      const title = `S5 Composer ${randomUUID()}`;

      await page.goto("/progress/tasks/new?start=2026-09-01");
      await expect(page).toHaveURL(/\/progress\/tasks\/new$/);
      await expect(page.getByRole("heading", { name: "新建 Task" })).toBeVisible();
      await expect(page.getByTestId("task-composer")).toBeVisible();
      const taskTitle = page.getByLabel("Task 名称");
      await expect(taskTitle).not.toHaveAttribute("aria-invalid", "true");
      await page.getByRole("button", { name: "创建 Task 草稿" }).click();
      await expect(taskTitle).toHaveAttribute("aria-invalid", "true");
      await expect(taskTitle).toBeFocused();
      await expect(page.getByRole("alert").filter({ hasText: "请输入任务名称" })).toBeVisible();
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1,
        ),
      ).toBe(true);
      await expect(page.getByRole("checkbox", { name: /允许自审/ })).toHaveCount(0);
      await taskTitle.fill(title);
      await expect(taskTitle).not.toHaveAttribute("aria-invalid", "true");
      await page
        .getByTestId("task-plan-node-navigator")
        .getByRole("button", { name: /开始节点/ })
        .click();
      await page.getByLabel("计划开始时间").fill("2026-09-01T09:00");
      await page
        .getByTestId("task-plan-node-navigator")
        .getByRole("button", { name: /临时 Milestone/ })
        .click();
      await page.getByLabel("预期完成时间").fill("2026-09-16T18:00");
      await expectLocalTaskDraft(page, { title });

      await page.reload();
      await expect(page.getByText(/检测到 .* 保存的未完成草稿/)).toBeVisible();
      await page.getByRole("button", { name: "恢复草稿" }).click();
      await expect(page.getByLabel("Task 名称")).toHaveValue(title);

      await expect(page.getByRole("button", {
        name: `移除 ${creator.person.displayName} 负责人`,
      })).toHaveCount(0);
      const participantPicker = page.getByLabel("搜索参与人员", { exact: true });
      await participantPicker.fill(participant.person.displayName);
      await expect(
        page.getByRole("option", { name: new RegExp(participant.person.displayName) }),
      ).toBeVisible();
      await page
        .getByRole("option", { name: new RegExp(participant.person.displayName) })
        .click();
      await expect(page.getByRole("button", {
        name: `移除 ${participant.person.displayName} 参与人员`,
      })).toBeEnabled();
      await expect
        .poll(() =>
          page.evaluate((personId) => {
            for (const key of Object.keys(window.localStorage)) {
              if (!key.startsWith("task-draft:")) continue;
              const raw = window.localStorage.getItem(key);
              if (!raw) continue;
              const envelope = JSON.parse(raw) as {
                task?: { members?: Array<{ personId?: string }> };
              };
              if (envelope.task?.members?.some((member) => member.personId === personId)) {
                return true;
              }
            }
            return false;
          }, participant.person.id),
        )
        .toBe(true);

      const originalViewport = page.viewportSize();
      if (!originalViewport) throw new Error("人员选择器回归缺少 viewport");
      await page.setViewportSize({ width: originalViewport.width, height: 529 });
      await participantPicker.scrollIntoViewIfNeeded();
      await participantPicker.click();
      const pickerPositioner = page.getByTestId("entity-picker-positioner");
      await expect(pickerPositioner).toHaveAttribute("data-side", /^(top|bottom)$/);
      await page.keyboard.press("Escape");
      await page.setViewportSize(originalViewport);

      await expect(page.getByTestId("task-composer-milestone-count")).toHaveText("1/200");
      await expect(page.getByTestId("task-plan-node-navigator").getByRole("button", { name: /开始节点/ })).toBeVisible();
      await expect(page.getByTestId("task-plan-node-navigator").getByRole("button", { name: /临时 Milestone.*终点/ })).toBeVisible();
      await expect(page.getByLabel("计划节点列表")).toHaveCount(0);
      await expect(page.getByRole("button", { name: /复制里程碑/ })).toHaveCount(0);
      await expect(page.getByRole("button", { name: /批量删除/ })).toHaveCount(0);
      await expect(page.getByRole("button", { name: "校验", exact: true })).toHaveCount(0);
      await expect(page.getByText("问题列表", { exact: true })).toHaveCount(0);
      await page.getByLabel("目标").fill("完成 S5 Composer 主流程");
      await page
        .getByLabel("完成条件")
        .fill("创建页、权限、幂等和数据库断言均通过");
      await page.getByLabel("预期完成时间").fill("2026-09-08T09:00");
      await expect(page.getByTestId("task-composer-milestone-count")).toHaveText("1/200");
      await expect(page.getByTestId("task-composer-temporary-count")).toHaveCount(0);
      const milestoneTime = page.getByLabel("预期完成时间");
      const originalMilestoneTime = await milestoneTime.inputValue();
      {
        await openTaskComposerDisclosure(page, "时间画布与批量调整（高级）");
        const milestoneAnchor = page
          .getByTestId("time-canvas-root")
          .getByRole("button", { name: /^计划节点 完成 S5 Composer 主流程/ });
        await milestoneAnchor.focus();
        await milestoneAnchor.press("ArrowRight");
        await expect.poll(() => milestoneTime.inputValue()).not.toBe(originalMilestoneTime);
        const movedMilestoneTime = await milestoneTime.inputValue();
        await page.getByRole("button", { name: "撤销" }).click();
        await expect(milestoneTime).toHaveValue(originalMilestoneTime);
        await page.getByRole("button", { name: "重做" }).click();
        await expect(milestoneTime).toHaveValue(movedMilestoneTime);
      }
      await milestoneTime.fill("");
      await expect(
        page
          .getByTestId("task-plan-node-navigator")
          .getByRole("button", { name: /完成 S5 Composer 主流程.*时间待修正/ }),
      ).toBeVisible();
      await milestoneTime.fill(originalMilestoneTime);

      const planNavigator = page.getByTestId("task-plan-node-navigator");
      await planNavigator.getByRole("button", { name: /开始节点/ }).click();
      await expect(page.getByTestId("task-composer-inspector")).toContainText("Start");
      await planNavigator.getByRole("button", { name: /完成 S5 Composer 主流程/ }).click();
      await expect(page.getByTestId("task-composer-inspector")).toContainText("终点");
      await milestoneTime.fill("2026-09-01T08:00");
      await page.getByRole("button", { name: "创建 Task 草稿" }).click();
      const startTime = page.getByLabel("计划开始时间");
      await expect(startTime).toHaveAttribute("aria-invalid", "true");
      await expect(startTime).toBeFocused();
      await expect(
        page
          .getByTestId("task-composer-inspector")
          .getByText("开始节点必须严格早于全部 Milestone。"),
      ).toBeVisible();
      await startTime.fill("2026-09-01T07:00");
      await expect(startTime).not.toHaveAttribute("aria-invalid", "true");

      await expectLocalTaskDraft(page, {
        minimumMilestoneCount: 1,
        title,
      });
      const extremeDraft = await page.evaluate(async () => {
        const key = Object.keys(window.localStorage).find((candidate) =>
          candidate.startsWith("task-draft:"),
        );
        if (!key) throw new Error("未找到 S5 本地草稿 key");
        const envelope = JSON.parse(window.localStorage.getItem(key) ?? "null") as {
          draftId: string;
          savedAt: string;
          task: {
            milestones: Array<Record<string, unknown>>;
            selectedEntityId: string | null;
          };
        };
        const first = envelope.task.milestones[0];
        if (!first) throw new Error("本地草稿缺少 Milestone");
        const escapedBoundaryText = "边界";
        const largeBoundaryText = "x".repeat(850);
        envelope.task.milestones = Array.from({ length: 200 }, (_, index) => ({
          ...first,
          id: `draft-node-${crypto.randomUUID()}`,
          goal: escapedBoundaryText,
          completionCriteria: largeBoundaryText,
          reviewRequirements: largeBoundaryText,
          businessDescription: largeBoundaryText,
          expectedCompletedAt: new Date(
            new Date("2026-09-02T09:00:00+08:00").getTime() + index * 30 * 60 * 1_000,
          ).toLocaleString("sv-SE", { timeZone: "Asia/Shanghai" }).replace(" ", "T").slice(0, 16),
        }));
        envelope.task.selectedEntityId = String(envelope.task.milestones.at(-1)?.id ?? "");
        envelope.savedAt = new Date().toISOString();
        const serialized = JSON.stringify(envelope);
        const database = await new Promise<IDBDatabase>((resolve, reject) => {
          const request = indexedDB.open("management-system-task-composer", 1);
          request.onupgradeneeded = () => {
            if (!request.result.objectStoreNames.contains("drafts")) {
              request.result.createObjectStore("drafts");
            }
          };
          request.onsuccess = () => resolve(request.result);
          request.onerror = () => reject(request.error);
        });
        await new Promise<void>((resolve, reject) => {
          const transaction = database.transaction("drafts", "readwrite");
          transaction.objectStore("drafts").put(serialized, key);
          transaction.oncomplete = () => resolve();
          transaction.onerror = () => reject(transaction.error);
          transaction.onabort = () => reject(transaction.error);
        });
        database.close();
        window.localStorage.setItem(key, JSON.stringify({
          schemaVersion: 4,
          storage: "INDEXED_DB",
          draftId: envelope.draftId,
          savedAt: envelope.savedAt,
          serializedChars: serialized.length,
        }));
        return { key, savedAt: envelope.savedAt, serializedChars: serialized.length };
      });
      await page.reload();
      await page.getByRole("button", { name: "恢复草稿" }).click();
      await expect(page.getByTestId("task-composer-milestone-count")).toHaveText("200/200");
      const extremeNavigator = page.getByTestId("task-plan-node-navigator");
      await expect
        .poll(() =>
          extremeNavigator.evaluate((element) => {
            const selected = element.querySelector<HTMLElement>("[data-node-selected='true']");
            if (!selected) return false;
            const containerRect = element.getBoundingClientRect();
            const selectedRect = selected.getBoundingClientRect();
            return (
              selectedRect.left >= containerRect.left - 1 &&
              selectedRect.right <= containerRect.right + 1 &&
              selectedRect.top >= containerRect.top - 1 &&
              selectedRect.bottom <= containerRect.bottom + 1
            );
          }),
          { timeout: 15_000 },
        )
        .toBe(true);
      const middleNode = extremeNavigator.getByRole("button").nth(100);
      await middleNode.click();
      await expect(middleNode).toHaveAttribute("aria-pressed", "true");
      await expect
        .poll(() =>
          extremeNavigator.evaluate((element) => {
            const selected = element.querySelector<HTMLElement>(
              "[data-node-selected='true']",
            );
            if (!selected) return Number.POSITIVE_INFINITY;
            const containerRect = element.getBoundingClientRect();
            const selectedRect = selected.getBoundingClientRect();
            const horizontal = window.matchMedia("(min-width: 640px)").matches;
            const containerCenter = horizontal
              ? containerRect.left + element.clientLeft + element.clientWidth / 2
              : containerRect.top + element.clientTop + element.clientHeight / 2;
            const selectedCenter = horizontal
              ? selectedRect.left + selectedRect.width / 2
              : selectedRect.top + selectedRect.height / 2;
            return Math.abs(containerCenter - selectedCenter);
          }),
          { timeout: 15_000 },
        )
        .toBeLessThanOrEqual(2);
      await expect
        .poll(() =>
          page.evaluate(async ({ key, previousSavedAt }) => {
            const pointer = JSON.parse(window.localStorage.getItem(key) ?? "null") as {
              storage?: string;
              savedAt?: string;
              serializedChars?: number;
            } | null;
            if (
              pointer?.storage !== "INDEXED_DB" ||
              pointer.savedAt === previousSavedAt ||
              typeof pointer.serializedChars !== "number"
            ) {
              return false;
            }
            const database = await new Promise<IDBDatabase>((resolve, reject) => {
              const request = indexedDB.open("management-system-task-composer", 1);
              request.onsuccess = () => resolve(request.result);
              request.onerror = () => reject(request.error);
            });
            const raw = await new Promise<unknown>((resolve, reject) => {
              const transaction = database.transaction("drafts", "readonly");
              const request = transaction.objectStore("drafts").get(key);
              request.onsuccess = () => resolve(request.result);
              request.onerror = () => reject(request.error);
            });
            database.close();
            return typeof raw === "string" && raw.length === pointer.serializedChars;
          }, {
            key: extremeDraft.key,
            previousSavedAt: extremeDraft.savedAt,
          }),
        )
        .toBe(true);
      await page.reload();
      await page.getByRole("button", { name: "恢复草稿" }).click();
      await expect(page.getByTestId("task-composer-milestone-count")).toHaveText("200/200");
      {
        const concurrentPage = await context.newPage();
        await concurrentPage.goto("/progress/tasks/new?start=2026-09-01");
        await expect(
          concurrentPage.getByText(/检测到 .* 保存的未完成草稿/),
        ).toBeVisible();
        await concurrentPage.getByRole("button", { name: "恢复草稿" }).click();
        await expect(
          concurrentPage.getByTestId("task-composer-milestone-count"),
        ).toHaveText("200/200");
        const concurrentDescriptionA = `多标签页极限草稿 A ${"A".repeat(137)}`;
        const concurrentDescriptionB = `多标签页极限草稿 B ${"B".repeat(733)}`;
        await openTaskComposerDisclosure(page, "补充说明与优先级");
        await page.getByLabel("描述").fill(concurrentDescriptionA);
        await openTaskComposerDisclosure(concurrentPage, "补充说明与优先级");
        await concurrentPage.getByLabel("描述").fill(concurrentDescriptionB);
        await Promise.all([
          page.getByRole("button", { name: "全部 Task", exact: true }).click(),
          concurrentPage.getByRole("button", { name: "全部 Task", exact: true }).click(),
        ]);
        const primaryLeaveDialog = page.getByRole("dialog", {
          name: "离开 Task Composer？",
        });
        const concurrentLeaveDialog = concurrentPage.getByRole("dialog", {
          name: "离开 Task Composer？",
        });
        await expect(primaryLeaveDialog).toBeVisible();
        await expect(concurrentLeaveDialog).toBeVisible();
        const lockPage = await context.newPage();
        await lockPage.goto("/progress/tasks");
        const heldDraftLock = lockPage.evaluate(async (lockName) => {
          const lockWindow = window as Window & {
            releaseDraftStorageLock?: () => void;
            draftStorageLockHeld?: boolean;
          };
          await navigator.locks.request(lockName, async () => {
            lockWindow.draftStorageLockHeld = true;
            await new Promise<void>((resolve) => {
              lockWindow.releaseDraftStorageLock = resolve;
            });
          });
        }, `management-system:task-composer-draft:${extremeDraft.key}`);
        await expect
          .poll(() =>
            lockPage.evaluate(
              () =>
                Boolean(
                  (window as Window & { draftStorageLockHeld?: boolean })
                    .draftStorageLockHeld,
                ),
            ),
          )
          .toBe(true);
        await Promise.all([
          primaryLeaveDialog
            .getByRole("button", { name: "保存本地草稿并离开" })
            .click(),
          concurrentLeaveDialog
            .getByRole("button", { name: "保存本地草稿并离开" })
            .click(),
        ]);
        await expect(
          primaryLeaveDialog.getByRole("button", { name: "继续编辑" }),
        ).toBeDisabled();
        await page.keyboard.press("Escape");
        await expect(primaryLeaveDialog).toBeVisible();
        await lockPage.evaluate(() => {
          (window as Window & { releaseDraftStorageLock?: () => void })
            .releaseDraftStorageLock?.();
        });
        await heldDraftLock;
        await expect(page.getByRole("heading", { name: "任务", exact: true })).toBeVisible();
        await expect(
          concurrentPage.getByRole("heading", { name: "任务", exact: true }),
        ).toBeVisible();
        await concurrentPage.close();
        await lockPage.close();
        await page.goto("/progress/tasks/new?start=2026-09-01");
        await expect(page.getByText(/检测到 .* 保存的未完成草稿/)).toBeVisible();
        await page.getByRole("button", { name: "恢复草稿" }).click();
        await expect(page.getByTestId("task-composer-milestone-count")).toHaveText(
          "200/200",
        );
        expect([concurrentDescriptionA, concurrentDescriptionB]).toContain(
          await page.getByLabel("描述").inputValue(),
        );
      }

      let aborted = false;
      const createTaskActionUrl = "**/progress/tasks/new*";
      await page.route(createTaskActionUrl, async (route) => {
        if (route.request().method() === "POST" && !aborted) {
          aborted = true;
          await route.fetch();
          await route.abort("failed");
          return;
        }
        await route.continue();
      });
      await page.getByRole("button", { name: "创建 Task 草稿" }).click();
      await expect(page.getByText(/网络或服务暂时不可用/)).toBeVisible();
      expect(await prisma.task.count({ where: { title } })).toBe(1);
      await page.unroute(createTaskActionUrl);
      await page.getByRole("button", { name: "创建 Task 草稿" }).click();
      await expect(
        page
          .getByTestId("project-management-command-bar")
          .getByRole("heading", { name: title, exact: true }),
      ).toBeVisible();
      await expectHealthyPage(page);
      const task = await prisma.task.findFirstOrThrow({
        where: { title },
        include: {
          members: { where: { removedAt: null } },
          currentPlanVersion: { include: { nodes: true } },
          workSegments: { where: { deletedAt: null } },
        },
      });
      expect(task.status).toBe("DRAFT");
      expect(task.members).toHaveLength(1);
      expect(task.members).toEqual([
        expect.objectContaining({
          personId: participant.person.id,
          role: "PARTICIPANT",
        }),
      ]);
      expect(task.currentPlanVersion.plannedStartAt).not.toBeNull();
      expect(task.currentPlanVersion.nodes).toHaveLength(200);
      expect(task.workSegments).toHaveLength(0);
      expect(await prisma.task.count({ where: { title } })).toBe(1);
      expect(
        await page.evaluate(() =>
          Object.keys(window.localStorage).some((key) => key.startsWith("task-draft:")),
        ),
      ).toBe(false);
      expect(
        await page.evaluate(async (key) => {
          const database = await new Promise<IDBDatabase>((resolve, reject) => {
            const request = indexedDB.open("management-system-task-composer", 1);
            request.onsuccess = () => resolve(request.result);
            request.onerror = () => reject(request.error);
          });
          const stored = await new Promise<unknown>((resolve, reject) => {
            const transaction = database.transaction("drafts", "readonly");
            const request = transaction.objectStore("drafts").get(key);
            request.onsuccess = () => resolve(request.result);
            request.onerror = () => reject(request.error);
          });
          database.close();
          return stored;
        }, extremeDraft.key),
      ).toBeUndefined();
      {
        await page.clock.install();
        await page.goto("/progress/tasks/new");
        await page.getByLabel("Task 名称").fill("立即放弃的防抖草稿");
        expect(
          await page.evaluate(async (key) => {
            const localRaw = window.localStorage.getItem(key);
            const database = await new Promise<IDBDatabase>((resolve, reject) => {
              const request = indexedDB.open("management-system-task-composer", 1);
              request.onsuccess = () => resolve(request.result);
              request.onerror = () => reject(request.error);
            });
            const indexedRaw = await new Promise<unknown>((resolve, reject) => {
              const transaction = database.transaction("drafts", "readonly");
              const request = transaction.objectStore("drafts").get(key);
              request.onsuccess = () => resolve(request.result);
              request.onerror = () => reject(request.error);
            });
            database.close();
            return {
              hasLocalDraft: localRaw !== null,
              hasIndexedDraft: typeof indexedRaw === "string",
            };
          }, extremeDraft.key),
        ).toEqual({ hasLocalDraft: false, hasIndexedDraft: false });
        await page.getByRole("button", { name: "全部 Task", exact: true }).click();
        const leaveDialog = page.getByRole("dialog", {
          name: "离开 Task Composer？",
        });
        await expect(leaveDialog).toBeVisible();
        await leaveDialog.getByRole("button", { name: "放弃并离开" }).click();
        await expect(page.getByRole("heading", { name: "任务", exact: true })).toBeVisible();
        await page.clock.runFor(900);
        await page.goto("/progress/tasks/new");
        await expect(page.getByText(/检测到 .* 保存的未完成草稿/)).toHaveCount(0);
        await expect(page.getByLabel("Task 名称")).toHaveValue("");
      }
    });

  test("Task Composer atomically moves desktop anchor selections and batches later nodes", async ({
      context,
      page,
      baseURL,
    }, testInfo) => {
      test.setTimeout(90_000);
      const browserErrors: string[] = [];
      page.on("pageerror", (error) => browserErrors.push(error.message));
      const creator = await createAccountPerson(
        `S5 Composer Timeline ${testInfo.project.name} ${randomUUID()}`,
      );
      await loginAsTestUser(context, baseURL, {
        openId: creator.openId,
        name: creator.person.displayName,
      });

      await page.goto("/progress/tasks/new?start=2026-09-01");
      await page.getByLabel("Task 名称").fill(`S5 时间线批量编辑 ${randomUUID()}`);
      const navigator = page.getByTestId("task-plan-node-navigator");
      const inspector = page.getByTestId("task-composer-inspector");
      await navigator.getByRole("button", { name: /开始节点/ }).click();
      await page.getByLabel("计划开始时间").fill("2026-09-01T09:00");
      await navigator.getByRole("button", { name: /临时 Milestone/ }).click();
      await inspector.getByLabel("目标").fill("批量编辑终点");
      await inspector.getByLabel("完成条件").fill("批量编辑终点完成条件");
      await inspector.getByLabel("预期完成时间").fill("2026-09-20T18:00");

      const addMilestone = async (label: string, plannedAt: string) => {
        await page
          .getByRole("button", { name: "添加 Milestone", exact: true })
          .first()
        .click();
        await inspector.getByLabel("目标").fill(label);
        await inspector.getByLabel("完成条件").fill(`${label} 完成条件`);
        await inspector.getByLabel("预期完成时间").fill(plannedAt);
        await inspector.getByLabel("验收要求").fill(`${label} 验收要求`);
      };
      await addMilestone("多选节点 M1", "2026-09-05T09:00");
      await addMilestone("多选节点 M2", "2026-09-09T09:00");
      await addMilestone("多选节点 M3", "2026-09-13T09:00");

      const readMilestoneTime = async (label: string) => {
        await navigator
          .getByRole("button", { name: new RegExp(label) })
          .click();
        return inspector.getByLabel("预期完成时间").inputValue();
      };
      const readStartTime = async () => {
        await navigator.getByRole("button", { name: /开始节点/ }).click();
        return inspector.getByLabel("计划开始时间").inputValue();
      };
      const readTerminalTime = async () => {
        await navigator.getByRole("button", { name: /批量编辑终点.*终点/ }).click();
        return inspector.getByLabel("预期完成时间").inputValue();
      };
      const localTimeMs = (value: string) =>
        new Date(`${value}:00+08:00`).getTime();
      const original = {
        start: "2026-09-01T09:00",
        m1: "2026-09-05T09:00",
        m2: "2026-09-09T09:00",
        m3: "2026-09-13T09:00",
        terminal: "2026-09-20T18:00",
      };

      const canvas = page.getByTestId("time-canvas-root");
      const multiSelection = page.getByTestId(
        "task-composer-anchor-multi-selection",
      );
      {
        await openTaskComposerDisclosure(page, "时间画布与批量调整（高级）");
        await expect(canvas).toBeVisible();
        await expect(multiSelection).toBeVisible();
        const markerM1 = canvas.getByRole("button", {
          name: /^计划节点 多选节点 M1/,
        });
        const markerM2 = canvas.getByRole("button", {
          name: /^计划节点 多选节点 M2/,
        });
        const markerM3 = canvas.getByRole("button", {
          name: /^计划节点 多选节点 M3/,
        });
        // Date edits preserve the viewport; navigate to the historical plan explicitly.
        await navigator.getByRole("button", { name: /多选节点 M2/ }).click();
        await markerM1.click();
        await markerM2.click({ modifiers: ["Shift"] });
        await expect(multiSelection).toContainText("已选 2 个可编辑节点");
        await expect(markerM1).toHaveAttribute(
          "data-anchor-multi-selected",
          "true",
        );
        await expect(markerM2).toHaveAttribute(
          "data-anchor-multi-selected",
          "true",
        );
        await expect(markerM3).toHaveAttribute(
          "data-anchor-multi-selected",
          "false",
        );

        const planRow = canvas.locator('[data-canvas-row-kind="PLAN"]');
        await markerM2.evaluate((element) =>
          element.scrollIntoView({ block: "center", inline: "center" }),
        );
        const markerM2Box = await markerM2.boundingBox();
        if (!markerM2Box) throw new Error("M2 时间节点不可见");
        const markerM1Id = await markerM1.getAttribute("data-anchor-id");
        const markerM2Id = await markerM2.getAttribute("data-anchor-id");
        if (!markerM1Id || !markerM2Id) {
          throw new Error("多选时间节点缺少稳定 id");
        }
        await page.mouse.move(
          markerM2Box.x + markerM2Box.width / 2,
          markerM2Box.y + markerM2Box.height / 2,
        );
        await page.mouse.down();
        await expect(planRow).toHaveAttribute(
          "data-anchor-preview-ids",
          new RegExp(`(?=.*${markerM1Id})(?=.*${markerM2Id})`),
        );
        await page.mouse.move(
          markerM2Box.x + markerM2Box.width / 2 + 80,
          markerM2Box.y + markerM2Box.height / 2,
          { steps: 8 },
        );
        await expect(planRow).toHaveAttribute(
          "data-anchor-preview-ids",
          new RegExp(`(?=.*${markerM1Id})(?=.*${markerM2Id})`),
        );
        await page.mouse.up();

        const moved = {
          m1: await readMilestoneTime("多选节点 M1"),
          m2: await readMilestoneTime("多选节点 M2"),
          m3: await readMilestoneTime("多选节点 M3"),
        };
        const m1Delta = localTimeMs(moved.m1) - localTimeMs(original.m1);
        const m2Delta = localTimeMs(moved.m2) - localTimeMs(original.m2);
        expect(m1Delta).toBeGreaterThan(0);
        expect(m2Delta).toBe(m1Delta);
        expect(moved.m3).toBe(original.m3);

        await page.getByRole("button", { name: "撤销" }).click();
        expect(await readMilestoneTime("多选节点 M1")).toBe(original.m1);
        expect(await readMilestoneTime("多选节点 M2")).toBe(original.m2);
        expect(await readMilestoneTime("多选节点 M3")).toBe(original.m3);
        await page.getByRole("button", { name: "重做" }).click();
        expect(await readMilestoneTime("多选节点 M1")).toBe(moved.m1);
        expect(await readMilestoneTime("多选节点 M2")).toBe(moved.m2);
        expect(await readMilestoneTime("多选节点 M3")).toBe(original.m3);
        await page.getByRole("button", { name: "撤销" }).click();

        await planRow.scrollIntoViewIfNeeded();
        await planRow.evaluate((row, anchorIds) => {
          const scroller = row.closest<HTMLElement>('[data-testid="time-canvas-scroll"]');
          const header = row.previousElementSibling;
          const first = row.querySelector(`[data-anchor-id="${anchorIds.first}"]`);
          const second = row.querySelector(`[data-anchor-id="${anchorIds.second}"]`);
          if (!scroller || !header || !first || !second) {
            throw new Error("框选定位缺少画布、行头或节点");
          }
          const firstBox = first.getBoundingClientRect();
          const secondBox = second.getBoundingClientRect();
          const pairCenter = (firstBox.left + firstBox.width / 2 + secondBox.left + secondBox.width / 2) / 2;
          const visibleCenter = (header.getBoundingClientRect().right + scroller.getBoundingClientRect().right) / 2;
          scroller.scrollLeft += pairCenter - visibleCenter;
        }, { first: markerM1Id, second: markerM2Id });
        await expect.poll(() => planRow.evaluate((row, anchorIds) => {
          const first = row.querySelector(`[data-anchor-id="${anchorIds.first}"]`);
          const second = row.querySelector(`[data-anchor-id="${anchorIds.second}"]`);
          if (!first || !second) return false;
          const firstBox = first.getBoundingClientRect();
          const secondBox = second.getBoundingClientRect();
          const rowBox = row.getBoundingClientRect();
          return document.elementFromPoint(firstBox.left - 8, rowBox.bottom - 3) === row &&
            document.elementFromPoint(secondBox.right + 8, rowBox.top + 3) === row;
        }, { first: markerM1Id, second: markerM2Id })).toBe(true);
        const markerM1Box = await markerM1.boundingBox();
        const resetMarkerM2Box = await markerM2.boundingBox();
        const planRowBox = await planRow.boundingBox();
        if (!markerM1Box || !resetMarkerM2Box || !planRowBox) {
          throw new Error("框选所需的时间节点不可见");
        }
        await page.mouse.move(
          markerM1Box.x - 8,
          planRowBox.y + planRowBox.height - 3,
        );
        await page.mouse.down();
        await page.mouse.move(
          resetMarkerM2Box.x + resetMarkerM2Box.width + 8,
          planRowBox.y + 3,
          { steps: 8 },
        );
        await expect(page.getByTestId("time-canvas-anchor-marquee")).toBeVisible();
        await page.mouse.up();
        await expect(multiSelection).toContainText("已选 2 个可编辑节点");
        await expect(markerM1).toHaveAttribute(
          "data-anchor-multi-selected",
          "true",
        );
        await expect(markerM2).toHaveAttribute(
          "data-anchor-multi-selected",
          "true",
        );
        await expect(markerM3).toHaveAttribute(
          "data-anchor-multi-selected",
          "false",
        );

        const noOpDragMarkerBox = await markerM1.boundingBox();
        if (!noOpDragMarkerBox) {
          throw new Error("拖回原位回归所需的时间节点不可见");
        }
        const noOpAnchorLabels = await Promise.all([
          markerM1.getAttribute("aria-label"),
          markerM2.getAttribute("aria-label"),
          markerM3.getAttribute("aria-label"),
        ]);
        const noOpDropMessages: string[] = [];
        const captureNoOpDropDialog = async (dialog: Dialog) => {
          noOpDropMessages.push(dialog.message());
          await dialog.dismiss();
        };
        page.on("dialog", captureNoOpDropDialog);
        try {
          const noOpDragCenter = {
            x: noOpDragMarkerBox.x + noOpDragMarkerBox.width / 2,
            y: noOpDragMarkerBox.y + noOpDragMarkerBox.height / 2,
          };
          await page.mouse.move(noOpDragCenter.x, noOpDragCenter.y);
          await page.mouse.down();
          await page.mouse.move(noOpDragCenter.x + 80, noOpDragCenter.y, {
            steps: 8,
          });
          await page.mouse.move(noOpDragCenter.x, noOpDragCenter.y, {
            steps: 8,
          });
          await page.mouse.up();
        } finally {
          page.off("dialog", captureNoOpDropDialog);
        }
        expect(noOpDropMessages).toEqual([]);
        await expect(markerM1).toHaveAttribute("aria-label", noOpAnchorLabels[0]!);
        await expect(markerM2).toHaveAttribute("aria-label", noOpAnchorLabels[1]!);
        await expect(markerM3).toHaveAttribute("aria-label", noOpAnchorLabels[2]!);

        const invalidDragMarkerBox = await markerM1.boundingBox();
        const invalidDragRowBox = await planRow.boundingBox();
        if (!invalidDragMarkerBox || !invalidDragRowBox) {
          throw new Error("非法整组拖动所需的时间节点不可见");
        }
        await page.mouse.move(
          invalidDragMarkerBox.x + invalidDragMarkerBox.width / 2,
          invalidDragMarkerBox.y + invalidDragMarkerBox.height / 2,
        );
        await page.mouse.down();
        await page.mouse.move(
          invalidDragRowBox.x + 2,
          invalidDragMarkerBox.y + invalidDragMarkerBox.height / 2,
          { steps: 8 },
        );
        let invalidDropMessage = "";
        page.once("dialog", async (dialog) => {
          invalidDropMessage = dialog.message();
          await dialog.dismiss();
        });
        await page.mouse.up();
        await expect.poll(() => invalidDropMessage).toContain(
          "所有节点均已保留在原处",
        );
        expect(await readMilestoneTime("多选节点 M1")).toBe(original.m1);
        expect(await readMilestoneTime("多选节点 M2")).toBe(original.m2);
        expect(await readMilestoneTime("多选节点 M3")).toBe(original.m3);

        await navigator
          .getByRole("button", { name: /多选节点 M2/ })
          .click();
        await inspector
          .getByRole("button", { name: "批量推迟当前及后续节点" })
          .click();
        const batchDelayDialog = page.getByRole("dialog", {
          name: "批量推迟当前及后续节点",
        });
        await expect(batchDelayDialog).toContainText("共3 个可编辑节点");
        await batchDelayDialog
          .getByRole("button", { name: "确认批量推迟" })
          .click();
        await expect(
          batchDelayDialog.getByText("目标时间必须是当前节点之后的整天。"),
        ).toBeVisible();
        await batchDelayDialog
          .getByLabel("新的节点时间")
          .fill("2026-09-10T09:00");
        await batchDelayDialog
          .getByRole("button", { name: "确认批量推迟" })
          .click();
        await expect(batchDelayDialog).toHaveCount(0);
        await expect(
          page.getByText("已将当前及之后的 3 个可编辑节点整体推迟。"),
        ).toBeVisible();
        expect(await readStartTime()).toBe(original.start);
        expect(await readMilestoneTime("多选节点 M1")).toBe(original.m1);
        expect(await readMilestoneTime("多选节点 M2")).toBe("2026-09-10T09:00");
        expect(await readMilestoneTime("多选节点 M3")).toBe("2026-09-14T09:00");
        expect(await readTerminalTime()).toBe("2026-09-21T18:00");

        await page.getByRole("button", { name: "撤销" }).click();
        expect(await readMilestoneTime("多选节点 M2")).toBe(original.m2);
        expect(await readMilestoneTime("多选节点 M3")).toBe(original.m3);
        expect(await readTerminalTime()).toBe(original.terminal);
        await page.getByRole("button", { name: "重做" }).click();
        expect(await readMilestoneTime("多选节点 M2")).toBe("2026-09-10T09:00");
        expect(await readMilestoneTime("多选节点 M3")).toBe("2026-09-14T09:00");
        expect(await readTerminalTime()).toBe("2026-09-21T18:00");

        await navigator
          .getByRole("button", { name: /多选节点 M2/ })
          .click();
        await inspector
          .getByRole("button", { name: "批量推迟当前及后续节点" })
          .click();
        await page
          .getByRole("dialog", { name: "批量推迟当前及后续节点" })
          .getByRole("button", { name: "取消" })
          .click();
        expect(await readMilestoneTime("多选节点 M2")).toBe("2026-09-10T09:00");
        expect(await readMilestoneTime("多选节点 M3")).toBe("2026-09-14T09:00");
        expect(await readTerminalTime()).toBe("2026-09-21T18:00");
      }

      expect(
        await page.evaluate(
          () =>
            document.documentElement.scrollWidth <=
            document.documentElement.clientWidth + 1,
        ),
      ).toBe(true);
      expect(browserErrors).toEqual([]);
      await expectHealthyPage(page);
    });

  test("ordinary unified accounts can open the Task Composer without an organization role", async ({
      context,
      page,
      baseURL,
    }) => {
      const outsider = await createAccountPerson("S5 Composer Outsider");
      await loginAsTestUser(context, baseURL, {
        openId: outsider.openId,
        name: outsider.person.displayName,
      });
      await page.goto("/progress/tasks/new");
      await expect(page.getByTestId("task-composer")).toBeVisible();
      await expect(page.getByLabel("负责人", { exact: true })).toBeVisible();
      await expect(page.getByLabel("参与人员", { exact: true })).toBeVisible();
      await expect(page.getByLabel("搜索负责人", { exact: true })).toBeVisible();
      await expect(page.getByLabel("搜索参与人员", { exact: true })).toBeVisible();
      await expect(page.getByText("流程策略")).toHaveCount(0);
      await expectHealthyPage(page);
    });

  test("Task Composer accepts a participant-only draft without promoting the creator", async ({
      context,
      page,
      baseURL,
    }) => {
      const browserErrors: string[] = [];
      page.on("pageerror", (error) => browserErrors.push(error.message));
      page.on("console", (message) => {
        if (message.type() === "error") browserErrors.push(message.text());
      });
      const creator = await createAccountPerson(
        `S5 Member Group Validation ${randomUUID()}`,
      );
      const title = `成员集合错误样式回归 ${randomUUID()}`;
      await loginAsTestUser(context, baseURL, {
        openId: creator.openId,
        name: creator.person.displayName,
      });

      await page.goto("/progress/tasks/new");
      await page.getByLabel("Task 名称").fill(title);
      await expect
        .poll(() =>
          page.evaluate(() =>
            Object.keys(window.localStorage).find((key) =>
              key.startsWith("task-draft:"),
            ) ?? null,
          ),
        )
        .not.toBeNull();
      await page.evaluate((personId) => {
        const storageKey = Object.keys(window.localStorage).find((key) =>
          key.startsWith("task-draft:"),
        );
        if (!storageKey) throw new Error("成员集合回归缺少本地草稿 key");
        const raw = window.localStorage.getItem(storageKey);
        if (!raw) throw new Error("成员集合回归缺少本地草稿内容");
        const draft = JSON.parse(raw) as {
          savedAt: string;
          task: { members: Array<{ personId: string; role: string }> };
        };
        draft.savedAt = new Date().toISOString();
        draft.task.members = [{ personId, role: "PARTICIPANT" }];
        window.localStorage.setItem(storageKey, JSON.stringify(draft));
      }, creator.person.id);

      await page.reload();
      await expect(page.getByRole("button", { name: "恢复草稿" })).toBeVisible();
      await page.getByRole("button", { name: "恢复草稿" }).click();
      const memberSection = page.locator("#members");
      const ownerPicker = page.getByLabel("搜索负责人", { exact: true });
      const participantPicker = page.getByLabel("搜索参与人员", { exact: true });
      await expect(memberSection).not.toHaveAttribute("aria-describedby");
      const memberError = page
        .getByRole("alert")
        .filter({ hasText: "至少需要一名负责人" });
      await expect(memberError).toHaveCount(0);
      await expect(ownerPicker).not.toHaveAttribute("aria-invalid", "true");
      await expect(participantPicker).not.toHaveAttribute("aria-invalid", "true");
      await expect(
        page.getByRole("button", {
          name: `移除 ${creator.person.displayName} 参与人员`,
        }),
      ).toBeVisible();
      await page
        .getByTestId("task-plan-node-navigator")
        .getByRole("button", { name: /临时 Milestone/ })
        .click();
      await page.getByLabel("目标").fill("参与人员草稿终点");
      await page.getByLabel("完成条件").fill("草稿阶段允许只有参与人员");
      await page.getByRole("button", { name: "创建 Task 草稿" }).click();
      await expect(
        page
          .getByTestId("project-management-command-bar")
          .getByRole("heading", { name: title, exact: true }),
      ).toBeVisible();
      await expect
        .poll(() =>
          prisma.task.findFirst({
            where: { title },
            select: {
              members: {
                where: { removedAt: null },
                select: { personId: true, role: true },
              },
            },
          }),
        )
        .toEqual({
          members: [{ personId: creator.person.id, role: "PARTICIPANT" }],
        });
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1,
        ),
      ).toBe(true);
      await expectHealthyPage(page);
      expect(browserErrors).toEqual([]);
    });

  test("Task Composer creates and activates a Start-to-final-Milestone Task", async ({
      context,
      page,
      baseURL,
    }, testInfo) => {
      const creator = await createAccountPerson(
        `S5 Zero Milestone ${testInfo.project.name} ${randomUUID()}`,
      );
      await loginAsTestUser(context, baseURL, {
        openId: creator.openId,
        name: creator.person.displayName,
      });
      const title = `S5 Zero Milestone Task ${randomUUID()}`;

      await page.goto("/progress/tasks/new?start=2026-08-01");
      await expect(page).toHaveURL(/\/progress\/tasks\/new$/);
      await page.getByLabel("Task 名称").fill(title);
      await page
        .getByTestId("task-plan-node-navigator")
        .getByRole("button", { name: /开始节点/ })
        .click();
      await page.getByLabel("计划开始时间").fill("2026-08-01T09:00");
      await page
        .getByTestId("task-plan-node-navigator")
        .getByRole("button", { name: /临时 Milestone/ })
        .click();
      await page.getByLabel("目标").fill("交付终点");
      await page.getByLabel("完成条件").fill("无需中间验收，直接进入交付终点");
      await page.getByLabel("预期完成时间").fill("2026-08-15T09:00");
      await expect(page.getByTestId("task-composer-milestone-count")).toHaveText("1/200");
      await page
        .getByTestId("task-plan-node-navigator")
        .getByRole("button", { name: /交付终点.*终点/ })
        .click();
      const ownerPicker = page.getByLabel("搜索负责人", { exact: true });
      await ownerPicker.fill(creator.person.displayName);
      await page
        .getByRole("option", { name: creator.person.displayName, exact: true })
        .click();
      await page.getByRole("button", { name: "创建 Task 草稿" }).click();
      await expect(
        page
          .getByTestId("project-management-command-bar")
          .getByRole("heading", { name: title, exact: true }),
      ).toBeVisible();

      page.once("dialog", (dialog) => dialog.accept());
      await page.getByRole("button", { name: "激活任务" }).click();
      await expect(page.getByTestId("task-global-notice")).toContainText("任务已激活。");

      await page.getByTestId("task-plan-view").scrollIntoViewIfNeeded();
      await expect(page.getByTestId("task-plan-view")).toBeVisible();
      await expect(
        page
          .getByTestId("task-plan-node-navigator")
          .getByRole("button", { name: /交付终点.*Milestone（终点）.*当前/ }),
      ).toBeVisible();
      await expectHealthyPage(page);

      const task = await prisma.task.findFirstOrThrow({
        where: { title },
        include: {
          currentPlanVersion: {
            include: {
              nodes: {
                include: { node: { include: { termination: true } } },
              },
            },
          },
        },
      });
      expect(task.status).toBe("ACTIVE");
      expect(task.activeMilestoneNodeId).toBeNull();
      expect(task.currentPlanVersion.nodes).toHaveLength(1);
      expect(task.currentPlanVersion.nodes[0]?.node).toMatchObject({
        type: "TERMINATION",
        status: "ACTIVE",
        termination: expect.objectContaining({ name: "交付终点" }),
      });
    });

  test("新建任务不修改默认开始时间即可创建并激活", async ({
      context,
      page,
      baseURL,
    }) => {
      const creator = await createAccountPerson(`默认开始时间 ${randomUUID()}`);
      await loginAsTestUser(context, baseURL, {
        openId: creator.openId,
        name: creator.person.displayName,
      });
      await page.goto("/progress/tasks/new");
      const title = `默认开始时间 Task ${randomUUID()}`;
      const navigator = page.getByTestId("task-plan-node-navigator");
      await navigator.getByRole("button", { name: /开始节点/ }).click();
      const startInput = page.getByLabel("计划开始时间");
      const plannedStartAt = await startInput.inputValue();
      expect(Date.parse(shanghaiDateTimeLocalToIso(plannedStartAt))).toBeLessThanOrEqual(Date.now());
      await navigator.getByRole("button", { name: /临时 Milestone/ }).click();
      await page.getByLabel("Task 名称").fill(title);
      await page.getByLabel("目标").fill("默认开始时间终点");
      await page.getByLabel("完成条件").fill("默认开始时间测试完成");
      const ownerPicker = page.getByLabel("搜索负责人", { exact: true });
      await ownerPicker.fill(creator.person.displayName);
      await page.getByRole("option", { name: creator.person.displayName, exact: true }).click();
      await page.getByRole("button", { name: "创建 Task 草稿" }).click();
      page.once("dialog", (dialog) => dialog.accept());
      await page.getByRole("button", { name: "激活任务" }).click();
      await expect(page.getByTestId("task-global-notice")).toContainText("任务已激活。");
      await expect.poll(() => prisma.task.findFirst({ where: { title }, select: { status: true } })).toEqual({ status: "ACTIVE" });
    });

  test("Revision 中追加 Milestone 后最后一个节点成为终点", async ({
      context,
      page,
      baseURL,
    }) => {
      const owner = await createAccountPerson(`Revision 终点切换 ${randomUUID()}`);
      const now = Date.now();
      const task = await createTaskDraft(actor(owner), {
        title: `Revision 终点切换 Task ${randomUUID()}`,
        description: "",
        team: "重装",
        techGroup: "电控",
        priority: "MEDIUM",
        members: [{ personId: owner.person.id, role: "OWNER" }],
        milestones: [{
          goal: "基线阶段",
          completionCriteria: "基线阶段完成",
          expectedCompletedAt: new Date(now + 86_400_000).toISOString(),
          reviewRequirements: "基线阶段验收",
          businessDescription: "基线阶段",
        }],
        plannedStartAt: new Date(now - 2 * 86_400_000).toISOString(),
        termination: {
          name: "原终点",
          plannedOutcomeCriteria: "原终点完成",
          plannedAt: new Date(now + 2 * 86_400_000).toISOString(),
          businessDescription: "原终点",
        },
        idempotencyKey: `revision-tail-${randomUUID()}`,
      });
      await activateTask(actor(owner), {
        taskId: task.taskId,
        expectedLockVersion: task.lockVersion,
      });
      await loginAsTestUser(context, baseURL, {
        openId: owner.openId,
        name: owner.person.displayName,
      });
      await page.goto(`/progress/tasks/${task.taskId}/revisions/new`);
      const inspector = page.getByTestId("task-composer-inspector");
      await inspector.getByLabel("Revision 名称").fill("追加终点");
      await inspector.getByLabel("Revision 详细内容").fill("追加后续终点 Milestone");
      await page.getByRole("button", { name: "添加 Milestone", exact: true }).first().click();
      await inspector.getByLabel("目标").fill("新增终点");
      await inspector.getByLabel("完成条件").fill("新增终点完成");
      await inspector.getByLabel("预期完成时间").fill(isoToShanghaiDateTimeLocal(new Date(now + 4 * 86_400_000)));
      const navigator = page.getByTestId("task-plan-node-navigator");
      await navigator.getByRole("button", { name: /原终点/ }).click();
      await inspector.getByLabel("验收要求").fill("原终点转为普通 Milestone 后的验收");
      const newTail = navigator.getByRole("button", { name: /新增终点.*终点/ });
      await expect(newTail).toBeVisible();
      await expect(navigator.getByRole("button", { name: /原终点.*终点/ })).toHaveCount(0);
      await newTail.click();
      await expect(newTail).toHaveAttribute("aria-pressed", "true");
      await page.getByRole("button", { name: "创建并送审", exact: true }).click();
      await expect.poll(() => prisma.revisionNode.count({ where: { node: { taskId: task.taskId }, status: "PENDING_APPROVAL" } })).toBe(1);
    });

  test("Task Composer deletes v1/v2/v3 drafts without reading or restoring them and keeps v4 recovery", async ({
      context,
      page,
      baseURL,
    }) => {

      const creator = await createAccountPerson(
        `Composer V4 Baseline ${randomUUID()}`,
      );
      await loginAsTestUser(context, baseURL, {
        openId: creator.openId,
        name: creator.person.displayName,
      });

      await page.goto("/progress/tasks/new");
      await page.getByLabel("Task 名称").fill("当前 v4 草稿完整保留");
      const keys = await expect.poll(() => page.evaluate(() => {
        const currentKey = Object.keys(window.localStorage).find((key) =>
          key.endsWith(":v4"),
        );
        return currentKey ? { currentKey } : null;
      })).not.toBeNull();
      void keys;
      const installed = await page.evaluate(async () => {
        const currentKey = Object.keys(window.localStorage).find((key) =>
          key.endsWith(":v4"),
        );
        if (!currentKey) throw new Error("未找到 v4 Task Composer 草稿");
        const prefix = currentKey.slice(0, -2);
        const retiredKeys = [1, 2, 3].map((version) => `${prefix}v${version}`);
        for (const [index, retiredKey] of retiredKeys.entries()) {
          window.localStorage.setItem(
            retiredKey,
            JSON.stringify({ schemaVersion: index + 1, mustNotBeRead: true }),
          );
        }
        const database = await new Promise<IDBDatabase>((resolve, reject) => {
          const request = indexedDB.open("management-system-task-composer", 1);
          request.onupgradeneeded = () => {
            if (!request.result.objectStoreNames.contains("drafts")) {
              request.result.createObjectStore("drafts");
            }
          };
          request.onsuccess = () => resolve(request.result);
          request.onerror = () => reject(request.error);
        });
        await new Promise<void>((resolve, reject) => {
          const transaction = database.transaction("drafts", "readwrite");
          for (const retiredKey of retiredKeys) {
            transaction.objectStore("drafts").put("retired body", retiredKey);
          }
          transaction.oncomplete = () => resolve();
          transaction.onerror = () => reject(transaction.error);
        });
        database.close();
        return { currentKey, retiredKeys };
      });

      await page.reload();
      await expect(page.getByText(/检测到 .* 保存的未完成草稿/)).toBeVisible();
      await page.getByRole("button", { name: "恢复草稿" }).click();
      await expect(page.getByLabel("Task 名称")).toHaveValue(
        "当前 v4 草稿完整保留",
      );
      await expect.poll(() => page.evaluate(async ({ retiredKeys }) => {
        const localRemoved = retiredKeys.every(
          (key) => window.localStorage.getItem(key) === null,
        );
        const database = await new Promise<IDBDatabase>((resolve, reject) => {
          const request = indexedDB.open("management-system-task-composer", 1);
          request.onsuccess = () => resolve(request.result);
          request.onerror = () => reject(request.error);
        });
        const remaining = await new Promise<unknown[]>((resolve, reject) => {
          const transaction = database.transaction("drafts", "readonly");
          const requests = retiredKeys.map((key) =>
            transaction.objectStore("drafts").get(key),
          );
          transaction.oncomplete = () => resolve(requests.map((request) => request.result));
          transaction.onerror = () => reject(transaction.error);
        });
        database.close();
        return localRemoved && remaining.every((value) => value === undefined);
      }, installed)).toBe(true);
      await expect(page.getByText(/草稿版本、结构或字段不兼容/)).toHaveCount(0);

      await page.evaluate(async ({ currentKey }) => {
        window.localStorage.setItem(currentKey, JSON.stringify({
          schemaVersion: 3,
          storage: "INDEXED_DB",
          draftId: crypto.randomUUID(),
          savedAt: new Date().toISOString(),
          serializedChars: 12,
        }));
        const database = await new Promise<IDBDatabase>((resolve, reject) => {
          const request = indexedDB.open("management-system-task-composer", 1);
          request.onsuccess = () => resolve(request.result);
          request.onerror = () => reject(request.error);
        });
        await new Promise<void>((resolve, reject) => {
          const transaction = database.transaction("drafts", "readwrite");
          transaction.objectStore("drafts").put("v3 body", currentKey);
          transaction.oncomplete = () => resolve();
          transaction.onerror = () => reject(transaction.error);
        });
        database.close();
      }, installed);
      await page.reload();
      await expect(page.getByText(/检测到 .* 保存的未完成草稿/)).toHaveCount(0);
      await expect(page.getByText(/草稿版本、结构或字段不兼容/)).toHaveCount(0);
      await expect(page.getByLabel("Task 名称")).toHaveValue("");
      await expect.poll(() => page.evaluate(async ({ currentKey }) => {
        const localRemoved = window.localStorage.getItem(currentKey) === null;
        const database = await new Promise<IDBDatabase>((resolve, reject) => {
          const request = indexedDB.open("management-system-task-composer", 1);
          request.onsuccess = () => resolve(request.result);
          request.onerror = () => reject(request.error);
        });
        const indexed = await new Promise<unknown>((resolve, reject) => {
          const transaction = database.transaction("drafts", "readonly");
          const request = transaction.objectStore("drafts").get(currentKey);
          request.onsuccess = () => resolve(request.result);
          request.onerror = () => reject(request.error);
        });
        database.close();
        return localRemoved && indexed === undefined;
      }, installed)).toBe(true);
      await expectHealthyPage(page);
    });

  test("an inactive Person account can open global read pages but not the Task Composer", async ({
      context,
      page,
      baseURL,
    }) => {
      const guardAdmin = await createAccountPerson("S5 Inactive Owner Guard Admin");
      await grantRole(guardAdmin.account.id, "PROJECT_ADMINISTRATOR");
      const user = await createAccountPerson("S5 Inactive Unified Account");
      const draftTitle = `S5 Inactive Owner Draft ${randomUUID()}`;
      const draft = await createTaskDraft(actor(user), {
        title: draftTitle,
        description: "停用前创建的历史 Task 仍可读取，但不能新增投入",
        team: "重装",
        techGroup: "电控",
        priority: "MEDIUM",
        members: [{ personId: user.person.id, role: "OWNER" }],
        milestones: [milestoneInput("停用负责人阶段", "完成阶段目标", 1)],
        plannedStartAt: new Date(Date.UTC(2026, 6, 31, 10, 0, 0)).toISOString(),
        termination: terminationInput(5),
        idempotencyKey: `inactive-owner-draft-${randomUUID()}`,
      });
      const project = await prisma.project.create({
        data: {
          name: `S5 Inactive Project ${randomUUID()}`,
          description: "停用成员仍可读取项目，但不能从项目详情新建 Task",
          status: "ACTIVE",
          requesterAccountId: user.account.id,
          startedAt: new Date(),
          members: {
            create: {
              personId: user.person.id,
              role: "OWNER",
              createdByAccountId: user.account.id,
            },
          },
        },
      });
      await prisma.person.update({
        where: { id: user.person.id },
        data: { status: "INACTIVE" },
      });
      await loginAsTestUser(context, baseURL, {
        openId: user.openId,
        name: user.person.displayName,
      });

      await page.goto("/progress/resources");
      await expect(page.getByRole("heading", { name: "资源计划" })).toBeVisible();
      await expectHealthyPage(page);
      await page.goto("/progress");
      await expect(page.getByRole("heading", { name: "工作台" })).toBeVisible({
        timeout: 15_000,
      });
      await expect(page.getByRole("link", { name: "新建任务" })).toHaveCount(0);
      await expectHealthyPage(page);
      await page.goto("/progress/tasks/new");
      await expect(page).toHaveURL(/\/progress\/tasks$/);
      await expect(page.getByRole("heading", { name: "任务", exact: true })).toBeVisible();
      await expect(page.getByTestId("task-composer")).toHaveCount(0);
      await expect(page.getByRole("link", { name: "新建任务" })).toHaveCount(0);
      await expectHealthyPage(page);
      await page.goto(`/progress/projects/${project.id}`);
      await expect(
        page.getByRole("heading", { name: project.name }),
      ).toBeVisible();
      await expect(page.getByRole("link", { name: "新建任务" })).toHaveCount(0);
      await expectHealthyPage(page);
      await page.goto(`/progress/tasks/${draft.taskId}`);
      await expect(
        page
          .getByTestId("project-management-command-bar")
          .getByRole("heading", { name: draftTitle, exact: true }),
      ).toBeVisible();
      await page.getByTestId("task-plan-view").scrollIntoViewIfNeeded();
      await expect(page.getByTestId("task-plan-view")).toBeVisible();
      await expect(page.getByTestId("time-canvas-root")).toBeVisible();
      await expect(page.getByRole("button", { name: "新增投入" })).toHaveCount(0);
      await expectHealthyPage(page);
    });

  test("Task Composer isolates local drafts, preserves incompatible data and guards browser history", async ({
      context,
      page,
      baseURL,
    }) => {
      test.setTimeout(150_000);
      const creatorA = await createAccountPerson("S5 Draft Scope A");
      const creatorB = await createAccountPerson("S5 Draft Scope B");
      const hiddenCreator = await createAccountPerson("S5 Hidden Task Creator");
      const hiddenTitle = `S5 Hidden Related ${randomUUID()}`;
      const hiddenTask = await createTaskDraft(actor(hiddenCreator), {
        title: hiddenTitle,
        description: "不可枚举的关联 Task",
        team: "哨兵",
        techGroup: "机械",
        members: [{ personId: hiddenCreator.person.id, role: "OWNER" }],
        plannedStartAt: "2026-09-01T01:00:00.000Z",
        milestones: [
          {
            goal: "隐藏阶段",
            completionCriteria: "隐藏完成条件",
            expectedCompletedAt: "2026-09-02T10:00:00.000Z",
            reviewRequirements: "隐藏验收要求",
            businessDescription: "",
          },
        ],
        termination: {
          name: "Terminal",
          plannedOutcomeCriteria: "隐藏结束条件",
          plannedAt: "2026-09-04T10:00:00.000Z",
          businessDescription: "",
        },
        idempotencyKey: `s5-hidden-${randomUUID()}`,
      });
      await prisma.task.update({
        where: { id: hiddenTask.taskId },
        data: { deletedAt: new Date() },
      });
      await loginAsTestUser(context, baseURL, {
        openId: creatorA.openId,
        name: creatorA.person.displayName,
      });

      await page.goto("/progress/tasks");
      await page.getByRole("link", { name: "新建任务" }).click();
      await openTaskComposerDisclosure(page, "关联任务与项目（可选）");
      await page.getByLabel("关联 Task", { exact: true }).fill(hiddenTitle);
      await expect(page.getByText("没有匹配项。")).toBeVisible();
      await expect(
        page.getByRole("option", { name: new RegExp(hiddenTitle) }),
      ).toHaveCount(0);
      const forgedTitle = `S5 forged related ${randomUUID()}`;
      await page.getByLabel("Task 名称").fill(forgedTitle);
      await page
        .getByTestId("task-plan-node-navigator")
        .getByRole("button", { name: /临时 Milestone/ })
        .click();
      await page.getByLabel("目标").fill("伪造关联目标");
      await page.getByLabel("完成条件").fill("服务端拒绝隐藏关联");
      await expectLocalTaskDraft(page, { title: forgedTitle });
      await page.evaluate(({ taskId, title }) => {
        const key = Object.keys(window.localStorage).find((candidate) =>
          candidate.startsWith("task-draft:"),
        );
        if (!key) throw new Error("未找到待伪造的本地草稿");
        const envelope = JSON.parse(window.localStorage.getItem(key) ?? "null") as {
          task: { title: string; relatedTaskId: string | null };
        };
        envelope.task.title = title;
        envelope.task.relatedTaskId = taskId;
        window.localStorage.setItem(key, JSON.stringify(envelope));
      }, { taskId: hiddenTask.taskId, title: forgedTitle });
      await page.reload();
      await page.getByRole("button", { name: "恢复草稿" }).click();
      await page.getByRole("button", { name: "创建 Task 草稿" }).click();
      await expect(page.getByText(/对象不存在|无权/)).toBeVisible();
      expect(await prisma.task.count({ where: { title: forgedTitle } })).toBe(0);
      await openTaskComposerDisclosure(page, "关联任务与项目（可选）");
      await page.getByRole("button", { name: "清空关联 Task" }).click();
      await page.getByLabel("Task 名称").fill("S5 Account A local draft");
      await expectLocalTaskDraft(page, { title: "S5 Account A local draft" });
      const localKey = await page.evaluate(() => {
        const key = Object.keys(window.localStorage).find((candidate) =>
          candidate.startsWith("task-draft:"),
        );
        if (!key) throw new Error("未找到本地草稿 key");
        window.localStorage.setItem(
          "task-draft:other-deployment:other-account:v1",
          window.localStorage.getItem(key) ?? "",
        );
        return key;
      });

      const taskTitleInput = page.getByLabel("Task 名称");
      await taskTitleInput.focus();
      await page.goBack();
      const leaveDialog = page.getByRole("dialog", { name: "离开 Task Composer？" });
      await expect(leaveDialog).toBeVisible();
      await expect(
        leaveDialog.getByRole("button", { name: "继续编辑" }),
      ).toBeFocused();
      await page.keyboard.press("Escape");
      await expect(leaveDialog).toHaveCount(0);
      await expect(taskTitleInput).toBeFocused();
      await page.goBack();
      await expect(leaveDialog).toBeVisible();
      await leaveDialog.getByRole("button", { name: "继续编辑" }).click();
      await expect(page.getByTestId("task-composer")).toBeVisible();

      await page.evaluate((key) => {
        const envelope = JSON.parse(window.localStorage.getItem(key) ?? "null") as {
          task: { milestones: Array<{ id: string }> };
        };
        envelope.task.milestones[1] = {
          ...envelope.task.milestones[0]!,
        };
        window.localStorage.setItem(key, JSON.stringify(envelope));
      }, localKey);
      await page.reload();
      await expect(page.getByText(/草稿版本、结构或字段不兼容/)).toBeVisible();
      const downloadPromise = page.waitForEvent("download");
      await page.getByRole("button", { name: "导出原始草稿" }).click();
      const download = await downloadPromise;
      expect(download.suggestedFilename()).toMatch(/^task-composer-unreadable-.*\.json$/);
      await page.getByRole("button", { name: "安全放弃" }).click();
      expect(await page.evaluate((key) => window.localStorage.getItem(key), localKey)).toBeNull();

      await page.getByLabel("Task 名称").fill("S5 Account A isolated draft");
      await expectLocalTaskDraft(page, { title: "S5 Account A isolated draft" });
      await page.getByRole("button", { name: "全部 Task", exact: true }).click();
      await expect(page.getByRole("dialog", { name: "离开 Task Composer？" })).toBeVisible();
      await page.getByRole("button", { name: "保存本地草稿并离开" }).click();
      await expect(page.getByRole("heading", { name: "任务", exact: true })).toBeVisible();
      await page.goBack();
      await expect(page.getByRole("heading", { name: "任务", exact: true })).toBeVisible();
      await expect(page.getByTestId("task-composer")).toHaveCount(0);
      await context.clearCookies();
      await loginAsTestUser(context, baseURL, {
        openId: creatorB.openId,
        name: creatorB.person.displayName,
      });
      await page.goto("/progress/tasks/new");
      await expect(page.getByText(/检测到 .* 保存的未完成草稿/)).toHaveCount(0);
      await expect(page.getByText(/草稿版本、结构或字段不兼容/)).toHaveCount(0);
      await expect(page.getByLabel("Task 名称")).toHaveValue("");
      expect(
        await page.evaluate(() =>
          window.localStorage.getItem("task-draft:other-deployment:other-account:v1"),
        ),
      ).not.toBeNull();
      await expectHealthyPage(page);
    });

  test("Task Composer leaves the current actor unassigned beyond the first people page and removes workflow policy controls", async ({
      context,
      page,
      baseURL,
    }) => {
      await prisma.person.createMany({
        data: Array.from({ length: 55 }, (_, index) => ({
          displayName: `000 S5 owner pagination ${String(index).padStart(2, "0")}`,
          status: "ACTIVE" as const,
        })),
      });
      const administrator = await createAccountPerson("ZZZ S5 System Administrator");
      await grantRole(administrator.account.id, "PROJECT_ADMINISTRATOR");
      await loginAsTestUser(context, baseURL, {
        openId: administrator.openId,
        name: administrator.person.displayName,
      });
      const title = `S5 system admin ${randomUUID()}`;

      await page.goto("/progress/tasks/new?start=2026-10-01");
      await expect(page).toHaveURL(/\/progress\/tasks\/new$/);
      await expect(
        page.getByRole("button", {
          name: `移除 ${administrator.person.displayName} 负责人`,
        }),
      ).toHaveCount(0);
      await page.getByLabel("Task 名称").fill(title);
      await page
        .getByTestId("task-plan-node-navigator")
        .getByRole("button", { name: /临时 Milestone/ })
        .click();
      const inspector = page.getByTestId("task-composer-inspector");
      await page
        .getByTestId("task-plan-node-navigator")
        .getByRole("button", { name: /开始节点/ })
        .click();
      await inspector.getByLabel("计划开始时间").fill("2026-10-01T09:00");
      await page
        .getByTestId("task-plan-node-navigator")
        .getByRole("button", { name: /临时 Milestone/ })
        .click();
      await inspector.getByLabel("目标").fill("管理员自审目标");
      await inspector.getByLabel("完成条件").fill("Owner 为当前 actor");
      await inspector.getByLabel("预期完成时间").fill("2026-10-08T09:00");
      await page.getByRole("button", { name: /添加 Milestone/ }).first().click();
      await inspector.getByLabel("目标").fill("管理员 Task 创建完成");
      await inspector.getByLabel("完成条件").fill("管理员 Task 创建完成");
      await inspector.getByLabel("预期完成时间").fill("2026-10-15T09:00");
      await page
        .getByTestId("task-plan-node-navigator")
        .getByRole("button", { name: /管理员自审目标/ })
        .click();
      await page.getByLabel("验收要求").fill("全局管理员审批");
      await expect(page.getByText("流程策略")).toHaveCount(0);
      await expect(page.getByRole("checkbox", { name: /允许自审/ })).toHaveCount(0);
      await page.getByRole("button", { name: "创建 Task 草稿" }).click();
      await expect(
        page
          .getByTestId("project-management-command-bar")
          .getByRole("heading", { name: title, exact: true }),
      ).toBeVisible();
      const task = await prisma.task.findFirstOrThrow({
        where: { title },
        include: { members: { where: { removedAt: null } } },
      });
      expect(task.members).toEqual([]);
    });

  test("Task Composer restores an inactive template owner with the real status", async ({
      context,
      page,
      baseURL,
    }) => {
      const creator = await createAccountPerson("S5 Template Copy Creator");
      const inactiveOwner = await createAccountPerson("S5 Template Inactive Owner");
      const template = await createTaskDraft(actor(creator), {
        title: `S5 Inactive Template ${randomUUID()}`,
        description: "复制时必须恢复模板成员的真实人员状态",
        team: "重装",
        techGroup: "电控",
        priority: "MEDIUM",
        members: [
          { personId: inactiveOwner.person.id, role: "OWNER" },
          { personId: creator.person.id, role: "PARTICIPANT" },
        ],
        milestones: [milestoneInput("模板阶段", "模板完成条件", 1)],
        plannedStartAt: new Date(Date.UTC(2026, 7, 1, 1, 0, 0)).toISOString(),
        termination: terminationInput(5),
        idempotencyKey: `s5-inactive-template-${randomUUID()}`,
      });
      await prisma.person.update({
        where: { id: inactiveOwner.person.id },
        data: { status: "INACTIVE" },
      });
      await loginAsTestUser(context, baseURL, {
        openId: creator.openId,
        name: creator.person.displayName,
      });

      await page.goto(`/progress/tasks/new?templateTaskId=${template.taskId}`);
      await expect(
        page.getByRole("button", {
          name: `移除 ${inactiveOwner.person.displayName} 负责人`,
        }),
      ).toBeVisible();
      const memberPicker = page.getByLabel("搜索参与人员", { exact: true });
      await memberPicker.click();
      const inactiveOption = page.getByRole("option", {
        name: new RegExp(inactiveOwner.person.displayName),
      });
      await expect(inactiveOption).toContainText("人员已停用");
      await expect(inactiveOption).toHaveAttribute("aria-disabled", "true");
      await memberPicker.press("Escape");
      await expect(memberPicker).not.toHaveValue(inactiveOwner.person.displayName);
      await expect(
        page.getByRole("button", {
          name: `移除 ${inactiveOwner.person.displayName} 参与人员`,
        }),
      ).toHaveCount(0);
      await expectHealthyPage(page);
    });
});

async function expectLocalTaskDraft(
  page: Page,
  expected: {
    minimumMilestoneCount?: number;
    title?: string;
  },
) {
  await expect
    .poll(() =>
      page.evaluate((value) => {
        for (const key of Object.keys(window.localStorage)) {
          if (!key.startsWith("task-draft:")) continue;
          const raw = window.localStorage.getItem(key);
          if (!raw) continue;
          try {
            const envelope = JSON.parse(raw) as {
              task?: {
                milestones?: unknown[];
                title?: string;
              };
            };
            if (
              value.title !== undefined &&
              envelope.task?.title !== value.title
            ) {
              continue;
            }
            if (
              value.minimumMilestoneCount !== undefined &&
              (envelope.task?.milestones?.length ?? 0) <
                value.minimumMilestoneCount
            ) {
              continue;
            }
            return true;
          } catch {
            continue;
          }
        }
        return false;
      }, expected),
    )
    .toBe(true);
}
