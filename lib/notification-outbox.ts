import type { NotificationOutbox } from "@prisma/client";
import {
  isNonRetryableNotificationError,
  type NotificationChannelResolver,
} from "@/lib/notification-channel-adapter";
import { prisma } from "@/lib/prisma";

import { renewOutboxClaim, withClaimHeartbeat } from "@/lib/notification-outbox/claims";
import {
  FROZEN_NOTIFICATION_NEXT_RUN_AT as FROZEN_NEXT_RUN_AT,
  MAX_NOTIFICATION_ATTEMPTS as MAX_ATTEMPTS,
  nextNotificationClaimExpiry as nextClaimExpiry,
  nextNotificationRetryAt as nextRetryAt,
} from "@/lib/notification-outbox/constants";
import type { DrainNotificationOutboxOptions } from "@/lib/notification-outbox/types";
import { drainAggregatedNotificationBatches } from "@/lib/notification-outbox/aggregation-delivery";
import { sendOutboxNotificationByRecipient } from "@/lib/notification-outbox/recipient-delivery";

export {
  cancelRetryableNotificationOutboxesTx,
  enqueueNotification,
  enqueueNotificationTx,
  resetNotificationOutboxForRetry,
} from "@/lib/notification-outbox/enqueue-retry";
export type {
  EnqueueNotificationResult,
  NotificationBotKind,
} from "@/lib/notification-outbox/enqueue-retry";
export { reconcileOutboxRecipients } from "@/lib/notification-outbox/recipient-coordination";

export async function drainNotificationOutboxWithResolver(
  resolveChannel: NotificationChannelResolver,
  limit = 20,
  options: DrainNotificationOutboxOptions = {},
): Promise<number> {
  if (
    process.env.NOTIFICATION_DELIVERY_DISABLED === "true" &&
    !options.ignoreDeliveryDisabled
  ) {
    return 0;
  }
  const now = new Date();
  const rows = await prisma.notificationOutbox.findMany({
    where: {
      deliveryMode: "DIRECT",
      ...(options.directChannels ? { channel: { in: options.directChannels } } : {}),
      OR: [
        {
          status: { in: ["PENDING", "FAILED"] },
          attempts: { lt: MAX_ATTEMPTS },
          nextRunAt: { lte: now },
        },
        { status: "PROCESSING", lockedUntil: { lte: now } },
      ],
    },
    orderBy: [{ priority: "desc" }, { createdAt: "asc" }, { id: "asc" }],
    take: limit,
  });

  let sent = 0;
  const deliverRow = async (row: NotificationOutbox) => {
    const lockedUntil = nextClaimExpiry();
    const claim = {
      attempts: Math.min(row.attempts + 1, MAX_ATTEMPTS),
      lockedUntil,
    };
    const claimed = await prisma.notificationOutbox.updateMany({
      where: {
        id: row.id,
        status: row.status,
        attempts: row.attempts,
        AND: [
          { lockedUntil: row.lockedUntil },
          row.status === "PROCESSING"
            ? { lockedUntil: { lte: now } }
            : { nextRunAt: { lte: now } },
        ],
      },
      data: {
        status: "PROCESSING",
        attempts: claim.attempts,
        lastError: "",
        lockedUntil,
      },
    });
    if (claimed.count !== 1) return;

    try {
      const recipientResult = await sendOutboxNotificationByRecipient(
        row,
        claim,
        resolveChannel,
      );
      if (recipientResult.supported) {
        if (recipientResult.completed) sent++;
      } else {
        await withClaimHeartbeat(
          () => renewOutboxClaim(row.id, claim),
          () => sendOutboxNotification(row, resolveChannel),
        );
        const markedSent = await prisma.notificationOutbox.updateMany({
          where: {
            id: row.id,
            status: "PROCESSING",
            attempts: claim.attempts,
            lockedUntil: claim.lockedUntil,
          },
          data: {
            status: "SENT",
            sentAt: new Date(),
            lastError: "",
            lockedUntil: null,
          },
        });
        if (markedSent.count === 1) sent++;
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      const nonRetryable = isNonRetryableNotificationError(err);
      const attempts = nonRetryable ? MAX_ATTEMPTS : claim.attempts;
      await prisma.notificationOutbox.updateMany({
        where: {
          id: row.id,
          status: "PROCESSING",
          attempts: claim.attempts,
          lockedUntil: claim.lockedUntil,
        },
        data: {
          status: "FAILED",
          attempts,
          lastError: message.slice(0, 1000),
          nextRunAt:
            nonRetryable || attempts >= MAX_ATTEMPTS
              ? FROZEN_NEXT_RUN_AT
              : nextRetryAt(attempts),
          lockedUntil: null,
        },
      });
    }
  };

  // Keep normal deliveries serial. Interactive workers opt into bounded parallelism;
  // each row still owns its existing claim, heartbeat and per-card serialization.
  const requestedConcurrency = options.concurrency ?? 1;
  const concurrency = Number.isFinite(requestedConcurrency)
    ? Math.max(1, Math.min(4, Math.floor(requestedConcurrency))) : 1;
  let nextRow = 0;
  const workers = Array.from({ length: Math.min(concurrency, rows.length) }, async () => {
    while (nextRow < rows.length) {
      const row = rows[nextRow++];
      if (row) await deliverRow(row);
    }
  });
  // Wait for every active claim even if a database operation in one worker fails.
  const results = await Promise.allSettled(workers);
  const failed = results.find((result) => result.status === "rejected");
  if (failed?.status === "rejected") throw failed.reason;

  return sent + (options.directChannels ? 0 : await drainAggregatedNotificationBatches(resolveChannel, limit));
}

async function sendOutboxNotification(
  row: NotificationOutbox,
  resolveChannel: NotificationChannelResolver,
) {
  await resolveChannel(row.channel).sendComposite(row);
}
