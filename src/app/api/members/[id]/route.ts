import { z } from "zod";
import { ApiError, route } from "@/lib/api";
import { isStaff } from "@/lib/permissions";
import { getMemberProfile, updateMember } from "@/services/users";

export const GET = route({}, async (ctx) => {
  const uid = ctx.params.id;
  const self = uid === ctx.user.uid;
  const staff = isStaff(ctx.user.role);
  if (!self && !staff) throw new ApiError(403, "FORBIDDEN", "You can only view your own profile");
  return { data: await getMemberProfile(uid, self || staff) };
});

const schema = z
  .object({
    name: z.string().trim().min(1).max(80).optional(),
    phone: z.string().trim().max(20).optional(),
    status: z.enum(["active", "suspended"]).optional(),
  })
  .strict();

/** Members may edit only their own name/phone. Status changes are staff-only. IDOR-safe by construction. */
export const PATCH = route({ rate: { limit: 30, windowMs: 60_000 } }, async (ctx) => {
  const uid = ctx.params.id;
  const patch = await ctx.body(schema);
  const self = uid === ctx.user.uid;
  if (!self && !isStaff(ctx.user.role)) throw new ApiError(403, "FORBIDDEN", "You can only edit your own profile");
  if (patch.status && !isStaff(ctx.user.role)) throw new ApiError(403, "FORBIDDEN", "Only staff can change status");
  if (patch.status && ctx.user.role === "manager" && uid !== ctx.user.uid) {
    /* manager may suspend regular members; updateMember blocks the root admin */
  }
  await updateMember(ctx.actor, uid, patch);
  return { message: "Member updated" };
});
