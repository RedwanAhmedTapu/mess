import { z } from "zod";
import { route } from "@/lib/api";
import { setGuestMeal } from "@/services/guests";
import { zDate, zMeal, zUid } from "@/lib/validators";

const postSchema = z.object({
  hostUid: zUid.optional(),
  date: zDate,
  meal: zMeal,
  count: z.number().int().min(0).max(20),
  reason: z.string().trim().max(300).optional(),
});

/** Set/remove guest count (0..20; 0 removes) for a session. Members: own hostUid within editable window. Staff: any with reason outside window. */
export const POST = route({ rate: { limit: 60, windowMs: 60_000 } }, async (ctx) => {
  const b = await ctx.body(postSchema);
  const data = await setGuestMeal(ctx.actor, {
    hostUid: b.hostUid ?? ctx.user.uid,
    date: b.date,
    meal: b.meal,
    count: b.count,
    reason: b.reason,
  });
  return { data, message: "Guest meals updated" };
});
