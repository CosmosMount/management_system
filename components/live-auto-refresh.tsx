"use client";

import { useEffect, useRef } from "react";
import { useRouter } from "next/navigation";
import { requestLiveVersion } from "@/lib/live-version-poller";
import type { LiveVersionScope } from "@/lib/live-version";

type LiveAutoRefreshProps = {
  scope: LiveVersionScope;
  resourceId?: string;
  initialVersion?: string;
  intervalMs?: number;
  disabled?: boolean;
  pauseWhenEditing?: boolean;
  mine?: boolean;
};

const DEFAULT_INTERVAL_MS = 6000;

function isEditingOrDialogOpen(): boolean {
  if (typeof document === "undefined") return false;

  if (document.querySelector("[data-live-refresh-lock='true']")) {
    return true;
  }
  if (document.querySelector("[role='dialog']")) {
    return true;
  }
  const active = document.activeElement;
  if (!(active instanceof HTMLElement)) {
    return false;
  }

  return !!active.closest(
    "input, textarea, select, [contenteditable='true'], form",
  );
}

function buildVersionUrl(
  scope: LiveVersionScope,
  resourceId?: string,
  mine?: boolean,
): string {
  const params = new URLSearchParams({ scope });
  if (resourceId) {
    params.set("resourceId", resourceId);
  }
  if (mine) {
    params.set("mine", "1");
  }
  return `/api/live-version?${params.toString()}`;
}

export function LiveAutoRefresh({
  scope,
  resourceId,
  initialVersion,
  intervalMs = DEFAULT_INTERVAL_MS,
  disabled = false,
  pauseWhenEditing = true,
  mine = false,
}: LiveAutoRefreshProps) {
  const router = useRouter();
  const currentVersionRef = useRef<string | null>(null);
  const pendingVersionRef = useRef<string | null>(null);
  const inFlightRef = useRef(false);
  const mountedRef = useRef(false);

  useEffect(() => {
    let active = true;
    mountedRef.current = true;
    currentVersionRef.current = initialVersion ?? null;
    pendingVersionRef.current = null;
    inFlightRef.current = false;

    if (disabled) {
      return () => {
        active = false;
        mountedRef.current = false;
      };
    }

    const url = buildVersionUrl(scope, resourceId, mine);

    async function poll() {
      if (!active || !mountedRef.current || inFlightRef.current) return;
      if (document.visibilityState !== "visible" || !navigator.onLine) return;

      if (
        pauseWhenEditing &&
        pendingVersionRef.current &&
        isEditingOrDialogOpen()
      ) {
        return;
      }

        if (pauseWhenEditing && pendingVersionRef.current) {
          currentVersionRef.current = pendingVersionRef.current;
          pendingVersionRef.current = null;
          window.dispatchEvent(new CustomEvent("pnx-live-refresh-clear"));
          router.refresh();
          return;
        }

      inFlightRef.current = true;
      try {
        const nextVersion = await requestLiveVersion(url);
        if (!active || !mountedRef.current) return;
        if (!nextVersion) return;

        if (!currentVersionRef.current) {
          currentVersionRef.current = nextVersion;
          return;
        }
        if (nextVersion === currentVersionRef.current) {
          pendingVersionRef.current = null;
          return;
        }

        if (pauseWhenEditing && isEditingOrDialogOpen()) {
          pendingVersionRef.current = nextVersion;
          window.dispatchEvent(
            new CustomEvent("pnx-live-refresh-pending", {
              detail: { scope, resourceId },
            }),
          );
          return;
        }

        currentVersionRef.current = nextVersion;
        pendingVersionRef.current = null;
        window.dispatchEvent(new CustomEvent("pnx-live-refresh-clear"));
        router.refresh();
      } catch (error) {
        if (process.env.NODE_ENV === "development") {
          console.debug("[live-refresh] polling failed", error);
        }
      } finally {
        if (active) inFlightRef.current = false;
      }
    }

    // The server supplied a fresh version with this render; avoid a duplicate
    // authorization/query round trip immediately after every router.refresh().
    if (!initialVersion) void poll();
    const interval = window.setInterval(() => {
      void poll();
    }, intervalMs);
    const onVisibilityChange = () => {
      if (document.visibilityState === "visible") {
        void poll();
      }
    };
    document.addEventListener("visibilitychange", onVisibilityChange);
    window.addEventListener("online", onVisibilityChange);

    return () => {
      active = false;
      mountedRef.current = false;
      window.clearInterval(interval);
      document.removeEventListener("visibilitychange", onVisibilityChange);
      window.removeEventListener("online", onVisibilityChange);
    };
  }, [
    disabled,
    initialVersion,
    intervalMs,
    pauseWhenEditing,
    resourceId,
    router,
    scope,
    mine,
  ]);

  return null;
}
