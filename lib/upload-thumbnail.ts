import { constants, type Stats } from "node:fs";
import { lstat, open } from "node:fs/promises";
import sharp from "sharp";
import { detectFeedbackImage } from "@/lib/upload-mime";
import { UPLOAD_THUMBNAIL_SIZE } from "@/lib/upload-thumbnail-url";

const MAX_SOURCE_BYTES = 20 * 1024 * 1024;
const MAX_SOURCE_PIXELS = 24_000_000;
const MAX_SOURCE_DIMENSION = 16_384;
const MAX_CACHE_BYTES = 8 * 1024 * 1024;
const MAX_CACHE_ENTRIES = 128;
const CACHE_TTL_MS = 60_000;
const MAX_CONVERSIONS = 2;
const MAX_WAITERS = 16;
const RASTER_FORMATS = new Set(["jpeg", "png", "webp", "gif", "tiff", "heif", "avif"]);

export class UploadThumbnailError extends Error {
  constructor(readonly status: 404 | 415 | 503) {
    super(status === 404 ? "附件不存在" : status === 503 ? "图片预览繁忙，请稍后重试" : "无法生成预览，请查看原图");
  }
}

type CacheEntry = {
  version: string;
  body: Buffer;
  expires: ReturnType<typeof setTimeout>;
};
type ThumbnailState = {
  cache: Map<string, CacheEntry>;
  bytes: number;
  active: number;
  waiters: Array<() => void>;
  pending: Map<string, Promise<Buffer>>;
};

// Keep the bounds process-wide, including development module reloads. Derivatives
// never reach disk, public storage, a shared HTTP cache, or a separate proxy.
const globalForThumbnails = globalThis as unknown as {
  uploadThumbnails?: ThumbnailState;
};
const state: ThumbnailState = globalForThumbnails.uploadThumbnails ??= {
  cache: new Map(), bytes: 0, active: 0, waiters: [], pending: new Map(),
};

export function invalidateUploadThumbnail(filePath: string): void {
  const entry = state.cache.get(filePath);
  if (!entry) return;
  clearTimeout(entry.expires);
  state.bytes -= entry.body.byteLength;
  state.cache.delete(filePath);
}

function versionOf(file: Stats, revision: string): string {
  return [revision, file.dev, file.ino, file.size, file.mtimeMs, file.ctimeMs].join(":");
}

async function sourceStat(filePath: string): Promise<Stats> {
  let file: Stats;
  try {
    file = await lstat(filePath);
  } catch {
    invalidateUploadThumbnail(filePath);
    throw new UploadThumbnailError(404);
  }
  if (!file.isFile()) {
    invalidateUploadThumbnail(filePath);
    throw new UploadThumbnailError(404);
  }
  if (file.size === 0 || file.size > MAX_SOURCE_BYTES) {
    invalidateUploadThumbnail(filePath);
    throw new UploadThumbnailError(415);
  }
  return file;
}

async function acquireConversion(): Promise<void> {
  if (state.active < MAX_CONVERSIONS) {
    state.active += 1;
    return;
  }
  if (state.waiters.length >= MAX_WAITERS) throw new UploadThumbnailError(503);
  await new Promise<void>((resolve, reject) => {
    const resume = () => { clearTimeout(timeout); resolve(); };
    const timeout = setTimeout(() => {
      const index = state.waiters.indexOf(resume);
      if (index !== -1) state.waiters.splice(index, 1);
      reject(new UploadThumbnailError(503));
    }, 5_000);
    timeout.unref();
    state.waiters.push(resume);
  });
}

function releaseConversion(): void {
  const next = state.waiters.shift();
  if (next) next();
  else state.active -= 1;
}

function remember(filePath: string, version: string, body: Buffer): void {
  invalidateUploadThumbnail(filePath);
  while (state.cache.size >= MAX_CACHE_ENTRIES || state.bytes + body.byteLength > MAX_CACHE_BYTES) {
    const oldest = state.cache.keys().next().value;
    if (oldest === undefined) return;
    invalidateUploadThumbnail(oldest);
  }
  const expires = setTimeout(() => invalidateUploadThumbnail(filePath), CACHE_TTL_MS);
  expires.unref();
  state.cache.set(filePath, { version, body, expires });
  state.bytes += body.byteLength;
}

async function convert(filePath: string, revision: string, version: string): Promise<Buffer> {
  await acquireConversion();
  try {
    const source = await open(filePath, constants.O_RDONLY | constants.O_NOFOLLOW);
    let input: Buffer;
    try {
      const file = await source.stat();
      if (!file.isFile() || versionOf(file, revision) !== version) throw new UploadThumbnailError(404);
      // Bounded read: even an in-place concurrent writer cannot grow this buffer.
      input = Buffer.alloc(file.size);
      let offset = 0;
      while (offset < input.length) {
        const { bytesRead } = await source.read(input, offset, input.length - offset, offset);
        if (bytesRead === 0) throw new UploadThumbnailError(404);
        offset += bytesRead;
      }
      if (versionOf(await source.stat(), revision) !== version) throw new UploadThumbnailError(404);
    } finally {
      await source.close();
    }
    if (!detectFeedbackImage(input)) throw new UploadThumbnailError(415);
    const image = sharp(input, { limitInputPixels: MAX_SOURCE_PIXELS, pages: 1, sequentialRead: true, failOn: "error" })
      .timeout({ seconds: 4 });
    const metadata = await image.metadata();
    if (!metadata.format || !RASTER_FORMATS.has(metadata.format) || !metadata.width || !metadata.height ||
      metadata.width > MAX_SOURCE_DIMENSION || metadata.height > MAX_SOURCE_DIMENSION ||
      metadata.width * metadata.height > MAX_SOURCE_PIXELS) {
      throw new UploadThumbnailError(415);
    }
    const body = await image.rotate().resize({
      width: UPLOAD_THUMBNAIL_SIZE, height: UPLOAD_THUMBNAIL_SIZE,
      fit: "inside", withoutEnlargement: true,
    }).webp({ quality: 72, effort: 3 }).toBuffer();
    if (versionOf(await sourceStat(filePath), revision) !== version) throw new UploadThumbnailError(404);
    remember(filePath, version, body);
    return body;
  } catch (error) {
    if (error instanceof UploadThumbnailError) throw error;
    throw new UploadThumbnailError(415);
  } finally {
    releaseConversion();
  }
}

/** Call only after the original asset's current authorization has succeeded. */
export async function getUploadThumbnail(filePath: string, revision: string): Promise<Buffer> {
  const version = versionOf(await sourceStat(filePath), revision);
  const entry = state.cache.get(filePath);
  if (entry?.version === version) {
    state.cache.delete(filePath);
    state.cache.set(filePath, entry);
    return entry.body;
  }
  invalidateUploadThumbnail(filePath);
  const key = `${filePath}\0${version}`;
  const existing = state.pending.get(key);
  if (existing) return existing;
  const pending = convert(filePath, revision, version);
  state.pending.set(key, pending);
  try {
    return await pending;
  } finally {
    state.pending.delete(key);
  }
}
