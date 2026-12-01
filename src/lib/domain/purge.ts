import { fromZonedTime } from "date-fns-tz";
import { daysOfMonth } from "./cutoff";
import type { Poisha } from "./money";

export const MIN_KEEP_MONTHS = 2;
export const BACKUP_TOKEN_TTL_MS = 30 * 60 * 1000;

export const PURGE_COLLECTIONS = [
  "meal_entries",
  "daily_meal_settings",
  "monthly_meal_settings",
  "member_daily_points",
  "guest_meals",
  "guest_requests",
  "meal_rate_history",
  "meal_requests",
  "monthly_meal_summaries",
  "member_payments",
  "member_account_ledger",
  "expenses",
  "fund_transactions",
  "bazar_entries",
  "bazar_purchase_entries",
  "bazar_assignments",
  "bazar_lists",
  "notifications",
] as const;

export type PurgeCollectionName = (typeof PURGE_COLLECTIONS)[number] | "audit_logs";

const AVG_DOC_BYTES: Record<string, number> = {
  meal_entries: 220,
  daily_meal_settings: 180,
  monthly_meal_settings: 180,
  member_daily_points: 180,
  guest_meals: 180,
  guest_requests: 300,
  meal_rate_history: 240,
  meal_requests: 320,
  monthly_meal_summaries: 220,
  member_payments: 320,
  member_account_ledger: 280,
  expenses: 360,
  fund_transactions: 340,
  bazar_entries: 420,
  bazar_purchase_entries: 380,
  bazar_assignments: 240,
  bazar_lists: 480,
  notifications: 620,
  audit_logs: 560,
};

export function monthDiff(fromMonth: string, toMonth: string): number {
  const [fy, fm] = fromMonth.split("-").map(Number);
  const [ty, tm] = toMonth.split("-").map(Number);
  return (ty - fy) * 12 + (tm - fm);
}

/** Only months strictly older than the previous month (diff >= MIN_KEEP_MONTHS) may be purged. */
export function isMonthEligibleForAge(month: string, currentMonth: string): boolean {
  return monthDiff(month, currentMonth) >= MIN_KEEP_MONTHS;
}

export interface EligibilityInput {
  month: string;
  currentMonth: string;
  finalized: boolean;
  alreadyPurged: boolean;
  purgeIncomplete?: boolean;
  purging?: boolean;
  pendingBazarCount: number;
  pendingMealRequestCount: number;
}

export interface EligibilityResult {
  eligible: boolean;
  reason?: string;
}

export function checkMonthEligibility(input: EligibilityInput): EligibilityResult {
  if (input.alreadyPurged && !input.purgeIncomplete) {
    return { eligible: false, reason: "Already purged" };
  }
  if (input.purging) {
    return { eligible: false, reason: "Purge currently in progress" };
  }
  if (!isMonthEligibleForAge(input.month, input.currentMonth)) {
    return { eligible: false, reason: "Too recent (current and previous month are always kept)" };
  }
  if (!input.finalized) {
    return { eligible: false, reason: "Month is not finalized" };
  }
  if (input.pendingBazarCount > 0) {
    return { eligible: false, reason: "Has unapproved bazar lists (draft/published/submitted)" };
  }
  if (input.pendingMealRequestCount > 0) {
    return { eligible: false, reason: "Has pending meal exception requests" };
  }
  return { eligible: true };
}

export function normalizeMonths(months: string[]): string[] {
  return [...new Set(months)].sort();
}

export function expectedConfirmText(months: string[]): string {
  return `DELETE ${normalizeMonths(months).join(", ")}`;
}

export interface BackupTokenRecord {
  months: string[];
  uid: string;
  expiresAt: Date;
  ready?: boolean;
  usedAt?: Date;
}

export function isBackupTokenValid(
  record: BackupTokenRecord | null | undefined,
  months: string[],
  uid: string,
  now: Date = new Date(),
): boolean {
  if (!record) return false;
  if (record.ready === false) return false;
  if (record.usedAt) return false;
  if (record.uid !== uid) return false;
  if (record.expiresAt.getTime() <= now.getTime()) return false;
  const a = normalizeMonths(record.months);
  const b = normalizeMonths(months);
  return a.length === b.length && a.every((v, i) => v === b[i]);
}

export interface MemberMonthNetParts {
  depositsPoisha: Poisha;
  refundsPoisha: Poisha;
  adjustmentsPoisha: Poisha;
  duesPoisha: Poisha;
  chargesPoisha: Poisha;
}

/** Single net ledger effect representing an entire finalized month for one member. */
export function foldMemberNetBalance(parts: MemberMonthNetParts): Poisha {
  return parts.depositsPoisha + parts.refundsPoisha + parts.adjustmentsPoisha - parts.duesPoisha - parts.chargesPoisha;
}

export function lastDayOfMonth(month: string): string {
  const days = daysOfMonth(month);
  return days[days.length - 1];
}

export function monthDateRange(month: string): { start: string; end: string } {
  return { start: `${month}-01`, end: lastDayOfMonth(month) };
}

export function monthUtcBounds(month: string, tz = "Asia/Dhaka"): { start: Date; end: Date } {
  const { start, end } = monthDateRange(month);
  return {
    start: fromZonedTime(`${start}T00:00:00.000`, tz),
    end: fromZonedTime(`${end}T23:59:59.999`, tz),
  };
}

export function estimateBytesForCounts(counts: Record<string, number>): number {
  let total = 0;
  for (const [k, n] of Object.entries(counts)) {
    total += n * (AVG_DOC_BYTES[k] ?? 280);
  }
  return total;
}

export interface BalanceSnapshot {
  balances: Record<string, Poisha>;
  poolRemainingPoisha: Poisha;
  fundAvailablePoisha: Poisha;
}

export interface BalanceVerification {
  verified: boolean;
  balancesMatch: boolean;
  poolMatch: boolean;
  fundMatch: boolean;
  mismatchedUids: string[];
}

export function verifyBalanceSnapshot(before: BalanceSnapshot, after: BalanceSnapshot): BalanceVerification {
  const allUids = [...new Set([...Object.keys(before.balances), ...Object.keys(after.balances)])];
  const mismatchedUids = allUids.filter((u) => (before.balances[u] ?? 0) !== (after.balances[u] ?? 0));
  const balancesMatch = mismatchedUids.length === 0;
  const poolMatch = before.poolRemainingPoisha === after.poolRemainingPoisha;
  const fundMatch = before.fundAvailablePoisha === after.fundAvailablePoisha;
  return {
    verified: balancesMatch && poolMatch && fundMatch,
    balancesMatch,
    poolMatch,
    fundMatch,
    mismatchedUids,
  };
}
