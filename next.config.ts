import type { NextConfig } from "next";
import { resolveFrontendVersion } from "./lib/frontend-version-build";

const configuredDevOrigins = [
  process.env.LAN_HOST,
  ...(process.env.ALLOWED_DEV_ORIGINS?.split(",").map((s) => s.trim()) ?? []),
].filter((origin): origin is string => Boolean(origin));

export default function nextConfig(phase: string): NextConfig {
  // Keep the controlled runner's output isolated from a developer build.
  const distDir = process.env.PLAYWRIGHT_DB_OWNERSHIP_TOKEN
    ? ".next-playwright"
    : ".next";
  const frontendVersion = resolveFrontendVersion(phase, {
    distDir,
    override: process.env.NEXT_PUBLIC_FRONTEND_VERSION,
  });
  process.env.NEXT_PUBLIC_FRONTEND_VERSION = frontendVersion;

  return {
    deploymentId: frontendVersion.replaceAll(".", "-"),
    env: {
      NEXT_PUBLIC_FRONTEND_VERSION: frontendVersion,
    },
    turbopack: {
      root: process.cwd(),
    },

    // The controlled Playwright runner may coexist with a developer server in
    // this workspace. A runner-owned build directory prevents Next.js locks and
    // generated state from crossing those two isolated processes.
    distDir,
    images: {
      remotePatterns: [
        {
          protocol: "https",
          hostname: "s1-imfile.feishucdn.com",
          pathname: "/static-resource/**",
        },
        {
          protocol: "https",
          hostname: "s3-imfile.feishucdn.com",
          pathname: "/static-resource/**",
        },
      ],
    },
    async rewrites() {
      return {
        beforeFiles: ["projects", "tasks", "meetings"].map((kind) => ({
          source: `/progress/${kind}/:id`,
          has: [{ type: "header" as const, key: "x-pnx-progress-preview", value: "1" }],
          destination: `/link-preview/progress/${kind}/:id`,
        })),
        afterFiles: [],
        fallback: [],
      };
    },
    async redirects() {
      return [
        { source: "/apply", destination: "/procurement/new", permanent: true },
        { source: "/orders", destination: "/procurement/list", permanent: true },
        { source: "/orders/:id/edit", destination: "/procurement/:id/edit", permanent: true },
        { source: "/orders/:id", destination: "/procurement/:id", permanent: true },
        { source: "/dashboard", destination: "/procurement/dashboard", permanent: true },
      ];
    },
    experimental: {
      serverActions: {
        bodySizeLimit: "100mb",
      },
      proxyClientMaxBodySize: "100mb",
    },
    // 允许局域网 IP/域名访问 dev 资源（如从手机访问 http://<本机IP>:3000）
    allowedDevOrigins: Array.from(
      new Set([
        ...configuredDevOrigins,
        "localhost",
        "127.0.0.1",
      ]),
    ),
  };
}
