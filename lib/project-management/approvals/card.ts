import {
  approvalDecisionLabels, approvalKindLabels,
  type ApprovalReference, type ApprovalResult, type ApprovalSnapshot,
} from "@/lib/project-management/approvals/contract";
import { timelinePages, timelineSummary, timelineDate, timelineNodeStatus } from "./timeline-layout";

export type ApprovalTimelineView = { imageKey?: string; page: number; viewVersion: number };

function bounded(value: string, max: number) {
  return value.length > max ? `${value.slice(0, max)}…（内容较长，请查看详情）` : value;
}

// Labels provide the formatting; user content must not become links, mentions or card markup.
function markdownText(value: string, max = 700) {
  return bounded(value, max).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
    .replace(/[\\`*_{}\[\]()#+.!|~\-]/g, "\\$&");
}

function detailElements(snapshot: ApprovalSnapshot, kind: ApprovalReference["kind"]): Record<string, unknown>[] {
  const details = snapshot.details.slice(0, 12);
  const before = kind === "REVISION" ? details.find((detail) => detail.label === "原计划") : undefined;
  const after = kind === "REVISION" ? details.find((detail) => detail.label === "拟定计划") : undefined;
  const description = details.filter((detail) => detail !== before && detail !== after)
    .map((detail) => `**${markdownText(detail.label, 80)}**：${markdownText(detail.value || "未填写")}`).join("\n");
  const elements: Record<string, unknown>[] = [];
  if (description) elements.push({ tag: "markdown", content: description });
  if ((before || after) && !snapshot.timeline) {
    elements.push({ tag: "markdown", content: "**计划对照**" }, {
      tag: "table", page_size: 2, row_height: "high",
      header_style: { text_align: "left", text_size: "normal", background_style: "grey", text_color: "default", bold: true, lines: 1 },
      columns: [
        { name: "plan", display_name: "计划", data_type: "text", width: "100px", horizontal_align: "left" },
        { name: "nodes", display_name: "节点与时间", data_type: "text", width: "auto", horizontal_align: "left" },
      ],
      // Pairing nodes by position could imply a false correspondence, so keep each plan intact.
      rows: [
        { plan: "修订前", nodes: bounded(before?.value || "未填写", 1200) },
        { plan: "修订后", nodes: bounded(after?.value || "未填写", 1200) },
      ],
    });
  }
  return elements;
}

export function buildProjectApprovalCard(input: {
  id: string;
  reference: ApprovalReference;
  snapshot: ApprovalSnapshot;
  result?: ApprovalResult | null;
  notice?: string;
  timelineView?: ApprovalTimelineView;
  commentDraft?: string;
}) {
  const { id, reference, snapshot, result } = input;
  const decisions = reference.kind === "REVISION"
    ? ["APPROVED", "REJECTED"] as const
    : ["APPROVED", "REJECTED", "REVISION_REQUIRED"] as const;
  const status = result ? approvalDecisionLabels[result.status] : "待审批";
  const detailButton = { tag: "button", text: { tag: "plain_text", content: "查看详情" }, type: "default",
    behaviors: [{ type: "open_url", default_url: snapshot.url, pc_url: snapshot.url, ios_url: snapshot.url, android_url: snapshot.url }] };
  const elements: Record<string, unknown>[] = [
    { tag: "markdown", content: [
      `**当前状态**：${status} · 第 ${reference.reviewRound} 轮`,
      `**任务**：${markdownText(snapshot.taskTitle, 150)}`,
      `**项目**：${markdownText(snapshot.projectName || "未关联项目", 100)}`,
      `**申请人**：${markdownText(snapshot.submitterName, 100)}`,
      `**提交时间**：${markdownText(snapshot.submittedAt, 80)}`,
    ].join("\n") },
    ...detailElements(snapshot, reference.kind),
  ];
  const pageButtons: Record<string, unknown>[] = [];
  if (reference.kind === "REVISION" && snapshot.timeline) {
    const pages = timelinePages(snapshot.timeline);
    const page = Math.min(input.timelineView?.page ?? 0, pages.length - 1);
    const viewVersion = input.timelineView?.viewVersion ?? 0;
    elements.push({ tag: "markdown", content: `**完整时间线**\n${markdownText(timelineSummary(snapshot.timeline))}\n${result ? "本轮送审快照，处理结果见下方。" : "拟定计划尚未生效。"}\n第 ${page + 1} / ${pages.length} 页 · 点击图片可放大` });
    if (input.timelineView?.imageKey) elements.push({ tag: "img", img_key: input.timelineView.imageKey,
      alt: { tag: "plain_text", content: `修订前后完整时间线，第 ${page + 1} 页` }, mode: "fit_horizontal", compact_width: true, preview: true });
    else {
      elements.push({ tag: "markdown", content: "时间线图片暂未加载，以下为本页完整节点文字；可点击重试或查看详情。" });
      for (const side of ["before", "after"] as const) {
        const parts = pages[page]!.parts.filter((part) => part.side === side);
        elements.push({ tag: "markdown", content: `**${side === "before" ? "修订前" : "拟定修订后"}**\n${snapshot.timeline[side].plannedStartAt ? "" : "计划开始时间未记录\n"}${parts.map((part) => markdownText(`${part.number}. ${timelineNodeStatus(part.node)}${part.continued ? "（续）" : ""}\n${part.lines.join("")}\n计划时间：${timelineDate(part.node.plannedAt)}${part.node.completedAt ? `\n实际完成：${timelineDate(part.node.completedAt)}` : ""}`, 8000)).join("\n") || "本计划节点已在前页列完"}` });
      }
    }
    const pageButton = (label: string, target: number) => ({ tag: "button", text: { tag: "plain_text", content: label }, type: "default",
      ...(!result ? { name: `timeline_${target}`, form_action_type: "submit" } : {}),
      behaviors: [{ type: "callback", value: { domain: "project-management", version: 1, action: "timeline_page", cardRef: id, page: target, viewVersion } }] });
    if (page > 0) pageButtons.push(pageButton("上一页", page - 1));
    if (page < pages.length - 1) pageButtons.push(pageButton("下一页", page + 1));
    if (!input.timelineView?.imageKey) pageButtons.push(pageButton("重试图片", page));
  }
  const pagination = { tag: "column_set", flex_mode: "flow", horizontal_spacing: "8px",
    columns: pageButtons.map((button) => ({ tag: "column", width: "auto", elements: [button] })) };
  if (result) {
    if (pageButtons.length) elements.push(pagination);
    elements.push({ tag: "markdown", content: [
      `**处理结果**：${status}`,
      `**审批人**：${markdownText(result.reviewerName || "系统", 100)}`,
      ...(result.reviewedAt ? [`**处理时间**：${markdownText(result.reviewedAt, 80)}`] : []),
      `**审批意见**：${markdownText(result.comment || "无", 2000)}`,
    ].join("\n") }, detailButton);
  } else {
    if (input.notice) elements.push({ tag: "markdown", content: `**处理提示**：${markdownText(input.notice)}` });
    const buttons = decisions.map((decision) => ({
      tag: "button", name: `pm_${decision.toLowerCase()}`, form_action_type: "submit",
      text: { tag: "plain_text", content: approvalDecisionLabels[decision] },
      type: decision === "APPROVED" ? "primary" : decision === "REJECTED" ? "danger" : "default",
      behaviors: [{ type: "callback", value: { domain: "project-management", version: 1, cardRef: id, decision, requestKey: `${id}:${decision}` } }],
      confirm: { title: { tag: "plain_text", content: `确认${approvalDecisionLabels[decision]}` },
        text: { tag: "plain_text", content: `确认对「${bounded(snapshot.taskTitle, 80)}」执行${approvalDecisionLabels[decision]}？` } },
    }));
    elements.push({
      tag: "form", name: "project_approval_form",
      elements: [
        ...(pageButtons.length ? [pagination] : []),
        // CardKit rejects max_length above 1000; match the reimbursement form's compact two-row layout.
        { tag: "input", name: "approval_comment", input_type: "multiline_text", required: false, rows: 2, max_length: 1000,
          default_value: input.commentDraft ?? "",
          label: { tag: "plain_text", content: "审批意见" },
          placeholder: { tag: "plain_text", content: "驳回或要求修订时请填写原因（通过可留空）" } },
        { tag: "column_set", flex_mode: "flow", horizontal_spacing: "8px",
          columns: [...buttons, detailButton].map((button) => ({ tag: "column", width: "auto", elements: [button] })) },
      ],
    });
  }
  return { schema: "2.0", config: { wide_screen_mode: true, update_multi: true },
    header: { title: { tag: "plain_text", content: `${approvalKindLabels[reference.kind]} · ${status}` },
      template: result ? (result.status === "APPROVED" ? "green" : "orange") : "blue" },
    body: { elements } };
}
