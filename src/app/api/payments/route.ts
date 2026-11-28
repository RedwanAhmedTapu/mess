import { z } from "zod";
import { route, pageParams } from "@/lib/api";
import { createEntry, listPayments } from "@/services/payments";
import { zDate, zMonth, zPoisha, zRequestId, zUid } from "@/lib/validators";

export const GET = route({}, async (ctx) => {
  const { page, limit } = pageParams(ctx.query);
  const month = ctx.query.get("month");
  const from = ctx.query.get("from");
  const to = ctx.query.get("to");
  return {
    data: await listPayments(ctx.actor, {
      memberUid: ctx.query.get("memberUid") ?? undefined,
      month: month ? zMonth.parse(month) : undefined,
      from: from ? zDate.parse(from) : undefined,
      to: to ? zDate.parse(to) : undefined,
      page,
      limit,
    }),
  };
});

const schema = z.object({
  type: z.enum(["deposit", "refund", "due", "adjustment"]).default("deposit"),
  memberUid: zUid,
  amountPoisha: zPoisha,
  direction: z.enum(["credit", "debit"]).optional(),
  paymentDate: zDate,
  method: z.enum(["cash", "bkash", "nagad", "bank", "other"]).optional(),
  reference: z.string().trim().max(80).optional(),
  notes: z.string().trim().max(300).optional(),
  clientRequestId: zRequestId,
});

/** Manager/Root only. clientRequestId makes repeated submissions idempotent. */
export const POST = route({ roles: ["root", "manager"], rate: { limit: 40, windowMs: 60_000 } }, async (ctx) => {
  const b = await ctx.body(schema);
  const r = await createEntry(ctx.actor, b);
  return { data: { id: r.id, duplicate: r.duplicate }, message: r.duplicate ? "Already recorded" : "Saved", status: r.duplicate ? 200 : 201 };
});
