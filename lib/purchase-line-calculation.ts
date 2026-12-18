export type PurchaseAmountField = "quantity" | "unitPrice" | "lineTotal";
export type PurchaseAmounts = Record<PurchaseAmountField, number>;

/** The two most recently edited fields determine the third. Blank inputs remain NaN. */
export function calculatePurchaseAmounts(
  amounts: PurchaseAmounts,
  field: PurchaseAmountField,
  value: number,
  previousField: PurchaseAmountField = "quantity",
): PurchaseAmounts {
  const next = { ...amounts, [field]: value };
  const other = previousField === field
    ? (field === "quantity" ? "lineTotal" : "quantity")
    : previousField;
  const derived = (["quantity", "unitPrice", "lineTotal"] as const)
    .find((key) => key !== field && key !== other)!;
  if (!Number.isFinite(next[field]) || !Number.isFinite(next[other])) return { ...next, [derived]: NaN };
  if (derived === "lineTotal") next.lineTotal = Math.round(next.quantity * next.unitPrice * 100) / 100;
  if (derived === "unitPrice") next.unitPrice = next.quantity > 0 ? Number((next.lineTotal / next.quantity).toPrecision(15)) : NaN;
  if (derived === "quantity") next.quantity = next.unitPrice > 0 ? Number((next.lineTotal / next.unitPrice).toPrecision(15)) : NaN;
  return next;
}
