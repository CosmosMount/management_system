import type { OrderStatus } from "@prisma/client";
import { Badge } from "@/components/ui/badge";
import { statusLabels, statusTones } from "@/lib/permissions-client";
import { cn } from "@/lib/utils";

export function OrderStatusBadge({
  status,
  className,
}: {
  status: OrderStatus;
  className?: string;
}) {
  return (
    <Badge variant={statusTones[status]} className={cn("shrink-0", className)}>
      {statusLabels[status]}
    </Badge>
  );
}
