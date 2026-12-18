// @playwright-project ui
import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import { prisma } from "../lib/prisma";
import { resolveFeishuIdentityForUser } from "../lib/project-management/identity";
import { saveProcurementReimburser } from "../lib/procurement-reimburser";
import { expectHealthyPage, expectNoHorizontalOverflow, loginAsTestUser } from "./helpers/functional-fixtures";

test("采购人选择普通成员并更换为自己，旧报销员的页面提交被拒绝，自己可上传截图", async ({ page, context, baseURL }) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const ownerUser = { openId: `ou_self_${randomUUID()}`, name: "采购人自选回归" };
  const targetUser = { openId: `ou_chosen_${randomUUID()}`, name: `指定成员${"长姓名".repeat(12)}` };
  const owner = await resolveFeishuIdentityForUser(ownerUser);
  const target = await resolveFeishuIdentityForUser(targetUser);
  const order = await prisma.purchaseOrder.create({ data: {
    orderNo: `ASSIGN-UI-${randomUUID()}`, initiatorId: owner.reimbursementUser.id, initiatorName: ownerUser.name,
    team: "重装", techGroup: "电控", status: "PENDING_FINANCE_REVIEW",
  } });
  await loginAsTestUser(context, baseURL, ownerUser);
  await page.goto(`/procurement/${order.id}`, { waitUntil: "networkidle" });
  await expect(page.getByText("待采购人指定", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "上传截图", exact: true })).toHaveCount(0);
  for (const width of [1440, 393, 360]) {
    await page.setViewportSize({ width, height: width === 1440 ? 1000 : 851 });
    await page.getByRole("button", { name: "指定报销员", exact: true }).click();
    await expect(page.getByRole("button", { name: "保存报销员", exact: true })).toBeDisabled();
    const picker = page.getByRole("combobox", { name: "报销员", exact: true });
    await picker.fill("没有匹配的报销员");
    await expect(page.getByText("没有匹配项。", { exact: true })).toBeVisible();
    await picker.fill(targetUser.name);
    await page.getByRole("option", { name: targetUser.name, exact: true }).click();
    await expectNoHorizontalOverflow(page);
    if (width !== 360) {
      await page.getByRole("dialog").getByRole("button", { name: "Close", exact: true }).click();
      await expect(page.getByRole("dialog")).toHaveCount(0);
    }
  }
  const outgoing = page.waitForRequest((request) => request.method() === "POST" &&
    Boolean(request.headers()["next-action"]) && Boolean(request.postData()?.includes('"start":false')));
  await page.getByRole("button", { name: "保存报销员", exact: true }).click();
  const assignmentRequest = await outgoing;
  await expect.poll(async () => (await prisma.purchaseOrder.findUniqueOrThrow({ where: { id: order.id } })).reimbursementAccountId).toBe(target.account.id);
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expectHealthyPage(page);

  await loginAsTestUser(context, baseURL, targetUser);
  const replay = await context.request.post(assignmentRequest.url(), {
    headers: { "next-action": assignmentRequest.headers()["next-action"], "content-type": assignmentRequest.headers()["content-type"], origin: baseURL! },
    data: assignmentRequest.postData()!,
  });
  expect(await replay.text()).toContain("只有采购人可以指定报销员");
  await page.goto(`/procurement/${order.id}`, { waitUntil: "networkidle" });
  await expect(page.getByRole("button", { name: "更换报销员", exact: true })).toHaveCount(0);
  await page.getByRole("button", { name: "上传截图", exact: true }).click();
  const screenshot = { name: "screenshot.png", mimeType: "image/png", buffer: Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/p9sAAAAASUVORK5CYII=", "base64") };
  await page.getByLabel("报销截图或文件", { exact: true }).setInputFiles(screenshot);
  const current = await prisma.purchaseOrder.findUniqueOrThrow({ where: { id: order.id } });
  await saveProcurementReimburser(ownerUser.openId, { orderId: order.id, accountId: owner.account.id, expectedUpdatedAt: current.updatedAt.toISOString(), start: false });
  await page.getByRole("dialog", { name: "报销截图", exact: true }).getByRole("button", { name: "提交", exact: true }).click();
  await expect(page.getByText("无报销操作权限", { exact: true })).toBeVisible();
  expect((await prisma.purchaseOrder.findUniqueOrThrow({ where: { id: order.id } })).screenshotPath).toBeNull();

  await loginAsTestUser(context, baseURL, ownerUser);
  await page.goto(`/procurement/${order.id}`, { waitUntil: "networkidle" });
  await page.getByRole("button", { name: "上传截图", exact: true }).click();
  await page.getByLabel("报销截图或文件", { exact: true }).setInputFiles(screenshot);
  await page.getByRole("dialog", { name: "报销截图", exact: true }).getByRole("button", { name: "提交", exact: true }).click();
  await expect.poll(async () => (await prisma.purchaseOrder.findUniqueOrThrow({ where: { id: order.id } })).status).toBe("PENDING_APPLICANT_CONFIRM");
  await expect(page.getByRole("button", { name: "更换报销员", exact: true })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "确认收款", exact: true })).toBeVisible();
  await expectNoHorizontalOverflow(page);
  await expectHealthyPage(page);
  expect(errors).toEqual([]);
});
