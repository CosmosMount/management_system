import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { TEAM_OPTIONS, TECH_GROUP_OPTIONS } from "@/lib/constants";
import { procurementSummaryWhere } from "@/lib/procurement-visibility";
import type { SummaryRow } from "@/lib/procurement-summary-types";

export const SUMMARY_PAGE_SIZE = 20;
type Params = Record<string, string | string[] | undefined>;
export type SummaryFilter = { team: string; techGroup: string; page: number };

export function parseSummaryFilter(params: Params): SummaryFilter {
  const first = (value: Params[string]) => Array.isArray(value) ? value[0] : value;
  const team = first(params.team) ?? "";
  const techGroup = first(params.techGroup) ?? "";
  const page = Number(first(params.page) ?? 1);
  return {
    team: (TEAM_OPTIONS as readonly string[]).includes(team) ? team : "",
    techGroup: (TECH_GROUP_OPTIONS as readonly string[]).includes(techGroup) ? techGroup : "",
    page: Number.isSafeInteger(page) && page > 0 ? Math.min(page, 1_000_000) : 1,
  };
}

const itemSelect = {
  name: true, spec: true, itemKind: true, purchaseLink: true,
  referenceImagePath: true, referenceImagePaths: true, processingVendor: true,
  quantity: true, unitPrice: true,
  order: { select: {
    id: true, orderNo: true, initiatorName: true, team: true, techGroup: true,
    status: true, totalPrice: true, createdAt: true,
  } },
} satisfies Prisma.PurchaseItemSelect;

function orderWhere(filter: Pick<SummaryFilter, "team" | "techGroup">): Prisma.PurchaseOrderWhereInput {
  return { ...procurementSummaryWhere(), ...(filter.team ? { team: filter.team } : {}), ...(filter.techGroup ? { techGroup: filter.techGroup } : {}) };
}

function toRow(item: Prisma.PurchaseItemGetPayload<{ select: typeof itemSelect }>): SummaryRow {
  const { order, name, ...fields } = item;
  return {
    ...fields, itemName: name, orderId: order.id, orderNo: order.orderNo,
    initiatorName: order.initiatorName, team: order.team, techGroup: order.techGroup,
    status: order.status, orderTotal: order.totalPrice,
    createdAt: order.createdAt.toISOString(), lineTotal: item.quantity * item.unitPrice,
  };
}

const itemOrder = [{ order: { createdAt: "desc" } }, { orderId: "asc" }, { id: "asc" }] satisfies Prisma.PurchaseItemOrderByWithRelationInput[];

export async function getSummaryPage(filter: SummaryFilter) {
  // A snapshot keeps the filtered total, count and page consistent during edits.
  return prisma.$transaction(async (tx) => {
    const [totals] = await tx.$queryRaw<Array<{ count: bigint; total: number }>>(Prisma.sql`
      SELECT COUNT(*) AS count, COALESCE(SUM(i.quantity * i."unitPrice"), 0)::float8 AS total
      FROM "PurchaseItem" i JOIN "PurchaseOrder" o ON o.id = i."orderId"
      WHERE o.status NOT IN ('DRAFT', 'REJECTED')
        AND (o.status <> 'REIMBURSEMENT_CLOSED' OR o."reimbursementClosedCountsAsCompleted")
      ${filter.team ? Prisma.sql`AND o.team = ${filter.team}` : Prisma.empty}
      ${filter.techGroup ? Prisma.sql`AND o."techGroup" = ${filter.techGroup}` : Prisma.empty}
    `);
    const count = Number(totals.count);
    const pageCount = Math.max(1, Math.ceil(count / SUMMARY_PAGE_SIZE));
    const page = Math.min(filter.page, pageCount);
    const items = await tx.purchaseItem.findMany({
      where: { order: orderWhere(filter) }, select: itemSelect, orderBy: itemOrder,
      skip: (page - 1) * SUMMARY_PAGE_SIZE, take: SUMMARY_PAGE_SIZE,
    });
    return { rows: items.map(toRow), count, grandTotal: totals.total, page, pageCount };
  }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead });
}

export async function getSummaryExportRows(team: string): Promise<SummaryRow[]> {
  // A team BOM includes all technical groups; the all-team BOM ignores table filters.
  const items = await prisma.purchaseItem.findMany({
    where: { order: orderWhere({ team, techGroup: "" }) }, select: itemSelect, orderBy: itemOrder,
  });
  return items.map(toRow);
}
