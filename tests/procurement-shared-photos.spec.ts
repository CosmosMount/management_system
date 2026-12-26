// @playwright-project ui
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import PizZip from "pizzip";
import * as XLSX from "xlsx";
import { expect, test, type Page, type Request } from "@playwright/test";
import { prisma } from "../lib/prisma";
import { resolveFeishuIdentityForUser } from "../lib/project-management/identity";
import { removeUploadByPublicPath, saveUserSignature, publicPathToAbsolute } from "../lib/file-upload";
import { expectHealthyPage, loginAsTestUser } from "./helpers/functional-fixtures";

test("Excel覆盖200行可保存，追加至201行和导入201行被拒绝", async ({ page, context, baseURL }) => {
  const fixture = await createFixture("DRAFT");
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  try {
    await loginAsTestUser(context, baseURL, fixture.user);
    await page.goto(`/procurement/${fixture.order.id}/edit`);
    await page.getByRole("button", { name: "从 Excel 导入", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "从 Excel 导入采购明细" });
    await dialog.locator('input[type="file"]').setInputFiles(workbookUpload(201));
    await expect(dialog.getByText("导入行数超过上限 200 行")).toBeVisible();
    await expect(dialog.getByRole("button", { name: "覆盖现有条目" })).toBeDisabled();
    await dialog.locator('input[type="file"]').setInputFiles(workbookUpload(200));
    await expect(dialog.getByText(/成功解析 200 条/)).toBeVisible();
    await dialog.getByRole("button", { name: "覆盖现有条目" }).click();
    await expect(page.getByLabel("物品名称", { exact: true })).toHaveCount(200);
    await page.getByRole("button", { name: "从 Excel 导入", exact: true }).click();
    await dialog.locator('input[type="file"]').setInputFiles(workbookUpload(1));
    await expect(dialog.getByText(/成功解析 1 条/)).toBeVisible();
    await dialog.getByRole("button", { name: "追加到现有条目" }).click();
    await expect(page.getByText("合并后超过 200 行上限（当前将变为 201 行）")).toBeVisible();
    await dialog.getByRole("button", { name: "取消", exact: true }).click();
    for (const width of [1440, 393, 360]) {
      await page.setViewportSize({ width, height: width === 1440 ? 1000 : 851 });
      await expectHealthyPage(page);
    }
    await page.getByRole("button", { name: "保存草稿", exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`/procurement/${fixture.order.id}$`));
    expect(await prisma.purchaseItem.count({ where: { orderId: fixture.order.id } })).toBe(200);
    await prisma.purchaseOrder.update({ where: { id: fixture.order.id }, data: { status: "PENDING_APPLICANT_DOCS" } });
    await page.reload();
    await page.getByRole("button", { name: "上传凭证", exact: true }).click();
    await page.getByRole("button", { name: "选择第 1 行照片的对应行号", exact: true }).click();
    const photoDialog = page.getByRole("dialog", { name: "选择照片对应行号", exact: true });
    await expect(photoDialog.getByRole("checkbox")).toHaveCount(200);
    await photoDialog.getByRole("button", { name: "全选", exact: true }).click();
    await expect(photoDialog.getByRole("button", { name: "应用到 200 行", exact: true })).toBeEnabled();
    await expectHealthyPage(page);
    await photoDialog.getByRole("button", { name: "仅保留本行", exact: true }).click();
    await expect(photoDialog.getByRole("button", { name: "应用到 1 行", exact: true })).toBeEnabled();
    await photoDialog.getByRole("button", { name: "取消", exact: true }).click();
    await expect(page.getByText(/与第 1 行共用照片/)).toHaveCount(0);
    expect(errors).toEqual([]);
  } finally {
    await cleanupFixture(fixture);
  }
});

