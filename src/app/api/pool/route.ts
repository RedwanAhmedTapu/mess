import { route } from "@/lib/api";
import { zMonth } from "@/lib/validators";
import { currentMonth } from "@/services/mealCalc";
import { mealPoolSummary } from "@/services/pool";
import { getSettings } from "@/services/settings";

/** Derived Meal Pool summary — visible to all verified members (read-only). */
export const GET = route({}, async (ctx) => {
  const m = ctx.query.get("month");
  const month = m ? zMonth.parse(m) : currentMonth((await getSettings()).timezone);
  return { data: await mealPoolSummary(month) };
});
