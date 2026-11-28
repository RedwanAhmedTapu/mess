import { z } from "zod";
import { route } from "@/lib/api";
import { isStaff } from "@/lib/permissions";
import { createItem, listItems } from "@/services/bazar";
import { UNITS } from "@/constants/bazar";

export const GET = route({}, async (ctx) => ({
  data: await listItems({ category: ctx.query.get("category") ?? undefined, q: ctx.query.get("q") ?? undefined, includeInactive: isStaff(ctx.user.role) && ctx.query.get("all") === "1" }),
}));

const schema = z.object({
  name: z.string().trim().min(1).max(60),
  nameBn: z.string().trim().max(60).optional(),
  categorySlug: z.string().min(1).max(60),
  defaultUnit: z.enum(UNITS),
});

export const POST = route({ roles: ["root", "manager"], rate: { limit: 40, windowMs: 60_000 } }, async (ctx) => ({
  data: { id: await createItem(ctx.actor, await ctx.body(schema)) },
  message: "Item added",
  status: 201,
}));
