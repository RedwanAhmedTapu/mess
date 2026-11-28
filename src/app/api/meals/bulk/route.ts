import { z } from "zod";
import { route } from "@/lib/api";
import { changeMeals } from "@/services/meals";
import { zDate, zMealFlags, zUid } from "@/lib/validators";

const schema = z.object({
  memberUids: z.array(zUid).min(1).max(100).optional(),
  dates: z.array(zDate).min(1).max(62),
  meals: zMealFlags,
  reason: z.string().trim().max(300).optional(),
});

/**
 * Single and bulk meal ON/OFF. Members: own meals, validated per date against the cutoff window.
 * Staff: any member, reason required for late changes. Response lists a result per (member, date).
 */
export const POST = route({ rate: { limit: 60, windowMs: 60_000 } }, async (ctx) => {
  const b = await ctx.body(schema);
  const results = await changeMeals(ctx.actor, { memberUids: b.memberUids ?? [ctx.user.uid], dates: b.dates, meals: b.meals, reason: b.reason });
  const changed = results.filter((r) => r.status === "changed").length;
  const rejected = results.filter((r) => r.status === "rejected").length;
  return { data: { results, changed, rejected }, message: `${changed} changed, ${rejected} rejected` };
});
