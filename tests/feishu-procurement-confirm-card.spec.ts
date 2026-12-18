// @playwright-project node-db
import { expect, test } from "@playwright/test";
import {
  buildClosedProcurementCardKitCard,
  buildProcurementCardKitCard,
  supportsProcurementCardConfirm,
} from "../lib/feishu-procurement-card";
import { handleFeishuCardAction } from "../lib/feishu-card-action-handler";
import { prisma } from "../lib/prisma";
import {
  prepareFunctionalFixtures,
  resolveNormalAuthMaterial,
} from "./helpers/functional-fixtures";

test("待报销员处理卡片包含明确状态、发票与清单区域", () => {
  const card = buildProcurementCardKitCard(
    {
      id: "order-1",
      orderNo: "PO-20260702-0001",
      initiatorName: "张宇山",
      totalPrice: 0,
      status: "PENDING_FINANCE_REVIEW",
      team: "步兵",
      techGroup: "电控",
    },
    {
      applicantAttachments: [
        { label: "发票", imgKey: "img_v3_invoice_key" },
        {
          label: "采购清单",
          viewUrl: "https://example.com/uploads/list.docx",
        },
      ],
    },
  );

  const serialized = JSON.stringify(card);
  expect(serialized).toContain("发票与清单");
  expect(serialized).toContain("当前状态**：待报销员处理");
  expect(serialized).toContain("img_v3_invoice_key");
  expect(serialized).toContain("点击查看附件");
  expect(serialized).toContain("请核对下方发票与清单");
  expect(serialized).not.toContain("请打开详情页查看发票与清单");
});

test("待采购人确认收款卡片展示明确状态和 PDF 截图链接", () => {
  const card = buildProcurementCardKitCard(
    {
      id: "order-1",
      orderNo: "PO-001",
      initiatorName: "测试用户",
      totalPrice: 100,
      status: "PENDING_APPLICANT_CONFIRM",
      team: "重装",
      techGroup: "RM",
      screenshotPath: "/uploads/order-1/screenshot.pdf",
    },
    {
      screenshotIsPdf: true,
      screenshotViewUrl: "https://example.com/uploads/screenshot.pdf",
    },
  );

  const serialized = JSON.stringify(card);
  expect(serialized).toContain("当前状态**：待采购人确认收款");
  expect(serialized).toContain("点击查看 PDF");
  expect(serialized).not.toContain("见上方文件消息");
});

test("操作完成后卡片变为只读，隐藏审批按钮", () => {
  const card = buildClosedProcurementCardKitCard(
    {
      id: "order-1",
      orderNo: "PO-001",
      initiatorName: "测试用户",
      totalPrice: 100,
      status: "MANAGEMENT_REVIEW",
      team: "重装",
      techGroup: "RM",
    },
    "管理审核已通过",
  );

  const serialized = JSON.stringify(card);
  expect(serialized).toContain("处理结果");
  expect(serialized).toContain("管理审核已通过");
  expect(serialized).toContain("查看详情");
  expect(serialized).not.toContain("approve_btn");
  expect(serialized).not.toContain("reject_btn");
  expect(serialized).not.toContain("确认已收款");
});

test("待采购人确认收款卡片包含确认已收款按钮与报销截图区域", () => {
  const card = buildProcurementCardKitCard(
    {
      id: "order-1",
      orderNo: "PO-001",
      initiatorName: "测试用户",
      totalPrice: 100,
      status: "PENDING_APPLICANT_CONFIRM",
      team: "重装",
      techGroup: "RM",
      screenshotPath: "/uploads/order-1/screenshot.png",
    },
    {
      screenshotImgKey: "img_v3_test_key",
    },
  );

  const serialized = JSON.stringify(card);
  expect(supportsProcurementCardConfirm("PENDING_APPLICANT_CONFIRM")).toBe(true);
  expect(serialized).toContain("确认已收款");
  expect(serialized).toContain("procurement_confirm_receipt");
  expect(serialized).toContain("img_v3_test_key");
  expect(serialized).toContain("报销截图");
});

test("飞书确认已收款卡片回调可将订单标记为已完成", async () => {
  const normalAuth = await resolveNormalAuthMaterial();
  const fixtures = await prepareFunctionalFixtures(normalAuth);
  const order = await prisma.purchaseOrder.findUniqueOrThrow({
    where: { id: fixtures.reimbursementOrderId },
    select: {
      id: true,
      status: true,
      totalPrice: true,
      initiator: { select: { openId: true, unionId: true } },
    },
  });

  if (order.status !== "PENDING_APPLICANT_CONFIRM") {
    await prisma.purchaseOrder.update({
      where: { id: order.id },
      data: {
        status: "PENDING_APPLICANT_CONFIRM",
        screenshotPath: "/uploads/playwright-screenshot.png",
        invoicePaths: '["/uploads/playwright-invoice.png"]',
        listDocPath: "/uploads/playwright-list.docx",
      },
    });
  }
  expect(order.initiator.unionId).toBeTruthy();

  const legacyResult = await handleFeishuCardAction({
    operator: { open_id: order.initiator.openId, union_id: order.initiator.unionId ?? undefined },
    action: { value: { action: "procurement_confirm_reimbursement", orderId: order.id } },
  }, { botKind: "approval" });
  expect(JSON.stringify(legacyResult)).toContain("款项实际到账");
  expect((await prisma.purchaseOrder.findUniqueOrThrow({ where: { id: order.id } })).status).toBe("PENDING_APPLICANT_CONFIRM");

  const result = await handleFeishuCardAction(
    {
      operator: {
        open_id: "ou_playwright_approval_bot_operator",
        union_id: order.initiator.unionId ?? undefined,
        name: "Playwright 普通用户",
      },
      action: {
        value: {
          action: "procurement_confirm_receipt",
          orderId: order.id,
          totalPrice: String(order.totalPrice),
        },
      },
    },
    { botKind: "approval" },
  );

  expect(JSON.stringify(result)).toContain("完成");
  expect(JSON.stringify(result)).toContain('"card"');
  expect(JSON.stringify(result)).not.toContain("确认已收款");
  expect(JSON.stringify(result)).not.toContain("confirm_btn");
  await expect
    .poll(async () => {
      const latest = await prisma.purchaseOrder.findUniqueOrThrow({
        where: { id: order.id },
        select: { status: true },
      });
      return latest.status;
    })
    .toBe("COMPLETED");
  const confirmed = await prisma.purchaseOrder.findUniqueOrThrow({ where: { id: order.id } });
  expect(confirmed.receiptConfirmedAt).not.toBeNull();
  expect(await prisma.domainAuditEvent.findFirst({ where: { entityId: order.id, action: "procurement.receipt.confirmed" } })).toMatchObject({ source: "FEISHU" });
  const outsiderResult = await handleFeishuCardAction({
    operator: { open_id: fixtures.otherOpenId },
    action: { value: { action: "procurement_confirm_receipt", orderId: order.id, totalPrice: String(order.totalPrice) } },
  }, { botKind: "notification" });
  expect(JSON.stringify(outsiderResult)).toContain("只有采购人可以确认收款");
  expect(JSON.stringify(outsiderResult)).not.toContain('"card"');
  // Keep the following mail-outbox tests independent of this completion event.
  await prisma.notificationOutbox.deleteMany({ where: { eventKey: { startsWith: `procurement:order:${order.id}:COMPLETED:` } } });
});
