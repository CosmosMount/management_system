"use client";

import { useCallback, useEffect, useRef } from "react";
import { useReportWebVitals } from "next/web-vitals";
import { FRONTEND_VERSION } from "@/lib/frontend-version";
import {
  claimPerformanceMetric, performanceNetwork, performanceRoute,
  type PerformanceMetricName, type PerformanceMetricPayload, type PerformanceRoute,
} from "@/lib/performance-metrics";

type NavigationSample = {
  route: PerformanceRoute | null;
  device: PerformanceMetricPayload["device"];
  sampled: boolean;
  sent: Set<PerformanceMetricName>;
};

export function PerformanceMetrics({ sampleRate }: { sampleRate: number }) {
  const navigation = useRef<NavigationSample | null>(null);
  useEffect(() => {
    const begin = () => {
      navigation.current = {
        route: performanceRoute(window.location.pathname),
        device: window.matchMedia("(max-width: 767px)").matches ? "narrow" : "wide",
        sampled: sampleRate > 0 && Math.random() < sampleRate,
        sent: new Set(),
      };
    };
    if (!navigation.current) begin();
    const restored = (event: PageTransitionEvent) => { if (event.persisted) begin(); };
    window.addEventListener("pageshow", restored);
    return () => window.removeEventListener("pageshow", restored);
  }, [sampleRate]);

  const report = useCallback<Parameters<typeof useReportWebVitals>[0]>((metric) => {
    const current = navigation.current;
    if (!current?.sampled || !current.route || !claimPerformanceMetric(current.sent, metric.name, metric.value)) return;
    // Record only the first valid callback per name for this document/BFCache
    // sample. Later hide/resume updates cannot overweight one navigation.
    const connection = (navigator as Navigator & { connection?: { effectiveType?: unknown } }).connection;
    const payload: PerformanceMetricPayload = {
      name: metric.name,
      value: Number(metric.value.toFixed(metric.name === "CLS" ? 4 : 2)),
      route: current.route,
      device: current.device,
      network: performanceNetwork(connection?.effectiveType),
      version: FRONTEND_VERSION,
    };
    // No cookies, referrer, retry queue or persistent client identifiers.
    void fetch("/api/performance", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload), credentials: "omit", referrerPolicy: "no-referrer",
      cache: "no-store", keepalive: true,
    }).catch(() => {});
  }, []);
  useReportWebVitals(report);
  return null;
}
