"use server";

import { reimbursementAccountSelect } from "@/lib/procurement-reimburser";

import { revalidatePath } from "next/cache";
import { auth } from "@/lib/auth";
import { OrderStatus } from "@prisma/client";
import { mapOrderItems } from "@/lib/procurement-notification-contract";
import {
  enqueueOrderNotificationTx,
  orderNotificationEventKey,
} from "@/lib/notification-producers/procurement";
import { drainNotificationOutboxSoon } from "@/lib/notification-delivery";
import { getNotificationContext } from "@/lib/request-origin";
import { stepTimerResetFields } from "@/lib/order-step-timer";
import {
  removeUploadByPublicPath,
  saveUpload,
  uploadTypeSets,
} from "@/lib/file-upload";
import { prisma } from "@/lib/prisma";
import { canUploadFinanceScreenshot, getUserRoles } from "@/lib/permissions";
import { routes } from "@/lib/routes";
import {
  lockActiveProcurementUserTx,
  requireActiveProcurementUser,
} from "@/lib/active-account";
import {
  parseStagedUploadIds,
  promoteStagedUpload,
  removeStagedUploads,
} from "@/lib/staged-upload";

export async function uploadFinanceScreenshot(formData: FormData) {
  const session = await auth();
  if (!session?.user?.openId) {
    throw new Error("未登录");
  }
  await requireActiveProcurementUser(session.user.openId);

  const userRoles = await getUserRoles(session.user.openId);
  const orderId = String(formData.get("orderId") ?? "");

  if (!orderId) {
    throw new Error("参数无效");
  }

  const order = await prisma.purchaseOrder.findUnique({
    where: { id: orderId },
    include: { items: true, reimbursementAccount: { select: reimbursementAccountSelect } },
  });
  if (!order) {
    throw new Error("订单不存在");
  }

  const scope = { team: order.team, techGroup: order.techGroup, reimbursementOpenId: order.reimbursementAccount?.person?.status === "ACTIVE" ? order.reimbursementAccount.reimbursementUser?.openId : null };
  if (!canUploadFinanceScreenshot(order.status, userRoles, scope, session.user.openId)) {
    throw new Error("无报销操作权限");
  }

  const screenshot = formData.get("screenshot");
  const stagedScreenshotIds = parseStagedUploadIds(formData.get("stagedScreenshotIds"));
  const hasDirectScreenshot = screenshot instanceof File && screenshot.size > 0;
  if (
    stagedScreenshotIds.length > 1 ||
    (hasDirectScreenshot && stagedScreenshotIds.length > 0) ||
    (!hasDirectScreenshot && stagedScreenshotIds.length !== 1)
  ) {
    throw new Error("请上传报销截图或文件");
  }

  const stagedUploadIds = new Set(stagedScreenshotIds);
  let screenshotPath: string;
  if (stagedScreenshotIds.length === 1) {
    const promoted = await promoteStagedUpload({
      id: stagedScreenshotIds[0],
      ownerOpenId: session.user.openId,
      orderId,
      orderNo: order.orderNo,
      purpose: "screenshot",
    });
    screenshotPath = promoted.publicPath;
  } else {
    screenshotPath = await saveUpload(
      orderId,
      order.orderNo,
      screenshot as File,
      "screenshot",
      uploadTypeSets.screenshot,
    );
  }

  const context = await getNotificationContext();
  let updated;
  try {
    updated = await prisma.$transaction(async (tx) => {
      await lockActiveProcurementUserTx(tx, session.user.openId);
      const locked = await tx.purchaseOrder.updateMany({
        where: { id: orderId, status: order.status, reimbursementAccountId: order.reimbursementAccountId, updatedAt: order.updatedAt },
        data: {
          screenshotPath,
          status: OrderStatus.PENDING_APPLICANT_CONFIRM,
          ...stepTimerResetFields(),
        },
      });
      if (locked.count !== 1) {
        throw new Error("订单状态已更新，请刷新后重试");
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
          statusEnteredAt: record.statusEnteredAt,
          operatorName: session.user.name ?? "报销员",
          actionSummary: "已上传报销截图，请采购人在款项实际到账后确认收款",
          team: record.team,
          techGroup: record.techGroup,
          items: mapOrderItems(order.items),
          screenshotPath: record.screenshotPath,
        },
        context,
      );
      return record;
    });
  } catch (err) {
    await removeStagedUploads([...stagedUploadIds], session.user.openId);
    await removeUploadByPublicPath(screenshotPath);
    throw err;
  }
  await removeStagedUploads([...stagedUploadIds], session.user.openId).catch(() => undefined);
  drainNotificationOutboxSoon();

  revalidatePath(routes.procurement.list);
  revalidatePath(`${routes.procurement.detail(orderId)}`);
  return updated;
}
