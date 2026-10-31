export type NotificationDeliveryClaim = {
  attempts: number;
  lockedUntil: Date;
};

export type NotificationCoordinationTerminalState = {
  status: "CANCELED" | "FAILED";
  lastError: string;
  nextRunAt?: Date;
};

export type DrainNotificationOutboxOptions = {
  ignoreDeliveryDisabled?: boolean;
  /** A dedicated worker processes only DIRECT rows in these channels, never aggregated batches. */
  directChannels?: string[];
  concurrency?: number;
};
