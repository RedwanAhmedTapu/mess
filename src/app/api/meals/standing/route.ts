import { z } from "zod";
import { ApiError, route } from "@/lib/api";
import { isStaff } from "@/lib/permissions";
import { previewStandingExceptions, setStandingMealDefault } from "@/services/meals";
import { zDate, zMealFlags, zUid } from "@/lib/validators";
import { MEALS, type Meal } from "@/lib/domain/points";

/** GET /api/meals/standing?memberUid=...&effectiveFrom=YYYY-MM-DD&meals=breakfast,lunch — previews clearable future exceptions count. */
export const GET = route({}, async (ctx) => {
  const memberUid = ctx.query.get("memberUid") ?? ctx.user.uid;
  if (memberUid !== ctx.user.uid && !isStaff(ctx.user.role)) {
    throw new ApiError(403, "FORBIDDEN", "You can only preview your own meals");
  }
  const effectiveFrom = zDate.parse(ctx.query.get("effectiveFrom"));
  const rawMeals = (ctx.query.get("meals") ?? "").split(",").filter(Boolean);
  const meals: Partial<Record<Meal, boolean>> = {};
  for (const m of rawMeals) {
    if ((MEALS as readonly string[]).includes(m)) meals[m as Meal] = true;
  }
  const data = await previewStandingExceptions(ctx.actor, memberUid, effectiveFrom, meals);
  return { data };
});

const postSchema = z.object({
  memberUid: zUid.optional(),
  effectiveFrom: zDate,
  meals: zMealFlags,
  clearExceptions: z.boolean().optional(),
  reason: z.string().trim().max(300).optional(),
});

/** POST /api/meals/standing — sets standing meal status from `effectiveFrom` onward. */
export const POST = route({ rate: { limit: 40, windowMs: 60_000 } }, async (ctx) => {
  const b = await ctx.body(postSchema);
  const data = await setStandingMealDefault(ctx.actor, {
    memberUid: b.memberUid ?? ctx.user.uid,
    effectiveFrom: b.effectiveFrom,
    meals: b.meals,
    clearExceptions: b.clearExceptions,
    reason: b.reason,
  });
  return { data, message: "Standing meal status updated" };
});
