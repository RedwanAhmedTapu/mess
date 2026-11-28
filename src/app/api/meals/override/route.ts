import { ObjectId } from "mongodb";
import { z } from "zod";
import { ApiError, route } from "@/lib/api";
import { isStaff } from "@/lib/permissions";
import { changeMeals, createRequest, decideRequest, listRequests } from "@/services/meals";
import { zDate, zMealFlags, zObjectIdStr, zUid } from "@/lib/validators";

export const GET = route({}, async (ctx) => ({ data: await listRequests(ctx.actor, ctx.query.get("status") ?? undefined) }));

const postSchema = z.object({
  date: zDate,
  meals: zMealFlags,
  reason: z.string().trim().min(3, "Reason is required").max(300),
  /** staff only: directly override this member's meals */
  memberUid: zUid.optional(),
});

/** Member: creates an exception request. Staff with memberUid: directly overrides (reason mandatory, audited). */
export const POST = route({ rate: { limit: 30, windowMs: 60_000 } }, async (ctx) => {
  const b = await ctx.body(postSchema);
  if (b.memberUid && b.memberUid !== ctx.user.uid) {
    if (!isStaff(ctx.user.role)) throw new ApiError(403, "FORBIDDEN", "Only the Manager can override another member's meals");
    const res = await changeMeals(ctx.actor, { memberUids: [b.memberUid], dates: [b.date], meals: b.meals, reason: b.reason });
    if (res[0]?.status === "rejected") throw new ApiError(409, res[0].code ?? "REJECTED", res[0].message ?? "Rejected");
    return { data: res, message: "Meal updated" };
  }
  const r = await createRequest(ctx.actor, { date: b.date, meals: b.meals, reason: b.reason });
  return { data: r, message: "Request sent to the Manager", status: 201 };
});

const patchSchema = z.object({ id: zObjectIdStr, action: z.enum(["approve", "reject"]), note: z.string().trim().max(300).optional() });

export const PATCH = route({ roles: ["root", "manager"], rate: { limit: 60, windowMs: 60_000 } }, async (ctx) => {
  const b = await ctx.body(patchSchema);
  await decideRequest(ctx.actor, new ObjectId(b.id), b.action, b.note);
  return { message: b.action === "approve" ? "Request approved" : "Request rejected" };
});
