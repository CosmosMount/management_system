"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Callout } from "@/components/ui/callout";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { profileInputSchema, type AgentAdminCommand, type AgentAdminResult, type AgentPublicProfile, type AgentSettingsView } from "@/lib/agent/settings-contracts";

type ProfileForm = { id?: string; name: string; baseUrl: string; apiKey: string; models: string; instructions: string };
const emptyForm = (): ProfileForm => ({ name: "", baseUrl: "", apiKey: "", models: "", instructions: "" });
const fieldMessages: Record<string, string> = {
  name: "请填写助手名称（最多 80 字）", baseUrl: "请填写 HTTPS API 地址，不含 /chat/completions、查询参数或密钥",
  models: "请逐行填写 1–30 个不重复的模型名称", apiKey: "API 密钥最多 4096 字符", instructions: "补充提示词最多 4000 字",
};

async function requestSettings(command: AgentAdminCommand): Promise<AgentAdminResult> {
  try {
    const response = await fetch("/api/agent/settings", command.action === "get" ? { cache: "no-store" } : {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(command),
    });
    return await response.json() as AgentAdminResult;
  } catch { return { ok: false, error: "连接失败，请检查网络后重试", code: "UNAVAILABLE" }; }
}

export function AgentSettingsPanel() {
  const [settings, setSettings] = useState<AgentSettingsView | null>(null);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [profileId, setProfileId] = useState("");
  const [model, setModel] = useState("");
  const [form, setForm] = useState<ProfileForm | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [deleting, setDeleting] = useState<string | null>(null);

  const applyLoadedSettings = useCallback((result: AgentAdminResult) => {
    if (result.ok) {
      setSettings(result.settings);
      const selected = result.settings.profiles.find((item) => item.id === result.settings.activeProfileId) ?? result.settings.profiles[0];
      setProfileId(selected?.id ?? "");
      setModel(selected?.models.includes(result.settings.activeModel ?? "") ? result.settings.activeModel! : selected?.models[0] ?? "");
    } else setError(result.error);
    setBusy(false);
  }, []);
  useEffect(() => {
    let cancelled = false;
    void requestSettings({ action: "get" }).then((result) => {
      if (!cancelled) applyLoadedSettings(result);
    });
    return () => { cancelled = true; };
  }, [applyLoadedSettings]);

  const load = async () => {
    setBusy(true); setError("");
    applyLoadedSettings(await requestSettings({ action: "get" }));
  };

  const run = async (command: AgentAdminCommand, success: string): Promise<AgentSettingsView | null> => {
    setBusy(true); setError(""); setMessage("");
    const result = await requestSettings(command);
    setBusy(false);
    if (!result.ok) { setError(result.error); return null; }
    setSettings(result.settings); setMessage(success);
    return result.settings;
  };

  function edit(profile?: AgentPublicProfile) {
    setForm(profile ? { id: profile.id, name: profile.name, baseUrl: profile.baseUrl, apiKey: "", models: profile.models.join("\n"), instructions: profile.instructions } : emptyForm());
    setFieldErrors({}); setError(""); setMessage("");
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!form || !settings || busy) return;
    const parsed = profileInputSchema.safeParse({ ...form, models: form.models.split(/[\n,，]+/).map((value) => value.trim()).filter(Boolean), apiKey: form.apiKey || undefined });
    const errors: Record<string, string> = {};
    if (!parsed.success) for (const issue of parsed.error.issues) {
      const field = String(issue.path[0]); errors[field] = fieldMessages[field] ?? "请检查此项";
    }
    const previous = settings.profiles.find((item) => item.id === form.id);
    if (!form.apiKey && (!previous || (parsed.success && previous.baseUrl !== parsed.data.baseUrl))) errors.apiKey = "新增助手或修改 API 地址时需要填写密钥";
    setFieldErrors(errors);
    if (Object.keys(errors).length || !parsed.success) {
      document.getElementById(`agent-${Object.keys(errors)[0]}`)?.focus();
      return;
    }
    const updated = await run({ action: "save", version: settings.version, profile: parsed.data }, "助手已保存，请测试模型连接后启用");
    if (updated) {
      const saved = updated.profiles.find((item) => item.id === form.id) ?? updated.profiles[updated.profiles.length - 1];
      setProfileId(saved.id); setModel(saved.models[0]); setForm(null);
    }
  }

  const selected = settings?.profiles.find((item) => item.id === profileId);
  const active = settings?.profiles.find((item) => item.id === settings.activeProfileId);
  const verified = Boolean(selected?.verifiedModels.includes(model));
  const field = (key: keyof ProfileForm, value: string) => setForm((current) => current ? { ...current, [key]: value } : null);
  const errorFor = (key: string) => fieldErrors[key] ? <p id={`agent-${key}-error`} className="text-sm text-danger">{fieldErrors[key]}</p> : null;

  return (
    <section className="min-w-0 space-y-5" aria-labelledby="agent-settings-title">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 space-y-1">
          <h2 id="agent-settings-title" className="text-xl font-semibold">Agent 助手</h2>
          <p className="text-sm text-muted-foreground">管理通知机器人使用的助手与模型，向所有已绑定、在职的系统用户开放。</p>
        </div>
        <Button variant="outline" disabled={busy} onClick={() => void load()}>刷新配置</Button>
      </div>
      <Callout>助手按对话人的现有权限查询业务，只能保存个人独立草稿。切换助手不会增加业务写入或审批权限。</Callout>
      {error && <Callout tone="danger" role="alert">{error}</Callout>}
      {message && <Callout tone="success" role="status">{message}</Callout>}
      {busy && <p role="status" className="text-sm text-muted-foreground">正在处理，请稍候…</p>}
      {!settings && !busy && <Button onClick={() => void load()}>重新连接配置服务</Button>}
      {settings && <>
        <Card>
          <CardHeader>
            <CardTitle className="flex flex-wrap items-center gap-2">当前使用 <Badge variant={settings.enabled ? "success" : "neutral"}>{settings.enabled ? "已启用" : "已暂停"}</Badge></CardTitle>
            <CardDescription className="break-words">{settings.enabled ? `${active?.name ?? "助手"} · ${settings.activeModel}` : "保存并测试模型后，即可启用聊天。"}</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            {settings.profiles.length ? <>
              <div className="grid min-w-0 gap-4 sm:grid-cols-2">
                <div className="min-w-0 space-y-2">
                  <Label htmlFor="agent-current-profile">助手</Label>
                  <Select value={profileId} disabled={busy} items={settings.profiles.map((item) => ({ value: item.id, label: item.name }))} onValueChange={(value) => {
                    setProfileId(value ?? ""); setModel(settings.profiles.find((item) => item.id === value)?.models[0] ?? "");
                  }}>
                    <SelectTrigger id="agent-current-profile" className="w-full min-w-0"><SelectValue /></SelectTrigger>
                    <SelectContent>{settings.profiles.map((item) => <SelectItem key={item.id} value={item.id}>{item.name}</SelectItem>)}</SelectContent>
                  </Select>
                </div>
                <div className="min-w-0 space-y-2">
                  <Label htmlFor="agent-current-model">模型</Label>
                  <Select value={model} disabled={busy || !selected} items={selected?.models.map((item) => ({ value: item, label: item })) ?? []} onValueChange={(value) => setModel(value ?? "")}>
                    <SelectTrigger id="agent-current-model" className="w-full min-w-0"><SelectValue /></SelectTrigger>
                    <SelectContent>{selected?.models.map((item) => <SelectItem key={item} value={item}>{item}</SelectItem>)}</SelectContent>
                  </Select>
                </div>
              </div>
              <p className="text-sm text-muted-foreground">{verified ? "所选模型已通过连接测试。" : "先测试所选模型；测试只发送固定短文本，不发送业务数据。"} 切换后，新消息使用新配置，旧的未完成请求不会继续执行。</p>
              <div className="flex flex-wrap gap-2">
                <Button variant="outline" disabled={busy || !selected || !model} onClick={() => void run({ action: "test", version: settings.version, profileId, model }, "模型连接测试成功")}>测试所选模型</Button>
                <Button disabled={busy || !verified} onClick={() => void run({ action: "activate", version: settings.version, profileId, model }, "助手已启用，所有有效用户均可私聊使用")}>启用并切换</Button>
                <Button variant="outline" disabled={busy || !settings.enabled} onClick={() => void run({ action: "pause", version: settings.version }, "聊天已暂停，个人草稿保留")}>暂停聊天</Button>
              </div>
            </> : <p className="text-sm text-muted-foreground">还没有助手配置，请先新增助手。</p>}
          </CardContent>
        </Card>
        <div className="flex items-center justify-between gap-3">
          <h3 className="text-base font-semibold">助手配置</h3>
          <Button disabled={busy || Boolean(form) || settings.profiles.length >= 20} onClick={() => edit()}>新增助手</Button>
        </div>
        <div className="grid min-w-0 gap-3 lg:grid-cols-2">
          {settings.profiles.map((profile) => <Card key={profile.id}>
            <CardContent className="space-y-3 pt-5">
              <div className="min-w-0 space-y-1">
                <h4 className="break-words font-medium">{profile.name}</h4>
                <p className="break-all text-sm text-muted-foreground">{profile.baseUrl}</p>
                <p className="text-sm text-muted-foreground">{profile.models.length} 个模型 · {profile.hasApiKey ? "密钥已配置" : "尚未配置密钥"}</p>
              </div>
              <div className="flex flex-wrap gap-2">
                <Button variant="outline" disabled={busy || Boolean(form)} aria-label={`编辑${profile.name}`} onClick={() => edit(profile)}>编辑</Button>
                {deleting === profile.id ? <>
                  <Button variant="outline" disabled={busy} onClick={async () => {
                    const updated = await run({ action: "delete", version: settings.version, profileId: profile.id }, "助手配置已删除");
                    if (updated) {
                      setDeleting(null);
                      if (profileId === profile.id) { setProfileId(updated.profiles[0]?.id ?? ""); setModel(updated.profiles[0]?.models[0] ?? ""); }
                    }
                  }}>确认删除</Button>
                  <Button variant="ghost" disabled={busy} onClick={() => setDeleting(null)}>取消删除</Button>
                </> : <Button variant="ghost" disabled={busy || (settings.enabled && settings.activeProfileId === profile.id)} aria-label={`删除${profile.name}`} onClick={() => setDeleting(profile.id)}>删除</Button>}
              </div>
            </CardContent>
          </Card>)}
        </div>
        {form && <Card>
          <CardHeader>
            <CardTitle>{form.id ? "编辑助手" : "新增助手配置"}</CardTitle>
            <CardDescription>使用兼容 Chat Completions 工具调用的模型 API。密钥保存后不再显示；修改当前助手会暂停聊天，重新测试并启用后恢复。</CardDescription>
          </CardHeader>
          <CardContent>
            <form onSubmit={(event) => void save(event)} noValidate>
              <fieldset disabled={busy} className="min-w-0 space-y-4">
                <div className="space-y-2">
                  <Label htmlFor="agent-name">助手名称</Label>
                  <Input id="agent-name" value={form.name} onChange={(event) => field("name", event.target.value)} maxLength={80} aria-invalid={Boolean(fieldErrors.name)} aria-describedby={fieldErrors.name ? "agent-name-error" : undefined} />
                  {errorFor("name")}
                </div>
                <div className="space-y-2">
                  <Label htmlFor="agent-baseUrl">API 地址（Base URL）</Label>
                  <Input id="agent-baseUrl" type="url" value={form.baseUrl} onChange={(event) => field("baseUrl", event.target.value)} placeholder="https://api.example.com/v1" maxLength={2048} aria-invalid={Boolean(fieldErrors.baseUrl)} aria-describedby={fieldErrors.baseUrl ? "agent-baseUrl-error" : undefined} />
                  {errorFor("baseUrl")}
                </div>
                <div className="space-y-2">
                  <Label htmlFor="agent-apiKey">API 密钥</Label>
                  <Input id="agent-apiKey" type="password" autoComplete="new-password" spellCheck={false} value={form.apiKey} onChange={(event) => field("apiKey", event.target.value)} placeholder={form.id ? "留空保留原密钥；修改 API 地址时必须重填" : "填写模型服务提供的 API Key"} maxLength={4096} aria-invalid={Boolean(fieldErrors.apiKey)} aria-describedby={fieldErrors.apiKey ? "agent-apiKey-error" : undefined} />
                  {errorFor("apiKey")}
                </div>
                <div className="space-y-2">
                  <Label htmlFor="agent-models">模型名称（每行一个）</Label>
                  <Textarea id="agent-models" value={form.models} onChange={(event) => field("models", event.target.value)} rows={3} aria-invalid={Boolean(fieldErrors.models)} aria-describedby={fieldErrors.models ? "agent-models-error" : undefined} />
                  {errorFor("models")}
                </div>
                <div className="space-y-2">
                  <Label htmlFor="agent-instructions">补充提示词（可选）</Label>
                  <Textarea id="agent-instructions" value={form.instructions} onChange={(event) => field("instructions", event.target.value)} rows={4} maxLength={4000} placeholder="例如：回答尽量简洁，先列出待办，再给建议。" aria-invalid={Boolean(fieldErrors.instructions)} aria-describedby={fieldErrors.instructions ? "agent-instructions-error" : undefined} />
                  {errorFor("instructions")}
                </div>
                <div className="sticky bottom-0 flex gap-2 border-t border-subtle bg-card py-3 sm:static">
                  <Button type="submit">保存助手</Button>
                  <Button type="button" variant="outline" onClick={() => { setForm(null); setFieldErrors({}); }}>取消编辑</Button>
                </div>
              </fieldset>
            </form>
          </CardContent>
        </Card>}
      </>}
    </section>
  );
}
