import type { Metadata } from "next";
import { Toaster } from "@/components/ui/sonner";
import { APP_NAME, APP_TAGLINE } from "@/lib/branding";
import { brandLogoUrl } from "@/lib/brand-logo";
import { FrontendVersionMonitor } from "@/components/frontend-version-monitor";
import { FRONTEND_VERSION } from "@/lib/frontend-version";
import { PerformanceMetrics } from "@/components/performance-metrics";
import { performanceSampleRate } from "@/lib/performance-metrics";
import "./globals.css";

export async function generateMetadata(): Promise<Metadata> {
  const logoUrl = await brandLogoUrl();
  return {
    title: APP_NAME,
    description: APP_TAGLINE,
    icons: { icon: logoUrl, apple: logoUrl },
    other: { "frontend-version": FRONTEND_VERSION },
  };
}

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  const sampleRate = performanceSampleRate(process.env.PERFORMANCE_SAMPLE_RATE);
  return (
    <html
      lang="zh-CN"
      className="h-full antialiased"
      suppressHydrationWarning
    >
      <body className="flex min-h-full flex-col">
        {children}
        <FrontendVersionMonitor />
        {sampleRate > 0 && <PerformanceMetrics sampleRate={sampleRate} />}
        <Toaster richColors position="top-center" />
      </body>
    </html>
  );
}
