import { randomUUID } from "node:crypto";
import type { Pool, PoolClient } from "pg";
import { AgentError, sourcesSchema, type AgentActor, type AgentDraftInput, type AgentEvent, type AgentSource } from "./contracts";
import { AGENT_RECEIPT_TEXT, type AgentReplyKind } from "./reply-card";

export type StoredEvent = { id: string; account_id: string; conversation_key: string; proof: string; input: string; fingerprint: string; answer: string | null; sources: AgentSource[]; created_at: Date; config_epoch: number };
export type StoredDraft = { id: string; account_id: string; kind: string; title: string; body: string; version: number; sources: AgentSource[]; fingerprint: string };
export type DraftChange = { input: AgentDraftInput; id: string };
export type StoredReply = { id: string; kind: AgentReplyKind; proof: string; text: string; sources: AgentSource[]; fingerprint: string; attempts: number; config_epoch: number; reply_target: string | null };

export class AgentStore {
  constructor(readonly pool: Pool) {}

  private async transaction<T>(fn: (client: PoolClient) => Promise<T>): Promise<T> {
    const client = await this.pool.connect();
    try { await client.query("BEGIN"); const value = await fn(client); await client.query("COMMIT"); return value; }
    catch (error) { await client.query("ROLLBACK"); throw error; }
    finally { client.release(); }
  }

  async enqueue(event: AgentEvent, proof: string, actor: AgentActor, configEpoch = 0): Promise<void> {
    await this.transaction(async (client) => {
      await client.query("SELECT pg_advisory_xact_lock(863124, 2)");
      const duplicate = await client.query("SELECT id FROM agent_event WHERE app_id=$1 AND message_id=$2", [event.appId, event.messageId]);
      if (duplicate.rows.length) return;
      const size = await client.query<{ total: number; own: number }>("SELECT count(*)::int total, count(*) FILTER (WHERE account_id=$1)::int own FROM agent_event WHERE state IN ('QUEUED','RUNNING')", [actor.accountId]);
      if (size.rows[0].total >= 100 || size.rows[0].own >= 3) throw new AgentError("LIMIT", "请求较多，请等待当前回复");
      const id = randomUUID();
      await client.query("INSERT INTO agent_event(id,app_id,message_id,account_id,conversation_key,proof,input,fingerprint,config_epoch) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)", [id, event.appId, event.messageId, actor.accountId, `${event.appId}:${event.chatId}:${actor.accountId}`, proof, event.text, actor.fingerprint, configEpoch]);
      await client.query("INSERT INTO agent_reply(id,kind,text,sources,fingerprint) VALUES ($1,'RECEIPT',$2,'[]',$3)", [id, AGENT_RECEIPT_TEXT, actor.fingerprint]);
    });
  }

  async claimEvent(): Promise<StoredEvent | null> {
    return this.transaction(async (client) => {
      await client.query("SELECT pg_advisory_xact_lock(863124, 2)");
      // Expired executions are never replayed: a model may already have observed a tool result.
      await client.query(`WITH expired AS (UPDATE agent_event SET state='FAILED' WHERE (state='RUNNING' AND started_at < now()-interval '90 seconds') OR (state='QUEUED' AND created_at < now()-interval '3 minutes') RETURNING id,fingerprint) INSERT INTO agent_reply(id,text,sources,fingerprint) SELECT id,'本次请求已过期，未修改真实业务。请重新发送。','[]',fingerprint FROM expired ON CONFLICT DO NOTHING`);
      const count = await client.query<{ count: number }>("SELECT count(*)::int count FROM agent_event WHERE state='RUNNING'");
      if (count.rows[0].count >= 2) return null;
      const result = await client.query<StoredEvent>(`UPDATE agent_event SET state='RUNNING',started_at=now() WHERE id=(SELECT e.id FROM agent_event e WHERE state='QUEUED' AND NOT EXISTS (SELECT 1 FROM agent_event running WHERE running.account_id=e.account_id AND running.state='RUNNING') ORDER BY created_at,id LIMIT 1 FOR UPDATE SKIP LOCKED) RETURNING *`);
      return result.rows[0] ?? null;
    });
  }

  async history(event: StoredEvent): Promise<StoredEvent[]> {
    const result = await this.pool.query<StoredEvent>("SELECT * FROM agent_event WHERE conversation_key=$1 AND config_epoch=$2 AND state='COMPLETED' AND created_at > now()-interval '30 days' ORDER BY created_at DESC LIMIT 6", [event.conversation_key, event.config_epoch]);
    return result.rows.reverse();
  }

