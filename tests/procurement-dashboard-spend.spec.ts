// @playwright-project ui
import { randomUUID } from "node:crypto";
import { prisma } from "../lib/prisma";
import { statusLabels } from "../lib/permissions-client";
import { procurementSummaryWhere } from "../lib/procurement-visibility";
import { expect, test } from "@playwright/test";
import { buildDashboardChartsData } from "../lib/procurement-dashboard-stats";
import {
  prepareFunctionalFixtures,
  expectHealthyPage,
  expectNoHorizontalOverflow,
  loginAsNormalUser,
  resolveNormalAuthMaterial,
} from "./helpers/functional-fixtures";

test("看板支出统计同时提供已完成与全部已提交口径", () => {
  const now = new Date("2026-07-24T10:00:00.000Z");
  const data = buildDashboardChartsData([
    {
      id: "o1",
      orderNo: "PW-SPEND-1",
      initiatorName: "甲",
      team: "重装",
      techGroup: "电控",
      status: "COMPLETED",
      totalPrice: 100,
      statusEnteredAt: now,
    },
    {
      id: "o2",
      orderNo: "PW-SPEND-2",
      initiatorName: "乙",
      team: "哨兵",
      techGroup: "机械",
      status: "MANAGEMENT_REVIEW",
      totalPrice: 50,
      statusEnteredAt: now,
    },
    {
      id: "o3",
      orderNo: "PW-SPEND-3",
      initiatorName: "丙",
      team: "重装",
      techGroup: "电控",
      status: "DRAFT",
      totalPrice: 999,
      statusEnteredAt: now,
    },
    {
      id: "o4",
      orderNo: "PW-SPEND-4",
      initiatorName: "丁",
      team: "重装",
      techGroup: "电控",
      status: "REJECTED",
      totalPrice: 888,
      statusEnteredAt: now,
    },
  ]);

  expect(data.spendByScope.completed.total).toBe(100);
  expect(data.spendByScope.all.total).toBe(150);
  expect(data.completedTotal).toBe(100);
  expect(data.activeOrderCount).toBe(1);
  expect(data.spendByScope.completed.teamSpending.map((s) => s.label)).toEqual([
    "重装",
  ]);
  expect(data.spendByScope.all.teamSpending.map((s) => s.label).sort()).toEqual(
    ["哨兵", "重装"].sort(),
  );
});

test("采购看板状态分布与通知使用相同的责任人文案", () => {
  const now = new Date("2026-07-24T10:00:00.000Z");
  const statuses = [
    "PENDING_APPLICANT_DOCS",
    "PENDING_FINANCE_REVIEW",
    "PENDING_APPLICANT_CONFIRM",
  ] as const;
  const data = buildDashboardChartsData(
    statuses.map((status, index) => ({
      id: `status-${index}`,
      orderNo: `PW-STATUS-${index}`,
      initiatorName: "测试申请人",
      team: "重装",
      techGroup: "电控",
      status,
      totalPrice: 100,
      statusEnteredAt: now,
    })),
    [],
    "",
    new Map(statuses.map((_, index) => [`status-${index}`, "当前处理人"])),
  );

  expect(data.statusDistribution.map((slice) => slice.label).sort()).toEqual(
    ["待申请人上传凭证", "待报销员处理", "待采购人确认收款"].sort(),
  );
  expect(data.delayRanking.map((row) => row.sublabel).join("\n")).toContain(
    "待报销员处理 · 处理人：当前处理人",
  );
  expect(data.delayRanking.map((row) => row.sublabel).join("\n")).not.toContain(
    "待报销截图",
  );
});

test("采购看板同时显示总支出和已完成支出，切换仅影响图表", async ({ page, context, baseURL }) => {
  const normalAuth = await resolveNormalAuthMaterial();
  await loginAsNormalUser(context, baseURL, normalAuth);
  await page.goto("/procurement/dashboard", { waitUntil: "networkidle" });
  await expect(page.getByTestId("procurement-spend-total-label")).toHaveText("总支出");
  await expect(page.getByText("支出统计口径：全部已提交")).toBeVisible();
  const allText = await page.getByTestId("procurement-spend-total").innerText();
  const completedText = await page.getByTestId("procurement-completed-spend-total").innerText();
  const parseMoney = (text: string) => Number(text.replace(/[¥,\s]/g, ""));
  expect(parseMoney(allText)).toBeGreaterThanOrEqual(parseMoney(completedText));
  await page.getByTestId("procurement-spend-scope").click();
  await page.getByRole("option", { name: "仅已完成" }).click();
  await expect(page.getByTestId("procurement-spend-total")).toHaveText(allText);
  await expect(page.getByTestId("procurement-completed-spend-total")).toHaveText(completedText);
  await expect(page.getByText("支出统计口径：仅已完成")).toBeVisible();
});

