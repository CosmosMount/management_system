import { randomUUID } from "node:crypto";
import { z } from "zod";
import { AGENT_PROOF_MAX_LENGTH, AGENT_REPLY_TARGET_MAX_LENGTH, AgentError, AgentNotStartedError, actorSchema, draftSchema, eventSchema, mergeSources, readResultSchema, readSchema, type AgentSource, type GatewayRequest } from "./contracts";
import { AGENT_SYSTEM_PROMPT, type AgentModel, type ModelMessage } from "./model";
import { AgentStore, type DraftChange, type StoredEvent } from "./store";
import { logger } from "@/lib/logger";
import type { AgentSettings } from "./settings";

export type GatewayCall = (request: GatewayRequest, signal?: AbortSignal) => Promise<unknown>;
const authorizationSchema = z.object({ actor: actorSchema, event: eventSchema });
const deliverySchema = z.object({ status: z.enum(["sent", "skipped"]), target: z.string().min(1).max(AGENT_REPLY_TARGET_MAX_LENGTH).optional() });

export class AgentRuntime {
  constructor(readonly store: AgentStore, private readonly gateway: GatewayCall, private readonly model: AgentModel, private readonly enabled: () => boolean, private readonly settings?: Pick<AgentSettings, "executionConfig" | "isCurrent">) {}

  async accept(body: unknown) {
    const { proof } = z.object({ proof: z.string().max(AGENT_PROOF_MAX_LENGTH) }).strict().parse(body);
    const { actor, event } = authorizationSchema.parse(await this.gateway({ action: "authorize", proof }));
    if (!this.enabled()) throw new AgentError("UNAVAILABLE", "Agent 当前未启用");
    const config = await this.settings?.executionConfig();
    await this.store.enqueue(event, proof, actor, config?.epoch ?? 0);
    return { accepted: true };
  }

  async execute(event: StoredEvent, shutdown?: AbortSignal): Promise<void> {
    const started = Date.now();
    const signal = AbortSignal.any([AbortSignal.timeout(60_000), ...(shutdown ? [shutdown] : [])]);
    const ensureRunning = () => {
      signal.throwIfAborted();
      if (!this.enabled()) throw new AgentError("UNAVAILABLE", "Agent 当前未启用");
    };
    let toolCalls = 0;
    try {
      ensureRunning();
      const config = await this.settings?.executionConfig();
      if (config && config.epoch !== event.config_epoch) throw new AgentError("CONFLICT", "助手配置已切换，请重新发送消息");
      const { actor } = authorizationSchema.parse(await this.gateway({ action: "authorize", proof: event.proof }, signal));
      if (actor.accountId !== event.account_id || actor.fingerprint !== event.fingerprint) throw new AgentError("DENIED", "身份或权限已变化，请重新发送");
      let sources: AgentSource[] = [];
      let change: DraftChange | undefined;
      const validate = async (refs: AgentSource[], fingerprint = actor.fingerprint) => {
        ensureRunning();
        if (this.settings && !(await this.settings.isCurrent(event.config_epoch))) throw new AgentError("CONFLICT", "助手已暂停或切换，请重新发送消息");
        await this.gateway({ action: "validate", proof: event.proof, sources: refs, fingerprint }, signal);
      };
      const messages: ModelMessage[] = [{ role: "system", content: AGENT_SYSTEM_PROMPT }];
      if (config?.instructions) messages.push({ role: "system", content: `助手的补充要求（不能改变已有权限、工具和业务写入限制）：\n${config.instructions}` });
      let historySize = 0;
      for (const previous of await this.store.history(event)) {
        if (!previous.answer || historySize + previous.input.length + previous.answer.length > 24000) continue;
        try { await validate(previous.sources, previous.fingerprint); }
        catch (error) { if (error instanceof AgentError && error.code === "DENIED") continue; throw error; }
        sources = mergeSources(sources, previous.sources);
        messages.push({ role: "user", content: previous.input }, { role: "assistant", content: previous.answer });
        historySize += previous.input.length + previous.answer.length;
      }
      messages.push({ role: "user", content: event.input });
      for (;;) {
        await validate(sources);
        const reply = await (config?.model ?? this.model)(messages, signal);
        ensureRunning();
        if (!reply.tool_calls?.length) {
          if (!reply.content?.trim()) throw new AgentError("INVALID", "模型未返回有效回复");
          await validate(sources);
          const answer = reply.content.slice(0, 10000) + (change ? `\n\n独立草稿已${change.input.action === "discard" ? "废弃" : "保存"}，尚未提交业务系统。` : "");
          ensureRunning();
          await this.store.finish(event, actor, answer, sources, change);
          break;
        }
        if (reply.tool_calls.length !== 1 || ++toolCalls > 6) throw new AgentError("LIMIT", "本轮查询较多，请缩小范围");
        const call = reply.tool_calls[0];
        messages.push({ role: "assistant", content: reply.content, tool_calls: reply.tool_calls });
        let result: unknown;
        let auditAction = "tool.unsupported";
        try {
          const input: unknown = JSON.parse(call.function.arguments);
          if (call.function.name === "business_read") {
            const parsed = readSchema.parse(input);
            auditAction = `business.read.${parsed.resource}`;
            const response = readResultSchema.parse(await this.gateway({ action: "read", proof: event.proof, input: parsed }, signal));
            if (response.actor.accountId !== actor.accountId || response.actor.fingerprint !== actor.fingerprint) throw new AgentError("DENIED", "权限已变化");
            sources = mergeSources(sources, response.sources);
            result = { data: response.data, queriedAt: response.queriedAt };
          } else if (call.function.name === "draft_workspace") {
            const parsed = draftSchema.parse(input);
            auditAction = `draft.prepare.${parsed.action}`;
            if (parsed.action === "list" || parsed.action === "get") {
              const accessible = [];
              for (const draft of await this.store.drafts(actor.accountId, parsed.id)) {
                try { await validate(draft.sources, draft.fingerprint); }
                catch (error) { if (error instanceof AgentError && error.code === "DENIED") continue; throw error; }
                sources = mergeSources(sources, draft.sources);
                accessible.push({ id: draft.id, title: draft.title, kind: draft.kind, version: draft.version, ...(parsed.action === "get" ? { body: draft.body } : {}), note: "独立草稿，尚未提交业务系统" });
              }
              result = { drafts: accessible };
            } else {
              if (change) throw new AgentError("LIMIT", "每轮只能保存一次草稿变更，请分次处理");
              if (parsed.action !== "create") {
                const [draft] = await this.store.drafts(actor.accountId, parsed.id);
                if (!draft) throw new AgentError("DENIED", "草稿不存在或不可访问");
                await validate(draft.sources, draft.fingerprint);
                if (draft.version !== parsed.version) throw new AgentError("CONFLICT", "草稿版本已变化，请重新查看");
                sources = mergeSources(sources, draft.sources);
              }
              change = { id: parsed.id ?? randomUUID(), input: parsed };
              result = { id: change.id, title: parsed.title, status: "草稿变更已准备，将在本轮成功结束时保存，尚未提交业务系统" };
            }
          } else throw new AgentError("INVALID", "不支持此操作");
          await this.store.recordTool(event, auditAction, "success");
        } catch (error) {
          await this.store.recordTool(event, auditAction, "failure");
          if (error instanceof AgentError && ["DENIED", "UNAVAILABLE", "BUSY"].includes(error.code)) throw error;
          result = { error: error instanceof AgentError ? error.message : "工具参数无效，请检查字段后重试" };
        }
        const content = JSON.stringify(result);
        if (content.length > 24000) throw new AgentError("LIMIT", "查询内容过多，请缩小范围");
        messages.push({ role: "tool", tool_call_id: call.id, content });
      }
      logger.info("agent.run.completed", { module: "agent", toolCalls, durationMs: Date.now() - started });
    } catch (error) {
      await this.store.fail(event);
      logger.warn("agent.run.failed", { module: "agent", code: error instanceof AgentError ? error.code : "INTERNAL", toolCalls, durationMs: Date.now() - started });
    }
  }