  async drafts(accountId: string, id?: string): Promise<StoredDraft[]> {
    const result = await this.pool.query<StoredDraft>("SELECT * FROM agent_draft WHERE account_id=$1 AND discarded_at IS NULL AND updated_at > now()-interval '90 days' AND ($2::uuid IS NULL OR id=$2) ORDER BY updated_at DESC LIMIT 20", [accountId, id ?? null]);
    return result.rows.map((row) => ({ ...row, sources: sourcesSchema.parse(row.sources) }));
  }

  async finish(event: StoredEvent, actor: AgentActor, answer: string, sources: AgentSource[], change?: DraftChange): Promise<void> {
    if (event.account_id !== actor.accountId) throw new AgentError("DENIED", "对话身份不匹配");
    await this.transaction(async (client) => {
      if (event.config_epoch > 0) {
        const current = await client.query("SELECT id FROM agent_settings WHERE id=1 AND enabled AND epoch=$1 FOR SHARE", [event.config_epoch]);
        if (!current.rows.length) throw new AgentError("CONFLICT", "助手已暂停或切换，请重新发送消息");
      }
      const locked = await client.query("SELECT id FROM agent_event WHERE id=$1 AND state='RUNNING' AND started_at > now()-interval '60 seconds' FOR UPDATE", [event.id]);
      if (!locked.rows.length) throw new AgentError("CONFLICT", "请求已过期，请重新发送");
      if (change) {
        const { input, id } = change;
        if (input.action === "create") {
          await client.query("INSERT INTO agent_draft(id,account_id,kind,title,body,sources,fingerprint) VALUES ($1,$2,$3,$4,$5,$6,$7)", [id, actor.accountId, input.kind, input.title, input.body, JSON.stringify(sources), actor.fingerprint]);
        } else {
          const updated = await client.query("UPDATE agent_draft SET title=COALESCE($4,title),body=COALESCE($5,body),version=version+1,updated_at=now(),sources=$6,fingerprint=$7,discarded_at=CASE WHEN $8 THEN now() ELSE NULL END WHERE id=$1 AND account_id=$2 AND version=$3 AND discarded_at IS NULL RETURNING id", [id, actor.accountId, input.version, input.title ?? null, input.body ?? null, JSON.stringify(sources), actor.fingerprint, input.action === "discard"]);
          if (!updated.rows.length) throw new AgentError("CONFLICT", "草稿已更新，请重新查看后修改");
        }
      }
      await client.query("UPDATE agent_event SET state='COMPLETED',answer=$2,sources=$3,fingerprint=$4 WHERE id=$1", [event.id, answer, JSON.stringify(sources), actor.fingerprint]);
      await client.query("INSERT INTO agent_reply(id,text,sources,fingerprint) VALUES ($1,$2,$3,$4)", [event.id, answer, JSON.stringify(sources), actor.fingerprint]);
      await client.query("INSERT INTO agent_audit(id,account_id,event_id,action,result) VALUES ($1,$2,$3,$4,'success')", [randomUUID(), actor.accountId, event.id, change ? `draft.${change.input.action}` : "chat.complete"]);
    });
  }

  async fail(event: StoredEvent): Promise<void> {
    await this.transaction(async (client) => {
      const updated = await client.query("UPDATE agent_event SET state='FAILED' WHERE id=$1 AND state='RUNNING' RETURNING id", [event.id]);
      if (!updated.rows.length) return;
      await client.query("INSERT INTO agent_reply(id,text,sources,fingerprint) VALUES ($1,$2,'[]',$3) ON CONFLICT DO NOTHING", [event.id, "本次请求未完成，未修改真实业务，也未保存本轮草稿。请稍后重新发送。", event.fingerprint]);
      await client.query("INSERT INTO agent_audit(id,account_id,event_id,action,result) VALUES ($1,$2,$3,'chat.complete','failure')", [randomUUID(), event.account_id, event.id]);
    });
  }

