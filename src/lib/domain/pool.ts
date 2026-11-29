import type { Poisha } from "./money";
import type { PointsH } from "./points";

export interface PoolMonthPoint {
  month: string;
  depositsPoisha: Poisha;
  bazarPoisha: Poisha;
  remainingPoisha: Poisha;
}

/** Carry-over into month M = all non-reversed deposits before M minus all approved bazar before M. */
export function poolCarryOver(depositsBeforePoisha: Poisha, bazarBeforePoisha: Poisha): Poisha {
  return depositsBeforePoisha - bazarBeforePoisha;
}

/** Remaining pool at the end of month M = carryOver + depositsThisMonth − approvedBazarThisMonth. */
export function poolRemaining(carryOverPoisha: Poisha, depositsPoisha: Poisha, bazarPoisha: Poisha): Poisha {
  return carryOverPoisha + depositsPoisha - bazarPoisha;
}

/**
 * Suggested final meal rate (poisha per 1.00 point) = round-half-up(bazarPoisha * 100 / totalPointsH).
 * Returns null when totalPointsH <= 0. Uses pure integer arithmetic (no floats).
 */
export function calcSuggestedRate(bazarPoisha: Poisha, totalPointsH: PointsH): Poisha | null {
  if (totalPointsH <= 0) return null;
  if (bazarPoisha <= 0) return 0;
  const numerator = bazarPoisha * 100;
  const quotient = Math.floor(numerator / totalPointsH);
  const remainder = numerator % totalPointsH;
  return remainder * 2 >= totalPointsH ? quotient + 1 : quotient;
}

/** Returns the `count` YYYY-MM strings ending at `month` in chronological order. */
export function lastNMonths(month: string, count = 12): string[] {
  const [y, m] = month.split("-").map(Number);
  const out: string[] = [];
  for (let i = count - 1; i >= 0; i--) {
    const dt = new Date(Date.UTC(y, m - 1 - i, 1));
    out.push(`${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, "0")}`);
  }
  return out;
}

/** Builds cumulative 12-month pool series from a starting balance before `months[0]` and per-month totals. */
export function buildPoolSeries(
  months: string[],
  initialCarryOverPoisha: Poisha,
  depositsByMonth: ReadonlyMap<string, Poisha>,
  bazarByMonth: ReadonlyMap<string, Poisha>,
): PoolMonthPoint[] {
  let running = initialCarryOverPoisha;
  return months.map((m) => {
    const depositsPoisha = depositsByMonth.get(m) ?? 0;
    const bazarPoisha = bazarByMonth.get(m) ?? 0;
    running = poolRemaining(running, depositsPoisha, bazarPoisha);
    return { month: m, depositsPoisha, bazarPoisha, remainingPoisha: running };
  });
}

/** Pure record filter helpers (used by tests and migration checks). */
export function isLegacyBazarFundTx(tx: { type?: string; sourceType?: string; legacy?: boolean }): boolean {
  return tx.type === "bazar" || tx.sourceType === "bazar" || tx.legacy === true;
}

export function isActivePoolDeposit(p: { reversed?: boolean }): boolean {
  return !p.reversed;
}

export function isApprovedPoolBazar(b: { status?: string }): boolean {
  return b.status === "approved";
}
