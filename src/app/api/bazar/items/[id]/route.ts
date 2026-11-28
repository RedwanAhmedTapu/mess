import { ObjectId } from "mongodb";
import { z } from "zod";
import { route } from "@/lib/api";
import { deleteItem, updateItem } from "@/services/bazar";
import { UNITS } from "@/constants/bazar";
import { zObjectIdStr } from "@/lib/validators";

const schema = z
  .object({ name: z.string().trim().min(1).max(60), nameBn: z.string().trim().max(60), categorySlug: z.string().min(1).max(60), defaultUnit: z.enum(UNITS), active: z.boolean() })
  .partial()
  .strict();

export const PATCH = route({ roles: ["root", "manager"], rate: { limit: 60, windowMs: 60_000 } }, async (ctx) => {
  await updateItem(ctx.actor, new ObjectId(zObjectIdStr.parse(ctx.params.id)), await ctx.body(schema));
  return { message: "Item updated" };
});

export const DELETE = route({ roles: ["root", "manager"], rate: { limit: 30, windowMs: 60_000 } }, async (ctx) => {
  const mode = await deleteItem(ctx.actor, new ObjectId(zObjectIdStr.parse(ctx.params.id)));
  return { data: { mode }, message: mode === "soft" ? "Item is used in past lists, so it was archived" : "Item deleted" };
});
