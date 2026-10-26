import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { PHASE_DEVELOPMENT_SERVER, PHASE_PRODUCTION_BUILD, PHASE_PRODUCTION_SERVER } from "next/constants";
import createNextConfig from "../next.config";
import { resolveFrontendVersion } from "../lib/frontend-version-build";
import { FRONTEND_VERSION, frontendReloadBlocked, frontendReloadUrl, isFrontendVersion } from "../lib/frontend-version";

test("前端版本限定为发布标识，不接受空值、地址或任意返回对象", () => {
  const nextConfig = createNextConfig(PHASE_DEVELOPMENT_SERVER);
  const frontendVersion = nextConfig.env?.NEXT_PUBLIC_FRONTEND_VERSION;
  assert.equal(isFrontendVersion(FRONTEND_VERSION), true);
  assert.equal(typeof frontendVersion, "string");
  assert.match(frontendVersion!, /^\d{4}\.\d{2}\.\d{2}\.\d+$/);
  assert.equal(process.env.NEXT_PUBLIC_FRONTEND_VERSION, frontendVersion);
  assert.equal(nextConfig.env?.NEXT_PUBLIC_FRONTEND_VERSION, frontendVersion);
  assert.equal(nextConfig.deploymentId, frontendVersion!.replaceAll(".", "-"));
  assert.match(nextConfig.deploymentId!, /^[a-zA-Z0-9_-]+$/);
  for (const value of [null, {}, "", "https://example.com", "../login", "2026.09.11.1\n", "x".repeat(65)]) assert.equal(isFrontendVersion(value), false);
});

