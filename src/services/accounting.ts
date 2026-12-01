import { col } from "@/lib/mongodb";
import { getSettings } from "@/services/settings";
import { loadMealCalcInputs, loadMonthContext, memberMonth, userJoinDate, currentMonth } from "@/services/mealCalc";
import { calcBalance, balanceLevel, type BalanceLevel } from "@/lib/domain/charge";
import { notify, flushEmails } from "@/services/notifications";
import { todayInTz } from "@/lib/domain/cutoff";
import { lastDayOfMonth } from "@/lib/domain/purge";
import { formatBdt } from "@/lib/domain/money";
import type { LedgerDoc, MonthlySummaryDoc, PurgedMonthDoc, UserDoc } from "@/models/types";

export interface MemberBalance {
  uid: string;
  name: string;
  depositsPoisha: number;
  refundsPoisha: number;
  duesPoisha: number;
  adjustmentsPoisha: number;
  chargesPoisha: number;
  balancePoisha: number;
  level: BalanceLevel;
}

const MAX_MONTHS = 24;

function monthsBetween(from: string, to: string): string[] {
  const out: string[] = [];
  let [y, m] = from.split("-").map(Number);
  const [ty, tm] = to.split("-").map(Number);
  while (y < ty || (y === ty && m <= tm)) {
    out.push(`${y}-${String(m).padStart(2, "0")}`);
    m++;
    if (m > 12) {
      m = 1;
      y++;
    }
  }
  return out.slice(-MAX_MONTHS);
}

/**
 * Balance = deposits + refunds + adjustments − dues − meal charges.
 * Meal charges: finalized months come from frozen summaries; open months are a live estimate
 * (days up to today for the current month, whole month for past unfinalized months).
 */
export async function computeBalances(uids?: string[], opts: { upToMonth?: string } = {}): Promise<MemberBalance[]> {
  const settings = await getSettings();
  const tz = settings.timezone;
  const users = await (await col<UserDoc>("users")).find(uids ? { uid: { $in: uids } } : {}).limit(500).toArray();
  if (users.length === 0) return [];
  const ids = users.map((u) => u.uid);

  const ledgerMatch: Record<string, unknown> = { memberUid: { $in: ids } };
  if (opts.upToMonth) {
    ledgerMatch.date = { $lte: lastDayOfMonth(opts.upToMonth) };
  }

  const [ledger, summaries, purgedDocs] = await Promise.all([
    (await col<LedgerDoc>("member_account_ledger"))
      .aggregate<{ _id: { uid: string; bucket: string }; sum: number }>([
        { $match: ledgerMatch },
        { $group: { _id: { uid: "$memberUid", bucket: "$bucket" }, sum: { $sum: "$effectPoisha" } } },
      ])
      .toArray(),
    (await col<MonthlySummaryDoc>("monthly_meal_summaries")).find({ memberUid: { $in: ids } }).toArray(),
    (await col<PurgedMonthDoc>("purged_months")).find({}, { projection: { month: 1 } }).toArray(),
  ]);
  const purgedSet = new Set(purgedDocs.map((p) => p.month));
  const parts = new Map<string, Record<string, number>>();
  for (const r of ledger) {
    const p = parts.get(r._id.uid) ?? {};
    p[r._id.bucket] = (p[r._id.bucket] ?? 0) + r.sum;
    parts.set(r._id.uid, p);
  }
  const finalizedCharge = new Map<string, Map<string, number>>();
  for (const s of summaries) {
    const m = finalizedCharge.get(s.memberUid) ?? new Map();
    m.set(s.month, s.chargePoisha);
    finalizedCharge.set(s.memberUid, m);
  }

  const today = todayInTz(tz);
  const thisMonth = currentMonth(tz);
  const endMonth = opts.upToMonth ?? thisMonth;
  const earliest = users.map((u) => userJoinDate(u, tz).slice(0, 7)).sort()[0];
  const charges = new Map<string, number>(ids.map((id) => [id, 0]));

  for (const month of monthsBetween(earliest, endMonth)) {
    if (purgedSet.has(month)) continue;
    const ctx = await loadMonthContext(month, settings);
    if (ctx.finalized) {
      for (const u of users) charges.set(u.uid, charges.get(u.uid)! + (finalizedCharge.get(u.uid)?.get(month) ?? 0));
      continue;
    }
    if (ctx.monthRate == null && ctx.dateRates.size === 0) continue;
    const inputs = await loadMealCalcInputs(month, ids);
    for (const u of users) {
      const join = userJoinDate(u, tz);
      const mm = memberMonth(ctx, inputs, u.uid, { from: join, upTo: month === thisMonth ? today : undefined });
      charges.set(u.uid, charges.get(u.uid)! + mm.chargePoisha);
    }
  }

  return users.map((u) => {
    const p = parts.get(u.uid) ?? {};
    const dues = -(p.due ?? 0);
    const balance = calcBalance({
      deposits: p.deposit ?? 0,
      refunds: p.refund ?? 0,
      adjustments: p.adjustment ?? 0,
      dues,
      charges: charges.get(u.uid) ?? 0,
    });
    return {
      uid: u.uid,
      name: u.name,
      depositsPoisha: p.deposit ?? 0,
      refundsPoisha: p.refund ?? 0,
      duesPoisha: dues,
      adjustmentsPoisha: p.adjustment ?? 0,
      chargesPoisha: charges.get(u.uid) ?? 0,
      balancePoisha: balance,
      level: balanceLevel(balance, settings.lowBalanceThresholdPoisha),
    };
  });
}

/**
 * Event-driven, idempotent low/negative balance alerts. Called after financial changes
 * (payments, reversals, rate changes, finalization) — never on dashboard reads.
 * Dedupe key = level + member + month, so at most one alert per level per month.
 */
export async function evaluateLowBalances(uids?: string[]): Promise<number> {
  const settings = await getSettings();
  if (!settings.notifications.lowBalance) return 0;
  const month = currentMonth(settings.timezone);
  const balances = await computeBalances(uids);
  let created = 0;
  for (const b of balances) {
    if (b.level === "ok") continue;
    const negative = b.level === "negative";
    const ok = await notify({
      userUid: b.uid,
      type: negative ? "negative_balance" : "low_balance",
      title: negative ? "Your balance is negative" : "Your balance is low",
      body: `Your current balance is ${formatBdt(b.balancePoisha)} (alert threshold ${formatBdt(settings.lowBalanceThresholdPoisha)}). Please deposit to the Manager.`,
      link: "/payments",
      dedupeKey: `${b.level}:${b.uid}:${month}`,
    });
    if (ok) created++;
  }
  if (created > 0) await flushEmails();
  return created;
}
