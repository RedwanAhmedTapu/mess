import { ObjectId } from "mongodb";
import { z } from "zod";
import { route, pageParams } from "@/lib/api";
import { approveList, createList, listLists, publishList } from "@/services/bazar";
import { zDate, zMonth, zObjectIdStr, zUid } from "@/lib/validators";

export const GET = route({}, async (ctx) => {
  const { page, limit } = pageParams(ctx.query, 50);
  const m = ctx.query.get("month");
  return {
    data: await listLists(ctx.actor, {
      month: m ? zMonth.parse(m) : undefined,
      memberUid: ctx.query.get("memberUid") ?? undefined,
      category: ctx.query.get("category") ?? undefined,
      q: ctx.query.get("q") ?? undefined,
      status: ctx.query.get("status") ?? undefined,
      sort: ctx.query.get("sort") === "date_asc" ? "date_asc" : "date_desc",
      page,
      limit,
    }),
  };
});

const createSchema = z.object({
  shoppingDate: zDate,
  items: z.array(z.object({ itemId: zObjectIdStr, requiredQtyMilli: z.number().int().positive().max(1_000_000_000), unit: z.string().max(20).optional() })).min(1).max(100),
  assignments: z.array(z.object({ memberUid: zUid, itemIds: z.array(zObjectIdStr).min(1) })).max(50),
  instructions: z.string().trim().max(500).optional(),
  publish: z.boolean().default(true),
});

export const POST = route({ roles: ["root", "manager"], rate: { limit: 20, windowMs: 60_000 } }, async (ctx) => {
  const id = await createList(ctx.actor, await ctx.body(createSchema));
  return { data: { id }, message: "Bazar list saved", status: 201 };
});

const patchSchema = z.object({ id: zObjectIdStr, action: z.enum(["publish", "approve"]) });

export const PATCH = route({ roles: ["root", "manager"], rate: { limit: 30, windowMs: 60_000 } }, async (ctx) => {
  const b = await ctx.body(patchSchema);
  const id = new ObjectId(b.id);
  if (b.action === "publish") {
    await publishList(ctx.actor, id);
    return { message: "List published" };
  }
  const total = await approveList(ctx.actor, id);
  return { data: { totalPoisha: total }, message: "Bazar approved and posted to the fund" };
});
