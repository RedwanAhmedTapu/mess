import type { Poisha } from "./money";

export type FundDirection = "in" | "out";

export interface FundEntry {
  direction: FundDirection;
  amountPoisha: Poisha;
}

/** Available Fund = Opening Balance + Total Income − Total Expenses (opening is an "in" entry). */
export function availableFund(entries: FundEntry[]): Poisha {
  return entries.reduce((s, e) => s + (e.direction === "in" ? e.amountPoisha : -e.amountPoisha), 0);
}

export function usageLevel(pct: number): "ok" | "warn70" | "warn85" | "warn95" {
  if (pct >= 95) return "warn95";
  if (pct >= 85) return "warn85";
  if (pct >= 70) return "warn70";
  return "ok";
}