function withBuildDirectory(run: (directory: string) => void) {
  const directory = mkdtempSync(path.join(tmpdir(), "pnx-frontend-version-"));
  try {
    run(directory);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

function writeManifest(directory: string, distDir: string, version: string, deploymentId = version.replaceAll(".", "-")) {
  mkdirSync(path.join(directory, distDir), { recursive: true });
  writeFileSync(path.join(directory, distDir, "required-server-files.json"), JSON.stringify({
    config: { env: { NEXT_PUBLIC_FRONTEND_VERSION: version }, deploymentId },
  }));
}

test("生产启动读取构建发布号，不受启动日期或另一次开发构建影响", () => {
  withBuildDirectory((projectDirectory) => {
    const buildTime = new Date(2026, 9, 23, 12);
    const version = resolveFrontendVersion(PHASE_PRODUCTION_BUILD, { distDir: ".next", now: buildTime });
    assert.equal(version, `2026.10.23.${buildTime.getTime()}`);
    writeManifest(projectDirectory, ".next", version);
    writeManifest(projectDirectory, ".next-playwright", "2026.10.24.2");
    assert.equal(resolveFrontendVersion(PHASE_PRODUCTION_SERVER, {
      projectDirectory, distDir: ".next", now: new Date(2027, 0, 1),
    }), version);
    assert.equal(resolveFrontendVersion(PHASE_PRODUCTION_SERVER, {
      projectDirectory, distDir: ".next-playwright",
    }), "2026.10.24.2");
  });
});

test("生产启动拒绝缺失、损坏或与资源/显式覆盖值不一致的构建版本", () => {
  withBuildDirectory((projectDirectory) => {
    const options = { projectDirectory, distDir: ".next" };
    assert.throws(() => resolveFrontendVersion(PHASE_PRODUCTION_SERVER, options), /先完成 npm run build/);
    writeManifest(projectDirectory, ".next", "2026.10.23.1", "2026-10-23-2");
    assert.throws(() => resolveFrontendVersion(PHASE_PRODUCTION_SERVER, options), /资源发布标识不一致/);
    writeFileSync(path.join(projectDirectory, ".next", "required-server-files.json"), "{");
    assert.throws(() => resolveFrontendVersion(PHASE_PRODUCTION_SERVER, options), /先完成 npm run build/);
    writeManifest(projectDirectory, ".next", "2026.10.23.1");
    assert.equal(resolveFrontendVersion(PHASE_PRODUCTION_SERVER, { ...options, override: "2026.10.23.1" }), "2026.10.23.1");
    assert.throws(() => resolveFrontendVersion(PHASE_PRODUCTION_SERVER, { ...options, override: "2026.10.23.2" }), /与构建不一致/);
    for (const override of ["", "2026.10.23.1\n", "2026.10.23." + "1".repeat(65)]) {
      assert.throws(() => resolveFrontendVersion(PHASE_PRODUCTION_BUILD, { ...options, override }), /YYYY.MM.DD.N/);
    }
  });
});

test("两个独立进程的构建/启动配置保持发布号一致，runner仍使用专属构建目录", () => {
  withBuildDirectory((projectDirectory) => {
    const configUrl = pathToFileURL(fileURLToPath(new URL("../next.config.ts", import.meta.url))).href;
    const loader = pathToFileURL(createRequire(import.meta.url).resolve("tsx")).href;
    const childEnv = { ...process.env };
    delete childEnv.NEXT_PUBLIC_FRONTEND_VERSION;
    delete childEnv.NEXT_DEPLOYMENT_ID;
    delete childEnv.PLAYWRIGHT_DB_OWNERSHIP_TOKEN;
    const loadConfig = (phase: string, runner = false) => {
      // The repository is CommonJS; tsx's ESM loader exposes that module's
      // default export under one interop wrapper. Still require a real factory.
      const script = `
        import assert from "node:assert/strict";
        import imported from ${JSON.stringify(configUrl)};
        const config = typeof imported === "function" ? imported : imported.default;
        assert.equal(typeof config, "function", "next.config.ts must export the configuration factory");
        process.stdout.write(JSON.stringify(config(${JSON.stringify(phase)})));
      `;
      const result = spawnSync(process.execPath, ["--import", loader, "--input-type=module", "-e", script], {
        cwd: projectDirectory,
        env: runner ? { ...childEnv, PLAYWRIGHT_DB_OWNERSHIP_TOKEN: "frontend-version-fixture" } : childEnv,
        encoding: "utf8",
        timeout: 30_000,
      });
      assert.equal(result.status, 0, result.stderr);
      return JSON.parse(result.stdout) as { distDir: string; deploymentId: string; env: { NEXT_PUBLIC_FRONTEND_VERSION: string } };
    };
    for (const runner of [false, true]) {
      const build = loadConfig(PHASE_PRODUCTION_BUILD, runner);
      assert.equal(build.distDir, runner ? ".next-playwright" : ".next");
      writeManifest(projectDirectory, build.distDir, build.env.NEXT_PUBLIC_FRONTEND_VERSION, build.deploymentId);
      const start = loadConfig(PHASE_PRODUCTION_SERVER, runner);
      assert.equal(start.env.NEXT_PUBLIC_FRONTEND_VERSION, build.env.NEXT_PUBLIC_FRONTEND_VERSION);
      assert.equal(start.deploymentId, build.deploymentId);
    }
  });
});

test("前端更新保留路径、重复筛选参数与锚点，只追加版本标记", () => {
  const original = "http://localhost:3001/progress/projects?mine=1&mine=0&status=&q=test#tasks";
  const updated = new URL(frontendReloadUrl(original, FRONTEND_VERSION));
  assert.equal(updated.pathname, "/progress/projects");
  assert.deepEqual(updated.searchParams.getAll("mine"), ["1", "0"]);
  assert.equal(updated.searchParams.get("status"), "");
  assert.equal(updated.searchParams.get("q"), "test");
  assert.equal(updated.hash, "#tasks");
  assert.equal(updated.searchParams.get("__frontend_version"), FRONTEND_VERSION);
});

test("前端更新用版本标记及刷新时间限流防止旧资源无限重刷", () => {
  const href = "http://localhost:3001/progress/projects";
  assert.equal(frontendReloadBlocked(href, FRONTEND_VERSION, null, 120_000), false);
  assert.equal(frontendReloadBlocked(href, FRONTEND_VERSION, "60001", 120_000), true);
  assert.equal(frontendReloadBlocked(href, FRONTEND_VERSION, "60000", 120_000), false);
  assert.equal(frontendReloadBlocked(href, FRONTEND_VERSION, "invalid", 120_000), false);
  assert.equal(frontendReloadBlocked(frontendReloadUrl(href, FRONTEND_VERSION), FRONTEND_VERSION, null, 120_000), true);
});
