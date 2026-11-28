import type { Poisha } from "./money";
import type { PointsH } from "./points";

export interface ChargeDay {
  pointsH: PointsH;
  /** Applicable rate for that day in poisha per 1 point; null when no rate is set. */
  ratePoisha: Poisha | null;
}

/**
 * Meal charge = Σ(day points × day rate). Points are hundredths, so we divide by 100 once at the end
 * and round half-up ONCE per member per month (never per day).
 */
export function calcMonthlyCharge(days: ChargeDay[]): Poisha {
  let acc = 0;
  for (const d of days) {
    if (d.ratePoisha == null) continue;
    acc += d.pointsH * d.ratePoisha;
  }
  return Math.floor((acc + 50) / 100);
}

export interface BalanceParts {
  deposits: Poisha;
  refunds: Poisha;
  dues: Poisha; // positive number = amount owed (reduces balance)
  adjustments: Poisha; // signed
  charges: Poisha;
}

/** Balance = Deposits − Charges − Dues + Refunds (+ signed adjustments). */
export function calcBalance(p: BalanceParts): Poisha {
  return p.deposits + p.refunds + p.adjustments - p.dues - p.charges;
}

export type BalanceLevel = "ok" | "low" | "negative";

export function balanceLevel(balance: Poisha, thresholdPoisha: Poisha): BalanceLevel {
  if (balance < 0) return "negative";
  if (balance < thresholdPoisha) return "low";
  return "ok";
}
