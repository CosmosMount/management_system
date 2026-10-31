import { completedTimelineAt } from "@/lib/project-management/domain/node-timeline-time";
import type { RevisionTimeline, RevisionTimelineNode } from "./timeline-contract";

export const TIMELINE_RENDER_VERSION = 1;
export const TIMELINE_WIDTH = 960;
const BODY_HEIGHT = 2400;
const LINE_HEIGHT = 42;
// Match the categorical chart tokens in app/globals.css; status is also expressed in text.
const colors = { before: "#2b63eb", after: "#f08a24", text: "#1f2329", muted: "#646a73", border: "#ebedf0" };
type Side = "before" | "after";
type Part = { side: Side; node: RevisionTimelineNode; number: number; lines: string[]; continued: boolean; height: number };
export type TimelinePage = { parts: Part[] };

export function wrapTimelineText(value: string): string[] {
  const lines: string[] = [];
  // Text is never ellipsized. Long titles continue on another image/page.
  for (const paragraph of value.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "").split(/\r?\n/)) {
    const letters = Array.from(paragraph);
    if (!letters.length) lines.push("");
    for (let index = 0; index < letters.length; index += 26) lines.push(letters.slice(index, index + 26).join(""));
  }
  return lines;
}

export function timelineNodes(plan: RevisionTimeline["before"]): RevisionTimelineNode[] {
  return [...(plan.plannedStartAt ? [{ id: `${plan.id}:start`, kind: "MILESTONE" as const, title: "计划开始", status: "START", plannedAt: plan.plannedStartAt, completedAt: null, carryForward: false }] : []), ...plan.nodes];
}
export function timelineAt(node: RevisionTimelineNode) {
  return completedTimelineAt(node.plannedAt, node.completedAt, node.status === "COMPLETED");
}

export function timelinePages(timeline: RevisionTimeline): TimelinePage[] {
  const parts: Record<Side, Part[]> = { before: [], after: [] };
  for (const side of ["before", "after"] as const) {
    timelineNodes(timeline[side]).forEach((node, index) => {
      const lines = wrapTimelineText(node.title || "未命名节点");
      for (let offset = 0; offset < lines.length; offset += 8) {
        const chunk = lines.slice(offset, offset + 8);
        parts[side].push({ side, node, number: index + 1, lines: chunk, continued: offset > 0,
          height: (chunk.length + 3 + (node.completedAt ? 1 : 0)) * LINE_HEIGHT + 30 });
      }
    });
  }
  const pages: TimelinePage[] = [];
  const offsets = { before: 0, after: 0 };
  while (offsets.before < parts.before.length || offsets.after < parts.after.length) {
    const page: TimelinePage = { parts: [] };
    // Equal space for each plan; blocks are independent sequences, never positional node matching.
    for (const side of ["before", "after"] as const) {
      let height = 0;
      while (offsets[side] < parts[side].length) {
        const next = parts[side][offsets[side]]!;
        if (height + next.height > BODY_HEIGHT / 2) break;
        page.parts.push(next); height += next.height; offsets[side]++;
      }
    }
    pages.push(page);
  }
  return pages.length ? pages : [{ parts: [] }];
}

