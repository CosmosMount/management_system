// @playwright-project node-db
import assert from "node:assert/strict";
import { test } from "@playwright/test";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import PizZip from "pizzip";
import { generateReimbursementListDocx } from "../lib/generate-reimbursement-docx";

// 生成器共享附件存储模块，需通过官方 runner 提供隔离数据库环境。
test("验收清单支持200行，拒绝201行", () => {
  const items = Array.from({ length: 200 }, (_, i) => ({
    name: `物品${i + 1}`, spec: "M3", quantity: 1, unitPrice: 10, lineTotal: 10,
  }));
  const zip = new PizZip(generateReimbursementListDocx(items));
  assert.match(zip.file("word/document.xml")!.asText(), /物品200/);
  assert.throws(() => generateReimbursementListDocx([...items, items[0]]), /最多支持 200 行/);
});

test("Word将非连续行的同一图片合并，图片下方列出全部行号且保留缺图占位", () => {
  const directory = mkdtempSync(path.join(tmpdir(), "procurement-photos-"));
  try {
    const photo = path.join(directory, "shared.png");
    writeFileSync(photo, Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/p9sAAAAASUVORK5CYII=", "base64"));
    const item = { name: "物品", spec: "M3", quantity: 1, unitPrice: 10, lineTotal: 10 };
    const xml = new PizZip(generateReimbursementListDocx([
      { ...item, photoAbsolutePath: photo }, item, { ...item, photoAbsolutePath: photo },
    ])).file("word/document.xml")!.asText();
    assert.equal((xml.match(/<w:drawing>/g) ?? []).length, 1);
    assert.match(xml, /图 Figure 1 第 1、3 行/);
    assert.match(xml, /图 Figure 2 第 2 行/);
    assert.match(xml, /（无照片）/);
    assert.ok(xml.indexOf("</w:drawing>") < xml.indexOf("图 Figure 1 第 1、3 行"));
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
