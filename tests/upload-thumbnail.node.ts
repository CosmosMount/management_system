import assert from "node:assert/strict";
import { mkdtemp, rm, symlink, truncate, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import sharp from "sharp";
import { getUploadThumbnail, invalidateUploadThumbnail, UploadThumbnailError } from "../lib/upload-thumbnail";
import { uploadThumbnailUrl } from "../lib/upload-thumbnail-url";
import { uploadCacheControl } from "../lib/upload-response-policy";

async function image(color: string, width = 1600, height = 800) {
  return sharp({ create: { width, height, channels: 3, background: color } }).png().toBuffer();
}

async function withSource(run: (file: string) => Promise<void>) {
  const directory = await mkdtemp(path.join(os.tmpdir(), "upload-thumbnail-"));
  const file = path.join(directory, "source.png");
  try { await run(file); }
  finally {
    invalidateUploadThumbnail(file);
    await rm(directory, { recursive: true, force: true });
  }
}

test("protected upload previews use the same local route and a fixed size", () => {
  assert.equal(uploadThumbnailUrl("/uploads/order/front.png"), "/uploads/order/front.png?preview=240");
  assert.equal(uploadThumbnailUrl("/uploads/order/front.png?download=1&preview=900#photo"), "/uploads/order/front.png?preview=240");
  for (const src of ["https://example.com/front.png", "//example.com/front.png", "blob:preview", "/uploads/../../secret.png"]) {
    assert.equal(uploadThumbnailUrl(src), undefined);
  }
  for (const kind of ["ORDER_ITEM_IMAGE", "ORDER_ATTACHMENT", "MATERIAL_RETURN_PHOTO", "USER_SIGNATURE"] as const) {
    assert.equal(uploadCacheControl(kind, true), "private, no-store, max-age=0");
  }
  assert.equal(uploadCacheControl("ORDER_ATTACHMENT"), "private, no-store, max-age=0");
  assert.equal(uploadCacheControl("MATERIAL_RETURN_PHOTO"), "private, no-store, max-age=0");
});

test("thumbnail conversion bounds dimensions, applies orientation and removes metadata", async () => {
  await withSource(async (file) => {
    await writeFile(file, await sharp(await image("red")).withMetadata({ orientation: 6 }).jpeg().toBuffer());
    const body = await getUploadThumbnail(file, "asset:version-one");
    const metadata = await sharp(body).metadata();
    assert.equal(metadata.format, "webp");
    assert.equal(metadata.width, 120);
    assert.equal(metadata.height, 240);
    assert.equal(metadata.exif, undefined);
    assert.equal(metadata.icc, undefined);
    assert.ok(body.byteLength < 10_000);
    assert.equal(await getUploadThumbnail(file, "asset:version-one"), body);
  });
});

test("cached derivatives are invalidated by asset versions, overwritten sources and deleted sources", async () => {
  await withSource(async (file) => {
    await writeFile(file, await image("red"));
    const first = await getUploadThumbnail(file, "asset:one");
    const changedVersion = await getUploadThumbnail(file, "asset:two");
    assert.notEqual(changedVersion, first);
    await writeFile(file, await image("blue"));
    const replaced = await getUploadThumbnail(file, "asset:two");
    assert.notDeepEqual(replaced, first);
    await rm(file);
    await assert.rejects(getUploadThumbnail(file, "asset:two"), (error) => error instanceof UploadThumbnailError && error.status === 404);
  });
});

test("thumbnail decoding refuses unsupported content, corrupt raster data and oversized input", async () => {
  await withSource(async (file) => {
    for (const input of [Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><rect width="1" height="1"/></svg>'), Buffer.from("%PDF-1.7"), Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])]) {
      await writeFile(file, input);
      await assert.rejects(getUploadThumbnail(file, "invalid"), (error) => error instanceof UploadThumbnailError && error.status === 415);
    }
    await writeFile(file, await image("red", 17000, 1));
    await assert.rejects(getUploadThumbnail(file, "too-wide"), (error) => error instanceof UploadThumbnailError && error.status === 415);
    await truncate(file, 20 * 1024 * 1024 + 1);
    await assert.rejects(getUploadThumbnail(file, "too-large"), (error) => error instanceof UploadThumbnailError && error.status === 415);
  });
});

test("thumbnail source access refuses symbolic links and shares concurrent work for one version", async () => {
  await withSource(async (file) => {
    await writeFile(file, await image("green"));
    const link = `${file}.link`;
    await symlink(file, link);
    await assert.rejects(getUploadThumbnail(link, "asset"), (error) => error instanceof UploadThumbnailError && error.status === 404);
    const images = await Promise.all(Array.from({ length: 8 }, () => getUploadThumbnail(file, "shared-version")));
    assert.ok(images.every((value) => value === images[0]));
  });
});
