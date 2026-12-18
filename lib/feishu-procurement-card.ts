import type { OrderStatus } from "@prisma/client";
import { buildAppUrl } from "@/lib/app-origin";
import type { OrderCardPayload } from "@/lib/procurement-notification-contract";
import type { ApplicantAttachmentCardItem } from "@/lib/feishu-procurement-card-assets";
import {
  buildOrderItemsTableElement,
  formatOrderItemsPlainList,
} from "@/lib/feishu-order-items-md";
import { statusLabels } from "@/lib/permissions-client";
import { routes } from "@/lib/routes";

type CardOptions = {
  headerTitle?: string;
  headerTemplate?: "blue" | "red" | "orange" | "green";
  extraLines?: string[];
  detailFocus?: "approval" | "upload" | "confirm";
  primaryButtonText?: string;
  appOrigin?: string | null;
  readOnly?: boolean;
  screenshotImgKey?: string;
  screenshotIsPdf?: boolean;
  screenshotViewUrl?: string;
  applicantAttachments?: ApplicantAttachmentCardItem[];
};

const REJECT_REASON_FIELD = "Input_procurement_reject_reason";

const PROCUREMENT_NOTIFICATION_TITLES: Record<
  OrderCardPayload["status"],
  string
> = {
  DRAFT: "采购申请草稿",
  MANAGEMENT_REVIEW: "采购申请待采购联合审核",
  TEACHER_REVIEW: "采购申请待老师审核",
  PURCHASE_APPROVED: "采购申请已通过，请发起报销",
  PENDING_APPLICANT_DOCS: "请上传采购报销凭证",
  PENDING_FINANCE_REVIEW: "采购报销资料待报销员处理",
  PENDING_APPLICANT_CONFIRM: "请采购人确认收到报销款",
  COMPLETED: "采购报销已完成",
  REJECTED: "采购申请已驳回",
  REIMBURSEMENT_CLOSED: "订单报销已关闭",
};

export function procurementNotificationTitle(
  status: OrderCardPayload["status"],
) {
  return PROCUREMENT_NOTIFICATION_TITLES[status];
}

export function procurementTeacherApprovalResult(orderNo: string) {
  return `老师审核已通过，订单「${orderNo}」采购申请结束，申请人现在可以发起报销`;
}

function buildDetailUrl(
  orderId: string,
  focus?: CardOptions["detailFocus"],
  appOrigin?: string | null,
) {
  const base = buildAppUrl(`${routes.procurement.detail(orderId)}`, appOrigin);
  const notify = "from=notify";
  if (focus === "approval") return `${base}?focus=approval&${notify}#approval`;
  if (focus === "upload") return `${base}?focus=upload&${notify}#upload`;
  if (focus === "confirm") return `${base}?focus=confirm&${notify}#confirm`;
  return `${base}?${notify}#approval`;
}

export function defaultDetailFocus(
  status: OrderStatus,
): CardOptions["detailFocus"] | undefined {
  if (
    status === "MANAGEMENT_REVIEW" ||
    status === "TEACHER_REVIEW" ||
    status === "PENDING_FINANCE_REVIEW"
  ) {
    return "approval";
  }
  if (status === "PENDING_APPLICANT_DOCS") return "upload";
  if (status === "PENDING_APPLICANT_CONFIRM") return "confirm";
  return undefined;
}

export function supportsProcurementCardApproval(status: OrderStatus): boolean {
  return status === "MANAGEMENT_REVIEW" || status === "TEACHER_REVIEW";
}

export function supportsProcurementCardConfirm(status: OrderStatus): boolean {
  return status === "PENDING_APPLICANT_CONFIRM";
}

function formSubmitButton(
  name: string,
  label: string,
  type: "primary" | "default" | "danger",
  value: Record<string, string>,
) {
  return {
    tag: "button",
    name,
    form_action_type: "submit",
    text: { tag: "plain_text", content: label },
    type,
    behaviors: [{ type: "callback", value }],
  };
}

