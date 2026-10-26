import { readFileSync } from "node:fs";
import path from "node:path";
import { PHASE_PRODUCTION_SERVER } from "next/constants";
import { isFrontendVersion } from "./frontend-version";

type FrontendVersionOptions = {
  distDir: string;
  projectDirectory?: string;
  override?: string;
  now?: Date;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function readBuiltVersion(buildDirectory: string): string {
  let manifest: unknown;
  try {
    manifest = JSON.parse(readFileSync(path.join(buildDirectory, "required-server-files.json"), "utf8"));
  } catch {
    throw new Error("无法读取前端构建版本，请先完成 npm run build，并保留完整构建目录");
  }
  const config = isRecord(manifest) ? manifest.config : undefined;
  const env = isRecord(config) ? config.env : undefined;
  const version = isRecord(env) ? env.NEXT_PUBLIC_FRONTEND_VERSION : undefined;
  if (!isFrontendVersion(version) || !isRecord(config) || config.deploymentId !== version.replaceAll(".", "-")) {
    throw new Error("前端构建版本与资源发布标识不一致，请重新执行 npm run build");
  }
  return version;
}

export function resolveFrontendVersion(phase: string, options: FrontendVersionOptions): string {
  if (options.override !== undefined && !isFrontendVersion(options.override)) {
    throw new Error("NEXT_PUBLIC_FRONTEND_VERSION 必须使用 YYYY.MM.DD.N 格式，且不超过 64 个字符");
  }

  if (phase === PHASE_PRODUCTION_SERVER) {
    // Next persists the build's config with its output. Reusing it also works
    // when the server starts in another process/container or on a later day.
    const version = readBuiltVersion(path.join(options.projectDirectory ?? process.cwd(), options.distDir));
    if (options.override !== undefined && options.override !== version) {
      throw new Error("启动时的 NEXT_PUBLIC_FRONTEND_VERSION 与构建不一致，请使用构建时的版本或移除启动覆盖值");
    }
    return version;
  }

  if (options.override !== undefined) return options.override;
  const now = options.now ?? new Date();
  const date = [now.getFullYear(), now.getMonth() + 1, now.getDate()]
    .map((part) => String(part).padStart(2, "0"));
  return `${date.join(".")}.${now.getTime()}`;
}
