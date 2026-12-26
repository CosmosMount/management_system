"use server";

import { createHash } from "node:crypto";
import { z } from "zod";
import { auth } from "@/lib/auth";
import { OrderStatus, Prisma } from "@prisma/client";
import { mapOrderItems } from "@/lib/procurement-notification-contract";
import {
  enqueueOrderNotificationTx,
  orderNotificationEventKey,
} from "@/lib/notification-producers/procurement";
import { drainNotificationOutboxSoon } from "@/lib/notification-delivery";
import { getNotificationContext } from "@/lib/request-origin";
import {
  MAX_FILE_SIZE,
  MAX_INVOICE_COUNT,
  saveUpload,
  publicPathToStoragePath,
  uploadTypeSets,
} from "@/lib/file-upload";
import { cleanupUploadPaths } from "@/lib/upload-cleanup";
import { MAX_REIMBURSEMENT_LIST_ROWS } from "@/lib/constants";
import {
  formatDocDate,
  generateReimbursementListDocx,
  publicPathToAbsolute,
  saveGeneratedListDoc,
  type ReimbursementDocItem,
} from "@/lib/generate-reimbursement-docx";
import { serializeFilePaths, resolveInvoicePaths } from "@/lib/order-attachments";
import { resolveItemReferenceImagePaths } from "@/lib/purchase-item-images";
import { MAX_REIMBURSEMENT_PHOTO_COUNT, resolvePurchaseLinePhotoPaths, resolvePurchaseLinePhotoSources } from "@/lib/purchase-line-photos";
import { stepTimerResetFields } from "@/lib/order-step-timer";
import { clearProcurementRejectionFields } from "@/lib/procurement-rejection";
import { prisma } from "@/lib/prisma";
import { canRemoveApplicantInvoices, canSupplementApplicantDocs, canUploadApplicantDocs } from "@/lib/permissions";
import { createDomainAuditEventTx } from "@/lib/project-management/audit";
import { logger } from "@/lib/logger";
import {
  assertListSignaturesReady,
  resolveReimbursementListSignatures,
} from "@/lib/reimbursement-list-signatures";
import { revalidateProcurement } from "@/lib/revalidate";
import {
  parseStagedPhotoIds,
  parseStagedUploadIds,
  promoteStagedUpload,
  removeStagedUploads,
} from "@/lib/staged-upload";
import {
  lockActiveProcurementUserTx,
  requireActiveProcurementUser,
} from "@/lib/active-account";

const confirmedItemSchema = z.object({
  id: z.string(),
  name: z.string().trim().min(1, "物品名称不能为空"),
  spec: z.string().trim().min(1, "规格不能为空"),
  quantity: z.coerce.number().int().min(1, "数量至少为 1"),
  lineTotal: z.number().min(0),
  photoSourceId: z.string({ error: "实物照片来源无效，请重新选择" })
    .min(1, "实物照片来源无效，请重新选择")
    .max(200, "实物照片来源无效，请重新选择")
    .optional(),
});

function canEditApplicantDocs(
  status: OrderStatus,
  userOpenId: string | undefined,
  initiatorOpenId: string,
): boolean {
  return (
    canUploadApplicantDocs(status, userOpenId, initiatorOpenId) ||
    canSupplementApplicantDocs(status, userOpenId, initiatorOpenId)
  );
}

