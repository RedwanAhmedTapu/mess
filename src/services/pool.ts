import { col } from "@/lib/mongodb";
import { getMealSheet } from "@/services/meals";
import { buildPoolSeries, calcSuggestedRate, lastNMonths, poolCarryOver, poolRemaining, type PoolMonthPoint } from "@/lib/domain/pool";
import type { BazarListDoc, FundTxDoc, PaymentDoc, PurgedMonthDoc, UserDoc } from "@/models/types";

export interface PoolDepositRow {
  _id: string;
  paymentDate: string;
  memberUid: string;
  memberName: string;
  amountPoisha: number;
  method: PaymentDoc["method"];
  reference?: string;
}

export interface PoolBazarRow {
  _id: string;
  shoppingDate: string;
  totalPoisha: number;
  itemCount: number;
  assigneeNames: string[];
}

export interface LegacyPoolBazarRow {
  _id: string;
  date: string;
  amountPoisha: number;
  description: string;
}

export interface MealPoolSummary {
  month: string;
  purged: boolean;
  purgedAt?: Date;
  carryOverPoisha: number;
  depositsPoisha: number;
  bazarPoisha: number;
  remainingPoisha: number;
  totalPointsH: number;
  suggestedRate: number | null;
  series: PoolMonthPoint[];
  deposits: PoolDepositRow[];
  approvedBazars: PoolBazarRow[];
  legacyBazarHistory: LegacyPoolBazarRow[];
}

/**
 * Derived Meal Pool summary for `month` (YYYY-MM).
 * IN: non-reversed member_payments. OUT: approved bazar_lists totals.
 * Uses the latest purged month's closing poolRemainingPoisha as the carry-over base so purged months
 * are never recomputed from deleted rows.
 */
