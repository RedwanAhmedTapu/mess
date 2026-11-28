import { z } from "zod";
import { route } from "@/lib/api";
import { getRates, setRate, previewRate, finalizeMonth, reopenMonth } from "@/services/meals";
import { zDate, zMonth, zPoisha } from "@/lib/validators";

export const GET = route({}, async (ctx) => ({ data: await getRates(zMonth.parse(ctx.query.get("month"))) }));

const schema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("set"), month: zMonth, ratePoisha: zPoisha, date: zDate.optional() }),
  z.object({ action: z.literal("preview"), month: zMonth, ratePoisha: zPoisha, date: zDate.optional() }),
  z.object({ action: z.literal("finalize"), month: zMonth }),
  z.object({ action: z.literal("reopen"), month: zMonth, reason: z.string().trim().min(3).max(300) }),
]);

export const POST = route({ roles: ["root", "manager"], rate: { limit: 30, windowMs: 60_000 } }, async (ctx) => {
  const b = await ctx.body(schema);
  switch (b.action) {
    case "set":
      await setRate(ctx.actor, b);
      return { message: "Meal rate saved; charges recalculated" };
    case "preview":
      return { data: await previewRate(b.month, b.ratePoisha, b.date) };
    case "finalize":
      return { data: await finalizeMonth(ctx.actor, b.month), message: "Month finalized" };
    case "reopen":
      await reopenMonth(ctx.actor, b.month, b.reason);
      return { message: "Month reopened" };
  }
});
