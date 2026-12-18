import { z } from "zod";

export const modelBaseUrlSchema = z.string().trim().max(2048).transform((value, ctx) => {
  try {
    const url = new URL(value);
    const local = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
    if ((url.protocol !== "https:" && !(local && url.protocol === "http:")) || url.username || url.password || url.search || url.hash || /\/chat\/completions\/?$/.test(url.pathname)) throw new Error();
    return url.toString().replace(/\/$/, "");
  } catch {
    ctx.addIssue({ code: "custom", message: "请填写 HTTPS 模型服务地址，且不要包含 /chat/completions、密钥或查询参数" });
    return z.NEVER;
  }
});

export const profileInputSchema = z.object({
  id: z.string().uuid().optional(),
  name: z.string().trim().min(1, "请填写助手名称").max(80),
  baseUrl: modelBaseUrlSchema,
  models: z.array(z.string().trim().min(1).max(160)).min(1, "请至少填写一个模型名称").max(30).refine((models) => new Set(models).size === models.length, "模型名称不能重复"),
  instructions: z.string().trim().max(4000),
  apiKey: z.string().trim().max(4096).optional(),
}).strict();
export type AgentProfileInput = z.infer<typeof profileInputSchema>;

const version = z.number().int().nonnegative();
export const adminCommandSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("get") }).strict(),
  z.object({ action: z.literal("save"), version, profile: profileInputSchema }).strict(),
  z.object({ action: z.literal("test"), version, profileId: z.string().uuid(), model: z.string().min(1).max(160) }).strict(),
  z.object({ action: z.literal("activate"), version, profileId: z.string().uuid(), model: z.string().min(1).max(160) }).strict(),
  z.object({ action: z.literal("pause"), version }).strict(),
  z.object({ action: z.literal("delete"), version, profileId: z.string().uuid() }).strict(),
]);
export type AgentAdminCommand = z.infer<typeof adminCommandSchema>;
export const adminRequestSchema = z.object({ actorAccountId: z.string().uuid(), command: adminCommandSchema }).strict();

export const publicProfileSchema = profileInputSchema.omit({ apiKey: true }).extend({
  id: z.string().uuid(), hasApiKey: z.boolean(), verifiedModels: z.array(z.string()),
});
export type AgentPublicProfile = z.infer<typeof publicProfileSchema>;
export const settingsViewSchema = z.object({
  version, enabled: z.boolean(), activeProfileId: z.string().uuid().nullable(), activeModel: z.string().nullable(),
  profiles: z.array(publicProfileSchema),
});
export type AgentSettingsView = z.infer<typeof settingsViewSchema>;
export type AgentAdminResult = { ok: true; settings: AgentSettingsView } | { ok: false; error: string; code: "DENIED" | "INVALID" | "UNAVAILABLE" | "CONFLICT" };