test("单行和共用组可保存多张照片，替换和删行保留其他组的全部图片", async ({ page, context, baseURL }) => {
  const fixture = await createFixture("PENDING_APPLICANT_DOCS");
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  try {
    await loginAsTestUser(context, baseURL, fixture.user);
    await page.goto(`/procurement/${fixture.order.id}`);
    await page.getByRole("button", { name: "上传凭证", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "上传报销凭证", exact: true });
    const inputs = dialog.locator('input[name^="photo-"]');
    const ids = await inputs.evaluateAll((elements) => elements.map((element) => (element as HTMLInputElement).name.slice(6)));
    await expect(inputs.nth(0)).toHaveAttribute("multiple", "");
    await inputs.nth(0).setInputFiles([pngUpload(), { ...pngUpload(), name: "second.png" }]);
    await inputs.nth(1).setInputFiles([pngUpload(), { ...pngUpload(), name: "single-row-second.png" }, { ...pngUpload(), name: "third.png" }]);
    await expect(dialog.getByText("文件上传进度", { exact: true })).toBeVisible();
    await expect(dialog.getByText("已完成", { exact: true }).first()).toBeVisible();
    await dialog.getByRole("button", { name: "选择第 1 行照片的对应行号", exact: true }).click();
    const selection = page.getByRole("dialog", { name: "选择照片对应行号", exact: true });
    await expect(selection.getByRole("img", { name: /^将共用的实物照片/ })).toHaveCount(2);
    await selection.getByRole("checkbox", { name: "第 3 行", exact: true }).check();
    for (const width of [1440, 393, 360]) {
      await page.setViewportSize({ width, height: width === 1440 ? 1000 : 851 });
      await expectHealthyPage(page);
    }
    await selection.getByRole("button", { name: "应用到 2 行", exact: true }).click();
    await dialog.locator('input[name="invoices"]').setInputFiles({ name: "invoice.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4\n%%EOF") });
    await expect(dialog.getByText("文件上传进度", { exact: true })).toBeVisible();
    await saveEditor(page, "提交给报销员");
    let saved = await currentOrder(fixture.order.id);
    const groupPaths = JSON.parse(saved.items.find((item) => item.id === ids[0])!.photoPaths) as string[];
    const singlePaths = JSON.parse(saved.items.find((item) => item.id === ids[1])!.photoPaths) as string[];
    expect(groupPaths).toHaveLength(2);
    expect(singlePaths).toHaveLength(3);
    expect(JSON.parse(saved.items.find((item) => item.id === ids[2])!.photoPaths)).toEqual(groupPaths);
    expect((await documentXml(saved.listDocPath!)).match(/图 Figure \d+ 第 /g)).toHaveLength(5);
    for (const filePath of [...groupPaths, ...singlePaths]) expect((await context.request.get(filePath)).status()).toBe(200);

    await page.getByRole("button", { name: "修改凭证", exact: true }).click();
    const editor = page.getByRole("dialog", { name: "修改 / 补充报销凭证", exact: true });
    const sourceId = await editor.locator(`input[name="photo-${ids[0]}"]`).isDisabled() ? ids[2] : ids[0];
    const sourceRow = editor.getByRole("row").filter({ has: page.locator(`input[name="photo-${sourceId}"]`) });
    const singleRow = editor.getByRole("row").filter({ has: page.locator(`input[name="photo-${ids[1]}"]`) });
    await expect(sourceRow.getByRole("img")).toHaveCount(2);
    await expect(singleRow.getByRole("img")).toHaveCount(3);
    for (const width of [1440, 393, 360]) {
      await page.setViewportSize({ width, height: width === 1440 ? 1000 : 851 });
      await expectHealthyPage(page);
    }
    // 已保存多图也全部进入预览清单。
    const previewDownload = page.waitForEvent("download");
    await editor.getByRole("button", { name: "预览清单（不含新照片）", exact: true }).click();
    const download = await previewDownload;
    const previewXml = new PizZip(await readFile((await download.path())!)).file("word/document.xml")!.asText();
    expect(previewXml.match(/图 Figure \d+ 第 /g)).toHaveLength(5);

    // 超量在字段处提示；第二张文件不合法时，第一张新文件也应补偿清理。
    const sourceInput = sourceRow.locator('input[type="file"]');
    await sourceInput.setInputFiles(Array.from({ length: 10 }, (_, index) => ({ ...pngUpload(), name: `${index}.png` })));
    await editor.getByRole("button", { name: "保存修改", exact: true }).click();
    await expect(sourceRow.getByRole("alert")).toContainText("最多上传 9 张");
    const beforeAssets = await prisma.fileAsset.count({ where: { orderId: fixture.order.id, kind: "ORDER_ATTACHMENT" } });
    await sourceInput.setInputFiles([pngUpload(), { name: "bad.txt", mimeType: "text/plain", buffer: Buffer.from("not a photo") }]);
    await expect(page.getByText("不支持的文件类型: text/plain", { exact: true })).toBeVisible();
    await expect(editor.getByRole("button", { name: "保存修改", exact: true })).toBeDisabled();
    expect(await prisma.fileAsset.count({ where: { orderId: fixture.order.id, kind: "ORDER_ATTACHMENT" } })).toBe(beforeAssets);
    expect((await currentOrder(fixture.order.id)).items.find((item) => item.id === ids[0])!.photoPaths).toBe(JSON.stringify(groupPaths));

    // 替换整个共用组，单独一行的三张图片不受影响。
    await sourceInput.setInputFiles([pngUpload(), { ...pngUpload(), name: "new-second.png" }]);
    await saveEditor(page, "保存修改");
    saved = await currentOrder(fixture.order.id);
    const newPaths = JSON.parse(saved.items.find((item) => item.id === ids[0])!.photoPaths) as string[];
    expect(newPaths).toHaveLength(2);
    expect(newPaths).not.toEqual(groupPaths);
    expect(JSON.parse(saved.items.find((item) => item.id === ids[2])!.photoPaths)).toEqual(newPaths);
    expect(JSON.parse(saved.items.find((item) => item.id === ids[1])!.photoPaths)).toEqual(singlePaths);
    for (const filePath of groupPaths) expect((await context.request.get(filePath)).status()).toBe(404);

    // 删除来源行后，共用行仍保留整组，重新保存不会截断为第一张。
    await page.getByRole("button", { name: "修改凭证", exact: true }).click();
    const deletingId = await editor.locator(`input[name="photo-${ids[0]}"]`).isDisabled() ? ids[2] : ids[0];
    const retainedId = deletingId === ids[0] ? ids[2] : ids[0];
    await editor.getByRole("row").filter({ has: page.locator(`input[name="photo-${deletingId}"]`) })
      .getByRole("button", { name: /^删除/ }).click();
    await saveEditor(page, "保存修改");
    saved = await currentOrder(fixture.order.id);
    expect(saved.items).toHaveLength(2);
    expect(JSON.parse(saved.items.find((item) => item.id === retainedId)!.photoPaths)).toEqual(newPaths);
    for (const filePath of [...newPaths, ...singlePaths]) expect((await context.request.get(filePath)).status()).toBe(200);
    expect((await documentXml(saved.listDocPath!)).match(/图 Figure \d+ 第 /g)).toHaveLength(5);
    await expectHealthyPage(page);
    expect(errors).toEqual([]);
  } finally {
    await cleanupFixture(fixture);
  }
});

