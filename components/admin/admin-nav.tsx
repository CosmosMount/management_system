"use client";

import type { ReactNode } from "react";
import { Bot, Flag, LayoutDashboard, RefreshCw, Shield, ShieldCheck, Wallet } from "lucide-react";
import {
  ManagementShell,
  type ManagementNavigationItem,
} from "@/components/management-shell";
import { routes } from "@/lib/routes";

const adminNavItems: ManagementNavigationItem[] = [
  { href: routes.admin.root, label: "概览", icon: LayoutDashboard },
  { href: routes.admin.system, label: "系统同步", icon: RefreshCw },
  { href: routes.admin.agent, label: "Agent 助手", icon: Bot },
  { href: routes.admin.accounts, label: "账号与权限", icon: ShieldCheck },
  { href: routes.admin.budgetPools, label: "采购预算池", icon: Wallet },
  { href: routes.admin.timeMarkers, label: "关键时间点", icon: Flag },
].map((item) => ({ ...item, match: (pathname: string) => pathname === item.href }));

/** 管理员面板与其他模块共用侧栏外壳。 */
export function AdminShell({ children }: { children: ReactNode }) {
  return (
    <ManagementShell
      title="管理员面板"
      icon={Shield}
      navigationItems={adminNavItems}
      testIdPrefix="admin"
    >
      {children}
    </ManagementShell>
  );
}
