import { col } from "@/lib/mongodb";
import { getSettings } from "@/services/settings";
import { computeBalances } from "@/services/accounting";
import { fundSummary } from "@/services/fund";
import { mealPoolSummary } from "@/services/pool";
import { getStorageInfo } from "@/services/storage";
import { getManagerInfo } from "@/services/users";
import { myAssignments } from "@/services/bazar";
import { effectiveFlags, loadEntries, loadMonthContext, memberMonth, userJoinDate, currentMonth } from "@/services/mealCalc";
import { dayPoints, MEALS } from "@/lib/domain/points";
import { todayInTz } from "@/lib/domain/cutoff";
import { isStaff } from "@/lib/permissions";
import type { Actor } from "@/services/audit";
import type { AuditDoc, BazarListDoc, ExpenseDoc, MealEntryDoc, PaymentDoc, UserDoc } from "@/models/types";

function shift(date: string, days: number): string {
  const [y, m, d] = date.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

async function dayTotals(dates: string[], users: UserDoc[]) {
  const settings = await getSettings();
  const months = [...new Set(dates.map((d) => d.slice(0, 7)))];
  const ctxs = new Map(await Promise.all(months.map(async (m) => [m, await loadMonthContext(m, settings)] as const)));
  const entries = await (await col<MealEntryDoc>("meal_entries")).find({ date: { $gte: dates[0], $lte: dates[dates.length - 1] } }).toArray();
  const byKey = new Map(entries.map((e) => [`${e.memberUid}|${e.date}`, e]));
  return dates.map((date) => {
    const ctx = ctxs.get(date.slice(0, 7))!;
    const pts = ctx.pointsByDate.get(date)!;
    const t = { date, breakfast: 0, lunch: 0, dinner: 0, pointsH: 0 };
    for (const u of users) {
      if (u.status !== "active" || userJoinDate(u, settings.timezone) > date) continue;
      const f = effectiveFlags(byKey.get(`${u.uid}|${date}`), settings.defaultMeal);
      for (const m of MEALS) if (f[m]) t[m]++;
      t.pointsH += dayPoints(f, pts);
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
    const [balances, ents, payments, assignments, activity, pool] = await Promise.all([
      computeBalances([actor.uid]),
      loadEntries(month, [actor.uid]),
      (await col<PaymentDoc>("member_payments")).find({ memberUid: actor.uid }).sort({ paymentDate: -1, createdAt: -1 }).limit(5).toArray(),
      myAssignments(actor.uid),
      (await col<AuditDoc>("audit_logs")).find({ subjectUid: actor.uid, action: { $regex: "^meal\\." } }).sort({ createdAt: -1 }).limit(6).toArray(),
      mealPoolSummary(month),
    ]);
    const user = await (await col<UserDoc>("users")).findOne({ uid: actor.uid });
    const mm = memberMonth(ctx, ents.get(actor.uid), { from: user ? userJoinDate(user, tz) : undefined, upTo: today });
    const bal = balances[0];
    return {
      kind: "member" as const,
      month,
      ratePoisha: ctx.dateRates.get(today) ?? ctx.monthRate,
      pointsH: mm.pointsH,
      mealTotals: mm.mealTotals,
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
      pendingAssignments: (assignments as { status: string }[]).filter((a) => a.status === "pending"),
      recentActivity: activity,
    };
  }

  const users = await (await col<UserDoc>("users")).find({}).limit(500).toArray();
  const dates = Array.from({ length: 14 }, (_, i) => shift(today, i - 13));
  const [trend, balances, fund, pool, recentPayments, recentExpenses, todaysBazar, upcoming, activity, pendingAssign] = await Promise.all([
    dayTotals(dates, users),
    computeBalances(),
    fundSummary(month),
    mealPoolSummary(month),
    (await col<PaymentDoc>("member_payments")).find({}).sort({ createdAt: -1 }).limit(5).toArray(),
    (await col<ExpenseDoc>("expenses")).find({ voided: false }).sort({ createdAt: -1 }).limit(5).toArray(),
    (await col<BazarListDoc>("bazar_lists")).find({ shoppingDate: today, status: { $ne: "draft" } }).toArray(),
    (await col<BazarListDoc>("bazar_lists")).find({ shoppingDate: { $gt: today }, status: "published" }).sort({ shoppingDate: 1 }).limit(5).toArray(),
    (await col<AuditDoc>("audit_logs")).find({}).sort({ createdAt: -1 }).limit(8).toArray(),
    (await col("bazar_assignments")).countDocuments({ status: "pending" }),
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
    todayBazarPoisha: todaysBazar.reduce((s, l) => s + (l.totalPoisha ?? 0), 0),
    pendingAssignments: pendingAssign,
    mealTrend: trend,
    expenseSeries: fund.series,
    memberBalances: balances.map((b) => ({ name: b.name, balancePoisha: b.balancePoisha })),
    recentPayments: recentPayments.map((p) => ({ ...p, memberName: names.get(p.memberUid) })),
    recentExpenses,
    todaysBazar: todaysBazar.map((l) => ({ _id: l._id, status: l.status, items: l.items.length, totalPoisha: l.totalPoisha })),
    upcomingBazar: upcoming.map((l) => ({ _id: l._id, shoppingDate: l.shoppingDate, items: l.items.length, assignees: l.assigneeUids.map((u) => names.get(u) ?? "?") })),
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
