import { ApiError, route } from "@/lib/api";
import { isStaff } from "@/lib/permissions";
import { getMonthlyStatement } from "@/services/statement";
import { currentMonth } from "@/services/mealCalc";
import { getSettings } from "@/services/settings";
import { zMonth } from "@/lib/validators";

/**
 * GET /api/statements?month=YYYY-MM[&memberUid=]
 * Members can ONLY read their own statement; staff can read any single member or all members.
 */
export const GET = route({}, async (ctx) => {
  const m = ctx.query.get("month");
  const month = m ? zMonth.parse(m) : currentMonth((await getSettings()).timezone);
  const requested = ctx.query.get("memberUid") ?? undefined;
  const staff = isStaff(ctx.user.role);

  if (!staff) {
    if (requested && requested !== ctx.user.uid) {
      throw new ApiError(403, "FORBIDDEN", "You can only view your own monthly statement");
    }
    return { data: await getMonthlyStatement(month, ctx.user.uid) };
  }

  return { data: await getMonthlyStatement(month, requested) };
});