const formatter = new Intl.DateTimeFormat("zh-CN", { timeZone: "Asia/Shanghai", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false });
export function timelineDate(value: string) { return formatter.format(new Date(value)); }
function escape(value: string) { return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&apos;"); }
function text(x: number, y: number, value: string, size = 32, fill: string = colors.text) {
  return `<text x="${x}" y="${y}" font-size="${size}" fill="${fill}">${escape(value)}</text>`;
}
export function timelineNodeStatus(node: RevisionTimelineNode) {
  if (node.status === "START") return "开始";
  const labels: Record<string, string> = { COMPLETED: "已完成", ACTIVE: "进行中", PENDING: "待执行", REVISED: "已修订", CANCELLED: "已取消" };
  if (node.kind === "REVISION" && node.status === "COMPLETED") return "历史修订 · 已生效";
  if (node.kind === "REVISION" && node.status === "PENDING") return "本次修订 · 待审批";
  return `${node.carryForward ? "历史沿用 · " : ""}${node.kind === "REVISION" ? "修订 · " : node.kind === "TERMINATION" ? "结束 · " : "里程碑 · "}${labels[node.status] ?? "状态未记录"}`;
}

export function timelineSummary(timeline: RevisionTimeline) {
  const before = timeline.before.nodes.find((node) => node.kind === "TERMINATION")?.plannedAt;
  const after = timeline.after.nodes.find((node) => node.kind === "TERMINATION")?.plannedAt;
  if (!before || !after) return "结束日期未完整记录";
  const difference = (Date.parse(after) - Date.parse(before)) / 86_400_000;
  const minutes = Math.abs(difference) * 1440;
  const duration = minutes < 1 ? "不足 1 分钟" : minutes < 1440 ? `${Math.round(minutes)} 分钟` : `${Math.abs(difference).toFixed(1).replace(/\.0$/, "")} 天`;
  return `计划结束：${timelineDate(before)} → ${timelineDate(after)}${difference ? `（${difference > 0 ? "延后" : "提前"} ${duration}）` : "（不变）"}`;
}

export function renderTimelineSvg(timeline: RevisionTimeline, pageIndex: number) {
  const pages = timelinePages(timeline);
  const page = pages[pageIndex];
  if (!page) throw new Error("时间线页码无效");
  const all = [...timelineNodes(timeline.before), ...timelineNodes(timeline.after)];
  const times = all.flatMap((node) => [Date.parse(node.plannedAt), Date.parse(timelineAt(node))]);
  times.push(Date.parse(timeline.revisionAt));
  const min = Math.min(...times), max = Math.max(...times, min + 86_400_000);
  const x = (at: string) => 210 + (Date.parse(at) - min) / (max - min) * 700;
  const svg: string[] = [text(36, 58, "修订计划 · 完整时间线", 38), text(36, 104, `提交时快照 · 第 ${pageIndex + 1} / ${pages.length} 页`, 30, colors.muted)];
  svg.push(text(210, 155, timelineDate(new Date(min).toISOString()).slice(0, 10), 28, colors.muted),
    text(720, 155, timelineDate(new Date(max).toISOString()).slice(0, 10), 28, colors.muted));
  for (const [index, side] of (["before", "after"] as const).entries()) {
    const y = 210 + index * 88;
    svg.push(text(36, y + 10, side === "before" ? "修订前" : "拟定修订后", 30),
      `<line x1="210" x2="910" y1="${y}" y2="${y}" stroke="${colors.border}" stroke-width="5"/>`);
    for (const node of timelineNodes(timeline[side])) svg.push(`<circle cx="${x(timelineAt(node)).toFixed(2)}" cy="${y}" r="8" fill="${colors[side]}"/>`);
  }
  svg.push(`<line x1="${x(timeline.revisionAt)}" x2="${x(timeline.revisionAt)}" y1="175" y2="320" stroke="${colors.muted}" stroke-dasharray="6 6"/>`,
    text(36, 370, "相同时间刻度 · 虚线标记本次修订时间", 30, colors.muted));
  let y = 405;
  for (const side of ["before", "after"] as const) {
    y += 50;
    svg.push(`<rect x="36" y="${y - 28}" width="6" height="32" fill="${colors[side]}"/>`,
      text(56, y, `${side === "before" ? "修订前" : "拟定修订后"} · 版本 ${timeline[side].versionNo}`, 34));
    y += 18;
    if (!timeline[side].plannedStartAt) { y += 42; svg.push(text(36, y, "计划开始时间未记录", 30, colors.muted)); }
    const parts = page.parts.filter((part) => part.side === side);
    if (!parts.length) { y += 50; svg.push(text(36, y, "本计划节点已在前页列完", 30, colors.muted)); }
    for (const part of parts) {
      const top = y;
      y += 42; svg.push(text(36, y, `${part.number.toString().padStart(2, "0")} · ${timelineNodeStatus(part.node)}${part.continued ? "（续）" : ""}`, 30, colors.muted));
      for (const line of part.lines) { y += LINE_HEIGHT; svg.push(text(36, y, line)); }
      y += LINE_HEIGHT; svg.push(text(36, y, `${part.node.kind === "REVISION" ? "修订时间" : "计划时间"}：${timelineDate(part.node.plannedAt)}`, 30));
      if (part.node.completedAt) { y += LINE_HEIGHT; svg.push(text(36, y, `实际完成：${timelineDate(part.node.completedAt)}`, 30)); }
      y = top + part.height;
      svg.push(`<line x1="36" x2="924" y1="${y - 8}" y2="${y - 8}" stroke="${colors.border}"/>`);
    }
  }
  y += 60;
  svg.push(text(36, y, "时间采用北京时间 · 节点名称完整保留", 28, colors.muted));
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${TIMELINE_WIDTH}" height="${y + 36}" viewBox="0 0 ${TIMELINE_WIDTH} ${y + 36}"><rect width="100%" height="100%" fill="white"/><g font-family="Noto Sans CJK SC, sans-serif">${svg.join("")}</g></svg>`;
}
