import { z } from "zod";
import { route, pageParams } from "@/lib/api";
import { addFundTx, listFundTx } from "@/services/fund";
import { zDate, zMonth, zPoisha, zRequestId } from "@/lib/validators";

export const GET = route({}, async (ctx) => {
  const { page, limit } = pageParams(ctx.query);
  const m = ctx.query.get("month");
  return { data: await listFundTx({ month: m ? zMonth.parse(m) : undefined, category: ctx.query.get("category") ?? undefined, page, limit }) };
});

const schema = z.object({
  type: z.enum(["opening", "contribution", "income", "expense", "refund", "adjustment"]),
  direction: z.enum(["in", "out"]).optional(),
  amountPoisha: zPoisha,
  date: zDate,
  category: z.string().trim().min(1).max(60),
  description: z.string().trim().min(1).max(300),
  attachmentRef: z.string().trim().max(300).optional(),
  clientRequestId: zRequestId,
});

export const POST = route({ roles: ["root", "manager"], rate: { limit: 40, windowMs: 60_000 } }, async (ctx) => {
  const r = await addFundTx(ctx.actor, await ctx.body(schema));
  return { data: r, message: r.duplicate ? "Already recorded" : "Transaction saved", status: r.duplicate ? 200 : 201 };
});
