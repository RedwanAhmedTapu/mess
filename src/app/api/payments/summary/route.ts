import { route } from "@/lib/api";
import { monthlyDepositMatrix } from "@/services/payments";
import { currentMonth } from "@/services/mealCalc";
import { getSettings } from "@/services/settings";
import { zMonth } from "@/lib/validators";

/** Staff-only 12-month deposits matrix (one $group aggregation across member_payments). */
export const GET = route({ roles: ["root", "manager"] }, async (ctx) => {
  const m = ctx.query.get("month");
  const month = m ? zMonth.parse(m) : currentMonth((await getSettings()).timezone);
  const data = await monthlyDepositMatrix(month, 12);
  return { data };
});
