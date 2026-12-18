import type { OrderStatus } from "@prisma/client";
import { statusLabels } from "@/lib/permissions-client";
import type { BudgetPoolView } from "@/lib/procurement-budget";
import { routes } from "@/lib/routes";

export type ChartSlice = {
  label: string;
  value: number;
  amount?: number;
  color: string;
};

export type BarRow = {
  label: string;
  sublabel?: string;
  value: number;
  href?: string;
};

export type BudgetPoolRow = {
  name: string;
  projects: string[];
  team: string;
  budget: number;
  used: number;
  usagePercent: number;
};

export type SpendSeries = {
  total: number;
  teamSpending: ChartSlice[];
  initiatorRanking: BarRow[];
};

export type DashboardChartsData = {
  teamSpending: ChartSlice[];
  statusDistribution: ChartSlice[];
  initiatorRanking: BarRow[];
  delayRanking: BarRow[];
  completedTotal: number;
  activeOrderCount: number;
  budgetPools: BudgetPoolRow[];
  budgetPeriod: string;
  /** 支出口径：已完成 / 全部已提交（非草稿、非驳回） */
  spendByScope: {
    completed: SpendSeries;
    all: SpendSeries;
  };
};

// 与 app/globals.css 的 --chart-* 分类色保持一致，切片颜色随设计令牌变化。
const CHART_COLORS = Array.from(
  { length: 8 },
  (_, index) => `var(--chart-${index + 1})`,
);

type OrderForStats = {
  id: string;
  orderNo: string;
  initiatorName: string;
  team: string;
  techGroup: string;
  status: OrderStatus;
  reimbursementClosedCountsAsCompleted?: boolean;
  totalPrice: number;
  statusEnteredAt: Date;
};

function colorAt(index: number): string {
  return CHART_COLORS[index % CHART_COLORS.length];
}

function toSlices(
  entries: [string, number][],
  minShare = 0,
): ChartSlice[] {
  const filtered = entries.filter(([, v]) => v > minShare);
  return filtered.map(([label, value], i) => ({
    label,
    value,
    color: colorAt(i),
  }));
}

function daysSince(date: Date): number {
  return Math.max(
    0,
    Math.floor((Date.now() - date.getTime()) / (24 * 60 * 60 * 1000)),
  );
}

function buildSpendSeries(orders: Pick<OrderForStats, "team" | "initiatorName" | "totalPrice">[]): SpendSeries {
  const teamTotals = new Map<string, number>();
  const initiatorTotals = new Map<string, number>();
  let total = 0;

  for (const order of orders) {
    total += order.totalPrice;
    teamTotals.set(
      order.team,
      (teamTotals.get(order.team) ?? 0) + order.totalPrice,
    );
    initiatorTotals.set(
      order.initiatorName,
      (initiatorTotals.get(order.initiatorName) ?? 0) + order.totalPrice,
    );
  }

  return {
    total,
    teamSpending: toSlices(
      [...teamTotals.entries()].sort((a, b) => b[1] - a[1]),
    ),
    initiatorRanking: [...initiatorTotals.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 8)
      .map(([label, value]) => ({ label, value })),
  };
}

export type DashboardOrderRollup = {
  team: string;
  initiatorName: string;
  status: OrderStatus;
  reimbursementClosedCountsAsCompleted?: boolean;
  totalPrice: number;
  count: number;
};

/** 支出可按已完成 / 全部已提交切换；活跃单计入状态与拖延统计 */
export function buildDashboardChartsData(
  orders: OrderForStats[],
  poolViews: BudgetPoolView[] = [],
  budgetPeriod = "",
  handlerNamesByOrderId: ReadonlyMap<string, string> = new Map(),
  rollups?: DashboardOrderRollup[],
): DashboardChartsData {
  const spendOrders = rollups ?? orders;
  const completed = spendOrders.filter((o) => o.status === "COMPLETED" || (o.status === "REIMBURSEMENT_CLOSED" && o.reimbursementClosedCountsAsCompleted));
  const submitted = spendOrders.filter(
    (o) => o.status !== "REJECTED" && o.status !== "DRAFT" && (o.status !== "REIMBURSEMENT_CLOSED" || o.reimbursementClosedCountsAsCompleted === true),
  );
  const active = orders.filter(
    (o) =>
      o.status !== "COMPLETED" &&
      o.status !== "REJECTED" &&
      o.status !== "REIMBURSEMENT_CLOSED" &&
      o.status !== "DRAFT",
  );

  const statusCounts = new Map<string, number>();
  const statusAmounts = new Map<string, number>();
  const activeCounts = rollups?.filter((order) => !["DRAFT", "REJECTED", "COMPLETED", "REIMBURSEMENT_CLOSED"].includes(order.status));
  for (const order of activeCounts ?? active) {
    statusAmounts.set(order.status, (statusAmounts.get(order.status) ?? 0) + order.totalPrice);
    statusCounts.set(
      order.status,
      (statusCounts.get(order.status) ?? 0) + ("count" in order ? order.count : 1),
    );
  }

  const completedSpend = buildSpendSeries(completed);
  const allSpend = buildSpendSeries(submitted);

  const statusDistribution = [...statusCounts.entries()]
    .sort((a, b) => b[1] - a[1])
    .map(([status, count], index) => ({
      label: statusLabels[status as OrderStatus], value: count,
      amount: statusAmounts.get(status) ?? 0, color: colorAt(index),
    }));

  const delayRanking = [...active]
    .sort(
      (a, b) => a.statusEnteredAt.getTime() - b.statusEnteredAt.getTime(),
    )
    .slice(0, 8)
    .map((order) => {
      const focus =
        order.status === "PENDING_APPLICANT_DOCS"
          ? "upload"
          : order.status === "PENDING_APPLICANT_CONFIRM"
            ? "confirm"
            : "approval";
      const handlerName = handlerNamesByOrderId.get(order.id) ?? "—";
      return {
        label: order.orderNo,
        sublabel: `${statusLabels[order.status]} · 处理人：${handlerName} · 采购人：${order.initiatorName}`,
        value: daysSince(order.statusEnteredAt),
        href: `${routes.procurement.detail(order.id)}?focus=${focus}&from=notify#${focus}`,
      };
    });

  const budgetPools = poolViews.map((pool) => {
    return {
      name: pool.label,
      projects: pool.projects,
      team: pool.team,
      budget: pool.budgetAmount,
      used: pool.usedAmount,
      usagePercent: pool.usagePercent,
    };
  });

  return {
    teamSpending: completedSpend.teamSpending,
    statusDistribution,
    initiatorRanking: completedSpend.initiatorRanking,
    delayRanking,
    completedTotal: completedSpend.total,
    activeOrderCount: activeCounts ? activeCounts.reduce((sum, row) => sum + row.count, 0) : active.length,
    budgetPools,
    budgetPeriod,
    spendByScope: {
      completed: completedSpend,
      all: allSpend,
    },
  };
}

export { CHART_COLORS };
