import assert from "node:assert/strict";
import test from "node:test";
import { calculatePurchaseAmounts } from "../lib/purchase-line-calculation";

test("数量、单价和总价任意两项计算第三项", () => {
  const amounts = { quantity: 3, unitPrice: 0, lineTotal: 0 };
  assert.equal(calculatePurchaseAmounts(amounts, "unitPrice", 12.34, "quantity").lineTotal, 37.02);
  assert.equal(calculatePurchaseAmounts(amounts, "lineTotal", 37.02, "quantity").unitPrice, 12.34);
  assert.equal(calculatePurchaseAmounts({ ...amounts, unitPrice: 12.5 }, "lineTotal", 50, "unitPrice").quantity, 4);
});

test("空值、零单价和非整数数量不被静默改写为有效数量", () => {
  const amounts = { quantity: NaN, unitPrice: 0, lineTotal: 10 };
  assert.ok(Number.isNaN(calculatePurchaseAmounts(amounts, "lineTotal", 20, "unitPrice").quantity));
  assert.ok(Number.isNaN(calculatePurchaseAmounts(amounts, "quantity", NaN, "lineTotal").quantity));
  assert.equal(calculatePurchaseAmounts({ ...amounts, unitPrice: 4 }, "lineTotal", 10, "unitPrice").quantity, 2.5);
  assert.ok(Math.abs(calculatePurchaseAmounts({ quantity: 3, unitPrice: 0, lineTotal: 1 }, "lineTotal", 1, "quantity").unitPrice - 1 / 3) < 1e-14);
});
