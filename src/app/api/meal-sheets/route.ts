import { route } from "@/lib/api";
import { isStaff } from "@/lib/permissions";
import { getMealSheet } from "@/services/meals";
import { zMonth } from "@/lib/validators";

/** Staff see every member; members see only their own row (rate + totals are shared context). */
export const GET = route({}, async (ctx) => {
  const month = zMonth.parse(ctx.query.get("month"));
  return { data: await getMealSheet(month, isStaff(ctx.user.role) ? undefined : ctx.user.uid) };
});
