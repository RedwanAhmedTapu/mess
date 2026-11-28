import { ApiError, route } from "@/lib/api";
import { isStaff } from "@/lib/permissions";
import { getMemberDays } from "@/services/meals";
import { zMonth } from "@/lib/validators";
import { currentMonth } from "@/services/mealCalc";
import { getSettings } from "@/services/settings";

/** GET /api/meals?month=YYYY-MM[&memberUid=]  — members only ever see their own data. */
export const GET = route({}, async (ctx) => {
  const settings = await getSettings();
  const month = zMonth.parse(ctx.query.get("month") ?? currentMonth(settings.timezone));
  const requested = ctx.query.get("memberUid") ?? ctx.user.uid;
  if (requested !== ctx.user.uid && !isStaff(ctx.user.role)) throw new ApiError(403, "FORBIDDEN", "You can only view your own meals");
  return { data: await getMemberDays(ctx.actor, requested, month) };
});
