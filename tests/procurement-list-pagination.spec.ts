// @playwright-project ui
import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import { prisma } from "../lib/prisma";
import { resolveFeishuIdentityForUser } from "../lib/project-management/identity";
import { expectHealthyPage, expectNoHorizontalOverflow, loginAsTestUser } from "./helpers/functional-fixtures";

test("采购订单分页保留状态筛选、后页草稿操作和明细，停用与跨账号不扩大权限", async ({ context, page, baseURL }) => {
  const suffix = randomUUID();
  const user = { openId: `ou_list_page_${suffix}`, name: "分页采购人" };
  const otherUser = { openId: `ou_list_other_${suffix}`, name: "其他分页采购人" };
  const [identity, other] = await Promise.all([
    resolveFeishuIdentityForUser(user), resolveFeishuIdentityForUser(otherUser),
  ]);
  const marker = `PW-LIST-${suffix}`;
  const now = Date.now();
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const orders = await Promise.all(Array.from({ length: 23 }, (_, index) => prisma.purchaseOrder.create({ data: {
    orderNo: `${marker}-${String(index).padStart(2, "0")}`,
    initiatorId: identity.reimbursementUser.id, initiatorName: user.name,
    team: "重装", techGroup: "电控", status: "DRAFT", totalPrice: 12,
    createdAt: new Date(now - index * 1_000),
    items: { create: {
      name: `分页明细-${index}-${"长名称".repeat(20)}`, spec: "窄屏完整规格".repeat(10),
      quantity: 2, unitPrice: 6, purchaseLink: "https://example.com/item",
    } },
  } })));
  const otherOrder = await prisma.purchaseOrder.create({ data: {
    orderNo: `${marker}-OTHER`, initiatorId: other.reimbursementUser.id,
    initiatorName: otherUser.name, team: "重装", techGroup: "电控", status: "DRAFT",
  } });
  try {
    await loginAsTestUser(context, baseURL, user);
    for (const width of [1440, 393, 360]) {
      await page.setViewportSize({ width, height: width === 1440 ? 1000 : 851 });
      await page.goto("/procurement/list?status=DRAFT");
      await expect(page.locator('[data-testid^="procurement-order-"]')).toHaveCount(20);
      await expect(page.getByLabel("订单状态", { exact: true })).toHaveValue("DRAFT");
      await expect(page.getByText("共 23 条", { exact: true })).toBeVisible();
      const pagination = page.getByRole("navigation", { name: "采购订单分页" });
      await expect(pagination).toContainText("第 1 / 2 页");
      await expect(page.getByTestId(`procurement-order-${otherOrder.id}`)).toHaveCount(0);
      await pagination.getByRole("link", { name: "下一页订单" }).click();
      await expect(page).toHaveURL(/status=DRAFT&page=2/);
      await expect(page.locator('[data-testid^="procurement-order-"]')).toHaveCount(3);
      await expect(pagination).toContainText("第 2 / 2 页");
      await expect(pagination.getByRole("link", { name: "下一页订单" })).toHaveCount(0);
      const last = orders[22]!;
      const row = page.getByTestId(`procurement-order-${last.id}`);
      await expect(row.getByRole("link", { name: "继续编辑" })).toBeVisible();
      await expect(row.getByRole("button", { name: "提交申请", exact: true })).toBeVisible();
      await expect(row.getByRole("button", { name: "删除订单", exact: true })).toHaveCount(0);
      await row.getByRole("button", { name: `展开 ${last.orderNo} 明细` }).click();
      await expect(page.getByRole("table", { name: `${last.orderNo} 采购明细`, exact: true }))
        .toContainText("分页明细-22-");
      await expectNoHorizontalOverflow(page);
      await expectHealthyPage(page);
    }

    const last = orders[22]!;
    await page.getByTestId(`procurement-order-${last.id}`).getByRole("link", { name: last.orderNo, exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`/procurement/${last.id}$`));
    await expect(page.getByRole("table", { name: "采购明细", exact: true })).toContainText("分页明细-22-");
    await page.goto("/procurement/list?status=DRAFT&page=2");
    await page.getByTestId(`procurement-order-${last.id}`).getByRole("link", { name: "继续编辑" }).click();
    await expect(page.getByLabel("物品名称", { exact: true })).toHaveValue(`分页明细-22-${"长名称".repeat(20)}`);
    await expectHealthyPage(page);

    await page.goto("/procurement/list?status=DRAFT&page=999999");
    await expect(page.getByRole("navigation", { name: "采购订单分页" })).toContainText("第 2 / 2 页");
    await prisma.person.update({ where: { id: identity.person.id }, data: { status: "INACTIVE" } });
    await page.reload();
    const inactiveRow = page.getByTestId(`procurement-order-${last.id}`);
    await expect(inactiveRow).toBeVisible();
    await expect(inactiveRow.getByRole("link", { name: "继续编辑" })).toHaveCount(0);
    await expect(inactiveRow.getByRole("button", { name: "提交申请", exact: true })).toHaveCount(0);
    await loginAsTestUser(context, baseURL, otherUser);
    await page.goto("/procurement/list?status=DRAFT&page=2");
    await expect(page.getByText("共 1 条", { exact: true })).toBeVisible();
    await expect(page.getByTestId(`procurement-order-${otherOrder.id}`)).toBeVisible();
    await expect(page.getByTestId(`procurement-order-${last.id}`)).toHaveCount(0);
    expect(await prisma.purchaseOrder.count({ where: { id: { in: orders.map((order) => order.id) }, status: "DRAFT" } })).toBe(23);
    expect(errors).toEqual([]);
  } finally {
    await prisma.purchaseOrder.deleteMany({ where: { id: { in: [...orders.map((order) => order.id), otherOrder.id] } } });
  }
});
