// @playwright-project ui
import { expect, test, type Locator, type Page } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { createTaskDraft, activateTask } from "../lib/project-management/application/lifecycle-service";
import { isoToShanghaiDateTimeLocal, shanghaiDateTimeLocalToIso } from "../lib/project-management/date-time";
import { expectHealthyPage, loginAsTestUser } from "./helpers/functional-fixtures";
import { actor, createAccountPerson, grantRole } from "./helpers/project-management-ui-fixtures";

const DAY_MS = 86_400_000;
const milestoneName = "视图稳定性里程碑";
const nodeOptions = {
  TERMINAL: { navigatorName: /Terminal/, markerName: /^计划节点 Terminal/, field: "预期完成时间", direction: -1 },
  START: { navigatorName: /开始节点/, markerName: /^计划节点 Start/, field: "计划开始时间", direction: 1 },
  MILESTONE: { navigatorName: new RegExp(milestoneName), markerName: new RegExp(`^计划节点 ${milestoneName}`), field: "预期完成时间", direction: 1 },
} as const;

async function sampleViewport(canvas: Locator, anchorId?: string) {
  return canvas.evaluate(async (root, id) => {
    const samples = [];
    for (let frame = 0; frame < 30; frame++) {
      await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
      const start = Number(root.getAttribute("data-viewport-start-ms"));
      const end = Number(root.getAttribute("data-viewport-end-ms"));
      const scroller = root.querySelector<HTMLElement>('[data-testid="time-canvas-scroll"]')!;
      const header = root.querySelector<HTMLElement>('[data-testid^="time-canvas-row-header-"]')!;
      const marker = [...root.querySelectorAll<HTMLElement>("[data-anchor-id]")].find((element) => element.dataset.anchorId === id);
      const rect = marker?.getBoundingClientRect();
      samples.push({ center: (start + end) / 2,
        msPerPixel: (end - start) / (scroller.clientWidth - header.offsetWidth),
        markerX: rect ? rect.x + rect.width / 2 : null,
      });
    }
    return samples;
  }, anchorId);
}

function expectStableViewport(samples: Awaited<ReturnType<typeof sampleViewport>>, before: Awaited<ReturnType<typeof sampleViewport>>[number]) {
  const maximumDriftPx = Math.max(...samples.map((sample) => Math.abs(sample.center - before.center) / before.msPerPixel));
  expect(maximumDriftPx, "编辑节点不能重新定位时间轴").toBeLessThanOrEqual(2);
}

async function centerTime(page: Page, atMs: number) {
  const canvas = page.getByTestId("time-canvas-root");
  await expect.poll(async () => {
    const expectedCenter = await page.getByTestId("time-canvas-scroll").evaluate((element, time) => {
      const root = element.closest<HTMLElement>('[data-testid="time-canvas-root"]')!;
      const header = element.querySelector<HTMLElement>('[data-testid^="time-canvas-row-header-"]')!;
      const start = Number(root.dataset.rangeStartMs);
      const end = Number(root.dataset.rangeEndMs);
      const msPerPixel = (end - start) / (element.scrollWidth - header.offsetWidth);
      const halfViewport = (element.clientWidth - header.offsetWidth) / 2;
      const left = Math.max(0, Math.min((time - start) / msPerPixel - halfViewport, element.scrollWidth - element.clientWidth));
      element.scrollTo({ left, behavior: "instant" });
      return start + (left + halfViewport) * msPerPixel;
    }, atMs);
    const actual = (await sampleViewport(canvas)).at(-1)!;
    return Math.abs(actual.center - expectedCenter) / actual.msPerPixel;
  }).toBeLessThanOrEqual(2);
  // Keep the pointer clear of the narrow layout's sticky action bar.
  await canvas.evaluate((element) => element.scrollIntoView({ block: "center", behavior: "instant" }));
  await sampleViewport(canvas);
}

