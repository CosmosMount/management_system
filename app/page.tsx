import Link from "next/link";
import {
  Bell,
  ClipboardCheck,
  FolderKanban,
  PackageSearch,
  Shield,
  ShoppingCart,
} from "lucide-react";
import { AppHeader } from "@/components/app-header";
import { LiveAutoRefresh } from "@/components/live-auto-refresh";
import { NavCard } from "@/components/nav-card";
import { OrderStatusBadge } from "@/components/order-status-badge";
import { PageShell } from "@/components/page-shell";
import { EmptyState, PageHeader } from "@/components/ui/page-header";
import { isActiveFeishuOpenId } from "@/lib/active-account";
import { auth } from "@/lib/auth";
import { getCurrentUserLiveVersion } from "@/lib/live-version-current";
import { getRequestUserRoles as getUserRoles, isRequestSuperAdmin as isSuperAdmin } from "@/lib/permissions";
import {
  getProcurementPendingOrders,
  procurementPendingOrderHref,
} from "@/lib/procurement-pending-orders";
import { getCurrentProjectManagementActor } from "@/lib/project-management/identity";
import { getUnreadInAppNotificationCount } from "@/lib/project-management/queries/notification-queries";
import { routes } from "@/lib/routes";

const PENDING_PREVIEW_LIMIT = 6;

/** 未注册项目管理身份的用户没有通知，首页不因此报错。 */
async function loadUnreadNotificationCount(): Promise<number | null> {
  try {
    const actor = await getCurrentProjectManagementActor();
    return await getUnreadInAppNotificationCount(actor);
  } catch {
    return null;
  }
}

export default async function HomePage() {
  const liveVersion = await getCurrentUserLiveVersion("profile");
  const session = await auth();
  const openId = session?.user?.openId;
  const showAdmin = !!openId && (await isSuperAdmin(openId));
  const activeOpenId =
    openId && (await isActiveFeishuOpenId(openId)) ? openId : undefined;
  const roles = activeOpenId ? await getUserRoles(activeOpenId) : [];
  const [pendingOrders, unreadCount] = await Promise.all([
    getProcurementPendingOrders({ userOpenId: activeOpenId, roles }),
    loadUnreadNotificationCount(),
  ]);

  const stats = [
    {
      href: routes.procurement.pending,
      label: "待处理采购订单",
      value: pendingOrders.length,
      icon: ClipboardCheck,
    },
    ...(unreadCount === null
      ? []
      : [
          {
            href: routes.progress.notifications,
            label: "未读项目通知",
            value: unreadCount,
            icon: Bell,
          },
        ]),
  ];

  return (
    <>
      <AppHeader />
      <LiveAutoRefresh
        scope="profile"
        initialVersion={liveVersion}
        intervalMs={10000}
      />
      <PageShell>
        <main className="mx-auto w-full min-w-0 max-w-6xl flex-1 px-4 py-6 sm:px-6 lg:px-8">
          <PageHeader
            title="工作台"
            description={
              session?.user?.name
                ? `${session.user.name}，需要你处理的事项集中在这里`
                : "需要你处理的事项集中在这里"
            }
          />

          <div className="grid grid-cols-2 gap-3 sm:gap-4">
            {stats.map((stat) => {
              const Icon = stat.icon;
              return (
                <Link
                  key={stat.href}
                  href={stat.href}
                  className="flex items-center justify-between gap-3 rounded-xl border bg-card px-5 py-4 transition-colors hover:border-primary/40 focus-visible:outline-2 focus-visible:outline-ring"
                >
                  <span className="min-w-0">
                    <span className="block text-13 text-muted-foreground">{stat.label}</span>
                    <span className="mt-1 block text-xl font-semibold tabular-nums text-foreground">
                      {stat.value}
                    </span>
                  </span>
                  <Icon className="size-5 shrink-0 text-muted-foreground" aria-hidden="true" />
                </Link>
              );
            })}
          </div>

          <div className="mt-4 grid gap-4 lg:grid-cols-[minmax(0,1fr)_20rem]">
            <section className="min-w-0 rounded-xl border bg-card" aria-labelledby="home-pending-title">
              <div className="flex items-center justify-between border-b border-border-subtle px-5 py-3.5">
                <h2 id="home-pending-title" className="text-base font-semibold">
                  待我处理
                </h2>
                <Link href={routes.procurement.pending} className="touch-hitbox text-13 text-primary hover:underline">
                  全部
                </Link>
              </div>
              {pendingOrders.length === 0 ? (
                <EmptyState
                  icon={<ClipboardCheck />}
                  title="暂无待处理事项"
                  description="需要你审批或补充材料的采购订单会出现在这里"
                />
              ) : (
                <ul className="divide-y divide-border-subtle">
                  {pendingOrders.slice(0, PENDING_PREVIEW_LIMIT).map((order) => (
                    <li key={order.id}>
                      <Link
                        href={procurementPendingOrderHref(order.id, order.status)}
                        className="flex min-w-0 flex-col gap-1 px-5 py-3 transition-colors hover:bg-primary-soft/40 sm:flex-row sm:items-center sm:gap-4"
                      >
                        <span className="min-w-0 flex-1">
                          <span className="block truncate font-medium">{order.orderNo}</span>
                          <span className="block truncate text-13 text-muted-foreground">
                            {order.initiatorName} · {order.team} / {order.techGroup}
                          </span>
                        </span>
                        <span className="shrink-0 tabular-nums text-muted-foreground">
                          ¥{order.totalPrice.toFixed(2)}
                        </span>
                        <OrderStatusBadge status={order.status} />
                      </Link>
                    </li>
                  ))}
                </ul>
              )}
            </section>

            <section className="flex min-w-0 flex-col gap-3" aria-label="业务模块">
              <NavCard
                href={routes.procurement.root}
                title="采购管理"
                description="采购申请、订单审批、报销与统计看板"
                icon={ShoppingCart}
              />
              <NavCard
                href={routes.materials.root}
                title="物资管理"
                description="物资台账、二维码领用归还与在用状态"
                icon={PackageSearch}
              />
              <NavCard
                href={routes.progress.root}
                title="项目管理"
                description="Task 工作台、资源计划与站内通知"
                icon={FolderKanban}
              />
              {showAdmin && (
                <NavCard
                  href="/admin"
                  title="管理员面板"
                  description="角色权限、通讯录同步与采购预算配置"
                  icon={Shield}
                />
              )}
            </section>
          </div>
        </main>
      </PageShell>
    </>
  );
}
