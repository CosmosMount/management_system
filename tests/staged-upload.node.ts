import assert from "node:assert/strict";
import test from "node:test";
import {
  isStagedUploadPurpose,
  parseStagedPhotoIds,
  parseStagedUploadIds,
} from "../lib/staged-upload-contract";

test("临时上传用途和文件类型集合保持受限", () => {
  assert.equal(isStagedUploadPurpose("invoice"), true);
  assert.equal(isStagedUploadPurpose("item-photo"), true);
  assert.equal(isStagedUploadPurpose("screenshot"), true);
  assert.equal(isStagedUploadPurpose("order-attachment"), false);
});

test("临时上传引用解析去重并拒绝损坏结构", () => {
  const form = new FormData();
  form.set("ids", JSON.stringify(["a", "a", "b"]));
  form.set("photos", JSON.stringify({ row1: ["p1", "p1"], row2: [] }));
  assert.deepEqual(parseStagedUploadIds(form.get("ids")), ["a", "b"]);
  assert.deepEqual(parseStagedPhotoIds(form.get("photos")), {
    row1: ["p1"],
    row2: [],
  });
  const invalidIds = new FormData();
  invalidIds.set("ids", JSON.stringify({ id: "a" }));
  assert.throws(() => parseStagedUploadIds(invalidIds.get("ids")), /临时上传文件参数无效/);
  const invalid = new FormData();
  invalid.set("photos", JSON.stringify({ row1: [1] }));
  assert.throws(() => parseStagedPhotoIds(invalid.get("photos")), /实物照片临时上传参数无效/);
});
