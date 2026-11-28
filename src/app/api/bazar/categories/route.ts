import { z } from "zod";
import { route } from "@/lib/api";
import { createCategory, listCategories } from "@/services/bazar";

export const GET = route({}, async () => ({ data: await listCategories() }));

const schema = z.object({ name: z.string().trim().min(2).max(40), nameBn: z.string().trim().max(40).optional() });

export const POST = route({ roles: ["root", "manager"], rate: { limit: 20, windowMs: 60_000 } }, async (ctx) => {
  const b = await ctx.body(schema);
  return { data: { slug: await createCategory(ctx.actor, b.name, b.nameBn) }, message: "Category created", status: 201 };
});
