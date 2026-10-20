import { mkdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { BRAND_LOGO_MAX_BYTES, BRAND_LOGO_ROUTE } from "@/lib/branding";
import { detectFeedbackImage } from "@/lib/upload-mime";
import { storagePathToAbsolute } from "@/lib/upload-paths";

const CUSTOM_LOGO_STORAGE_PATH = "branding/logo";
const DEFAULT_LOGO_PATH = path.join(process.cwd(), "public", "brand", "logo.png");
const ALLOWED_LOGO_TYPES = new Set(["image/png", "image/jpeg", "image/webp"]);

export type BrandLogo = { buffer: Buffer; mimeType: string; custom: boolean };

async function customLogoMtime(): Promise<number | null> {
  try {
    return (await stat(storagePathToAbsolute(CUSTOM_LOGO_STORAGE_PATH))).mtimeMs;
  } catch {
    return null;
  }
}

/** 带版本参数的图标地址，图标更换后浏览器缓存随之失效。 */
export async function brandLogoUrl(): Promise<string> {
  const mtime = await customLogoMtime();
  return `${BRAND_LOGO_ROUTE}?v=${mtime === null ? "default" : Math.trunc(mtime)}`;
}

export async function hasCustomBrandLogo(): Promise<boolean> {
  return (await customLogoMtime()) !== null;
}

export async function readBrandLogo(): Promise<BrandLogo> {
  const customPath = storagePathToAbsolute(CUSTOM_LOGO_STORAGE_PATH);
  const custom = await readFile(customPath).catch(() => null);
  const detected = custom ? detectFeedbackImage(custom) : null;
  if (custom && detected && ALLOWED_LOGO_TYPES.has(detected.mimeType)) {
    return { buffer: custom, mimeType: detected.mimeType, custom: true };
  }
  return { buffer: await readFile(DEFAULT_LOGO_PATH), mimeType: "image/png", custom: false };
}

export async function saveBrandLogo(buffer: Buffer): Promise<void> {
  if (buffer.length === 0) throw new Error("请选择图标图片");
  if (buffer.length > BRAND_LOGO_MAX_BYTES) throw new Error("图标不能超过 2MB");
  const detected = detectFeedbackImage(buffer);
  if (!detected || !ALLOWED_LOGO_TYPES.has(detected.mimeType)) {
    throw new Error("图标仅支持 PNG、JPG 或 WebP 图片");
  }
  const fullPath = storagePathToAbsolute(CUSTOM_LOGO_STORAGE_PATH);
  await mkdir(path.dirname(fullPath), { recursive: true });
  const tempPath = `${fullPath}.tmp-${Date.now()}`;
  await writeFile(tempPath, buffer);
  await rename(tempPath, fullPath);
}

export async function resetBrandLogo(): Promise<void> {
  await rm(storagePathToAbsolute(CUSTOM_LOGO_STORAGE_PATH), { force: true });
}
