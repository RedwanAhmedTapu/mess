import { col } from "@/lib/mongodb";
import { getSettings } from "@/services/settings";
import { computeBalances } from "@/services/accounting";
import { fundSummary } from "@/services/fund";
import { mealPoolSummary } from "@/services/pool";
import { getStorageInfo } from "@/services/storage";
import { getManagerInfo } from "@/services/users";
import {
  currentMonth,
  loadMealCalcInputs,
  loadMonthContext,
  memberMonth,
  resolveMemberDay,
  userJoinDate,
} from "@/services/mealCalc";
import { MEALS } from "@/lib/domain/points";
import { todayInTz } from "@/lib/domain/cutoff";
import { isStaff } from "@/lib/permissions";
import type { Actor } from "@/services/audit";
import type { AuditDoc, BazarEntryDoc, ExpenseDoc, PaymentDoc, UserDoc } from "@/models/types";

function shift(date: string, days: number): string {
  const [y, m, d] = date.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

async function dayTotals(dates: string[], users: UserDoc[]) {
  const settings = await getSettings();
  const months = [...new Set(dates.map((d) => d.slice(0, 7)))];
  const ctxs = new Map(await Promise.all(months.map(async (m) => [m, await loadMonthContext(m, settings)] as const)));
  const uids = users.filter((u) => u.status === "active").map((u) => u.uid);
  const inputsByMonth = new Map(await Promise.all(months.map(async (m) => [m, await loadMealCalcInputs(m, uids)] as const)));

  return dates.map((date) => {
    const mKey = date.slice(0, 7);
    const ctx = ctxs.get(mKey)!;
    const inputs = inputsByMonth.get(mKey)!;
    const t = { date, breakfast: 0, lunch: 0, dinner: 0, guestMeals: 0, pointsH: 0 };
    for (const u of users) {
      if (u.status !== "active" || userJoinDate(u, settings.timezone) > date) continue;
      const row = resolveMemberDay(ctx, inputs, u.uid, date);
      for (const m of MEALS) {
        if (row.flags[m]) t[m]++;
        if (row.guestCounts[m] > 0) t.guestMeals += row.guestCounts[m];
      }
      t.pointsH += row.pointsH;
    }
    return t;
  });
}

export async function dashboardFor(actor: Actor) {
  const settings = await getSettings();
  const tz = settings.timezone;
  const today = todayInTz(tz);
  const month = currentMonth(tz);
  const ctx = await loadMonthContext(month, settings);

  if (!isStaff(actor.role)) {
    const [balances, inputs, payments, bazarEntries, activity, pool] = await Promise.all([
      computeBalances([actor.uid]),
      loadMealCalcInputs(month, [actor.uid]),
      (await col<PaymentDoc>("member_payments")).find({ memberUid: actor.uid }).sort({ paymentDate: -1, createdAt: -1 }).limit(5).toArray(),
      (await col<BazarEntryDoc>("bazar_entries")).find({ buyerUid: actor.uid }).sort({ date: -1, createdAt: -1 }).limit(5).toArray(),
      (await col<AuditDoc>("audit_logs")).find({ subjectUid: actor.uid, action: { $regex: "^(meal|guest)\\." } }).sort({ createdAt: -1 }).limit(6).toArray(),
      mealPoolSummary(month),
    ]);
    const user = await (await col<UserDoc>("users")).findOne({ uid: actor.uid });
    const mm = memberMonth(ctx, inputs, actor.uid, { from: user ? userJoinDate(user, tz) : undefined, upTo: today });
    const bal = balances[0];
    return {
      kind: "member" as const,
      month,
      ratePoisha: ctx.dateRates.get(today) ?? ctx.monthRate,
      pointsH: mm.pointsH,
      ownPointsH: mm.ownPointsH,
      guestPointsH: mm.guestPointsH,
      mealTotals: mm.mealTotals,
      guestTotals: mm.guestTotals,
      balance: bal ?? null,
      thresholdPoisha: settings.lowBalanceThresholdPoisha,
      pool: {
        month: pool.month,
        carryOverPoisha: pool.carryOverPoisha,
        depositsPoisha: pool.depositsPoisha,
        bazarPoisha: pool.bazarPoisha,
        remainingPoisha: pool.remainingPoisha,
        suggestedRate: pool.suggestedRate,
      },
      recentPayments: payments,
      myBazarEntries: bazarEntries.map((b) => ({
        _id: b._id,
        date: b.date,
        totalPoisha: b.totalPoisha,
        status: b.status,
        itemCount: b.items?.length ?? 0,
      })),
      recentActivity: activity,
    };
  }

  const users = await (await col<UserDoc>("users")).find({}).limit(500).toArray();
  const dates = Array.from({ length: 14 }, (_, i) => shift(today, i - 13));
  const [trend, balances, fund, pool, recentPayments, recentExpenses, todaysBazar, activity, pendingBazarApprovals] = await Promise.all([
    dayTotals(dates, users),
    computeBalances(),
    fundSummary(month),
    mealPoolSummary(month),
    (await col<PaymentDoc>("member_payments")).find({}).sort({ createdAt: -1 }).limit(5).toArray(),
    (await col<ExpenseDoc>("expenses")).find({ voided: false }).sort({ createdAt: -1 }).limit(5).toArray(),
    (await col<BazarEntryDoc>("bazar_entries")).find({ date: today, status: { $in: ["pending", "approved"] } }).sort({ createdAt: -1 }).toArray(),
    (await col<AuditDoc>("audit_logs")).find({}).sort({ createdAt: -1 }).limit(8).toArray(),
    (await col<BazarEntryDoc>("bazar_entries")).countDocuments({ status: "pending" }),
  ]);
  const todayT = trend[trend.length - 1];
  const names = new Map(users.map((u) => [u.uid, u.name]));
  const base = {
    kind: "staff" as const,
    role: actor.role,
    month,
    totalMembers: users.length,
    activeMembers: users.filter((u) => u.status === "active").length,
    today: todayT,
    ratePoisha: ctx.dateRates.get(today) ?? ctx.monthRate,
    totalDepositsPoisha: balances.reduce((s, b) => s + b.depositsPoisha, 0),
    totalChargesPoisha: balances.reduce((s, b) => s + b.chargesPoisha, 0),
    outstandingDuesPoisha: balances.filter((b) => b.balancePoisha < 0).reduce((s, b) => s - b.balancePoisha, 0),
    fundAvailablePoisha: fund.availablePoisha,
    pool: {
      month: pool.month,
      carryOverPoisha: pool.carryOverPoisha,
      depositsPoisha: pool.depositsPoisha,
      bazarPoisha: pool.bazarPoisha,
      remainingPoisha: pool.remainingPoisha,
      suggestedRate: pool.suggestedRate,
    },
    todayBazarPoisha: todaysBazar.filter((l) => l.status === "approved").reduce((s, l) => s + l.totalPoisha, 0),
    pendingBazarApprovals,
    mealTrend: trend,
    expenseSeries: fund.series,
    memberBalances: balances.map((b) => ({ name: b.name, balancePoisha: b.balancePoisha })),
    recentPayments: recentPayments.map((p) => ({ ...p, memberName: names.get(p.memberUid) })),
    recentExpenses,
    todaysBazar: todaysBazar.map((l) => ({
      _id: l._id,
      buyerName: names.get(l.buyerUid) ?? "Member",
      status: l.status,
      items: l.items?.length ?? 0,
      totalPoisha: l.totalPoisha,
    })),
    recentActivity: activity,
  };
  if (actor.role !== "root") return base;
  const [manager, storage, admin] = await Promise.all([
    getManagerInfo(),
    getStorageInfo(false).catch(() => null),
    (await col<AuditDoc>("audit_logs")).find({ action: { $regex: "^(manager|settings|month|member)\\." } }).sort({ createdAt: -1 }).limit(8).toArray(),
  ]);
  return { ...base, manager, storage, adminActions: admin };
}
