// @playwright-project ui
import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import { prisma } from "../lib/prisma";
import { resolveFeishuIdentityForUser } from "../lib/project-management/identity";
import { expectHealthyPage, expectNoHorizontalOverflow, loginAsTestUser } from "./helpers/functional-fixtures";

test("采购人在详情与列表确认收款，未到账可取消，非采购人无法代确认", async ({ page, context, baseURL }, testInfo) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const ownerUser = { openId: `ou_receipt_ui_${randomUUID()}`, name: "收款采购人" };
  const otherUser = { openId: `ou_receipt_ui_other_${randomUUID()}`, name: "指定报销员" };
  const owner = await resolveFeishuIdentityForUser(ownerUser);
  const other = await resolveFeishuIdentityForUser(otherUser);
  const order = await prisma.purchaseOrder.create({ data: {
    orderNo: `RECEIPT-UI-${randomUUID()}`, initiatorId: owner.reimbursementUser.id, initiatorName: ownerUser.name,
    team: "重装", techGroup: "电控", status: "PENDING_APPLICANT_CONFIRM", totalPrice: 123.45,
    reimbursementAccountId: other.account.id, invoicePaths: '["/uploads/receipt-invoice.png"]',
    listDocPath: "/uploads/receipt-list.docx", screenshotPath: "/uploads/receipt-screenshot.png",
    items: { create: { name: "长名称采购明细".repeat(10), spec: "收款确认规格".repeat(8), quantity: 1, unitPrice: 123.45 } },
  } });
  await loginAsTestUser(context, baseURL, otherUser);
  await page.goto(`/procurement/${order.id}`, { waitUntil: "networkidle" });
  await expect(page.getByRole("button", { name: "确认收款", exact: true })).toHaveCount(0);

  await loginAsTestUser(context, baseURL, ownerUser);
  await page.goto(`/procurement/${order.id}`, { waitUntil: "networkidle" });
  await expect(page.getByText("待采购人确认收款", { exact: true })).toBeVisible();
  for (const width of [1440, 393, 360]) {
    await page.setViewportSize({ width, height: width === 1440 ? 1000 : 851 });
    await page.mouse.move(0, 0);
    const trigger = page.getByRole("button", { name: "确认收款", exact: true });
    await expect(trigger).toHaveCSS("background-color", "rgb(43, 99, 235)");
    await expect(trigger).toHaveCSS("color", "rgb(255, 255, 255)");
    await expect(trigger).toHaveCSS("font-size", "13px");
    await trigger.hover();
    await expect(trigger).toHaveCSS("color", "rgb(255, 255, 255)");
    await trigger.focus();
    await expect(trigger).toBeFocused();
    await expect(trigger).toHaveCSS("color", "rgb(255, 255, 255)");
    await trigger.click();
    const dialog = page.getByRole("dialog", { name: "确认收款", exact: true });
    await expect(dialog.getByText(/款项已全部实际到账/)).toBeVisible();
    const confirm = dialog.getByRole("button", { name: "确认已收款，完成报销", exact: true });
    await expect(confirm).toBeVisible();
    await expect(confirm).toHaveCSS("color", "rgb(255, 255, 255)");
    await expectNoHorizontalOverflow(page);
    await page.screenshot({ path: testInfo.outputPath(`receipt-confirm-${width}.png`), animations: "disabled" });
    await dialog.getByRole("button", { name: "Close", exact: true }).click();
    await expect(dialog).toHaveCount(0);
    expect(await prisma.purchaseOrder.findUniqueOrThrow({ where: { id: order.id } })).toMatchObject({ status: "PENDING_APPLICANT_CONFIRM", receiptConfirmedAt: null });
  }

  await page.getByRole("button", { name: "确认收款", exact: true }).click();
  await prisma.purchaseOrder.update({ where: { id: order.id }, data: { totalPrice: 200, items: { updateMany: { where: { orderId: order.id }, data: { unitPrice: 200 } } } } });
  await page.getByRole("dialog", { name: "确认收款", exact: true }).getByRole("button", { name: "确认已收款，完成报销", exact: true }).click();
  await expect(page.getByText("报销金额已更新，请刷新后重新核对收款金额", { exact: true })).toBeVisible();
  expect((await prisma.purchaseOrder.findUniqueOrThrow({ where: { id: order.id } })).receiptConfirmedAt).toBeNull();
  await page.getByRole("dialog", { name: "确认收款", exact: true }).getByRole("button", { name: "Close", exact: true }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);

  await page.goto("/procurement/list?status=PENDING_APPLICANT_CONFIRM", { waitUntil: "networkidle" });
  const row = page.getByRole("row", { includeHidden: true }).filter({ has: page.getByRole("link", { name: order.orderNo, exact: true, includeHidden: true }) });
  await expect(row.getByRole("button", { name: "确认收款", exact: true })).toHaveCSS("color", "rgb(255, 255, 255)");
  await row.getByRole("button", { name: "确认收款", exact: true }).click();
  let releaseConfirmation!: () => void;
  const confirmationGate = new Promise<void>((resolve) => { releaseConfirmation = resolve; });
  await page.route("**/procurement/list?status=PENDING_APPLICANT_CONFIRM", async (route) => {
    if (route.request().method() === "POST") await confirmationGate;
    await route.continue();
  });
  const outgoing = page.waitForRequest((request) => request.method() === "POST" && Boolean(request.headers()["next-action"]) && Boolean(request.postData()?.includes(order.id)));
  await page.getByRole("dialog", { name: "确认收款", exact: true }).getByRole("button", { name: "确认已收款，完成报销", exact: true }).click();
  try {
    const pending = page.getByRole("dialog", { name: "确认收款", exact: true }).getByRole("button", { name: "确认中…", exact: true });
    await expect(pending).toBeDisabled();
    await expect(pending).toHaveCSS("color", "rgb(255, 255, 255)");
    const disabledTrigger = row.getByRole("button", { name: "确认收款", exact: true, includeHidden: true });
    await expect(disabledTrigger).toBeDisabled();
    await expect(disabledTrigger).toHaveCSS("color", "rgb(255, 255, 255)");
  } finally {
    releaseConfirmation();
  }
  const request = await outgoing;
  await expect.poll(async () => (await prisma.purchaseOrder.findUniqueOrThrow({ where: { id: order.id } })).status).toBe("COMPLETED");
  const saved = await prisma.purchaseOrder.findUniqueOrThrow({ where: { id: order.id } });
  expect(saved.receiptConfirmedAt).not.toBeNull();
  await page.goto(`/procurement/${order.id}`, { waitUntil: "networkidle" });
  await expect(page.getByRole("button", { name: "确认收款", exact: true })).toHaveCount(0);
  await expect(page.getByText("收款确认时间", { exact: true })).toBeVisible();
  await expect(page.getByText("尚未确认收款", { exact: true })).toHaveCount(0);
  await expectHealthyPage(page);
  await expectNoHorizontalOverflow(page);

  await loginAsTestUser(context, baseURL, otherUser);
  const replay = await context.request.post(request.url(), {
    headers: { "next-action": request.headers()["next-action"], "content-type": request.headers()["content-type"], origin: baseURL! },
    data: request.postData()!,
  });
  expect(await replay.text()).toContain("只有采购人可以确认收款");
  expect((await prisma.purchaseOrder.findUniqueOrThrow({ where: { id: order.id } })).receiptConfirmedAt).toEqual(saved.receiptConfirmedAt);
  expect(errors).toEqual([]);
});
