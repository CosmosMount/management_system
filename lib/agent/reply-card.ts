export type AgentReplyKind = "RECEIPT" | "FINAL";

export const AGENT_RECEIPT_TEXT = `**已收到，思考中…**

消息已进入处理队列，请稍候。

**处理流程**
1. 理解您的问题。
2. 如需业务信息，只查询您有权查看的数据；如需保存内容，只处理独立草稿。
3. 整理完成后，在这张卡片显示答复；处理失败也会在这里告知。`;

export function buildAgentReplyCard(name: string, text: string, kind: AgentReplyKind) {
  // Model output is Markdown text, never a card tree or an executable Feishu tag.
  const markdown = text
    .replace(/<think\b[^>]*>[\s\S]*?(?:<\/think>|$)/gi, "")
    .replace(/!\[([^\]]*)\]\([^\n]*?\)/g, "$1")
    .replaceAll("<", "&lt;");
  return {
    schema: "2.0",
    config: { wide_screen_mode: true, update_multi: true },
    header: {
      title: { tag: "plain_text", content: `Agent · ${name} · ${kind === "RECEIPT" ? "思考中" : "答复"}` },
      template: "blue",
    },
    body: { elements: [
      { tag: "markdown", content: markdown.trim() || "未取得有效答复，请重新发送消息。" },
    ] },
  };
}
