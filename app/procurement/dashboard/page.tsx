import { LiveAutoRefresh } from "@/components/live-auto-refresh";
import { ProcurementDashboardCharts } from "@/components/procurement-dashboard-charts";
import { ProcurementDashboardHeader } from "@/components/procurement/procurement-back-link";
import { ProcurementPageLayout } from "@/components/procurement/procurement-page-layout";
import { getCurrentUserLiveVersion } from "@/lib/live-version-current";
import { buildDashboardChartsData } from "@/lib/procurement-dashboard-stats";
import { resolveProcurementHandlerNames } from "@/lib/procurement-order-handlers";
import { listBudgetPoolViews } from "@/lib/procurement-budget";
import { currentBudgetPeriod } from "@/lib/procurement-budget-period";
import { procurementSummaryWhere } from "@/lib/procurement-visibility";
import { prisma } from "@/lib/prisma";
import { PROCUREMENT_BUDGET_BOARD_ENABLED, PROCUREMENT_DELAY_BOARD_ENABLED } from "@/lib/constants";

export default async function DashboardPage() {
  const [liveVersion, orders, budgetPools, rollups] = await Promise.all([
    getCurrentUserLiveVersion("procurement-dashboard"),
    PROCUREMENT_DELAY_BOARD_ENABLED ? prisma.purchaseOrder.findMany({
      where: { status: { notIn: ["DRAFT", "REJECTED", "COMPLETED", "REIMBURSEMENT_CLOSED"] } },
      select: {
        id: true,
        orderNo: true,
        initiatorName: true,
        team: true,
        techGroup: true,
        status: true,
        totalPrice: true,
        statusEnteredAt: true,
        teamApproved: true,
        techGroupApproved: true,
      },
      orderBy: [{ statusEnteredAt: "asc" }, { createdAt: "desc" }, { id: "asc" }],
      take: 8,
    }) : [],
    PROCUREMENT_BUDGET_BOARD_ENABLED ? listBudgetPoolViews() : [],
    prisma.purchaseOrder.groupBy({
      by: ["team", "initiatorName", "status", "reimbursementClosedCountsAsCompleted"],
      where: procurementSummaryWhere(),
      _sum: { totalPrice: true },
      _count: { _all: true },
      _max: { createdAt: true },
      orderBy: { _max: { createdAt: "desc" } },
    }),
  ]);

  const budgetPeriod = currentBudgetPeriod();

  const activeOrders = orders.filter(
    (o) =>
      o.status !== "COMPLETED" &&
      o.status !== "REJECTED" &&
      o.status !== "REIMBURSEMENT_CLOSED" &&
      o.status !== "DRAFT",
  );
  const handlerNamesByOrderId = await resolveProcurementHandlerNames(
    activeOrders.map((o) => ({
      id: o.id,
      status: o.status,
      team: o.team,
      techGroup: o.techGroup,
      initiatorName: o.initiatorName,
      teamApproved: o.teamApproved,
      techGroupApproved: o.techGroupApproved,
    })),
  );

  const chartData = buildDashboardChartsData(
    orders.map((o) => ({
      id: o.id,
      orderNo: o.orderNo,
      initiatorName: o.initiatorName,
      team: o.team,
      techGroup: o.techGroup,
      status: o.status,
      totalPrice: o.totalPrice,
      statusEnteredAt: o.statusEnteredAt,
    })),
    budgetPools,
    budgetPeriod,
    handlerNamesByOrderId,
    rollups.map((row) => ({ team: row.team, initiatorName: row.initiatorName, status: row.status, reimbursementClosedCountsAsCompleted: row.reimbursementClosedCountsAsCompleted, totalPrice: row._sum.totalPrice ?? 0, count: row._count._all })),
  );

  return (
    <>
      <LiveAutoRefresh
        scope="procurement-dashboard"
        initialVersion={liveVersion}
        intervalMs={10000}
      />
      <ProcurementDashboardHeader />
      <ProcurementPageLayout className="space-y-6">
        <ProcurementDashboardCharts data={chartData} />
      </ProcurementPageLayout>
    </>
  );
}
