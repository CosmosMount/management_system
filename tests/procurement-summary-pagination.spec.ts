// @playwright-project ui
import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import * as XLSX from "xlsx";
import { prisma } from "../lib/prisma";
import { procurementSummaryWhere } from "../lib/procurement-visibility";
import { getSummaryPage, getSummaryExportRows, parseSummaryFilter, SUMMARY_PAGE_SIZE } from "../lib/procurement-summary-query";
import type { SummaryRow } from "../lib/procurement-summary-types";
import { ensureFallbackAdminFixture, expectHealthyPage, expectNoHorizontalOverflow, loginAsAdminUser } from "./helpers/functional-fixtures";

test("采购汇总按服务端分页筛选，完整合计与导出不随页截断", async ({ context, page, baseURL }) => {
  await ensureFallbackAdminFixture();
  const user = await prisma.user.findUniqueOrThrow({ where: { openId: "ou_playwright_admin" } });
  const marker = `PW-SUMMARY-${randomUUID()}`;
  const orders = await Promise.all((["PURCHASE_APPROVED", "DRAFT", "REJECTED"] as const).map((status) => prisma.purchaseOrder.create({
    data: {
      orderNo: `${marker}-${status}`, initiatorId: user.id, initiatorName: "汇总分页测试",
      team: "重装", techGroup: "电控", status, totalPrice: 43 * 7.5,
      items: { create: Array.from({ length: status === "PURCHASE_APPROVED" ? 43 : 1 }, (_, index) => ({
        name: `${marker}-${status}-${index}`, spec: "分页规格", quantity: 3, unitPrice: 2.5,
      })) },
    },
  })));
  for (const [team, techGroup, itemCount] of [["重装", "机械", 3], ["哨兵", "电控", 2]] as const) {
    orders.push(await prisma.purchaseOrder.create({ data: {
      orderNo: `${marker}-${team}-${techGroup}`, initiatorId: user.id, initiatorName: "汇总分页测试",
      team, techGroup, status: "COMPLETED", totalPrice: itemCount * 7.5,
      items: { create: Array.from({ length: itemCount }, (_, index) => ({
        name: `${marker}-${team}-${techGroup}-${index}`, spec: "跨组导出", quantity: 3, unitPrice: 2.5,
      })) },
    } }));
  }
  try {
    const filter = { team: "重装", techGroup: "电控", page: 1 };
    const expected = await prisma.purchaseItem.findMany({ where: { order: { team: filter.team, techGroup: filter.techGroup, ...procurementSummaryWhere() } }, select: { quantity: true, unitPrice: true } });
    const first = await getSummaryPage(filter);
    const second = await getSummaryPage({ ...filter, page: 2 });
    expect(first.rows).toHaveLength(SUMMARY_PAGE_SIZE);
    expect(first.count).toBe(expected.length);
    expect(first.grandTotal).toBeCloseTo(expected.reduce((sum, item) => sum + item.quantity * item.unitPrice, 0), 8);
    expect(second.grandTotal).toBe(first.grandTotal);
    expect(new Set(first.rows.map((row) => row.itemName)).has(second.rows[0].itemName)).toBe(false);
    const last = await getSummaryPage({ ...filter, page: 1_000_000 });
    expect(last.page).toBe(last.pageCount);
    expect(last.rows.length).toBeGreaterThan(0);
    expect(parseSummaryFilter({ page: "NaN", team: "invalid", techGroup: ["电控", "invalid"] })).toEqual({ team: "", techGroup: "电控", page: 1 });
    const teamExport = await getSummaryExportRows("重装");
    expect(teamExport.filter((row) => row.itemName.startsWith(marker))).toHaveLength(46);

    await loginAsAdminUser(context, baseURL);
    const allResponse = await context.request.get("/api/procurement/summary?page=2&techGroup=电控");
    expect(allResponse.status()).toBe(200);
    expect(allResponse.headers()["cache-control"]).toBe("private, no-store");
    expect(allResponse.headers()["server-timing"]).toMatch(/auth;dur=.*query;dur=.*serialize;dur=.*total;dur=/);
    const allExport = await allResponse.json() as { rows: SummaryRow[] };
    const allFixtureRows = allExport.rows.filter((row) => row.itemName.startsWith(marker));
    expect(allFixtureRows).toHaveLength(48);
    expect(allFixtureRows.reduce((sum, row) => sum + row.lineTotal, 0)).toBe(48 * 7.5);
    expect(new Set(allFixtureRows.map((row) => row.techGroup))).toEqual(new Set(["电控", "机械"]));
    expect(allFixtureRows.every((row) => row.status !== "DRAFT" && row.status !== "REJECTED")).toBe(true);
    const teamResponse = await context.request.get("/api/procurement/summary?team=重装&techGroup=电控&page=2");
    expect(teamResponse.status()).toBe(200);
    expect(teamResponse.headers()["cache-control"]).toBe("private, no-store");
    const teamPayload = await teamResponse.json() as { rows: SummaryRow[] };
    expect(teamPayload.rows.every((row) => row.team === "重装")).toBe(true);
    const teamFixtureRows = teamPayload.rows.filter((row) => row.itemName.startsWith(marker));
    expect(teamFixtureRows).toHaveLength(46);
    expect(teamFixtureRows.reduce((sum, row) => sum + row.lineTotal, 0)).toBe(46 * 7.5);
    await page.goto(`/procurement/summary?team=${encodeURIComponent(filter.team)}&techGroup=${encodeURIComponent(filter.techGroup)}`);
    const table = page.getByRole("table", { name: "采购明细汇总", exact: true });
    await expect(table.locator("tbody tr")).toHaveCount(SUMMARY_PAGE_SIZE);
    const firstText = await table.locator("tbody tr").first().innerText();
    await page.getByRole("button", { name: "下一页", exact: true }).click();
    await expect(page).toHaveURL(/page=2/);
    await expect(table.locator("tbody tr").first()).not.toHaveText(firstText);
    await expect(page.getByRole("navigation", { name: "采购明细分页" })).toContainText(`共 ${expected.length} 条`);
    for (const width of [1440, 393, 360]) {
      await page.setViewportSize({ width, height: width === 1440 ? 1000 : 851 });
      await expectNoHorizontalOverflow(page);
      await expect(page.getByRole("button", { name: "导出该车组 BOM" })).toBeVisible();
    }
    const downloadPromise = page.waitForEvent("download");
    await page.getByRole("button", { name: "导出该车组 BOM" }).click();
    const download = await downloadPromise;
    const file = await download.path();
    expect(file).toBeTruthy();
    const workbook = XLSX.readFile(file!);
    const exported = XLSX.utils.sheet_to_json<{ 物品名称: string }>(workbook.Sheets[workbook.SheetNames[0]]);
    expect(exported.filter((row) => row.物品名称.startsWith(marker))).toHaveLength(46);
    await expectHealthyPage(page);
    const invalid = await context.request.get("/api/procurement/summary?team=invalid");
    expect(invalid.status()).toBe(400);
    expect(invalid.headers()["cache-control"]).toContain("no-store");
    await context.clearCookies();
    const anonymous = await context.request.get("/api/procurement/summary", { maxRedirects: 0 });
    expect([302, 307, 401]).toContain(anonymous.status());
  } finally {
    await prisma.purchaseOrder.deleteMany({ where: { id: { in: orders.map((order) => order.id) } } });
  }
});
