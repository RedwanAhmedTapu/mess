import { z } from "zod";
import { pageParams, route } from "@/lib/api";
import { createBazarEntry, listBazarEntries } from "@/services/bazar";
import { zDate, zMonth, zPoisha, zRequestId, zUid } from "@/lib/validators";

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

export const GET = route({}, async (ctx) => {
  const { page, limit } = pageParams(ctx.query);
  const m = ctx.query.get("month");
  const status = ctx.query.get("status");
  const sort = ctx.query.get("sort");
  return {
    data: await listBazarEntries({
      month: m ? zMonth.parse(m) : undefined,
      buyerUid: ctx.query.get("buyerUid") ?? undefined,
      status: status && ["pending", "approved", "rejected", "voided"].includes(status) ? status : undefined,
      q: ctx.query.get("q") ?? undefined,
      sort: sort && ["date_desc", "date_asc", "amount_desc", "amount_asc"].includes(sort) ? (sort as "date_desc" | "date_asc" | "amount_desc" | "amount_asc") : undefined,
      page,
      limit,
    }),
  };
});

const postSchema = z.object({
  buyerUid: zUid.optional(),
  date: zDate,
  totalPoisha: zPoisha,
  items: z.array(itemSchema).max(200).optional(),
  note: z.string().trim().max(500).optional(),
  clientRequestId: zRequestId,
  approveNow: z.boolean().optional(),
});

export const POST = route({ rate: { limit: 40, windowMs: 60_000 } }, async (ctx) => {
  const b = await ctx.body(postSchema);
  const res = await createBazarEntry(ctx.actor, b);
  return {
    data: { id: res.id, duplicate: res.duplicate, status: res.status },
    message: res.duplicate ? "Already recorded" : res.status === "approved" ? "Bazar recorded & approved" : "Bazar submitted for approval",
    status: res.duplicate ? 200 : 201,
  };
});
