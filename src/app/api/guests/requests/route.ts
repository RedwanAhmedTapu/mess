import { ObjectId } from "mongodb";
import { z } from "zod";
import { route } from "@/lib/api";
import { createGuestRequest, decideGuestRequest, listGuestRequests } from "@/services/guests";
import { zDate, zMeal, zObjectIdStr } from "@/lib/validators";

export const GET = route({}, async (ctx) => ({
  data: await listGuestRequests(ctx.actor, ctx.query.get("status") ?? undefined),
}));

const postSchema = z.object({
  date: zDate,
  meal: zMeal,
  targetCount: z.number().int().min(0).max(20),
  reason: z.string().trim().min(3, "Reason is required").max(300),
});

export const POST = route({ rate: { limit: 30, windowMs: 60_000 } }, async (ctx) => {
  const b = await ctx.body(postSchema);
  const data = await createGuestRequest(ctx.actor, b);
  return { data, message: "Guest request sent to the Manager", status: 201 };
});

const patchSchema = z.object({
  id: zObjectIdStr,
  action: z.enum(["approve", "reject"]),
  note: z.string().trim().max(300).optional(),
});

export const PATCH = route({ roles: ["root", "manager"], rate: { limit: 60, windowMs: 60_000 } }, async (ctx) => {
  const b = await ctx.body(patchSchema);
  await decideGuestRequest(ctx.actor, new ObjectId(b.id), b.action, b.note);
  return { message: b.action === "approve" ? "Guest request approved" : "Guest request rejected" };
});
