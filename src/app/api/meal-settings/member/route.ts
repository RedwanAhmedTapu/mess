import { z } from "zod";
import { ApiError, route } from "@/lib/api";
import { isStaff } from "@/lib/permissions";
import { getMemberPointsConfig, setMemberDailyPoints, setMemberPointProfile } from "@/services/meals";
import { zDate, zMealPoints, zMonth, zUid } from "@/lib/validators";
import { currentMonth } from "@/services/mealCalc";
import { getSettings } from "@/services/settings";

export const GET = route({}, async (ctx) => {
  const settings = await getSettings();
  const month = zMonth.parse(ctx.query.get("month") ?? currentMonth(settings.timezone));
  const requested = ctx.query.get("memberUid") ?? undefined;
  if (!isStaff(ctx.user.role)) {
    return { data: await getMemberPointsConfig(month, ctx.user.uid) };
  }
  return { data: await getMemberPointsConfig(month, requested) };
});

const putSchema = z.union([
  z.object({ memberUid: zUid, points: zMealPoints.nullable() }),
  z.object({ memberUid: zUid, date: zDate, points: zMealPoints.nullable() }),
]);

/** Staff-only: configure per-member default points or per-member date-specific overrides. */
export const PUT = route({ roles: ["root", "manager"], rate: { limit: 30, windowMs: 60_000 } }, async (ctx) => {
  const b = await ctx.body(putSchema);
  if (!isStaff(ctx.user.role)) throw new ApiError(403, "FORBIDDEN", "Staff only");
  if ("date" in b) await setMemberDailyPoints(ctx.actor, b.memberUid, b.date, b.points);
  else await setMemberPointProfile(ctx.actor, b.memberUid, b.points);
  return { message: "Member meal points saved" };
});