function buildConfirmActionRow(
  order: OrderCardPayload,
  detailUrl: string,
  detailLabel: string,
) {
  return {
    tag: "form",
    name: `procurement_confirm_${order.id}`,
    elements: [
      {
        tag: "column_set",
        flex_mode: "flow",
        horizontal_spacing: "8px",
        columns: [
          {
            tag: "column",
            width: "auto",
            elements: [
              formSubmitButton("confirm_btn", "确认已收款", "primary", {
                action: "procurement_confirm_receipt",
                orderId: order.id,
                totalPrice: String(order.totalPrice),
              }),
            ],
          },
          {
            tag: "column",
            width: "auto",
            elements: [linkButton(detailLabel, detailUrl, "default")],
          },
        ],
      },
    ],
  };
}

function appendApplicantAttachmentsToCardKitBody(
  bodyElements: Record<string, unknown>[],
  attachments?: ApplicantAttachmentCardItem[],
) {
  if (!attachments?.length) return;

  bodyElements.push({
    tag: "markdown",
    content: "**发票与清单**",
  });

  for (const attachment of attachments) {
    if (attachment.imgKey) {
      bodyElements.push({
        tag: "markdown",
        content: `**${attachment.label}**`,
      });
      bodyElements.push({
        tag: "img",
        img_key: attachment.imgKey,
        alt: { tag: "plain_text", content: attachment.label },
        mode: "fit_horizontal",
        compact_width: true,
        preview: true,
      });
      continue;
    }

    if (attachment.viewUrl) {
      bodyElements.push({
        tag: "markdown",
        content: `**${attachment.label}**：[点击查看附件](${attachment.viewUrl})`,
      });
      continue;
    }

    bodyElements.push({
      tag: "markdown",
      content: `**${attachment.label}**：请点击「查看详情」在系统中查看`,
    });
  }
}

function appendScreenshotToCardKitBody(
  bodyElements: Record<string, unknown>[],
  options: CardOptions,
) {
  if (options.screenshotImgKey) {
    bodyElements.push({
      tag: "markdown",
      content: "**报销截图**",
    });
    bodyElements.push({
      tag: "img",
      img_key: options.screenshotImgKey,
      alt: { tag: "plain_text", content: "报销截图" },
      mode: "fit_horizontal",
      compact_width: true,
      preview: true,
    });
    return;
  }

  if (options.screenshotViewUrl) {
    bodyElements.push({
      tag: "markdown",
      content: options.screenshotIsPdf
        ? `**报销截图**：[点击查看 PDF](${options.screenshotViewUrl})`
        : `**报销截图**：[点击在系统中查看](${options.screenshotViewUrl})`,
    });
    return;
  }

  if (options.screenshotIsPdf) {
    bodyElements.push({
      tag: "markdown",
      content: "**报销截图**：PDF 文件，请点击「查看详情」在系统中查看",
    });
  }
}

function buildApprovalActionRow(
  order: OrderCardPayload,
  detailUrl: string,
  detailLabel: string,
) {
  const approveAction =
    order.status === "MANAGEMENT_REVIEW"
      ? "procurement_approve_management"
      : "procurement_approve_teacher";
  const approval = { orderId: order.id, ...(order.approvalStageEnteredAt && { stageEnteredAt: order.approvalStageEnteredAt }) };

  return {
    tag: "form",
    name: `procurement_approval_${order.id}`,
    elements: [
      {
        tag: "input",
        name: REJECT_REASON_FIELD,
        required: false,
        max_length: 500,
        input_type: "multiline_text",
        rows: 2,
        placeholder: {
          tag: "plain_text",
          content: "退回修改时请填写原因（通过可留空）",
        },
        label: {
          tag: "plain_text",
          content: "退回原因",
        },
      },
      {
        tag: "column_set",
        flex_mode: "flow",
        horizontal_spacing: "8px",
        columns: [
          {
            tag: "column",
            width: "auto",
            elements: [
              formSubmitButton("approve_btn", "通过", "primary", {
                action: approveAction,
                ...approval,
              }),
            ],
          },
          {
            tag: "column",
            width: "auto",
            elements: [
              formSubmitButton("reject_btn", "退回修改", "danger", {
                action: "procurement_reject",
                ...approval,
              }),
            ],
          },
          {
            tag: "column",
            width: "auto",
            elements: [linkButton(detailLabel, detailUrl, "default")],
          },
        ],
      },
    ],
  };
}