export async function uploadApplicantDocs(formData: FormData) {
  const session = await auth();
  if (!session?.user?.openId) {
    throw new Error("未登录");
  }
  await requireActiveProcurementUser(session.user.openId);

  const orderId = String(formData.get("orderId") ?? "");
  const confirmedRaw = String(formData.get("confirmedItems") ?? "[]");
  const stagedInvoiceIds = parseStagedUploadIds(formData.get("stagedInvoiceIds"));
  const stagedPhotoIds = parseStagedPhotoIds(formData.get("stagedPhotoIds"));
  let removedInvoicePaths: string[];
  try {
    removedInvoicePaths = [...new Set(z.array(z.string().min(1).max(1024))
      .max(MAX_INVOICE_COUNT)
      .parse(JSON.parse(String(formData.get("removedInvoicePaths") ?? "[]"))))];
  } catch {
    throw new Error("待删除发票参数无效");
  }

  if (!orderId) {
    throw new Error("参数无效");
  }

  let confirmedItems: z.infer<typeof confirmedItemSchema>[];
  try {
    const parsed = z.array(confirmedItemSchema).parse(JSON.parse(confirmedRaw));
    if (parsed.length === 0) {
      throw new Error("请确认采购明细");
    }
    confirmedItems = parsed;
  } catch (err) {
    if (err instanceof z.ZodError) {
      throw new Error(err.issues[0]?.message ?? "采购明细数据无效");
    }
    throw new Error("采购明细数据无效");
  }

  const order = await prisma.purchaseOrder.findUnique({
    where: { id: orderId },
    include: {
      initiator: { select: { openId: true, name: true, signaturePath: true } },
      items: true,
    },
  });
  if (!order) {
    throw new Error("订单不存在");
  }

  if (
    !canEditApplicantDocs(
      order.status,
      session.user.openId,
      order.initiator.openId,
    )
  ) {
    throw new Error("无上传权限");
  }

  const isInitialSubmit = order.status === OrderStatus.PENDING_APPLICANT_DOCS;
  if (removedInvoicePaths.length > 0 && !canRemoveApplicantInvoices(
    order.status, session.user.openId, order.initiator.openId,
  )) {
    throw new Error("当前状态不允许删除发票");
  }

  if (confirmedItems.length > MAX_REIMBURSEMENT_LIST_ROWS) {
    throw new Error(
      `当前明细 ${confirmedItems.length} 行，验收清单最多支持 ${MAX_REIMBURSEMENT_LIST_ROWS} 行`,
    );
  }
  if (confirmedItems.length === 0) {
    throw new Error("请至少保留一行采购明细");
  }

  const orderItemIds = new Set(order.items.map((item) => item.id));
  const confirmedIds = new Set(confirmedItems.map((item) => item.id));
  for (const item of confirmedItems) {
    const isNew = item.id.startsWith("new_");
    if (!isNew && !orderItemIds.has(item.id)) {
      throw new Error("采购明细与订单不匹配");
    }
  }
  const photoSources = resolvePurchaseLinePhotoSources(confirmedItems);

  const invoices = formData
    .getAll("invoices")
    .filter((f): f is File => f instanceof File && f.size > 0);
  const existingInvoices = resolveInvoicePaths(
    order.invoicePaths,
    order.invoicePath,
  );
  for (const filePath of removedInvoicePaths) {
    const storagePath = publicPathToStoragePath(filePath);
    if (!existingInvoices.includes(filePath) || !storagePath ||
      !storagePath.startsWith(`${orderId}/`) || storagePath.includes("\\") || storagePath.includes("\0") ||
      filePath === order.listDocPath || filePath === order.screenshotPath ||
      order.items.some(
        (item) =>
          resolvePurchaseLinePhotoPaths(item).includes(filePath) ||
          resolveItemReferenceImagePaths(
            item.referenceImagePaths,
            item.referenceImagePath,
          ).includes(filePath),
      )) {
      throw new Error("待删除发票不属于当前订单的有效发票，请刷新后重试");
    }
  }
  const retainedInvoices = existingInvoices.filter((filePath) => !removedInvoicePaths.includes(filePath));
  if (invoices.length === 0 && stagedInvoiceIds.length === 0 && retainedInvoices.length === 0) {
    throw new Error("请至少上传一张发票");
  }
  if (retainedInvoices.length + invoices.length + stagedInvoiceIds.length > MAX_INVOICE_COUNT) {
    throw new Error(`发票最多上传 ${MAX_INVOICE_COUNT} 张`);
  }

  const itemMap = new Map(order.items.map((item) => [item.id, item]));
  const deletedItems = order.items.filter((item) => !confirmedIds.has(item.id));
  /** 共用行沿用来源行的完整照片集合。 */
  const photosByClientId = new Map<string, string[]>();
  const invoicePaths: string[] = [];
  const newlyUploadedPaths: string[] = [];
  const consumedStagedUploadIds = new Set<string>();
  const previousListDocPath = order.listDocPath;
  let listDocPath = "";
  try {
    for (const confirmed of confirmedItems) {
      if (photoSources.get(confirmed.id) !== confirmed.id) continue;
      const dbItem = itemMap.get(confirmed.id);
      const stagedPhotos = stagedPhotoIds[confirmed.id] ?? [];
      const photos = formData.getAll(`photo-${confirmed.id}`)
        .filter((file): file is File => file instanceof File && file.size > 0);
      if (stagedPhotos.length + photos.length > MAX_REIMBURSEMENT_PHOTO_COUNT) {
        throw new Error(`每行或共用组最多上传 ${MAX_REIMBURSEMENT_PHOTO_COUNT} 张实物照片`);
      }
      if (stagedPhotos.length + photos.length > 0) {
        const savedPaths: string[] = [];
        for (const stagedId of stagedPhotos) {
          const promoted = await promoteStagedUpload({
            id: stagedId,
            ownerOpenId: session.user.openId,
            orderId,
            orderNo: order.orderNo,
            purpose: "item-photo",
          });
          savedPaths.push(promoted.publicPath);
          newlyUploadedPaths.push(promoted.publicPath);
          consumedStagedUploadIds.add(stagedId);
        }
        for (const photo of photos) {
          if (photo.size > MAX_FILE_SIZE) {
            throw new Error("单张照片不能超过 20MB");
          }
          const saved = await saveUpload(
            orderId,
            order.orderNo,
            photo,
            "item-photo",
            uploadTypeSets.itemPhoto,
          );
          savedPaths.push(saved);
          newlyUploadedPaths.push(saved);
        }
        photosByClientId.set(confirmed.id, savedPaths);
      } else if (resolvePurchaseLinePhotoPaths(dbItem).length > 0) {
        photosByClientId.set(confirmed.id, resolvePurchaseLinePhotoPaths(dbItem));
      } else {
        throw new Error(`请为「${confirmed.name}」上传至少一张实物照片`);
      }
    }
    for (const confirmed of confirmedItems) {
      const sourceId = photoSources.get(confirmed.id)!;
      photosByClientId.set(confirmed.id, photosByClientId.get(sourceId)!);
    }

    for (const stagedId of stagedInvoiceIds) {
      const promoted = await promoteStagedUpload({
        id: stagedId,
        ownerOpenId: session.user.openId,
        orderId,
        orderNo: order.orderNo,
        purpose: "invoice",
      });
      invoicePaths.push(promoted.publicPath);
      newlyUploadedPaths.push(promoted.publicPath);
      consumedStagedUploadIds.add(stagedId);
    }
    for (let i = 0; i < invoices.length; i++) {
      const saved = await saveUpload(
        orderId,
        order.orderNo,
        invoices[i],
        "invoice",
        uploadTypeSets.invoice,
      );
      invoicePaths.push(saved);
      newlyUploadedPaths.push(saved);
    }
    const finalInvoicePaths = [...retainedInvoices, ...invoicePaths];

    const docItems: ReimbursementDocItem[] = confirmedItems.map((confirmed) => {
      const unitPrice =
        confirmed.quantity > 0 ? confirmed.lineTotal / confirmed.quantity : 0;
      const photoPaths = photosByClientId.get(confirmed.id)!;
      return {
        name: confirmed.name,
        spec: confirmed.spec,
        quantity: confirmed.quantity,
        unitPrice,
        lineTotal: confirmed.lineTotal,
        photoAbsolutePaths: photoPaths.map(publicPathToAbsolute),
      };
    });

    const signatures = await resolveReimbursementListSignatures({
      team: order.team,
      techGroup: order.techGroup,
      teamApproverAccountId: order.teamApproverAccountId,
      teamApproverOpenId: order.teamApproverOpenId,
      techGroupApproverAccountId: order.techGroupApproverAccountId,
      techGroupApproverOpenId: order.techGroupApproverOpenId,
      initiator: order.initiator,
    });
    assertListSignaturesReady(signatures, true);
    const docDate = formatDocDate();
    const listBuffer = generateReimbursementListDocx(docItems, {
      acceptor1Path: signatures.acceptor1Path,
      acceptor2Path: signatures.acceptor2Path,
      receiverPath: signatures.receiverPath,
      acceptDate: docDate,
      receiveDate: docDate,
    });
    listDocPath = await saveGeneratedListDoc(orderId, order.orderNo, listBuffer);
    newlyUploadedPaths.push(listDocPath);

    const totalPrice = confirmedItems.reduce((sum, c) => sum + c.lineTotal, 0);
    const context = isInitialSubmit ? await getNotificationContext() : null;

    await prisma.$transaction(async (tx) => {
      await lockActiveProcurementUserTx(tx, session.user.openId);
      // 先锁定订单版本，再写明细，避免并发保存把已经删除的发票写回。
      const locked = await tx.purchaseOrder.updateMany({
        where: { id: orderId, status: order.status, updatedAt: order.updatedAt, initiatorId: order.initiatorId },
        data: {
          totalPrice,
          invoicePaths: serializeFilePaths(finalInvoicePaths),
          invoicePath: finalInvoicePaths[0] ?? null,
          listDocPath,
          ...(isInitialSubmit
            ? {
                status: OrderStatus.PENDING_FINANCE_REVIEW,
                ...clearProcurementRejectionFields(),
                ...stepTimerResetFields(),
              }
            : {}),
        },
      });
      if (locked.count !== 1) {
        throw new Error("凭证或订单状态已更新，请刷新后重试");
      }

      if (removedInvoicePaths.length > 0) {
        const cleanupAt = new Date();
        for (const publicPath of removedInvoicePaths) {
          const storagePath = publicPathToStoragePath(publicPath)!;
          const asset = await tx.fileAsset.findUnique({ where: { publicPath } });
          if (asset && (asset.kind !== "ORDER_ATTACHMENT" || asset.orderId !== orderId ||
            asset.storagePath !== storagePath || asset.cleanupRequestedAt)) {
            throw new Error("待删除发票资产无效，请刷新后重试");
          }
          // 历史单字段发票可能没有资产记录；先登记清理任务，保证提交后可重试。
          await tx.fileAsset.upsert({
            where: { publicPath },
            create: {
              publicPath, storagePath, kind: "ORDER_ATTACHMENT", orderId,
              mimeType: "application/octet-stream", size: 0,
              cleanupRequestedAt: cleanupAt, cleanupNextRunAt: cleanupAt,
            },
            update: { cleanupRequestedAt: cleanupAt, cleanupNextRunAt: cleanupAt },
          });
        }
        const actor = await tx.accountIdentity.findFirstOrThrow({
          where: { provider: "FEISHU", tenantId: "default", openId: session.user.openId },
          select: { accountId: true, account: { select: { person: { select: { id: true } } } } },
        });
        // 保留稳定的发票引用供审计比对，不将下载路径写入审计载荷。
        const references = (paths: string[]) => paths.map((value) => createHash("sha256").update(value).digest("hex"));
        await createDomainAuditEventTx(tx, {
          actorAccountId: actor.accountId,
          actorPersonId: actor.account.person?.id,
          action: "procurement.invoices.remove",
          entityType: "PurchaseOrder", entityId: orderId,
          before: { status: order.status, invoiceReferences: references(existingInvoices) },
          after: {
            status: isInitialSubmit ? OrderStatus.PENDING_FINANCE_REVIEW : order.status,
            invoiceReferences: references(finalInvoicePaths),
            removedInvoiceReferences: references(removedInvoicePaths),
          },
        });
      }
      if (deletedItems.length > 0) {
        await tx.purchaseItem.deleteMany({
          where: {
            orderId,
            id: { in: deletedItems.map((item) => item.id) },
          },
        });
      }

      for (const confirmed of confirmedItems) {
        const unitPrice =
          confirmed.quantity > 0
            ? confirmed.lineTotal / confirmed.quantity
            : 0;
        const photoPaths = photosByClientId.get(confirmed.id)!;
        const photoPath = photoPaths[0] ?? null;
        const isNew = confirmed.id.startsWith("new_");

        if (isNew) {
          await tx.purchaseItem.create({
            data: {
              orderId,
              name: confirmed.name,
              spec: confirmed.spec,
              quantity: confirmed.quantity,
              unitPrice,
              photoPath,
              photoPaths: serializeFilePaths(photoPaths),
            },
          });
          continue;
        }

        await tx.purchaseItem.update({
          where: { id: confirmed.id },
          data: {
            name: confirmed.name,
            spec: confirmed.spec,
            quantity: confirmed.quantity,
            unitPrice,
            photoPath,
            photoPaths: serializeFilePaths(photoPaths),
          },
        });
      }

      if (!isInitialSubmit || !context) {
        return;
      }

      const record = await tx.purchaseOrder.findUniqueOrThrow({
        where: { id: orderId },
      });

      await enqueueOrderNotificationTx(
        tx,
        orderNotificationEventKey(record),
        {
          id: record.id,
          orderNo: record.orderNo,
          initiatorName: record.initiatorName,
          totalPrice: record.totalPrice,
          status: record.status,
          team: record.team,
          techGroup: record.techGroup,
          items: mapOrderItems(
            docItems.map((item) => ({
              name: item.name,
              quantity: item.quantity,
              unitPrice: item.unitPrice,
            })),
          ),
        },
        context,
      );
    });
  } catch (err) {
    await removeStagedUploads([...consumedStagedUploadIds], session.user.openId);
    await cleanupUploadPaths(
      newlyUploadedPaths,
      "applicant_documents_transaction_compensation",
    );
    logger.error("procurement.applicant_documents.save_failed", {
      module: "procurement", action: "uploadApplicantDocs",
      actorOpenId: session.user.openId, entityType: "PurchaseOrder", entityId: orderId, error: err,
    });
    if (err instanceof Prisma.PrismaClientKnownRequestError ||
      err instanceof Prisma.PrismaClientUnknownRequestError ||
      (err instanceof Error && ("code" in err || "clientVersion" in err))) {
      throw new Error("凭证保存失败，请稍后重试");
    }
    throw err;
  }
  await removeStagedUploads(
    [...new Set([...stagedInvoiceIds, ...Object.values(stagedPhotoIds).flat()])],
    session.user.openId,
  ).catch((error) => {
    logger.warn("procurement.applicant_documents.staged_cleanup_failed", {
      module: "procurement",
      action: "uploadApplicantDocs",
      actorOpenId: session.user.openId,
      entityId: orderId,
      error,
    });
  });
  // 提交后清理失败不能补偿删除本次已成功保存的文件。
  const retainedPhotoPaths = new Set([...photosByClientId.values()].flat());
  await cleanupUploadPaths(
    [
      ...removedInvoicePaths,
      ...order.items.flatMap((item) =>
        resolvePurchaseLinePhotoPaths(item).filter((filePath) => !retainedPhotoPaths.has(filePath)),
      ),
      ...(previousListDocPath && previousListDocPath !== listDocPath ? [previousListDocPath] : []),
    ],
    "applicant_documents_replaced",
  );
  if (isInitialSubmit) {
    drainNotificationOutboxSoon();
  }

  revalidateProcurement(orderId);
  return { id: orderId, supplemented: !isInitialSubmit };
}

