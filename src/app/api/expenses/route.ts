import { ObjectId } from "mongodb";
import { z } from "zod";
import { route, pageParams } from "@/lib/api";
import { createExpense, listExpenses, voidExpense } from "@/services/fund";
import { zDate, zMonth, zObjectIdStr, zPoisha, zRequestId } from "@/lib/validators";

export const GET = route({}, async (ctx) => {
  const { page, limit } = pageParams(ctx.query);
  const m = ctx.query.get("month");
  const from = ctx.query.get("from");
  const to = ctx.query.get("to");
  return {
    data: await listExpenses({ month: m ? zMonth.parse(m) : undefined, from: from ? zDate.parse(from) : undefined, to: to ? zDate.parse(to) : undefined, category: ctx.query.get("category") ?? undefined, page, limit }),
  };
});

const schema = z.object({
  title: z.string().trim().min(1).max(120),
  category: z.string().trim().min(1).max(60),
  amountPoisha: zPoisha,
  date: zDate,
  description: z.string().trim().max(300).optional(),
  paidBy: z.string().trim().max(80).optional(),
  paymentSource: z.string().trim().max(80).optional(),
  notes: z.string().trim().max(300).optional(),
  clientRequestId: zRequestId,
});

export const POST = route({ roles: ["root", "manager"], rate: { limit: 40, windowMs: 60_000 } }, async (ctx) => {
  const r = await createExpense(ctx.actor, await ctx.body(schema));
  return { data: r, message: r.duplicate ? "Already recorded" : "Expense saved", status: r.duplicate ? 200 : 201 };
});

const voidSchema = z.object({ id: zObjectIdStr, reason: z.string().trim().min(3).max(300) });

/** Voiding keeps the record and posts a reversing fund entry (never hard-deletes financial history). */
export const DELETE = route({ roles: ["root", "manager"], rate: { limit: 20, windowMs: 60_000 } }, async (ctx) => {
  const b = await ctx.body(voidSchema);
  await voidExpense(ctx.actor, new ObjectId(b.id), b.reason);
  return { message: "Expense voided" };
});
