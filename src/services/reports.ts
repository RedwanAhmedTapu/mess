import { col } from "@/lib/mongodb";
import { getMealSheet } from "@/services/meals";
import { computeBalances } from "@/services/accounting";
import { fundSummary } from "@/services/fund";
import { mealPoolSummary } from "@/services/pool";
import type { BazarEntryDoc, ExpenseDoc, MonthlyReportDoc, PaymentDoc, PurgedMonthDoc } from "@/models/types";

export async function monthlyReport(month: string) {
  const purged = await (await col<PurgedMonthDoc>("purged_months")).findOne({ month });
  if (purged) {
    const [balances, fund, pool, rep] = await Promise.all([
      computeBalances(),
      fundSummary(month),
      mealPoolSummary(month),
      (await col<MonthlyReportDoc>("monthly_reports")).findOne({ month }),
    ]);
    const bm = new Map(balances.map((b) => [b.uid, b]));
    const snapMembers = rep?.snapshot.members ?? purged.memberClosing.map((m) => ({ uid: m.uid, name: m.name, pointsH: 0, chargePoisha: 0 }));
    return {
      month,
      finalized: true,
      purged: true,
      purgedAt: purged.purgedAt,
      reason: purged.reason,
      ratePoisha: purged.totals.ratePoisha,
      totalPointsH: purged.totals.totalPointsH,
      totalChargePoisha: purged.totals.chargesPoisha,
      depositsPoisha: purged.totals.depositsPoisha,
      expensesByCategory: [] as { category: string; totalPoisha: number }[],
      expensesPoisha: purged.totals.fundOutPoisha,
      bazarApprovedPoisha: purged.totals.bazarApprovedPoisha,
      bazarApprovedLists: purged.counts.bazar_entries ?? purged.counts.bazar_lists ?? 0,
      pool: {
        carryOverPoisha: pool.carryOverPoisha,
        depositsPoisha: pool.depositsPoisha,
        bazarPoisha: pool.bazarPoisha,
        remainingPoisha: pool.remainingPoisha,
        suggestedRate: pool.suggestedRate,
      },
      fund,
      members: snapMembers.map((r) => ({
        uid: r.uid,
        name: r.name,
        pointsH: r.pointsH,
        chargePoisha: r.chargePoisha,
        balancePoisha: bm.get(r.uid)?.balancePoisha ?? 0,
        level: bm.get(r.uid)?.level ?? "ok",
      })),
    };
  }

  const range = { $gte: `${month}-01`, $lte: `${month}-31` };
  const [sheet, balances, fund, pool, deposits, expenses, bazar] = await Promise.all([
    getMealSheet(month),
    computeBalances(),
    fundSummary(month),
    mealPoolSummary(month),
    (await col<PaymentDoc>("member_payments")).aggregate<{ _id: null; sum: number }>([{ $match: { paymentDate: range, reversed: false } }, { $group: { _id: null, sum: { $sum: "$amountPoisha" } } }]).toArray(),
    (await col<ExpenseDoc>("expenses")).aggregate<{ _id: string; sum: number }>([{ $match: { date: range, voided: false } }, { $group: { _id: "$category", sum: { $sum: "$amountPoisha" } } }]).toArray(),
    (await col<BazarEntryDoc>("bazar_entries")).find({ date: range, status: "approved" }).toArray(),
  ]);
  const bm = new Map(balances.map((b) => [b.uid, b]));
  return {
    month,
    finalized: sheet.finalized,
    purged: false,
    ratePoisha: sheet.ratePoisha,
    totalPointsH: sheet.totalPointsH,
    totalChargePoisha: sheet.totalChargePoisha,
    depositsPoisha: deposits[0]?.sum ?? 0,
    expensesByCategory: expenses.map((e) => ({ category: e._id, totalPoisha: e.sum })),
    expensesPoisha: expenses.reduce((s, e) => s + e.sum, 0),
    bazarApprovedPoisha: bazar.reduce((s, l) => s + (l.totalPoisha ?? 0), 0),
    bazarApprovedLists: bazar.length,
    pool: {
      carryOverPoisha: pool.carryOverPoisha,
      depositsPoisha: pool.depositsPoisha,
      bazarPoisha: pool.bazarPoisha,
      remainingPoisha: pool.remainingPoisha,
      suggestedRate: pool.suggestedRate,
    },
    fund,
    members: sheet.rows.map((r) => ({ uid: r.uid, name: r.name, pointsH: r.totalPointsH, chargePoisha: r.chargePoisha, balancePoisha: bm.get(r.uid)?.balancePoisha ?? 0, level: bm.get(r.uid)?.level ?? "ok" })),
  };
}
