import { redirect } from "next/navigation";
import type { ReactNode } from "react";
import { AdminShell } from "@/components/admin/admin-nav";
import { AppHeader } from "@/components/app-header";
import { LiveAutoRefresh } from "@/components/live-auto-refresh";
import { PageShell } from "@/components/page-shell";
import { PageHeader } from "@/components/ui/page-header";
import { auth } from "@/lib/auth";
import { getCurrentUserLiveVersion } from "@/lib/live-version-current";
import { isRequestSuperAdmin as isSuperAdmin } from "@/lib/permissions";

export default async function AdminLayout({
  children,
}: {
  children: ReactNode;
}) {
  const session = await auth();
  if (!session?.user?.openId) {
    redirect("/login");
  }
  if (!(await isSuperAdmin(session.user.openId))) {
    redirect("/");
  }

  const liveVersion = await getCurrentUserLiveVersion("admin");

  return (
    <>
      <AppHeader />
      <LiveAutoRefresh
        scope="admin"
        initialVersion={liveVersion}
        intervalMs={10000}
      />
      <PageShell>
        <AdminShell>
          <div className="mx-auto w-full min-w-0 max-w-[1440px] px-4 pt-4 pb-8 sm:px-6 lg:px-8 lg:pt-6">
            <PageHeader title="管理员面板" description="角色权限、通讯录同步与采购预算配置" />
            <div className="space-y-6">{children}</div>
          </div>
        </AdminShell>
      </PageShell>
    </>
  );
}
