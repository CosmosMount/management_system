"use client";

import { useState } from "react";
import { calculatePurchaseAmounts, type PurchaseAmountField, type PurchaseAmounts } from "@/lib/purchase-line-calculation";

type AmountEdit = PurchaseAmounts & { last: PurchaseAmountField; other: PurchaseAmountField };

export function usePurchaseLineCalculation() {
  const [edits, setEdits] = useState<Record<string, AmountEdit>>({});
  function currentEdit(id: string, quantity: number, lineTotal: number) {
    const edit = edits[id];
    return edit && Object.is(edit.quantity, quantity) && Object.is(edit.lineTotal, lineTotal) ? edit : undefined;
  }
  function unitPrice(id: string, quantity: number, lineTotal: number) {
    return currentEdit(id, quantity, lineTotal)?.unitPrice ?? (quantity > 0 ? Number((lineTotal / quantity).toPrecision(15)) : NaN);
  }
  function change(id: string, quantity: number, lineTotal: number, field: PurchaseAmountField, value: number) {
    const edit = currentEdit(id, quantity, lineTotal);
    const other = edit?.last === field ? edit.other : edit?.last ?? (field === "quantity" ? "lineTotal" : "quantity");
    const next = calculatePurchaseAmounts({ quantity, lineTotal, unitPrice: unitPrice(id, quantity, lineTotal) }, field, value, other);
    setEdits((current) => ({ ...current, [id]: { ...next, last: field, other } }));
    return next;
  }
  return { unitPrice, change };
}