/** 提交前预览生成的验收清单（不落库） */
export async function previewReimbursementListDoc(input: {
  orderId: string;
  confirmedItems: {
    id: string;
    name: string;
    spec: string;
    quantity: number;
    lineTotal: number;
    photoSourceId?: string;
  }[];
}): Promise<{ fileName: string; base64: string }> {
  const session = await auth();
  if (!session?.user?.openId) {
    throw new Error("未登录");
  }

  const order = await prisma.purchaseOrder.findUnique({
    where: { id: input.orderId },
    include: {
      initiator: { select: { openId: true, name: true, signaturePath: true } },
      items: true,
    },
  });
  if (!order) throw new Error("订单不存在");

  if (
    !canEditApplicantDocs(
      order.status,
      session.user.openId,
      order.initiator.openId,
    )
  ) {
    throw new Error("无权限");
  }

  let confirmedItems: z.infer<typeof confirmedItemSchema>[];
  try {
    confirmedItems = z.array(confirmedItemSchema.extend({
      name: z.string(),
      spec: z.string(),
      quantity: z.number(),
    })).min(1).max(MAX_REIMBURSEMENT_LIST_ROWS).parse(input.confirmedItems);
  } catch {
    throw new Error(`采购明细数据无效，请保留 1 至 ${MAX_REIMBURSEMENT_LIST_ROWS} 行`);
  }
  const itemMap = new Map(order.items.map((item) => [item.id, item]));
  if (confirmedItems.some((item) => !item.id.startsWith("new_") && !itemMap.has(item.id))) {
    throw new Error("采购明细与订单不匹配");
  }
  const photoSources = resolvePurchaseLinePhotoSources(confirmedItems);
  const docItems: ReimbursementDocItem[] = confirmedItems.map(
    (confirmed) => {
      const dbItem = itemMap.get(confirmed.id);
      const photoItem = itemMap.get(photoSources.get(confirmed.id)!);
      const quantity =
        confirmed.quantity > 0
          ? confirmed.quantity
          : (dbItem?.quantity ?? 1);
      return {
        name: confirmed.name || dbItem?.name || "未命名物品",
        spec: confirmed.spec || dbItem?.spec || "",
        quantity,
        unitPrice: quantity > 0 ? confirmed.lineTotal / quantity : 0,
        lineTotal: confirmed.lineTotal,
        photoAbsolutePaths: resolvePurchaseLinePhotoPaths(photoItem).map(publicPathToAbsolute),
      };
    },
  );

  const signatures = await resolveReimbursementListSignatures({
    team: order.team,
    techGroup: order.techGroup,
    teamApproverAccountId: order.teamApproverAccountId,
    teamApproverOpenId: order.teamApproverOpenId,
    techGroupApproverAccountId: order.techGroupApproverAccountId,
    techGroupApproverOpenId: order.techGroupApproverOpenId,
    initiator: order.initiator,
  });
  const docDate = formatDocDate();
  const buffer = generateReimbursementListDocx(docItems, {
    acceptor1Path: signatures.acceptor1Path,
    acceptor2Path: signatures.acceptor2Path,
    receiverPath: signatures.receiverPath,
    acceptDate: docDate,
    receiveDate: docDate,
  });
  return {
    fileName: `物品验收及领用清单-${order.orderNo}.docx`,
    base64: buffer.toString("base64"),
  };
}
