import type { ReactNode } from "react";

type Props = {
  children: ReactNode;
};

export function PageShell({ children }: Props) {
  return <div className="relative flex min-h-full flex-1 flex-col">{children}</div>;
}
