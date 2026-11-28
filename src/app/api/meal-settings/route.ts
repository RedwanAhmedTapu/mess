import { z } from "zod";
import { route } from "@/lib/api";
import { getPointsConfig, setDailyPoints, setMonthlyPoints } from "@/services/meals";
import { zDate, zMealPoints, zMonth } from "@/lib/validators";

export const GET = route({}, async (ctx) => ({ data: await getPointsConfig(zMonth.parse(ctx.query.get("month"))) }));

const schema = z.union([
  z.object({ month: zMonth, points: zMealPoints }),
  z.object({ date: zDate, points: zMealPoints.nullable() }),
]);

/** Manager configures monthly default points or date-specific points (per meal session). */
export const PUT = route({ roles: ["root", "manager"], rate: { limit: 30, windowMs: 60_000 } }, async (ctx) => {
  const b = await ctx.body(schema);
  if ("month" in b) await setMonthlyPoints(ctx.actor, b.month, b.points);
  else await setDailyPoints(ctx.actor, b.date, b.points);
  return { message: "Meal points saved" };
});
