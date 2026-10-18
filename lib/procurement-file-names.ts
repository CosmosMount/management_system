import { prisma } from "@/lib/prisma";

export type ProcurementFileType =
  | "item-ref"
  | "item-photo"
  | "invoice"
  | "list"
  | "screenshot";

const SAFE_ORDER_NO = /^[A-Za-z0-9-]{1,100}$/;
const SAFE_EXTENSION = /^\.[a-z0-9]{1,10}$/;

/** Reserve the next number atomically; a failed write may leave a gap, never a reused path. */
export async function nextProcurementFileName(
  orderId: string,
  orderNo: string,
  fileType: ProcurementFileType,
  extension: string,
): Promise<string> {
  if (!SAFE_ORDER_NO.test(orderNo) || !SAFE_EXTENSION.test(extension)) {
    throw new Error("订单文件名参数无效");
  }
  const sequence = await prisma.procurementFileSequence.upsert({
    where: { orderId_fileType: { orderId, fileType } },
    create: { orderId, fileType, lastNumber: 1 },
    update: { lastNumber: { increment: 1 } },
    select: { lastNumber: true },
  });
  return `${fileType}-${orderNo}-${String(sequence.lastNumber).padStart(3, "0")}${extension}`;
}
