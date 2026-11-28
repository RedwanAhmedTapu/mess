import type { Poisha } from "./money";

/** Quantities are stored as integer milli-units (1.5 kg -> 1500) to avoid float drift. */
export type QtyMilli = number;

const QTY_RE = /^\d{1,6}(\.\d{1,3})?$/;

export function parseQty(input: string): QtyMilli | null {
  const s = input.trim();
  if (!QTY_RE.test(s)) return null;
  const [w, f = ""] = s.split(".");
  return Number(w) * 1000 + Number(f.padEnd(3, "0"));
}

export function formatQty(q: QtyMilli): string {
  const v = q / 1000;
  return Number.isInteger(v) ? String(v) : v.toFixed(3).replace(/0+$/, "");
}

/** Item total = quantity × unit price, rounded half-up once. unitPrice is poisha per 1 unit. */
export function itemTotal(qtyMilli: QtyMilli, unitPricePoisha: Poisha): Poisha {
  return Math.floor((qtyMilli * unitPricePoisha + 500) / 1000);
}

export type PurchaseStatus = "completed" | "partial" | "not_purchased" | "extra";

export function purchaseStatus(required: QtyMilli, purchased: QtyMilli, unavailable = false): PurchaseStatus {
  if (unavailable || purchased <= 0) return "not_purchased";
  if (purchased === required) return "completed";
  return purchased < required ? "partial" : "extra";
}

/** Positive = bought more than needed, negative = short. */
export function qtyDifference(required: QtyMilli, purchased: QtyMilli): QtyMilli {
  return purchased - required;
}

export function totalBazarCost(totals: Poisha[]): Poisha {
  return totals.reduce((a, b) => a + b, 0);
}
