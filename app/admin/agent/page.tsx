import { AgentSettingsPanel } from "@/components/admin/agent-settings-panel";
import { requireGlobalSuperAdministrator } from "@/lib/account-authorization";
import { redirect } from "next/navigation";

export default async function AdminAgentPage() {
  try { await requireGlobalSuperAdministrator(); } catch { redirect("/"); }
  return <AgentSettingsPanel />;
}