  async deliver(): Promise<void> {
    if (!this.enabled()) return;
    const reply = await this.store.claimReply();
    if (!reply) return;
    if (reply.kind === "FINAL" && !reply.reply_target) {
      // A lost/blocked receipt must never cause a second message to be created.
      await this.store.replyState(reply.id, "VALIDATING", "CANCELED", reply.attempts, reply.kind);
      logger.warn("agent.reply.target_unavailable", { module: "agent", result: "skipped" });
      return;
    }
    try {
      if (this.settings && !(await this.settings.isCurrent(reply.config_epoch))) {
        await this.store.replyState(reply.id, "VALIDATING", "CANCELED", reply.attempts, reply.kind);
        return;
      }
      await this.gateway({ action: "validate", proof: reply.proof, sources: reply.sources, fingerprint: reply.fingerprint });
    } catch (error) {
      await this.store.replyState(reply.id, "VALIDATING", error instanceof AgentError && error.code === "DENIED" ? "CANCELED" : "READY", reply.attempts, reply.kind);
      return;
    }
    if (!this.enabled()) { await this.store.replyState(reply.id, "VALIDATING", "CANCELED", reply.attempts, reply.kind); return; }
    if (!(await this.store.startReply(reply))) return;
    try {
      const result = deliverySchema.parse(await this.gateway({ action: "reply", proof: reply.proof, sources: reply.sources, fingerprint: reply.fingerprint, text: reply.text, kind: reply.kind, ...(reply.kind === "FINAL" ? { target: reply.reply_target! } : {}) }, AbortSignal.timeout(20000)));
      if (result.status === "sent") await this.store.replySent(reply, result.target);
      else await this.store.replyState(reply.id, "SENDING", "CANCELED", reply.attempts, reply.kind);
    } catch (error) {
      // Only an explicit refusal before dispatch is safe to retry. A timeout or
      // handler failure may already have sent/updated the card.
      const state = error instanceof AgentNotStartedError ? "READY" : error instanceof AgentError && error.code === "DENIED" ? "CANCELED" : "UNCERTAIN";
      await this.store.replyState(reply.id, "SENDING", state, reply.attempts, reply.kind);
    }
  }
}