test("数据库分组统计覆盖全部订单，拖延排行的八条限制不截断总数和金额", () => {
  const orders = Array.from({ length: 25 }, (_, index) => ({
    id: `rollup-${index}`, orderNo: `PW-ROLLUP-${index}`, initiatorName: index < 20 ? "甲" : "乙",
    team: "重装", techGroup: "电控", status: index < 20 ? "MANAGEMENT_REVIEW" as const : "COMPLETED" as const,
    totalPrice: 7.5, statusEnteredAt: new Date(Date.UTC(2026, 0, index + 1)),
  }));
  const expected = buildDashboardChartsData(orders);
  const grouped = buildDashboardChartsData(orders.slice(0, 8), [], "", new Map(), [
    { team: "重装", initiatorName: "甲", status: "MANAGEMENT_REVIEW", totalPrice: 150, count: 20 },
    { team: "重装", initiatorName: "乙", status: "COMPLETED", totalPrice: 37.5, count: 5 },
  ]);
  expect(grouped).toEqual(expected);
  expect(grouped.statusDistribution).toEqual([expect.objectContaining({ value: 20, amount: 150 })]);
});

test("车组支出展示精确总花费与各组金额，新订单只提供重装选项", async ({ page, context, baseURL }, testInfo) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const auth = await resolveNormalAuthMaterial();
  await loginAsNormalUser(context, baseURL, auth);
  await prepareFunctionalFixtures(auth);
  const user = await prisma.user.findUniqueOrThrow({ where: { openId: auth.openId } });
  const prefix = `HEAVY-UI-${randomUUID()}`;
  await prisma.purchaseOrder.createMany({ data: [
    { orderNo: `${prefix}-done`, initiatorId: user.id, initiatorName: user.name, team: "重装", techGroup: "机械", totalPrice: 12345.67, status: "COMPLETED" },
    { orderNo: `${prefix}-active`, initiatorId: user.id, initiatorName: user.name, team: "重装", techGroup: "机械", totalPrice: 987.65, status: "MANAGEMENT_REVIEW" },
  ] });
  const money = (value: number) => `¥${value.toLocaleString("zh-CN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  try {
    await page.goto("/procurement/dashboard", { waitUntil: "networkidle" });
    const chart = page.getByTestId("procurement-team-spending");
    for (const width of [1440, 393, 360]) {
      await page.setViewportSize({ width, height: width === 1440 ? 1000 : 851 });
      for (const scope of ["completed", "all"] as const) {
        await page.getByTestId("procurement-spend-scope").click();
        await page.getByRole("option", { name: scope === "completed" ? "仅已完成" : "全部已提交", exact: true }).click();
        const rows = await prisma.purchaseOrder.groupBy({ by: ["team"], where: scope === "completed" ? { OR: [{ status: "COMPLETED" }, { status: "REIMBURSEMENT_CLOSED", reimbursementClosedCountsAsCompleted: true }] } : procurementSummaryWhere(), _sum: { totalPrice: true } });
        const total = rows.reduce((sum, row) => sum + (row._sum.totalPrice ?? 0), 0);
        const heavy = rows.find((row) => row.team === "重装")!._sum.totalPrice!;
        await expect(chart.getByTestId("procurement-team-spend-total")).toHaveText(`总花费：${money(total)}`);
        const row = chart.getByRole("listitem").filter({ has: page.getByText("重装", { exact: true }) });
        await expect(row).toContainText(money(heavy));
        await expect(row).toContainText(`${((heavy / total) * 100).toFixed(1)}%`);
        await expectHealthyPage(page);
        await expectNoHorizontalOverflow(page);
      }
      const statusChart = page.getByTestId("procurement-status-distribution");
      const active = await prisma.purchaseOrder.groupBy({ by: ["status"], where: { status: { notIn: ["DRAFT", "REJECTED", "COMPLETED", "REIMBURSEMENT_CLOSED"] } }, _sum: { totalPrice: true }, _count: { _all: true } });
      for (const status of active) {
        const row = statusChart.getByRole("listitem").filter({ hasText: statusLabels[status.status] });
        await expect(row).toContainText(`${status._count._all} 单 · ${money(status._sum.totalPrice ?? 0)}`);
      }
      await expectNoHorizontalOverflow(page);
      await page.screenshot({ path: testInfo.outputPath(`team-spending-${width}.png`), animations: "disabled" });
    }
    await page.goto("/procurement/new", { waitUntil: "networkidle" });
    await page.getByText("请选择车组", { exact: true }).click();
    await expect(page.getByRole("option", { name: "重装", exact: true })).toBeVisible();
    await expect(page.getByRole("option", { name: /^(英雄|工程)$/ })).toHaveCount(0);
    await page.getByRole("option", { name: "重装", exact: true }).click();
    expect(errors).toEqual([]);
  } finally {
    await prisma.purchaseOrder.deleteMany({ where: { orderNo: { startsWith: prefix } } });
  }
});


test("关闭报销按选择计入总支出与已完成支出", () => {
  const data = buildDashboardChartsData([false, true].map((counted, index) => ({
    id: `closed-${index}`, orderNo: `CLOSED-${index}`, initiatorName: "采购人",
    team: "重装", techGroup: "机械", status: "REIMBURSEMENT_CLOSED" as const,
    reimbursementClosedCountsAsCompleted: counted, totalPrice: counted ? 100 : 500,
    statusEnteredAt: new Date(),
  })));
  expect(data.spendByScope.completed.total).toBe(100);
  expect(data.spendByScope.all.total).toBe(100);
  expect(data.activeOrderCount).toBe(0);
});
