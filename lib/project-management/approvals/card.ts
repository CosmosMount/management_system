import {
  approvalDecisionLabels, approvalKindLabels,
  type ApprovalReference, type ApprovalResult, type ApprovalSnapshot,
} from "@/lib/project-management/approvals/contract";

function bounded(value: string, max: number) {
  return value.length > max ? `${value.slice(0, max)}…（内容较长，请查看详情）` : value;
}

/** User-authored evidence and comments are plain text, never card markup. */
export function buildProjectApprovalCard(input: {
  id: string;
  reference: ApprovalReference;
  snapshot: ApprovalSnapshot;
  result?: ApprovalResult | null;
  notice?: string;
}) {
  const { id, reference, snapshot, result } = input;
  const decisions = reference.kind === "REVISION"
    ? ["APPROVED", "REJECTED"] as const
    : ["APPROVED", "REJECTED", "REVISION_REQUIRED"] as const;
  const text = (content: string) => ({ tag: "div", text: { tag: "plain_text", content } });
  const elements: Record<string, unknown>[] = [
    text(`项目：${bounded(snapshot.projectName || "未关联项目", 100)}\n任务：${bounded(snapshot.taskTitle, 150)}\n提交人：${snapshot.submitterName}\n提交时间：${snapshot.submittedAt}\n审批轮次：第 ${reference.reviewRound} 轮`),
    ...snapshot.details.slice(0, 12).map((detail) => text(`${detail.label}：${bounded(detail.value || "未填写", 700)}`)),
  ];
  if (result) {
    elements.push(text(`审批结果：${approvalDecisionLabels[result.status]}\n审批人：${result.reviewerName || "系统"}\n处理时间：${result.reviewedAt}\n审批意见：${bounded(result.comment || "无", 2000)}`));
  }
  if (input.notice) elements.push(text(input.notice));
  if (!result) {
    elements.push({
      tag: "form", name: "project_approval_form",
      elements: [
        { tag: "input", name: "approval_comment", input_type: "multiline_text", max_length: 2000,
          label: { tag: "plain_text", content: "审批意见" },
          placeholder: { tag: "plain_text", content: "通过可选填；驳回或要求修订时必填" } },
        { tag: "column_set", columns: decisions.map((decision) => ({
          tag: "column", width: "weighted", weight: 1,
          elements: [{ tag: "button", name: `pm_${decision.toLowerCase()}`, form_action_type: "submit",
            text: { tag: "plain_text", content: approvalDecisionLabels[decision] },
            type: decision === "APPROVED" ? "primary" : "default",
            behaviors: [{ type: "callback", value: { domain: "project-management", version: 1, cardRef: id, decision, requestKey: `${id}:${decision}` } }],
            confirm: { title: { tag: "plain_text", content: `确认${approvalDecisionLabels[decision]}` },
              text: { tag: "plain_text", content: `确认对「${bounded(snapshot.taskTitle, 80)}」执行${approvalDecisionLabels[decision]}？` } },
          }],
        })) },
      ],
    });
  }
  elements.push({ tag: "button", text: { tag: "plain_text", content: "查看详情" }, type: "default",
    behaviors: [{ type: "open_url", default_url: snapshot.url }] });
  return { schema: "2.0", config: { update_multi: true },
    header: { title: { tag: "plain_text", content: bounded(`${approvalKindLabels[reference.kind]} · ${result ? approvalDecisionLabels[result.status] : "待审批"}`, 80) },
      template: result ? (result.status === "APPROVED" ? "green" : "orange") : "blue" },
    body: { elements } };
}
