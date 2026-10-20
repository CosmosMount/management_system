import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, History, PackageCheck, PackageOpen } from "lucide-react";
import { MaterialQrCode } from "@/components/material-management/material-qr-code";
import { MaterialDeleteButton } from "@/components/material-management/material-delete-button";
import { canDeleteMaterial } from "@/lib/material-management/permissions";
import { D110SerialPrinter } from "@/components/material-management/d110-serial-printer";
import { ImagePreview } from "@/components/image-preview";
import { PageCommandBar } from "@/components/project-management/shell/page-command-bar";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { List, ListContent, ListEmpty, ListItem } from "@/components/ui/list";
import { buildAppUrl } from "@/lib/app-origin";
import { getMaterialDetail } from "@/lib/material-management/queries";
import {
  formatMaterialDateTime,
  formatMaterialPrice,
} from "@/lib/material-management/presentation";
import { getRequestAppOrigin } from "@/lib/request-origin";
import { routes } from "@/lib/routes";
import { cn } from "@/lib/utils";
import { getMaterialActorOrRedirect } from "../_auth";

export default async function MaterialDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const actor = await getMaterialActorOrRedirect(routes.materials.detail(id));
  const material = await getMaterialDetail(id).catch(() => null);
  if (!material) notFound();
  const scanUrl = buildAppUrl(
    routes.materials.scan(material.qrToken),
    await getRequestAppOrigin(),
  );

  return (
    <>
      <PageCommandBar
        title={material.name}
        description="查看物资信息、专属二维码与领用历史。"
        sectionLabel="物资管理"
        testId="material-management-command-bar"
        actions={
          <>
          {!material.deletedAt && canDeleteMaterial(actor, material.createdByAccountId) && (
            <MaterialDeleteButton
              materialId={material.id}
              materialName={material.name}
              pairedMaterialName={material.pairedMaterial?.name ?? null}
              inUse={Boolean(material.activeLoan)}
            />
          )}
          <Link
            href={routes.materials.root}
            className={cn(buttonVariants({ variant: "outline" }))}
          >
            <ArrowLeft aria-hidden="true" />
            返回台账
          </Link>
          </>
        }
      />
      <div className="grid w-full min-w-0 max-w-[96rem] gap-6 px-4 py-6 sm:px-6 lg:grid-cols-[minmax(0,1fr)_minmax(20rem,26rem)] lg:px-8">
        <div className="min-w-0 space-y-6">
          {material.deletedAt && (
            <p role="status" className="rounded-lg border bg-muted p-4 text-sm">
              物资已删除（{formatMaterialDateTime(material.deletedAt)}），不可再领用。以下保留历史信息供查询。
            </p>
          )}
          <Card>
            <CardHeader>
              <CardTitle>物资信息</CardTitle>
            </CardHeader>
            <CardContent>
              <dl className="grid grid-cols-2 gap-x-4 gap-y-4 [overflow-wrap:anywhere]">
                <Info label="名称" value={material.name} />
                <Info
                  label="价格"
                  value={formatMaterialPrice(material.price)}
                />
                <Info label="所属技术组" value={material.techGroup} />
                <Info
                  label="登记时间"
                  value={formatMaterialDateTime(material.createdAt)}
                />
                <Info label="登记人" value={material.createdByName} />
                {material.pairedMaterial && (
                  <div className="min-w-0">
                    <dt className="text-sm text-muted-foreground">配套物品</dt>
                    <dd className="mt-1 break-words font-medium">
                      <Link
                        href={routes.materials.detail(material.pairedMaterial.id)}
                        className="hover:text-primary hover:underline"
                      >
                        {material.pairedMaterial.name}
                      </Link>
                    </dd>
                  </div>
                )}
              </dl>
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="grid grid-cols-[1fr_auto] items-start">
              <div>
                <CardTitle>当前状态</CardTitle>
                <p className="mt-1 text-sm text-muted-foreground">
                  台账中的在用关系以最近一次成功扫码为准。
                </p>
              </div>
              <Badge variant={material.deletedAt ? "neutral" : material.activeLoan ? "info" : "success"}>
                {material.deletedAt ? "已删除" : material.activeLoan ? "使用中" : "可领用"}
              </Badge>
            </CardHeader>
            <CardContent>
              {material.activeLoan ? (
                <div className="flex items-start gap-3 rounded-lg bg-muted/60 p-4">
                  <PackageOpen
                    className="mt-0.5 size-5 shrink-0 text-primary"
                    aria-hidden="true"
                  />
                  <div className="min-w-0">
                    <p className="break-words font-medium">
                      {material.activeLoan.borrowerName}
                    </p>
                    <p className="mt-1 text-sm text-muted-foreground">
                      {formatMaterialDateTime(
                        material.activeLoan.checkedOutAt,
                      )} 领用
                    </p>
                  </div>
                </div>
              ) : (
                <div className="flex items-start gap-3 rounded-lg bg-muted/60 p-4">
                  <PackageCheck
                    className="mt-0.5 size-5 shrink-0 text-primary"
                    aria-hidden="true"
                  />
                  <p className="text-sm text-muted-foreground">
                    {material.deletedAt ? "物资已删除，二维码已停用。" : "当前无人使用，登录用户扫描此物资的专属二维码后可确认领用。"}
                  </p>
                </div>
              )}
            </CardContent>
          </Card>

          <section aria-labelledby="material-history-heading">
            <div className="mb-3 flex items-center gap-2">
              <History className="size-5 text-primary" aria-hidden="true" />
              <h2 id="material-history-heading" className="text-lg font-semibold">
                领用历史
              </h2>
            </div>
            {material.history.length === 0 ? (
              <ListEmpty>暂无领用记录</ListEmpty>
            ) : (
              <List aria-label="领用历史">
                {material.history.map((loan) => (
                  <ListItem key={loan.id}>
                    <ListContent>
                      <p className="break-words font-medium">
                        {loan.borrowerName}
                      </p>
                      <p className="mt-1 text-sm text-muted-foreground">
                        {formatMaterialDateTime(loan.checkedOutAt)} 领用
                        <span aria-hidden="true"> · </span>
                        {loan.returnedAt
                          ? `${formatMaterialDateTime(loan.returnedAt)} 归还`
                          : "尚未归还"}
                      </p>
                      {loan.returnPhotoPath && (
                        <ImagePreview
                          src={loan.returnPhotoPath}
                          alt={`${loan.borrowerName}的物资归还照片`}
                          wrapperClassName="mt-3 block w-fit rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                          className="h-20 w-20 rounded-lg border bg-muted object-cover"
                        />
                      )}
                    </ListContent>
                    <Badge variant={loan.returnedAt ? "outline" : "secondary"}>
                      {loan.returnedAt ? "已归还" : "使用中"}
                    </Badge>
                  </ListItem>
                ))}
              </List>
            )}
          </section>
        </div>

        {!material.deletedAt && <Card className="h-fit lg:sticky lg:top-20">
          <CardHeader>
            <CardTitle>专属二维码</CardTitle>
            <p className="text-sm text-muted-foreground">
              此二维码长期对应当前物资。请下载并粘贴到实物上，不要为每次领用重复生成。
            </p>
          </CardHeader>
          <CardContent>
            <MaterialQrCode
              materialName={material.name}
              scanUrl={scanUrl}
            />
            <D110SerialPrinter
              materialName={material.name}
              price={formatMaterialPrice(material.price)}
              scanUrl={scanUrl}
              techGroup={material.techGroup}
            />
          </CardContent>
        </Card>}
      </div>
    </>
  );
}

function Info({ label, value }: { label: string; value: string }) {
  return (
    <div className="min-w-0">
      <dt className="text-sm text-muted-foreground">{label}</dt>
      <dd className="mt-1 break-words font-medium">{value}</dd>
    </div>
  );
}