test("多行共用新照片并合并清单，替换和删除一行仍保留其他行使用的照片", async ({ page, context, baseURL }, testInfo) => {
  const fixture = await createFixture("PENDING_APPLICANT_DOCS");
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  try {
    await loginAsTestUser(context, baseURL, fixture.user);
    await page.goto(`/procurement/${fixture.order.id}`);
    await page.getByRole("button", { name: "上传凭证", exact: true }).click();
    const dialog = page.getByRole("dialog");
    const names = await dialog.getByLabel("物品名称", { exact: true }).evaluateAll((inputs) => inputs.map((input) => (input as HTMLInputElement).value));
    await dialog.getByLabel(`上传「${names[0]}」实物照片`, { exact: true }).setInputFiles(pngUpload());
    await dialog.getByLabel(`上传「${names[1]}」实物照片`, { exact: true }).setInputFiles(pngUpload());
    await dialog.getByRole("button", { name: "选择第 1 行照片的对应行号", exact: true }).click();
    const photoDialog = page.getByRole("dialog", { name: "选择照片对应行号", exact: true });
    await photoDialog.getByLabel("按行号批量选择").fill("4");
    await photoDialog.getByRole("button", { name: "选中行号", exact: true }).click();
    await expect(photoDialog.getByRole("alert")).toContainText("1 至 3");
    await photoDialog.getByLabel("按行号批量选择").fill("1-3");
    await photoDialog.getByRole("button", { name: "选中行号", exact: true }).click();
    await photoDialog.getByRole("checkbox", { name: "第 2 行", exact: true }).uncheck();
    for (const width of [1440, 393, 360]) {
      await page.setViewportSize({ width, height: width === 1440 ? 1000 : 851 });
      await expect(photoDialog.getByRole("checkbox", { name: "第 3 行", exact: true })).toBeChecked();
      await expectHealthyPage(page);
      await page.screenshot({ path: testInfo.outputPath(`photo-row-selection-${width}.png`), animations: "disabled" });
    }
    await photoDialog.getByRole("button", { name: "应用到 2 行", exact: true }).click();
    await dialog.locator('input[name="invoices"]').setInputFiles({ name: "invoice.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4\n%%EOF") });
    for (const width of [1440, 393, 360]) {
      await page.setViewportSize({ width, height: width === 1440 ? 1000 : 851 });
      await expect(dialog.getByText("与第 1 行共用照片", { exact: true })).toBeVisible();
      await expectHealthyPage(page);
      await page.screenshot({ path: testInfo.outputPath(`shared-photos-${width}.png`), animations: "disabled" });
    }
    await saveEditor(page, "提交给报销员");
    const saved = await currentOrder(fixture.order.id);
    const byName = new Map(saved.items.map((item) => [item.name, item]));
    let first = byName.get(names[0])!;
    let shared = byName.get(names[2])!;
    expect(saved.status).toBe("PENDING_FINANCE_REVIEW");
    expect(shared.photoPath).toBe(first.photoPath);
    expect(new Set(saved.items.map((item) => item.photoPath)).size).toBe(2);
    const xml = await documentXml(saved.listDocPath!);
    expect(xml.match(/图 Figure \d+ 第 /g)).toHaveLength(2);
    expect(xml).toContain("图 Figure 1 第 1、3 行");
    expect(xml.indexOf("</w:drawing>")).toBeLessThan(xml.indexOf("图 Figure 1 第 1、3 行"));
    expect((await context.request.get(first.photoPath!)).status()).toBe(200);

    // 解除一行的共用后单独换图，其余行继续使用原图。
    await page.getByRole("button", { name: "修改凭证", exact: true }).click();
    // 查询不保证明细顺序，刷新后同组的另一行可能成为来源行。
    const sharedId = (await dialog.locator('input[name^="photo-"]:disabled').getAttribute("name"))!.slice(6);
    if (sharedId === first.id) [first, shared] = [shared, first];
    const sharedRow = dialog.getByRole("row").filter({ has: page.locator(`input[name="photo-${shared.id}"]`) });
    await sharedRow.getByRole("button", { name: "单独使用照片", exact: true }).click();
    await sharedRow.locator('input[type="file"]').setInputFiles(pngUpload());
    await saveEditor(page, "保存修改");
    let updated = await currentOrder(fixture.order.id);
    expect(updated.items.find((item) => item.id === shared.id)!.photoPath).not.toBe(first.photoPath);
    expect((await context.request.get(first.photoPath!)).status()).toBe(200);

    // 再次复用已有照片并删除原来源行，仍被引用的资产不能被清理。
    await page.getByRole("button", { name: "修改凭证", exact: true }).click();
    const firstRow = dialog.getByRole("row").filter({ has: page.locator(`input[name="photo-${first.id}"]`) });
    const editedNames = await dialog.getByLabel("物品名称", { exact: true }).evaluateAll((inputs) => inputs.map((input) => (input as HTMLInputElement).value));
    await firstRow.getByRole("button", { name: /^选择第/ }).click();
    await photoDialog.getByRole("checkbox", { name: `第 ${editedNames.indexOf(shared.name) + 1} 行`, exact: true }).check();
    await photoDialog.getByRole("button", { name: "应用到 2 行", exact: true }).click();
    await saveEditor(page, "保存修改");
    await page.getByRole("button", { name: "修改凭证", exact: true }).click();
    await dialog.getByRole("button", { name: `删除「${first.name}」`, exact: true }).click();
    const requestPromise = page.waitForRequest(isSaveRequest);
    await saveEditor(page, "保存修改");
    const request = await requestPromise;
    updated = await currentOrder(fixture.order.id);
    expect(updated.items).toHaveLength(2);
    expect(updated.items.find((item) => item.id === shared.id)!.photoPath).toBe(first.photoPath);
    expect((await context.request.get(first.photoPath!)).status()).toBe(200);

    // 伪造跨订单来源、已删除来源和循环均在服务端拒绝，不能产生新资产。
    const before = await prisma.fileAsset.count({ where: { orderId: fixture.order.id } });
    for (const sourceId of ["other-order-item", first.id, shared.id]) {
      const data = request.postData()!.replace(/(name="_?\d+_confirmedItems"\r\n\r\n)([^\r]*)/, (_match, prefix: string, json: string) => {
        const items = JSON.parse(json) as { id: string; photoSourceId?: string }[];
        items.find((item) => item.id === shared.id)!.photoSourceId = sourceId;
        return prefix + JSON.stringify(items);
      });
      expect(data).not.toBe(request.postData());
      const response = await context.request.post(request.url(), {
        headers: { "next-action": request.headers()["next-action"], "content-type": request.headers()["content-type"], origin: baseURL! }, data,
      });
      expect(await response.text()).toContain(sourceId === shared.id ? "实物照片不能循环复用" : "复用照片的来源明细不存在");
    }
    expect(await prisma.fileAsset.count({ where: { orderId: fixture.order.id } })).toBe(before);
    await expectHealthyPage(page);
    expect(errors).toEqual([]);
  } finally {
    await cleanupFixture(fixture);
  }
});