function linkButton(
  label: string,
  url: string,
  type: "primary" | "default" = "default",
) {
  return {
    tag: "button",
    text: { tag: "plain_text", content: label },
    type,
    behaviors: [
      {
        type: "open_url",
        default_url: url,
        pc_url: url,
        ios_url: url,
        android_url: url,
      },
    ],
  };
}

function legacyLinkButton(
  label: string,
  url: string,
  type: "primary" | "default" = "default",
) {
  return {
    tag: "button",
    text: { tag: "plain_text", content: label },
    type,
    url,
  };
}

function buildSummaryMarkdown(
  order: OrderCardPayload,
  options: CardOptions,
): string {
  const statusLabel = statusLabels[order.status];
  const hasApplicantAttachments = (options.applicantAttachments?.length ?? 0) > 0;
  const attachmentHint = options.readOnly
    ? ""
    : order.status === "PENDING_FINANCE_REVIEW"
      ? hasApplicantAttachments
        ? "\n**操作提示**：请核对下方发票与清单，上传报销截图"
        : "\n**操作提示**：请打开详情页查看发票与清单"
      : order.status === "PENDING_APPLICANT_CONFIRM"
        ? "\n**操作提示**：请核对下方报销截图及金额，款项全部实际到账后再点击「确认已收款」；尚未到账请勿确认"
        : order.status === "PENDING_APPLICANT_DOCS"
          ? "\n**操作提示**：请上传发票、实物照片"
          : supportsProcurementCardApproval(order.status)
            ? "\n**操作提示**：可在下方填写原因，通过或退回修改"
            : "";

  return [
    `**当前状态**：${statusLabel}`,
    `**申请人**：${order.initiatorName}`,
    `**车组 / 技术组**：${order.team} / ${order.techGroup}`,
    `**单号**：${order.orderNo}`,
    `**总金额**：¥${order.totalPrice.toFixed(2)}`,
    order.operatorName ? `**操作人**：${order.operatorName}` : "",
    order.actionSummary ? `**操作**：${order.actionSummary}` : "",
    attachmentHint,
    ...(options.extraLines ?? []),
  ]
    .filter(Boolean)
    .join("\n");
}

function buildWebhookSummaryMarkdown(
  order: OrderCardPayload,
  options: CardOptions,
): string {
  const summary = buildSummaryMarkdown(order, options);
  const itemsList = formatOrderItemsPlainList(order.items);
  return [summary, itemsList].filter(Boolean).join("\n");
}

function appendOrderItemsToCardKitBody(
  bodyElements: Record<string, unknown>[],
  items?: OrderCardPayload["items"],
) {
  const table = buildOrderItemsTableElement(items);
  if (!table) return;
  bodyElements.push({
    tag: "markdown",
    content: "**采购明细**",
  });
  bodyElements.push(table);
}

/** 操作完成后只读卡片：隐藏通过/退回/完成报销按钮，仅保留查看详情 */
export function buildClosedProcurementCardKitCard(
  order: OrderCardPayload,
  resultMessage: string,
  options: Omit<CardOptions, "readOnly"> = {},
) {
  return buildProcurementCardKitCard(order, {
    ...options,
    readOnly: true,
    headerTemplate: options.headerTemplate ?? "green",
    extraLines: [`**处理结果**：${resultMessage}`, ...(options.extraLines ?? [])],
    primaryButtonText: options.primaryButtonText ?? "查看详情",
  });
}

