import { projectApprovalTimelineChannel } from "@/lib/notification-channels/project-management-timeline";
import { projectApprovalCardSyncChannel } from "@/lib/notification-channels/project-management-approval";
import { feedbackNotificationChannel } from "@/lib/notification-channels/feedback";
import { projectManagementNotificationChannel } from "@/lib/notification-channels/project-management";
import { procurementNotificationChannel } from "@/lib/notification-channels/procurement";
import { emailNotificationChannel } from "@/lib/notification-channels/email";
import {
  NonRetryableNotificationError,
  type NotificationChannelAdapter,
} from "@/lib/notification-channel-adapter";

const adapters = new Map<string, NotificationChannelAdapter>([
  [projectApprovalTimelineChannel.channel, projectApprovalTimelineChannel],
  [projectApprovalCardSyncChannel.channel, projectApprovalCardSyncChannel],
  [emailNotificationChannel.channel, emailNotificationChannel],
  [procurementNotificationChannel.channel, procurementNotificationChannel],
  [feedbackNotificationChannel.channel, feedbackNotificationChannel],
  [
    projectManagementNotificationChannel.channel,
    projectManagementNotificationChannel,
  ],
]);

export function getNotificationChannelAdapter(
  channel: string,
): NotificationChannelAdapter {
  const adapter = adapters.get(channel);
  if (!adapter) {
    throw new NonRetryableNotificationError(`未知通知通道: ${channel}`);
  }
  return adapter;
}