async function createFixture(status: "DRAFT" | "PENDING_APPLICANT_DOCS") {
  const user = { openId: `ou_shared_photo_${randomUUID()}`, name: "共用照片测试申请人" };
  const identity = await resolveFeishuIdentityForUser(user);
  const photo = pngUpload();
  const signature = await saveUserSignature(user.openId, new File([photo.buffer], photo.name, { type: photo.mimeType }));
  await prisma.user.update({ where: { id: identity.reimbursementUser.id }, data: { signaturePath: signature } });
  const order = await prisma.purchaseOrder.create({ data: {
    orderNo: `PW-SHARED-${randomUUID()}`, initiatorId: identity.reimbursementUser.id, initiatorName: user.name,
    team: "重装", techGroup: "电控", totalPrice: 30, status,
    teamApproved: true, techGroupApproved: true, teamApproverAccountId: identity.account.id, techGroupApproverAccountId: identity.account.id,
    items: { create: Array.from({ length: 3 }, (_, i) => ({
      name: `物品${i + 1}${i === 0 ? "超长名称".repeat(10) : ""}`, spec: "M3", quantity: 1, unitPrice: 10,
      purchaseLink: "https://example.com/item",
    })) },
  } });
  return { user, order, signature };
}

async function cleanupFixture(fixture: Awaited<ReturnType<typeof createFixture>>) {
  const assets = await prisma.fileAsset.findMany({ where: { orderId: fixture.order.id }, select: { publicPath: true } });
  for (const filePath of [...assets.map((asset) => asset.publicPath), fixture.signature]) await removeUploadByPublicPath(filePath);
  await prisma.purchaseOrder.delete({ where: { id: fixture.order.id } });
}

function pngUpload() {
  return { name: "photo.png", mimeType: "image/png", buffer: Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/p9sAAAAASUVORK5CYII=", "base64") };
}

function workbookUpload(count: number) {
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, XLSX.utils.json_to_sheet(Array.from({ length: count }, (_, i) => ({
    物品名称: `导入物品${i + 1}`, 规格: "M3", 数量: 1, 行总价: 10, 采购链接: "https://example.com/item",
  }))), "明细");
  return { name: "items.xlsx", mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", buffer: XLSX.write(workbook, { type: "buffer", bookType: "xlsx" }) as Buffer };
}

function currentOrder(id: string) { return prisma.purchaseOrder.findUniqueOrThrow({ where: { id }, include: { items: true } }); }
async function documentXml(filePath: string) { return new PizZip(await readFile(publicPathToAbsolute(filePath))).file("word/document.xml")!.asText(); }
async function saveEditor(page: Page, name: string) {
  await page.getByRole("button", { name, exact: true }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
}
function isSaveRequest(request: Request) { return request.method() === "POST" && Boolean(request.headers()["next-action"]) && Boolean(request.postData()?.includes("confirmedItems")); }