/** CardKit + JSON 2.0，用于应用机器人私信（支持回调按钮） */
export function buildProcurementCardKitCard(
  order: OrderCardPayload,
  options: CardOptions = {},
) {
  const focus = options.detailFocus ?? defaultDetailFocus(order.status);
  const detailUrl = buildDetailUrl(order.id, focus, options.appOrigin);
  const summary = buildSummaryMarkdown(order, options);
  const useApprovalActions =
    !options.readOnly && supportsProcurementCardApproval(order.status);
  const useConfirmActions =
    !options.readOnly && supportsProcurementCardConfirm(order.status);

  const bodyElements: Record<string, unknown>[] = [
    {
      tag: "markdown",
      content: summary,
    },
  ];

  appendOrderItemsToCardKitBody(bodyElements, order.items);
  appendApplicantAttachmentsToCardKitBody(bodyElements, options.applicantAttachments);
  appendScreenshotToCardKitBody(bodyElements, options);

  if (useApprovalActions) {
    bodyElements.push(
      buildApprovalActionRow(
        order,
        detailUrl,
        options.primaryButtonText ?? "查看详情",
      ),
    );
  } else if (useConfirmActions) {
    bodyElements.push(
      buildConfirmActionRow(
        order,
        detailUrl,
        options.primaryButtonText ?? "查看详情",
      ),
    );
  } else {
    bodyElements.push(
      linkButton(
        options.primaryButtonText ?? "查看详情",
        detailUrl,
        "primary",
      ),
    );
  }

  return {
    schema: "2.0",
    config: {
      wide_screen_mode: true,
      update_multi: true,
    },
    header: {
      title: {
        tag: "plain_text",
        content: options.headerTitle ?? procurementNotificationTitle(order.status),
      },
      template: options.headerTemplate ?? "blue",
    },
    body: {
      elements: bodyElements,
    },
  };
}

/** 群 Webhook 用旧版只读卡片（仅 URL 按钮） */
export function buildProcurementWebhookCard(
  order: OrderCardPayload,
  options: CardOptions = {},
) {
  const focus = options.detailFocus ?? defaultDetailFocus(order.status);
  const detailUrl = buildDetailUrl(order.id, focus, options.appOrigin);
  const summary = buildWebhookSummaryMarkdown(order, options);

  return {
    config: { wide_screen_mode: true },
    header: {
      title: {
        tag: "plain_text",
        content: options.headerTitle ?? procurementNotificationTitle(order.status),
      },
      template: options.headerTemplate ?? "blue",
    },
    elements: [
      {
        tag: "div",
        text: { tag: "lark_md", content: summary },
      },
      {
        tag: "action",
        actions: [
          legacyLinkButton(
            options.primaryButtonText ?? "查看详情",
            detailUrl,
            "primary",
          ),
          legacyLinkButton(
            "订单列表",
            buildAppUrl(routes.procurement.list, options.appOrigin),
            "default",
          ),
        ],
      },
    ],
  };
}

export function extractRejectReasonFromForm(
  formValue?: Record<string, unknown>,
): string {
  if (!formValue) return "";

  const direct = formValue[REJECT_REASON_FIELD];
  if (typeof direct === "string") {
    return direct.trim();
  }

  for (const [key, value] of Object.entries(formValue)) {
    if (key === "order_id" || key === "approval_action") continue;
    if (key.includes("reject_reason") && typeof value === "string" && value.trim()) {
      return value.trim();
    }

    if (typeof value === "string" && value.trim()) {
      return value.trim();
    }

    if (value && typeof value === "object" && !Array.isArray(value)) {
      const nested = value as Record<string, unknown>;
      const nestedReason = nested[REJECT_REASON_FIELD];
      if (typeof nestedReason === "string" && nestedReason.trim()) {
        return nestedReason.trim();
      }
      for (const nestedValue of Object.values(nested)) {
        if (typeof nestedValue === "string" && nestedValue.trim()) {
          return nestedValue.trim();
        }
      }
    }
  }

  return "";
}

export { REJECT_REASON_FIELD };