for (const mode of ["CREATE", "CREATE_REVISION"] as const) {
  for (const width of [1440, 393, 360]) {
    test(`Composer preserves viewport through date edits, drag release and history ${mode} ${width}`, async ({ page, context, baseURL }) => {
      test.setTimeout(120_000);
      await page.setViewportSize({ width, height: width === 1440 ? 1000 : 851 });
      const browserErrors: string[] = [];
      const dialogs: string[] = [];
      let reloadingDraft = false;
      page.on("pageerror", (error) => browserErrors.push(error.message));
      page.on("dialog", async (dialog) => {
        if (reloadingDraft && dialog.type() === "beforeunload") {
          await dialog.accept();
          return;
        }
        dialogs.push(dialog.message());
        await dialog.dismiss();
      });
      const owner = await createAccountPerson(`视图回归 ${randomUUID()}`);
      await grantRole(owner.account.id, "PROJECT_ADMINISTRATOR");
      const now = Date.now();
      const start = isoToShanghaiDateTimeLocal(new Date(now - 14 * DAY_MS));
      const middle = isoToShanghaiDateTimeLocal(new Date(now + 14 * DAY_MS));
      const terminal = isoToShanghaiDateTimeLocal(new Date(now + 70 * DAY_MS));
      await loginAsTestUser(context, baseURL, { openId: owner.openId, name: owner.person.displayName });
      const navigator = page.getByTestId("task-plan-node-navigator");
      if (mode === "CREATE") {
        // The version request starts after client mount; SSR controls can appear earlier.
        await Promise.all([
          page.waitForResponse((response) => new URL(response.url()).pathname === "/api/frontend-version"),
          page.goto("/progress/tasks/new"),
        ]);
        await navigator.getByRole("button", { name: /开始节点/ }).click();
        await page.getByLabel("计划开始时间").fill(start);
        await navigator.getByRole("button", { name: /临时 Milestone/ }).click();
        await page.getByLabel("目标").fill("Terminal");
        await page.getByLabel("完成条件").fill("计划结果");
        await page.getByLabel("预期完成时间").fill(terminal);
        await page.getByRole("button", { name: "添加 Milestone", exact: true }).first().click();
        const inspector = page.getByTestId("task-composer-inspector");
        await inspector.getByLabel("目标").fill(milestoneName);
        await inspector.getByLabel("完成条件").fill("完成条件");
        await inspector.getByLabel("预期完成时间").fill(middle);
        await inspector.getByLabel("验收要求").fill("验收要求");
      } else {
        const draft = await createTaskDraft(actor(owner), {
          title: `修订视图回归 ${randomUUID()}`, description: "隔离测试", team: "重装", techGroup: "电控", priority: "MEDIUM",
          members: [{ personId: owner.person.id, role: "OWNER" }],
          plannedStartAt: shanghaiDateTimeLocalToIso(start),
          milestones: [{ goal: milestoneName, completionCriteria: "完成条件", reviewRequirements: "验收要求", businessDescription: "", expectedCompletedAt: shanghaiDateTimeLocalToIso(middle) }],
          termination: { name: "Terminal", plannedAt: shanghaiDateTimeLocalToIso(terminal), plannedOutcomeCriteria: "计划结果", businessDescription: "" },
          idempotencyKey: `viewport-${randomUUID()}`,
        });
        await activateTask(actor(owner), { taskId: draft.taskId, expectedLockVersion: draft.lockVersion });
        await page.goto(`/progress/tasks/${draft.taskId}`);
        await page.getByRole("link", { name: "发起计划修订" }).click();
        await expect(page.getByTestId("task-composer")).toHaveAttribute("data-composer-mode", mode);
        await navigator.getByRole("button", { name: /开始节点/ }).click();
        await expect(page.getByLabel("计划开始时间")).toHaveAttribute("readonly", "");
      }
      const canvas = page.getByTestId("time-canvas-root");
      const nodes = mode === "CREATE" ? ["TERMINAL", "START", "MILESTONE"] as const : ["TERMINAL", "MILESTONE"] as const;
      for (const node of nodes) {
        const option = nodeOptions[node];
        await navigator.getByRole("button", { name: option.navigatorName }).click();
        const input = page.getByLabel(option.field);
        const original = await input.inputValue();
        const originalMs = Date.parse(shanghaiDateTimeLocalToIso(original));
        await expect.poll(async () => {
          const start = Number(await canvas.getAttribute("data-viewport-start-ms"));
          const end = Number(await canvas.getAttribute("data-viewport-end-ms"));
          return start <= originalMs && originalMs <= end;
        }, { message: "主动选择节点应将它定位到可见时间范围内" }).toBe(true);
        const days = (width === 1440 ? 2 : 1) * option.direction;
        // Leave room for the pointer so this test does not trigger edge auto-scroll.
        await centerTime(page, originalMs + (width === 1440 ? 0 : days * DAY_MS));
        const marker = canvas.getByRole("button", { name: option.markerName });
        await expect(marker).toBeVisible();
        await expect(marker).toHaveAttribute("data-anchor-editable", "true");
        const anchorId = (await marker.getAttribute("data-anchor-id"))!;
        const before = (await sampleViewport(canvas, anchorId)).at(-1)!;
        const box = await marker.boundingBox();
        if (!box) throw new Error("拖动节点不可见");
        const dragPx = days * 40;
        const x = box.x + box.width / 2;
        const y = box.y + 8;
        await page.mouse.move(x, y);
        await page.mouse.down();
        await page.mouse.move(x + dragPx, y, { steps: 8 });
        await expect(canvas.locator('[data-anchor-preview-ids]')).toHaveAttribute("data-anchor-preview-ids", anchorId);
        const previewLabel = await marker.getAttribute("aria-label");
        const during = await sampleViewport(canvas, anchorId);
        expectStableViewport(during, before);
        await page.mouse.up();
        await expect(canvas.locator('[data-anchor-preview-ids]')).toHaveAttribute("data-anchor-preview-ids", "");
        const draggedValue = isoToShanghaiDateTimeLocal(new Date(originalMs + days * DAY_MS));
        await expect(input).toHaveValue(draggedValue);
        await expect(marker).toHaveAttribute("aria-label", previewLabel!);
        const afterDrag = await sampleViewport(canvas, anchorId);
        expectStableViewport(afterDrag, before);
        expect(Math.max(...afterDrag.map((sample) => Math.abs((sample.markerX ?? Infinity) - during.at(-1)!.markerX!))), "松开后节点应留在预览位置").toBeLessThanOrEqual(2);

        await page.getByRole("button", { name: "撤销", exact: true }).click();
        await expect(input).toHaveValue(original);
        expectStableViewport(await sampleViewport(canvas), before);
        await page.getByRole("button", { name: "重做", exact: true }).click();
        await expect(input).toHaveValue(draggedValue);
        expectStableViewport(await sampleViewport(canvas), before);

        // Editing the inspector after browsing must preserve that browsing position too.
        await page.getByTestId("time-canvas-scroll").hover();
        await page.mouse.wheel(node === "TERMINAL" ? -160 : 160, 0);
        const browsed = (await sampleViewport(canvas)).at(-1)!;
        const editedValue = isoToShanghaiDateTimeLocal(new Date(originalMs + (days + 1) * DAY_MS));
        await input.fill(editedValue);
        await expect(input).toHaveValue(editedValue);
        expectStableViewport(await sampleViewport(canvas), browsed);
      }

      if (width === 1440) {
        // Explicit navigation still works when a plan exceeds the three-year logical window.
        await navigator.getByRole("button", { name: /Terminal/ }).click();
        const farMs = now + 5 * 365 * DAY_MS;
        await page.getByLabel("预期完成时间").fill(isoToShanghaiDateTimeLocal(new Date(farMs)));
        await navigator.getByRole("button", { name: /Terminal/ }).click();
        await expect.poll(async () => (await sampleViewport(canvas)).at(-1)!.center).toBeGreaterThan(farMs - 30 * DAY_MS);
        const located = (await sampleViewport(canvas)).at(-1)!;
        await page.getByLabel("预期完成时间").fill(isoToShanghaiDateTimeLocal(new Date(farMs + DAY_MS)));
        expectStableViewport(await sampleViewport(canvas), located);
      }
      await canvas.getByRole("button", { name: "今天", exact: true }).click();
      await expect.poll(async () => Math.abs((await sampleViewport(canvas)).at(-1)!.center - now)).toBeLessThan(DAY_MS);
      const today = (await sampleViewport(canvas)).at(-1)!;
      await canvas.getByRole("button", { name: "月", exact: true }).click();
      await expect(canvas).toHaveAttribute("data-zoom", "MONTH");
      expectStableViewport(await sampleViewport(canvas), today);
      if (mode === "CREATE" && width === 1440) {
        const recoveredTerminal = isoToShanghaiDateTimeLocal(new Date(now + (5 * 365 + 1) * DAY_MS));
        await expect.poll(() => page.evaluate((expected) => Object.keys(localStorage).some((key) => {
          if (!key.startsWith("task-draft:")) return false;
          const draft = JSON.parse(localStorage.getItem(key) ?? "null") as { task?: { milestones?: Array<{ expectedCompletedAt?: string }> } } | null;
          return draft?.task?.milestones?.some((milestone) => milestone.expectedCompletedAt === expected) ?? false;
        }), recoveredTerminal)).toBe(true);
        reloadingDraft = true;
        await page.reload();
        reloadingDraft = false;
        await page.getByRole("button", { name: "恢复草稿", exact: true }).click();
        const recoveredStart = isoToShanghaiDateTimeLocal(new Date(Date.parse(shanghaiDateTimeLocalToIso(start)) + 3 * DAY_MS));
        const expectedCenter = (Date.parse(shanghaiDateTimeLocalToIso(recoveredStart)) + Date.parse(shanghaiDateTimeLocalToIso(recoveredTerminal))) / 2;
        await expect.poll(async () => Math.abs((await sampleViewport(canvas)).at(-1)!.center - expectedCenter)).toBeLessThan(DAY_MS);
      }
      await expectHealthyPage(page);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1)).toBe(true);
      expect(browserErrors).toEqual([]);
      expect(dialogs).toEqual([]);
    });
  }
}
