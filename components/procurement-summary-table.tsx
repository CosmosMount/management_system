"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { OrderStatusBadge } from "@/components/order-status-badge";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Button } from "@/components/ui/button";
import { FieldError } from "@/components/ui/field-error";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import Link from "next/link";
import { Download } from "lucide-react";
import { toast } from "sonner";
import { routes } from "@/lib/routes";
import { PurchaseItemReferenceCell } from "@/components/purchase-item-reference-cell";
import { formatPurchaseItemKind } from "@/lib/purchase-item-kind";
import { TEAM_OPTIONS, TECH_GROUP_OPTIONS } from "@/lib/constants";
import type { TeamOption } from "@/lib/constants";
import type { SummaryRow } from "@/lib/procurement-summary-types";

export type { SummaryRow } from "@/lib/procurement-summary-types";

type Props = {
  rows: SummaryRow[];
  team: string;
  techGroup: string;
  count: number;
  grandTotal: number;
  page: number;
  pageCount: number;
};

const ALL_TEAMS = "全部车组";
const ALL_TECH_GROUPS = "全部技术组";

export function ProcurementSummaryTable({ rows, team, techGroup, count, grandTotal, page, pageCount }: Props) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const teamFilter = team || ALL_TEAMS;
  const techGroupFilter = techGroup || ALL_TECH_GROUPS;
  const [exporting, setExporting] = useState(false);
  const [teamExportError, setTeamExportError] = useState("");

  function navigate(nextTeam: string, nextGroup: string, nextPage = 1) {
    const params = new URLSearchParams();
    if (nextTeam && nextTeam !== ALL_TEAMS) params.set("team", nextTeam);
    if (nextGroup && nextGroup !== ALL_TECH_GROUPS) params.set("techGroup", nextGroup);
    if (nextPage > 1) params.set("page", String(nextPage));
    startTransition(() => router.push(`/procurement/summary${params.size ? `?${params}` : ""}`, { scroll: false }));
  }

  async function loadExportRows(exportTeam = ""): Promise<SummaryRow[]> {
    const params = new URLSearchParams();
    if (exportTeam) params.set("team", exportTeam);
    const response = await fetch(`/api/procurement/summary?${params}`, { cache: "no-store" });
    if (!response.ok || response.redirected || !response.headers.get("content-type")?.includes("application/json")) {
      throw new Error("采购明细加载失败，请稍后重试");
    }
    const result = await response.json() as { rows: SummaryRow[] };
    return result.rows;
  }

  const hasActiveFilter =
    teamFilter !== ALL_TEAMS || techGroupFilter !== ALL_TECH_GROUPS;

  const canExportTeamBom =
    teamFilter !== ALL_TEAMS &&
    (TEAM_OPTIONS as readonly string[]).includes(teamFilter);

  async function handleExportTeamBom() {
    if (!canExportTeamBom) {
      setTeamExportError("请先选择要导出的车组");
      requestAnimationFrame(() => document.getElementById("procurement-summary-team")?.focus());
      return;
    }
    setExporting(true);
    try {
      const [{ exportTeamBomXlsx }, exportRows] = await Promise.all([import("@/lib/export-procurement-bom"), loadExportRows(teamFilter)]);
      if (!exportRows.length) { toast.error("该车组暂无采购明细"); return; }
      exportTeamBomXlsx(exportRows, teamFilter as TeamOption);
      toast.success(`已导出 ${teamFilter} BOM`);
    } catch {
      toast.error("BOM 导出失败，请稍后重试");
    } finally {
      setExporting(false);
    }
  }

  async function handleExportAllBom() {
    setExporting(true);
    try {
      const [{ exportAllBomXlsx }, exportRows] = await Promise.all([import("@/lib/export-procurement-bom"), loadExportRows()]);
      if (!exportRows.length) { toast.error("暂无采购明细可导出"); return; }
      exportAllBomXlsx(exportRows);
      toast.success("已导出全部 BOM");
    } catch {
      toast.error("BOM 导出失败，请稍后重试");
    } finally {
      setExporting(false);
    }
  }

  return (
    <div className="space-y-4" aria-busy={pending}>
      <div className="rounded-xl border bg-card px-4 py-3">
        <p className="text-sm text-muted-foreground">当前明细总价</p>
        <p className="text-2xl font-semibold tracking-tight">
          ¥{grandTotal.toFixed(2)}
        </p>
      </div>
      <div className="flex w-full flex-wrap items-center gap-2">
        <span className="w-full text-sm text-muted-foreground sm:w-auto">按组别查看：</span>
        <Select
          value={teamFilter}
          disabled={pending}
          onValueChange={(value) => { if (value) { navigate(value, techGroupFilter); if (value !== ALL_TEAMS) setTeamExportError(""); } }}
        >
          <SelectTrigger id="procurement-summary-team" aria-label="按车组筛选" className="w-[calc(50%-0.25rem)] sm:w-[140px]" aria-invalid={Boolean(teamExportError)} aria-describedby={teamExportError ? "procurement-summary-team-error" : undefined}>
            <SelectValue placeholder="全部车组" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL_TEAMS}>全部车组</SelectItem>
            {TEAM_OPTIONS.map((team) => (
              <SelectItem key={team} value={team}>
                {team}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <FieldError id="procurement-summary-team-error" messages={teamExportError} className="w-full sm:order-last" />
        <Select
          value={techGroupFilter}
          disabled={pending}
          onValueChange={(value) => value && navigate(teamFilter, value)}
        >
          <SelectTrigger aria-label="按技术组筛选" className="w-[calc(50%-0.25rem)] sm:w-[140px]">
            <SelectValue placeholder="全部技术组" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL_TECH_GROUPS}>全部技术组</SelectItem>
            {TECH_GROUP_OPTIONS.map((group) => (
              <SelectItem key={group} value={group}>
                {group}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        {hasActiveFilter && (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => {
              navigate(ALL_TEAMS, ALL_TECH_GROUPS);
            }}
          >
            显示全部
          </Button>
        )}
        {hasActiveFilter && (
          <span className="text-sm text-muted-foreground">
            共 {count} 条
          </span>
        )}
        <div className="grid w-full grid-cols-2 gap-2 sm:ml-auto sm:flex sm:w-auto sm:flex-wrap">
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={exporting}
            onClick={() => void handleExportTeamBom()}
          >
            <Download className="mr-1 h-4 w-4" />
            {exporting ? "导出中…" : "导出该车组 BOM"}
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={exporting}
            onClick={() => void handleExportAllBom()}
          >
            <Download className="mr-1 h-4 w-4" />
            {exporting ? "导出中…" : "导出全部 BOM"}
          </Button>
        </div>
      </div>
      <p id="procurement-summary-scroll-hint" className="text-xs text-muted-foreground">明细表可左右滑动查看全部字段，筛选和导出位于表格上方。</p>
      <div role="region" aria-label="采购明细汇总，可横向滚动" aria-describedby="procurement-summary-scroll-hint" tabIndex={0} className="min-w-0 max-w-full overflow-x-auto rounded-xl border bg-card/80 focus-visible:outline-2 focus-visible:outline-ring [&_[data-slot=table-container]]:overflow-visible">
        <Table aria-label="采购明细汇总">
          <TableHeader>
            <TableRow>
              <TableHead>单号</TableHead>
              <TableHead>发起人</TableHead>
              <TableHead>车组</TableHead>
              <TableHead>技术组</TableHead>
              <TableHead>状态</TableHead>
              <TableHead>物品</TableHead>
              <TableHead>规格</TableHead>
              <TableHead>种类</TableHead>
              <TableHead>加工商</TableHead>
              <TableHead>链接/图片</TableHead>
              <TableHead className="text-right">数量</TableHead>
              <TableHead className="text-right">单价</TableHead>
              <TableHead className="text-right">小计</TableHead>
              <TableHead className="text-right">订单总价</TableHead>
              <TableHead>创建时间</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.length === 0 ? (
              <TableRow>
                <TableCell
                  colSpan={15}
                  className="h-24 text-center text-muted-foreground"
                >
                  {hasActiveFilter ? "当前筛选条件下暂无记录" : "暂无采购记录"}
                </TableCell>
              </TableRow>
            ) : (
              rows.map((row, index) => (
                <TableRow key={`${row.orderId}-${index}`}>
                  <TableCell>
                    <Link
                      href={`${routes.procurement.detail(row.orderId)}`}
                      prefetch={false}
                      className="font-medium text-primary hover:underline"
                    >
                      {row.orderNo}
                    </Link>
                  </TableCell>
                  <TableCell>{row.initiatorName}</TableCell>
                  <TableCell>{row.team}</TableCell>
                  <TableCell>{row.techGroup}</TableCell>
                  <TableCell>
                    <OrderStatusBadge status={row.status} />
                  </TableCell>
                  <TableCell>{row.itemName}</TableCell>
                  <TableCell className="text-muted-foreground">
                    {row.spec}
                  </TableCell>
                  <TableCell>{formatPurchaseItemKind(row.itemKind)}</TableCell>
                  <TableCell>{row.processingVendor || "—"}</TableCell>
                  <TableCell>
                    <PurchaseItemReferenceCell
                      itemKind={row.itemKind}
                      purchaseLink={row.purchaseLink}
                      referenceImagePath={row.referenceImagePath}
                      referenceImagePaths={row.referenceImagePaths}
                    />
                  </TableCell>
                  <TableCell className="text-right">{row.quantity}</TableCell>
                  <TableCell className="text-right">
                    ¥{row.unitPrice.toFixed(2)}
                  </TableCell>
                  <TableCell className="text-right font-medium">
                    ¥{row.lineTotal.toFixed(2)}
                  </TableCell>
                  <TableCell className="text-right text-muted-foreground">
                    ¥{row.orderTotal.toFixed(2)}
                  </TableCell>
                  <TableCell className="whitespace-nowrap text-sm text-muted-foreground">
                    {new Date(row.createdAt).toLocaleString("zh-CN")}
                  </TableCell>
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>
      </div>
      <nav aria-label="采购明细分页" className="flex flex-wrap items-center justify-end gap-3">
        <span role="status" className="text-sm text-muted-foreground">
          {pending ? "正在加载…" : `共 ${count} 条 · 第 ${page} / ${pageCount} 页`}
        </span>
        <Button variant="outline" size="sm" disabled={pending || page <= 1} onClick={() => navigate(teamFilter, techGroupFilter, page - 1)}>上一页</Button>
        <Button variant="outline" size="sm" disabled={pending || page >= pageCount} onClick={() => navigate(teamFilter, techGroupFilter, page + 1)}>下一页</Button>
      </nav>
      {rows.length > 0 && (
        <p className="text-right text-sm font-medium text-muted-foreground">
          明细合计（按行小计）：¥{grandTotal.toFixed(2)}
        </p>
      )}
    </div>
  );
}
