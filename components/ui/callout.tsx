import type * as React from "react"
import { cva, type VariantProps } from "class-variance-authority"
import {
  CircleAlertIcon,
  CircleCheckIcon,
  CircleXIcon,
  InfoIcon,
  type LucideIcon,
} from "lucide-react"

import { cn } from "@/lib/utils"

const calloutVariants = cva(
  "flex min-w-0 gap-2.5 rounded-lg border px-3.5 py-2.5 text-sm text-foreground [overflow-wrap:anywhere]",
  {
    variants: {
      tone: {
        info: "border-info-border bg-info-soft [&>[data-slot=callout-icon]]:text-primary",
        success: "border-success-border bg-success-soft [&>[data-slot=callout-icon]]:text-success",
        warning: "border-warning-border bg-warning-soft [&>[data-slot=callout-icon]]:text-warning",
        danger: "border-danger-border bg-danger-soft [&>[data-slot=callout-icon]]:text-danger",
      },
    },
    defaultVariants: { tone: "info" },
  }
)

const TONE_ICONS: Record<NonNullable<VariantProps<typeof calloutVariants>["tone"]>, LucideIcon> = {
  info: InfoIcon,
  success: CircleCheckIcon,
  warning: CircleAlertIcon,
  danger: CircleXIcon,
}

function Callout({
  className,
  tone = "info",
  title,
  children,
  ...props
}: Omit<React.ComponentProps<"div">, "title"> &
  VariantProps<typeof calloutVariants> & { title?: React.ReactNode }) {
  const Icon = TONE_ICONS[tone ?? "info"]
  return (
    <div
      data-slot="callout"
      data-tone={tone}
      className={cn(calloutVariants({ tone }), className)}
      {...props}
    >
      <Icon data-slot="callout-icon" className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
      <div className="min-w-0 flex-1 space-y-1">
        {title && <p className="font-medium">{title}</p>}
        {children}
      </div>
    </div>
  )
}

export { Callout, calloutVariants }
