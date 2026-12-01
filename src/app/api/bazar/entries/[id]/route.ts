import { ObjectId } from "mongodb";
import { z } from "zod";
import { ApiError, route } from "@/lib/api";
import { isStaff } from "@/lib/permissions";
import {
  approveBazarEntry,
  deleteBazarEntry,
  rejectBazarEntry,
  updateBazarEntry,
  voidBazarEntry,
} from "@/services/bazar";
import { zDate, zObjectIdStr, zPoisha } from "@/lib/validators";

const itemSchema = z
  .object({
    name: z.string().trim().min(1).max(80),
    categorySlug: z.string().trim().max(40).optional(),
    unit: z.string().trim().max(20).optional(),
    qtyMilli: z.number().int().min(0).max(1_000_000_000).optional(),
    unitPricePoisha: z.number().int().min(0).max(100_000_000).optional(),
    totalPoisha: z.number().int().min(0).max(100_000_000).optional(),
  })
  .strict();

const patchSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("edit"),
    date: zDate.optional(),
    totalPoisha: zPoisha.optional(),
    items: z.array(itemSchema).max(200).nullable().optional(),
    note: z.string().trim().max(500).nullable().optional(),
  }),
  z.object({ action: z.literal("approve") }),
  z.object({ action: z.literal("reject"), reason: z.string().trim().min(3, "Reason is required").max(300) }),
  z.object({ action: z.literal("void"), reason: z.string().trim().min(3, "Reason is required").max(300) }),
]);

export const PATCH = route({ rate: { limit: 60, windowMs: 60_000 } }, async (ctx) => {
  const id = new ObjectId(zObjectIdStr.parse(ctx.params.id));
  const b = await ctx.body(patchSchema);
  if (b.action === "edit") {
    const data = await updateBazarEntry(ctx.actor, id, {
      date: b.date,
      totalPoisha: b.totalPoisha,
      items: b.items,
      note: b.note,
    });
    return { data, message: "Bazar entry updated" };
  }
  if (!isStaff(ctx.user.role)) {
    throw new ApiError(403, "FORBIDDEN", "Only Manager or Root Admin can approve, reject, or void bazar entries");
  }
  if (b.action === "approve") {
    const data = await approveBazarEntry(ctx.actor, id);
    return { data, message: "Bazar approved" };
  }
  if (b.action === "reject") {
    const data = await rejectBazarEntry(ctx.actor, id, b.reason);
    return { data, message: "Bazar rejected" };
  }
  const data = await voidBazarEntry(ctx.actor, id, b.reason);
  return { data, message: "Bazar entry voided" };
});

export const DELETE = route({ rate: { limit: 30, windowMs: 60_000 } }, async (ctx) => {
  const id = new ObjectId(zObjectIdStr.parse(ctx.params.id));
  await deleteBazarEntry(ctx.actor, id);
  return { message: "Bazar entry deleted" };
});