  async claimReply(): Promise<StoredReply | null> {
    return this.transaction(async (client) => {
      await client.query("SELECT pg_advisory_xact_lock(863124, 3)");
      await client.query("UPDATE agent_reply SET state='UNCERTAIN' WHERE state='SENDING' AND updated_at < now()-interval '30 seconds'");
      await client.query("UPDATE agent_reply SET state='READY' WHERE state='VALIDATING' AND updated_at < now()-interval '30 seconds'");
      await client.query("UPDATE agent_reply SET state='CANCELED' WHERE state IN ('READY','VALIDATING') AND (created_at < now()-interval '3 minutes' OR attempts>=3)");
      const throttle = await client.query("UPDATE agent_control SET last_reply_at=now() WHERE id=1 AND last_reply_at < now()-interval '1 second' RETURNING id");
      if (!throttle.rows.length) return null;
      // A final reply cannot overtake its receipt, including another worker's in-flight send.
      const claimed = await client.query<{ id: string; kind: AgentReplyKind }>(`UPDATE agent_reply SET state='VALIDATING',attempts=attempts+1,updated_at=now() WHERE (id,kind)=(SELECT r.id,r.kind FROM agent_reply r WHERE r.state='READY' AND r.next_attempt_at<=now() AND (r.kind='RECEIPT' OR NOT EXISTS (SELECT 1 FROM agent_reply receipt WHERE receipt.id=r.id AND receipt.kind='RECEIPT' AND receipt.state IN ('READY','VALIDATING','SENDING'))) ORDER BY r.created_at,CASE r.kind WHEN 'RECEIPT' THEN 0 ELSE 1 END,r.id LIMIT 1 FOR UPDATE OF r SKIP LOCKED) RETURNING id,kind`);
      if (!claimed.rows.length) return null;
      const result = await client.query<StoredReply>("SELECT r.*,e.proof,e.config_epoch,e.reply_target FROM agent_reply r JOIN agent_event e USING(id) WHERE r.id=$1 AND r.kind=$2", [claimed.rows[0].id, claimed.rows[0].kind]);
      return result.rows[0];
    });
  }

  async startReply(reply: StoredReply): Promise<boolean> {
    return this.transaction(async (client) => {
      const current = reply.config_epoch === 0 || (await client.query("SELECT id FROM agent_settings WHERE id=1 AND enabled AND epoch=$1 FOR SHARE", [reply.config_epoch])).rows.length > 0;
      const result = await client.query("UPDATE agent_reply SET state=$3,updated_at=now() WHERE id=$1 AND state='VALIDATING' AND attempts=$2 AND kind=$4 RETURNING id", [reply.id, reply.attempts, current ? "SENDING" : "CANCELED", reply.kind]);
      return current && result.rows.length === 1;
    });
  }

  async replyState(id: string, from: string, to: string, attempts: number, kind: AgentReplyKind = "FINAL"): Promise<boolean> {
    const result = await this.pool.query("UPDATE agent_reply SET state=$3,updated_at=now(),next_attempt_at=now()+interval '10 seconds' WHERE id=$1 AND state=$2 AND attempts=$4 AND kind=$5 RETURNING id", [id, from, to, attempts, kind]);
    return result.rows.length === 1;
  }

  async replySent(reply: StoredReply, target?: string): Promise<boolean> {
    if (reply.kind === "RECEIPT" && !target) throw new AgentError("INVALID", "接收提示缺少消息标识");
    return this.transaction(async (client) => {
      const updated = await client.query("UPDATE agent_reply SET state='SENT',updated_at=now() WHERE id=$1 AND kind=$2 AND state='SENDING' AND attempts=$3 RETURNING id", [reply.id, reply.kind, reply.attempts]);
      if (!updated.rows.length) return false;
      // Commit the receipt and its update target together, before a final reply can be claimed.
      if (reply.kind === "RECEIPT") await client.query("UPDATE agent_event SET reply_target=$2 WHERE id=$1", [reply.id, target]);
      return true;
    });
  }

  async recordTool(event: StoredEvent, action: string, result: "success" | "failure"): Promise<void> {
    await this.pool.query("INSERT INTO agent_audit(id,account_id,event_id,action,result) VALUES ($1,$2,$3,$4,$5)", [randomUUID(), event.account_id, event.id, action, result]);
  }

  async maintenance(): Promise<void> {
    await this.transaction(async (client) => {
      await client.query("DELETE FROM agent_event WHERE created_at < now()-interval '30 days'");
      await client.query("DELETE FROM agent_draft WHERE updated_at < now()-interval '90 days'");
      await client.query("DELETE FROM agent_audit WHERE created_at < now()-interval '180 days'");
      // Proofs contain user text; keep them only while delivery can still be attempted.
      await client.query("UPDATE agent_event SET proof='' WHERE proof<>'' AND created_at < now()-interval '5 minutes'");
    });
  }
}
