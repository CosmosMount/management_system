import Link from "next/link";
import type { LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";

type Props = {
  href: string;
  title: string;
  description: string;
  icon: LucideIcon;
  className?: string;
};

/** 模块入口：紧凑的图标 + 标题 + 说明行。 */
export function NavCard({
  href,
  title,
  description,
  icon: Icon,
  className,
}: Props) {
  return (
    <Link
      href={href}
      className={cn(
        "group flex min-w-0 items-center gap-3 rounded-xl border bg-card px-4 py-3.5 transition-colors hover:border-primary/40 focus-visible:outline-2 focus-visible:outline-ring",
        className,
      )}
    >
      <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-primary-soft text-primary">
        <Icon className="size-[18px]" aria-hidden="true" />
      </span>
      <span className="min-w-0 [overflow-wrap:anywhere]">
        <span className="block font-medium text-foreground group-hover:text-primary">{title}</span>
        <span className="block text-13 text-muted-foreground">{description}</span>
      </span>
    </Link>
  );
}
