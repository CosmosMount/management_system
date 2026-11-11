import assert from "node:assert/strict";
import test from "node:test";
import * as XLSX from "xlsx";
import { parseProcurementItemsFromWorkbook } from "../lib/import-procurement-items";
import { createOrderSchema } from "../lib/validations/order";
import { expandPhotoRowSelection, formatPhotoRowNumbers, parsePhotoRowNumbers, resolvePurchaseLinePhotoPaths, resolvePurchaseLinePhotoSources } from "../lib/purchase-line-photos";

test("报销照片完整保留多图集合，并兼容历史单图和空记录", () => {
  assert.deepEqual(resolvePurchaseLinePhotoPaths({ photoPaths: '["a.png","b.png","a.png"]', photoPath: "old.png" }), ["a.png", "b.png"]);
  for (const photoPaths of [undefined, "[]", "invalid"]) {
    assert.deepEqual(resolvePurchaseLinePhotoPaths({ photoPaths, photoPath: "old.png" }), ["old.png"]);
  }
  assert.deepEqual(resolvePurchaseLinePhotoPaths(), []);
});

test("照片共用摘要合并连续行，保留非连续行并支持200行", () => {
  assert.equal(formatPhotoRowNumbers([5, 1, 2, 3, 5]), "1-3、5");
  assert.equal(formatPhotoRowNumbers(Array.from({ length: 200 }, (_, index) => index + 1)), "1-200");
});

test("按行号选择支持区间、中文分隔符、去重和200行边界，拒绝越界及倒序", () => {
  assert.deepEqual(parsePhotoRowNumbers("2-4，3、200", 200), [2, 3, 4, 200]);
  assert.equal(parsePhotoRowNumbers("1-200", 200).length, 200);
  for (const value of ["", "0", "201", "5-2", "1-201", "1.5", "abc"]) {
    assert.throws(() => parsePhotoRowNumbers(value, 200), /行号/);
  }
});

test("跨照片组批量选行合并整组，当前组可以只保留部分行", () => {
  const rows = [{ id: "a" }, { id: "b", photoSourceId: "a" }, { id: "c" }, { id: "d", photoSourceId: "c" }];
  assert.deepEqual(expandPhotoRowSelection(rows, "a", ["a", "d"]), ["a", "c", "d"]);
  assert.deepEqual(expandPhotoRowSelection(rows, "a", ["a"]), ["a"]);
});

test("Excel和订单校验接受200行，拒绝201行", () => {
  const workbook = XLSX.utils.book_new();
  const rows = Array.from({ length: 200 }, (_, i) => ({
    物品名称: `物品${i + 1}`, 规格: "M3", 数量: 1, 行总价: 10, 采购链接: "https://example.com/item",
  }));
  XLSX.utils.book_append_sheet(workbook, XLSX.utils.json_to_sheet(rows), "明细");
  const result = parseProcurementItemsFromWorkbook(workbook);
  assert.equal(result.items.length, 200);
  assert.deepEqual(result.errors, []);
  const order = { team: "英雄", techGroup: "机械", items: result.items, submit: false };
  assert.equal(createOrderSchema.safeParse(order).success, true);
  assert.equal(createOrderSchema.safeParse({ ...order, items: [...result.items, result.items[0]] }).success, false);
  workbook.Sheets["明细"] = XLSX.utils.json_to_sheet([...rows, rows[0]]);
  assert.deepEqual(parseProcurementItemsFromWorkbook(workbook), {
    items: [], errors: [{ row: 0, message: "导入行数超过上限 200 行" }],
  });
});

test("共用照片支持向后引用，拒绝重复、已删除、跨订单来源与循环", () => {
  assert.deepEqual([...resolvePurchaseLinePhotoSources([
    { id: "a", photoSourceId: "b" }, { id: "b", photoSourceId: "c" }, { id: "c" },
  ])], [["a", "c"], ["b", "c"], ["c", "c"]]);
  assert.throws(() => resolvePurchaseLinePhotoSources([{ id: "a" }, { id: "a" }]), /重复/);
  assert.throws(() => resolvePurchaseLinePhotoSources([{ id: "a", photoSourceId: "other-order" }]), /来源明细不存在/);
  assert.throws(() => resolvePurchaseLinePhotoSources([{ id: "a", photoSourceId: "a" }]), /循环/);
  assert.throws(() => resolvePurchaseLinePhotoSources([
    { id: "a", photoSourceId: "b" }, { id: "b", photoSourceId: "a" },
  ]), /循环/);
});