export async function mealPoolSummary(month: string): Promise<MealPoolSummary> {
  const seriesMonths = lastNMonths(month, 12);
  const seriesStart = `${seriesMonths[0]}-01`;
  const monthStart = `${month}-01`;
  const monthEnd = `${month}-31`;

  const [paymentsCol, bazarCol, usersCol, fundCol, purgedCol] = await Promise.all([
    col<PaymentDoc>("member_payments"),
    col<BazarListDoc>("bazar_lists"),
    col<UserDoc>("users"),
    col<FundTxDoc>("fund_transactions"),
    col<PurgedMonthDoc>("purged_months"),
  ]);

  const purgedDocs = await purgedCol.find({ month: { $lte: month } }).sort({ month: -1 }).toArray();
  const purgedMap = new Map(purgedDocs.map((p) => [p.month, p]));
  const currentPurged = purgedMap.get(month);

  // Latest purged month strictly before seriesStart anchors initialCarryOver;
  // any purged month inside seriesMonths supplies its own closing snapshot directly.
  const anchorBeforeSeries = purgedDocs.find((p) => p.month < seriesMonths[0]);
  const unpurgedCutoffDate = anchorBeforeSeries ? `${anchorBeforeSeries.month}-31` : "";
  const latestPurgedAny = purgedDocs[0];

  const [beforeDepAgg, beforeBazAgg, seriesDepAgg, seriesBazAgg, monthDeposits, monthBazars, users, sheet, legacyRows] = await Promise.all([
    paymentsCol
      .aggregate<{ _id: null; sum: number }>([
        {
          $match: {
            reversed: false,
            paymentDate: anchorBeforeSeries ? { $gt: unpurgedCutoffDate, $lt: seriesStart } : { $lt: seriesStart },
          },
        },
        { $group: { _id: null, sum: { $sum: "$amountPoisha" } } },
      ])
      .toArray(),
    bazarCol
      .aggregate<{ _id: null; sum: number }>([
        {
          $match: {
            status: "approved",
            shoppingDate: anchorBeforeSeries ? { $gt: unpurgedCutoffDate, $lt: seriesStart } : { $lt: seriesStart },
          },
        },
        { $group: { _id: null, sum: { $sum: { $ifNull: ["$totalPoisha", 0] } } } },
      ])
      .toArray(),
    paymentsCol
      .aggregate<{ _id: string; sum: number }>([
        {
          $match: {
            reversed: false,
            paymentDate: { $gte: seriesStart, $lte: monthEnd },
          },
        },
        { $group: { _id: { $substrBytes: ["$paymentDate", 0, 7] }, sum: { $sum: "$amountPoisha" } } },
      ])
      .toArray(),
    bazarCol
      .aggregate<{ _id: string; sum: number }>([
        {
          $match: {
            status: "approved",
            shoppingDate: { $gte: seriesStart, $lte: monthEnd },
          },
        },
        { $group: { _id: { $substrBytes: ["$shoppingDate", 0, 7] }, sum: { $sum: { $ifNull: ["$totalPoisha", 0] } } } },
      ])
      .toArray(),
    currentPurged
      ? Promise.resolve([])
      : paymentsCol
          .find({ reversed: false, paymentDate: { $gte: monthStart, $lte: monthEnd } })
          .sort({ paymentDate: -1, createdAt: -1 })
          .limit(500)
          .toArray(),
    currentPurged
      ? Promise.resolve([])
      : bazarCol
          .find({ status: "approved", shoppingDate: { $gte: monthStart, $lte: monthEnd } })
          .sort({ shoppingDate: -1, approvedAt: -1 })
          .limit(500)
          .toArray(),
    currentPurged ? Promise.resolve([]) : usersCol.find({}, { projection: { uid: 1, name: 1 } }).limit(500).toArray(),
    getMealSheet(month),
    currentPurged
      ? Promise.resolve([])
      : fundCol
          .find({
            $or: [{ type: "bazar" }, { sourceType: "bazar" }],
            date: { $gte: monthStart, $lte: monthEnd },
          })
          .sort({ date: -1, createdAt: -1 })
          .limit(200)
          .toArray(),
  ]);

  const initialCarryOver =
    (anchorBeforeSeries ? anchorBeforeSeries.poolRemainingPoisha : 0) +
    poolCarryOver(beforeDepAgg[0]?.sum ?? 0, beforeBazAgg[0]?.sum ?? 0);

  const depMap = new Map(seriesDepAgg.map((r) => [r._id, r.sum]));
  const bazMap = new Map(seriesBazAgg.map((r) => [r._id, r.sum]));

  // Build cumulative series, resetting running anchor cleanly whenever a purged month appears in the window
  const rawSeries = buildPoolSeries(seriesMonths, initialCarryOver, depMap, bazMap);
  const series: PoolMonthPoint[] = [];
  let running = initialCarryOver;
  for (let i = 0; i < seriesMonths.length; i++) {
    const m = seriesMonths[i];
    const p = purgedMap.get(m);
    if (p) {
      running = p.poolRemainingPoisha;
      series.push({
        month: m,
        depositsPoisha: p.totals.depositsPoisha,
        bazarPoisha: p.totals.bazarApprovedPoisha,
        remainingPoisha: p.poolRemainingPoisha,
      });
    } else if (latestPurgedAny && m < latestPurgedAny.month) {
      // Unpurged month older than the latest purged month (out-of-order purge): keep raw series estimate for chart
      series.push(rawSeries[i]);
      running = rawSeries[i].remainingPoisha;
    } else {
      const dep = depMap.get(m) ?? 0;
      const baz = bazMap.get(m) ?? 0;
      running = poolRemaining(running, dep, baz);
      series.push({ month: m, depositsPoisha: dep, bazarPoisha: baz, remainingPoisha: running });
    }
  }

  if (currentPurged) {
    const depositsPoisha = currentPurged.totals.depositsPoisha;
    const bazarPoisha = currentPurged.totals.bazarApprovedPoisha;
    const remainingPoisha = currentPurged.poolRemainingPoisha;
    const carryOverPoisha = remainingPoisha - depositsPoisha + bazarPoisha;
    return {
      month,
      purged: true,
      purgedAt: currentPurged.purgedAt,
      carryOverPoisha,
      depositsPoisha,
      bazarPoisha,
      remainingPoisha,
      totalPointsH: currentPurged.totals.totalPointsH,
      suggestedRate: calcSuggestedRate(bazarPoisha, currentPurged.totals.totalPointsH),
      series,
      deposits: [],
      approvedBazars: [],
      legacyBazarHistory: [],
    };
  }

  const prevPoint = series.length >= 2 ? series[series.length - 2] : undefined;
  const carryOverPoisha = prevPoint ? prevPoint.remainingPoisha : initialCarryOver;
  const depositsPoisha = depMap.get(month) ?? 0;
  const bazarPoisha = bazMap.get(month) ?? 0;
  const remainingPoisha = poolRemaining(carryOverPoisha, depositsPoisha, bazarPoisha);
  const suggestedRate = calcSuggestedRate(bazarPoisha, sheet.totalPointsH);

  const names = new Map(users.map((u) => [u.uid, u.name]));
  return {
    month,
    purged: false,
    carryOverPoisha,
    depositsPoisha,
    bazarPoisha,
    remainingPoisha,
    totalPointsH: sheet.totalPointsH,
    suggestedRate,
    series,
    deposits: monthDeposits.map((p) => ({
      _id: String(p._id),
      paymentDate: p.paymentDate,
      memberUid: p.memberUid,
      memberName: names.get(p.memberUid) ?? "Unknown",
      amountPoisha: p.amountPoisha,
      method: p.method,
      reference: p.reference,
    })),
    approvedBazars: monthBazars.map((b) => ({
      _id: String(b._id),
      shoppingDate: b.shoppingDate,
      totalPoisha: b.totalPoisha ?? 0,
      itemCount: b.items.length,
      assigneeNames: b.assigneeUids.map((u) => names.get(u) ?? "Unknown"),
    })),
    legacyBazarHistory: legacyRows.map((r) => ({
      _id: String(r._id),
      date: r.date,
      amountPoisha: r.amountPoisha,
      description: r.description,
    })),
  };
}
