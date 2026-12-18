import { randomUUID } from "node:crypto";
import type { Pool } from "pg";
import { z } from "zod";
import { AgentError } from "./contracts";
import { createGatewayModel, type AgentModel } from "./model";
import { adminRequestSchema, publicProfileSchema, settingsViewSchema, type AgentAdminCommand, type AgentSettingsView } from "./settings-contracts";
import { AgentSecretBox } from "./settings-secrets";

const storedProfileSchema = publicProfileSchema.omit({ hasApiKey: true }).extend({ encryptedKey: z.string() });
type StoredProfile = z.infer<typeof storedProfileSchema>;
type SettingsRow = { version: number; epoch: number; enabled: boolean; active_profile_id: string | null; active_model: string | null; profiles: StoredProfile[] };
export type AgentExecutionConfig = { epoch: number; instructions: string; model: AgentModel };
type ModelFactory = typeof createGatewayModel;

export class AgentSettings {
  constructor(private readonly pool: Pool, private readonly secrets: AgentSecretBox, private readonly modelFactory: ModelFactory = createGatewayModel) {}

  private async read(): Promise<SettingsRow> {
    const result = await this.pool.query<SettingsRow>("SELECT * FROM agent_settings WHERE id=1");
    if (!result.rows[0]) throw new AgentError("UNAVAILABLE", "请先完成 Agent 独立数据库迁移");
    return { ...result.rows[0], profiles: z.array(storedProfileSchema).max(20).parse(result.rows[0].profiles) };
  }

  private view(row: SettingsRow): AgentSettingsView {
    return settingsViewSchema.parse({
      version: row.version, enabled: row.enabled, activeProfileId: row.active_profile_id, activeModel: row.active_model,
      profiles: row.profiles.map(({ encryptedKey, ...profile }) => ({ ...profile, hasApiKey: Boolean(encryptedKey) })),
    });
  }

  private profile(row: SettingsRow, id: string): StoredProfile {
    const profile = row.profiles.find((item) => item.id === id);
    if (!profile) throw new AgentError("INVALID", "助手配置不存在，请刷新页面");
    return profile;
  }

  private model(profile: StoredProfile, model: string): AgentModel {
    if (!profile.models.includes(model)) throw new AgentError("INVALID", "请选择该助手已配置的模型");
    return this.modelFactory({ baseUrl: new URL(profile.baseUrl), apiKey: this.secrets.decrypt(profile.encryptedKey, profile.id), model });
  }

  async executionConfig(): Promise<AgentExecutionConfig> {
    const row = await this.read();
    if (!row.enabled || !row.active_profile_id || !row.active_model) throw new AgentError("UNAVAILABLE", "Agent 暂未启用，请管理员先配置并启用助手");
    const profile = this.profile(row, row.active_profile_id);
    return { epoch: row.epoch, instructions: profile.instructions, model: this.model(profile, row.active_model) };
  }

  async isCurrent(epoch: number): Promise<boolean> {
    const result = await this.pool.query<{ enabled: boolean; epoch: number }>("SELECT enabled,epoch FROM agent_settings WHERE id=1");
    return result.rows[0]?.enabled === true && result.rows[0].epoch === epoch;
  }

  async handle(body: unknown): Promise<AgentSettingsView> {
    const { actorAccountId, command } = adminRequestSchema.parse(body);
    const row = await this.read();
    if (command.action === "get") return this.view(row);
    if (row.version !== command.version) throw new AgentError("CONFLICT", "配置已被其他管理员更新，请刷新后重试");
    await this.change(row, command);
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      const updated = await client.query("UPDATE agent_settings SET version=version+1,epoch=$2,enabled=$3,active_profile_id=$4,active_model=$5,profiles=$6,updated_at=now() WHERE id=1 AND version=$1 RETURNING version", [command.version, row.epoch, row.enabled, row.active_profile_id, row.active_model, JSON.stringify(row.profiles)]);
      if (!updated.rows.length) throw new AgentError("CONFLICT", "配置已被其他管理员更新，请刷新后重试");
      await client.query("INSERT INTO agent_audit(id,account_id,action,result) VALUES ($1,$2,$3,'success')", [randomUUID(), actorAccountId, `settings.${command.action}`]);
      await client.query("COMMIT");
      row.version += 1;
      return this.view(row);
    } catch (error) { await client.query("ROLLBACK"); throw error; }
    finally { client.release(); }
  }

  private async change(row: SettingsRow, command: Exclude<AgentAdminCommand, { action: "get" }>) {
    if (command.action === "save") {
      const input = command.profile;
      const previous = input.id ? this.profile(row, input.id) : undefined;
      if (!previous && row.profiles.length >= 20) throw new AgentError("LIMIT", "最多保存 20 个助手配置");
      if (!input.apiKey && (!previous || previous.baseUrl !== input.baseUrl)) throw new AgentError("INVALID", "新增助手或修改 API 地址时，请重新填写 API 密钥");
      const id = previous?.id ?? randomUUID();
      const encryptedKey = input.apiKey ? this.secrets.encrypt(input.apiKey, id) : previous!.encryptedKey;
      const profile: StoredProfile = { id, name: input.name, baseUrl: input.baseUrl, models: input.models, instructions: input.instructions, encryptedKey, verifiedModels: [] };
      row.profiles = previous ? row.profiles.map((item) => item.id === id ? profile : item) : [...row.profiles, profile];
      if (row.active_profile_id === id) { row.enabled = false; row.epoch += 1; }
      return;
    }
    if (command.action === "pause") { row.enabled = false; row.epoch += 1; return; }
    const profile = this.profile(row, command.profileId);
    if (command.action === "delete") {
      if (row.enabled && row.active_profile_id === profile.id) throw new AgentError("CONFLICT", "请先暂停或切换助手，再删除当前配置");
      row.profiles = row.profiles.filter((item) => item.id !== profile.id);
      if (row.active_profile_id === profile.id) { row.active_profile_id = null; row.active_model = null; row.epoch += 1; }
      return;
    }
    if (command.action === "test") {
      try {
        const reply = await this.model(profile, command.model)([{ role: "user", content: "这是模型连接测试，请只回复：连接成功。不需要查询业务或保存草稿。" }], AbortSignal.timeout(15_000));
        if (!reply.content?.trim() && !reply.tool_calls?.length) throw new Error();
      } catch { throw new AgentError("UNAVAILABLE", "模型连接测试失败，请检查 API 地址、密钥、模型名称和工具调用协议"); }
      profile.verifiedModels = [...new Set([...profile.verifiedModels, command.model])];
      return;
    }
    if (!profile.models.includes(command.model) || !profile.verifiedModels.includes(command.model)) throw new AgentError("INVALID", "请先测试所选模型的连接，再启用");
    row.active_profile_id = profile.id; row.active_model = command.model; row.enabled = true; row.epoch += 1;
  }
}
