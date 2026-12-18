import { z } from "zod";

// Base64 expands UTF-8 bytes; 8,000 Chinese characters exceed 20,000 bytes.
export const AGENT_PROOF_MAX_LENGTH = 50_000;
export const AGENT_REPLY_TARGET_MAX_LENGTH = 300;

export const eventSchema = z.object({
  appId: z.string().min(1).max(100), tenantKey: z.string().min(1).max(100),
  messageId: z.string().min(1).max(200), chatId: z.string().min(1).max(200),
  openId: z.string().startsWith("ou_").max(200), unionId: z.string().startsWith("on_").max(200).optional(),
  text: z.string().trim().min(1).max(8000), receivedAt: z.number().int(),
}).strict();
export type AgentEvent = z.infer<typeof eventSchema>;
export const sourceSchema = z.object({ kind: z.enum(["project", "task", "order"]), id: z.string().uuid() }).strict();
export type AgentSource = z.infer<typeof sourceSchema>;
export const sourcesSchema = z.array(sourceSchema).max(400);
export const actorSchema = z.object({ accountId: z.string().uuid(), name: z.string(), fingerprint: z.string() }).strict();
export type AgentActor = z.infer<typeof actorSchema>;
export const readSchema = z.object({
  resource: z.enum(["projects", "tasks", "orders", "project", "task", "order", "project_inbox", "procurement_inbox"]),
  id: z.string().uuid().optional(), query: z.string().trim().max(100).optional(),
  offset: z.number().int().min(0).max(1000).default(0), limit: z.number().int().min(1).max(50).default(20),
  cursor: z.string().max(4000).optional(),
}).strict().refine((value) => !["project", "task", "order"].includes(value.resource) || Boolean(value.id), "详情需要对象编号");
export type AgentRead = z.infer<typeof readSchema>;
export const draftSchema = z.object({
  action: z.enum(["create", "list", "get", "update", "discard"]),
  id: z.string().uuid().optional(), version: z.number().int().min(0).optional(),
  kind: z.enum(["TASK_PLAN", "PROGRESS_SUMMARY", "PROCUREMENT_REQUEST", "REIMBURSEMENT_NOTE"]).optional(),
  title: z.string().trim().min(1).max(100).optional(), body: z.string().trim().min(1).max(16000).optional(),
}).strict().superRefine((value, ctx) => {
  const missing = (field: string) => ctx.addIssue({ code: "custom", message: `缺少${field}` });
  if (["get", "update", "discard"].includes(value.action) && !value.id) missing("草稿编号");
  if (["update", "discard"].includes(value.action) && value.version === undefined) missing("草稿版本");
  if (value.action === "create" && !value.kind) missing("草稿类型");
  if (["create", "update"].includes(value.action) && (!value.title || !value.body)) missing("草稿标题或正文");
});
export type AgentDraftInput = z.infer<typeof draftSchema>;
export const gatewayRequestSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("authorize"), proof: z.string().max(AGENT_PROOF_MAX_LENGTH) }).strict(),
  z.object({ action: z.literal("read"), proof: z.string().max(AGENT_PROOF_MAX_LENGTH), input: readSchema }).strict(),
  z.object({ action: z.literal("validate"), proof: z.string().max(AGENT_PROOF_MAX_LENGTH), sources: sourcesSchema, fingerprint: z.string() }).strict(),
  z.object({ action: z.literal("reply"), proof: z.string().max(AGENT_PROOF_MAX_LENGTH), sources: sourcesSchema, fingerprint: z.string(), text: z.string().min(1).max(12000), kind: z.enum(["RECEIPT", "FINAL"]).default("FINAL"), target: z.string().min(1).max(AGENT_REPLY_TARGET_MAX_LENGTH).optional() }).strict(),
]);
export type GatewayRequest = z.infer<typeof gatewayRequestSchema>;
export const readResultSchema = z.object({ data: z.unknown(), sources: sourcesSchema, actor: actorSchema, queriedAt: z.string() });
export type AgentReadResult = z.infer<typeof readResultSchema>;

export function mergeSources(...groups: AgentSource[][]): AgentSource[] {
  const values = [...new Map(groups.flat().map((source) => [`${source.kind}:${source.id}`, source])).values()];
  return sourcesSchema.parse(values);
}

export class AgentError extends Error {
  constructor(readonly code: "DENIED" | "INVALID" | "UNAVAILABLE" | "CONFLICT" | "LIMIT" | "BUSY", message: string) {
    super(message);
    this.name = "AgentError";
  }
}

// Only explicit HTTP admission refusals guarantee that no handler/side effect ran.
export class AgentNotStartedError extends AgentError {
  constructor() {
    super("BUSY", "Agent 服务繁忙，请稍后重试");
    this.name = "AgentNotStartedError";
  }
}
