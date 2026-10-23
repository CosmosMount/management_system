// @playwright-project ui
import { randomUUID } from "node:crypto";
import sharp from "sharp";
import { expect, test } from "@playwright/test";
import { prisma } from "../lib/prisma";
import { resolveFeishuIdentityForUser } from "../lib/project-management/identity";
import { writeAssetFile } from "../lib/upload-asset-writer";
import { removeUploadByPublicPath } from "../lib/file-upload";
import { uploadThumbnailUrl } from "../lib/upload-thumbnail-url";
import {
  ensureFallbackAdminFixture, expectHealthyPage, expectNoHorizontalOverflow,
  loginAsAdminUser, loginAsOtherUser, loginAsTestUser,
} from "./helpers/functional-fixtures";

test("参考图片先显示受保护缩略图，展开与键盘预览可访问全部原图，缓存不能绕过权限和删除", async ({ page, context, request, baseURL }) => {
  const suffix = randomUUID();
  const owner = { openId: `ou_thumbnail_${suffix}`, name: "图片预览测试用户" };
  const identity = await resolveFeishuIdentityForUser(owner);
  const order = await prisma.purchaseOrder.create({ data: {
    orderNo: `PW-THUMBNAIL-${suffix}`, initiatorId: identity.reimbursementUser.id,
    initiatorName: owner.name, team: "英雄", techGroup: "电控", status: "DRAFT",
  } });
  const paths = ["front.png", "back.png", "invoice-photo.png"].map((name) => `/uploads/${order.id}/${name}`);
  const original = await sharp({ create: { width: 1200, height: 600, channels: 3, background: "red" } }).png().toBuffer();
  const errors: string[] = [];
  const imageRequests: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("request", (req) => {
    const url = new URL(req.url());
    if (paths.includes(url.pathname)) imageRequests.push(url.pathname + url.search);
  });
  try {
    for (const [index, publicPath] of paths.entries()) {
      await writeAssetFile({ publicPath, storagePath: publicPath.slice("/uploads/".length), buffer: original,
        mimeType: "image/png", options: { kind: index === 2 ? "ORDER_ATTACHMENT" : "ORDER_ITEM_IMAGE", orderId: order.id, ownerOpenId: owner.openId } });
    }
    await prisma.purchaseItem.create({ data: {
      orderId: order.id, name: "多图参考件", spec: "缩略图验收", quantity: 1, unitPrice: 1,
      referenceImagePath: paths[0], referenceImagePaths: JSON.stringify(paths.slice(0, 2)),
    } });
    const anonymous = await request.get(uploadThumbnailUrl(paths[0])!, { maxRedirects: 0 });
    expect([301, 302, 303, 307, 308, 401]).toContain(anonymous.status());

    await loginAsTestUser(context, baseURL, owner);
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.goto(`/procurement/${order.id}`, { waitUntil: "networkidle" });
    const references = page.getByLabel("参考图片（2 张）", { exact: true });
    const preview = references.getByRole("img");
    await expect(preview).toHaveCount(1);
    await expect(preview).toHaveAttribute("loading", "lazy");
    await expect(preview).toHaveAttribute("src", uploadThumbnailUrl(paths[0])!);
    await preview.scrollIntoViewIfNeeded();
    await expect.poll(() => preview.evaluate((img) => (img as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);
    expect(imageRequests).toContain(uploadThumbnailUrl(paths[0]));
    expect(imageRequests).not.toContain(paths[0]);
    expect(imageRequests.some((url) => url.startsWith(paths[1]))).toBe(false);

    const expand = references.getByRole("button", { name: "展开其余 1 张" });
    await expand.focus();
    await page.keyboard.press("Enter");
    await expect(references.getByRole("img")).toHaveCount(2);
    for (const [index, originalPath] of paths.slice(0, 2).entries()) {
      const trigger = references.getByRole("button", { name: /^预览 / }).nth(index);
      await trigger.focus();
      const loadingOriginal = page.waitForRequest((req) => new URL(req.url()).pathname === originalPath && !new URL(req.url()).searchParams.has("preview"));
      await page.keyboard.press("Enter");
      await loadingOriginal;
      const dialog = page.getByRole("dialog");
      await expect(dialog).toBeVisible();
      await expect(dialog.getByRole("link", { name: "打开原图" })).toHaveAttribute("href", originalPath);
      await expect.poll(() => dialog.getByRole("img").evaluate((img) => (img as HTMLImageElement).naturalWidth)).toBe(1200);
      await page.keyboard.press("Escape");
      await expect(dialog).toBeHidden();
      await expect(trigger).toBeFocused();
    }
    for (const width of [1440, 393, 360]) {
      await page.setViewportSize({ width, height: width === 1440 ? 1000 : 851 });
      await expectNoHorizontalOverflow(page);
    }
    await expectHealthyPage(page);
    expect(errors).toEqual([]);

    await page.route(`**${paths[0]}?preview=240`, (route) => route.fulfill({
      status: 415, contentType: "text/plain", body: "无法生成预览，请查看原图",
    }));
    imageRequests.length = 0;
    await page.reload({ waitUntil: "networkidle" });
    await references.scrollIntoViewIfNeeded();
    await expect(references.getByText("预览不可用，点击查看原图")).toBeVisible();
    expect(imageRequests).not.toContain(paths[0]);
    await references.getByRole("button", { name: /^预览 / }).click();
    await expect(page.getByRole("dialog").getByRole("img")).toHaveAttribute("src", paths[0]);
    await page.getByRole("button", { name: "关闭图片预览" }).click();
    await page.unroute(`**${paths[0]}?preview=240`);

    const thumbnail = await context.request.get(uploadThumbnailUrl(paths[0])!);
    expect(thumbnail.status()).toBe(200);
    expect(thumbnail.headers()["content-type"]).toBe("image/webp");
    expect(thumbnail.headers()["cache-control"]).toBe("private, no-store, max-age=0");
    expect(thumbnail.headers()["vary"]).toContain("Cookie");
    const previewMetadata = await sharp(await thumbnail.body()).metadata();
    expect(previewMetadata.width).toBe(240);
    expect(previewMetadata.height).toBe(120);
    expect((await context.request.get(paths[2])).headers()["cache-control"]).toBe("private, no-store, max-age=0");
    for (const query of ["?preview=1200", "?preview=240&preview=240", "?preview=240&download=1"]) {
      expect((await context.request.get(paths[0] + query)).status()).toBe(400);
    }

    // A warm process cache must still apply the original file's current ACL.
    await loginAsOtherUser(context, baseURL);
    expect((await context.request.get(paths[0])).status()).toBe(404);
    expect((await context.request.get(uploadThumbnailUrl(paths[0])!)).status()).toBe(404);
    await ensureFallbackAdminFixture();
    await loginAsAdminUser(context, baseURL);
    expect((await context.request.get(uploadThumbnailUrl(paths[0])!)).status()).toBe(200);
    const sensitive = uploadThumbnailUrl(paths[2])!;
    expect((await context.request.get(sensitive)).status()).toBe(200);
    await prisma.fileAsset.update({ where: { publicPath: paths[2] }, data: { cleanupRequestedAt: new Date() } });
    expect((await context.request.get(paths[2])).status()).toBe(404);
    expect((await context.request.get(sensitive)).status()).toBe(404);

    const replacement = await sharp({ create: { width: 600, height: 1200, channels: 3, background: "blue" } }).png().toBuffer();
    await writeAssetFile({ publicPath: paths[0], storagePath: paths[0].slice("/uploads/".length), buffer: replacement,
      mimeType: "image/png", options: { kind: "ORDER_ITEM_IMAGE", orderId: order.id, ownerOpenId: owner.openId } });
    const updated = await context.request.get(uploadThumbnailUrl(paths[0])!);
    expect(updated.status()).toBe(200);
    expect((await sharp(await updated.body()).metadata()).width).toBe(120);
    await removeUploadByPublicPath(paths[0]);
    expect((await context.request.get(uploadThumbnailUrl(paths[0])!)).status()).toBe(404);
  } finally {
    for (const publicPath of paths) await removeUploadByPublicPath(publicPath);
    await prisma.purchaseOrder.deleteMany({ where: { id: order.id } });
  }
});
