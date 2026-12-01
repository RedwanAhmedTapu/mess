import { route } from "@/lib/api";
import { getMonthlyStatement } from "@/services/statement";
import { buildStatementWorkbook, statementFileName } from "@/lib/excel";
import { audit } from "@/services/audit";
import { zMonth } from "@/lib/validators";

export const maxDuration = 30;

/** Staff-only Excel export of the Monthly Plus/Minus Statement. */
export const GET = route({ roles: ["root", "manager"], rate: { limit: 10, windowMs: 60_000 } }, async (ctx) => {
  const month = zMonth.parse(ctx.query.get("month"));
  const statement = await getMonthlyStatement(month);
  const buf = await buildStatementWorkbook({
    messName: statement.messName,
    month: statement.month,
    finalized: statement.finalized,
    rows: statement.rows.map((r) => ({
      name: r.name,
      openingBalancePoisha: r.openingBalancePoisha,
      depositsPoisha: r.plus.depositsPoisha,
      refundsPoisha: r.plus.refundsPoisha,
      bazarCreditPoisha: r.plus.bazarCreditPoisha,
      positiveAdjustmentsPoisha: r.plus.positiveAdjustmentsPoisha,
      mealChargePoisha: r.minus.mealChargePoisha,
      duesPoisha: r.minus.duesPoisha,
      negativeAdjustmentsPoisha: r.minus.negativeAdjustmentsPoisha + r.minus.bazarCreditReversalPoisha,
      monthNetPoisha: r.monthNetPoisha,
      closingBalancePoisha: r.closingBalancePoisha,
    })),
  });
  await audit(ctx.actor, { action: "report.statement_export", targetType: "statement", targetId: month });
  return new Response(new Uint8Array(buf), {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="${statementFileName(month)}"`,
      "Cache-Control": "no-store",
    },
  });
});
