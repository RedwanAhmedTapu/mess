import { col } from "@/lib/mongodb";
import { getSettings } from "@/services/settings";
import { computeBalances } from "@/services/accounting";
import { currentMonth, loadMealCalcInputs, loadMonthContext, memberMonth, userJoinDate } from "@/services/mealCalc";
import { addMonths, todayInTz } from "@/lib/domain/cutoff";
import { lastDayOfMonth } from "@/lib/domain/purge";
import { buildMonthlyStatement, type MonthlyStatementBreakdown } from "@/lib/domain/statement";
import type { LedgerDoc, MonthlySummaryDoc, PurgedMonthDoc, UserDoc } from "@/models/types";

export interface MemberStatementRow extends MonthlyStatementBreakdown {
  uid: string;
  name: string;
  pointsH: number;
  guestPointsH: number;
  finalized: boolean;
  purged: boolean;
}

export interface MonthlyStatementResult {
  month: string;
  finalized: boolean;
  purged: boolean;
  messName: string;
  rows: MemberStatementRow[];
}

/**
 * Computes Plus/Minus Monthly Statement per member for `month` (YYYY-MM).
 * Uses:
 *   - openingBalancePoisha = computeBalances(uids, { upToMonth: prevMonth })
 *   - ledger entries dated in `month` grouped by bucket + bazar credit vs non-bazar adjustments
 *   - mealChargePoisha from monthly_meal_summaries (if finalized) or live memberMonth (if open)
 * Guarantee: closingBalancePoisha === computeBalances(uids, { upToMonth: month }).
 */
export async function getMonthlyStatement(month: string, onlyUid?: string): Promise<MonthlyStatementResult> {
  const settings = await getSettings();
  const tz = settings.timezone;
  const users = await (await col<UserDoc>("users"))
    .find(onlyUid ? { uid: onlyUid } : {})
    .sort({ name: 1 })
    .limit(500)
    .toArray();

  if (users.length === 0) {
    return { month, finalized: false, purged: false, messName: settings.messName, rows: [] };
  }

  const uids = users.map((u) => u.uid);
  const prevMonth = addMonths(month, -1);
  const start = `${month}-01`;
  const end = lastDayOfMonth(month);

  const [openingList, purgedDoc, ctx, monthLedger, summaries] = await Promise.all([
    computeBalances(uids, { upToMonth: prevMonth }),
    (await col<PurgedMonthDoc>("purged_months")).findOne({ month }),
    loadMonthContext(month, settings),
    (await col<LedgerDoc>("member_account_ledger"))
      .find({ memberUid: { $in: uids }, date: { $gte: start, $lte: end } })
      .toArray(),
    (await col<MonthlySummaryDoc>("monthly_meal_summaries")).find({ month, memberUid: { $in: uids } }).toArray(),
  ]);

  const openingMap = new Map(openingList.map((b) => [b.uid, b.balancePoisha]));
  const sumMap = new Map(summaries.map((s) => [s.memberUid, s]));

  // Ledger totals in `month` per member
  const ledgerByUid = new Map<
    string,
    { deposits: number; refunds: number; dues: number; bazarCredit: number; otherAdj: number }
  >();
  for (const row of monthLedger) {
    const cur = ledgerByUid.get(row.memberUid) ?? {
      deposits: 0,
      refunds: 0,
      dues: 0,
      bazarCredit: 0,
      otherAdj: 0,
    };
    if (row.bucket === "deposit") cur.deposits += row.effectPoisha;
    else if (row.bucket === "refund") cur.refunds += row.effectPoisha;
    else if (row.bucket === "due") cur.dues += -row.effectPoisha;
    else if (row.bucket === "adjustment") {
      if (row.idempotencyKey.startsWith("bazar:") || row.idempotencyKey.startsWith("bazar_void:")) {
        cur.bazarCredit += row.effectPoisha;
      } else {
        cur.otherAdj += row.effectPoisha;
      }
    }
    ledgerByUid.set(row.memberUid, cur);
  }

  const inputs = ctx.finalized || purgedDoc ? null : await loadMealCalcInputs(month, uids);
  const today = todayInTz(tz);
  const thisMonth = currentMonth(tz);

  const rows: MemberStatementRow[] = users.map((u) => {
    const l = ledgerByUid.get(u.uid) ?? {
      deposits: 0,
      refunds: 0,
      dues: 0,
      bazarCredit: 0,
      otherAdj: 0,
    };
    let mealChargePoisha = 0;
    let pointsH = 0;
    let guestPointsH = 0;

    if (purgedDoc) {
      const snap = sumMap.get(u.uid);
      pointsH = snap?.pointsH ?? 0;
      mealChargePoisha = snap?.chargePoisha ?? 0;
    } else if (ctx.finalized) {
      const snap = sumMap.get(u.uid);
      pointsH = snap?.pointsH ?? 0;
      mealChargePoisha = snap?.chargePoisha ?? 0;
    } else if (inputs && (ctx.monthRate != null || ctx.dateRates.size > 0) && month <= thisMonth) {
      const join = userJoinDate(u, tz);
      const mm = memberMonth(ctx, inputs, u.uid, { from: join, upTo: month === thisMonth ? today : undefined });
      pointsH = mm.pointsH;
      guestPointsH = mm.guestPointsH;
      mealChargePoisha = mm.chargePoisha;
    }

    const breakdown = buildMonthlyStatement({
      openingBalancePoisha: openingMap.get(u.uid) ?? 0,
      depositsPoisha: l.deposits,
      refundsPoisha: l.refunds,
      bazarCreditPoisha: l.bazarCredit,
      otherAdjustmentsNetPoisha: l.otherAdj,
      duesPoisha: l.dues,
      mealChargePoisha,
    });

    return {
      uid: u.uid,
      name: u.name,
      pointsH,
      guestPointsH,
      finalized: ctx.finalized || !!purgedDoc,
      purged: !!purgedDoc,
      ...breakdown,
    };
  });

  return {
    month,
    finalized: ctx.finalized || !!purgedDoc,
    purged: !!purgedDoc,
    messName: settings.messName,
    rows,
  };
}
