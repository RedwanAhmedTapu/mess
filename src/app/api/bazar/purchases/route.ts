import { ObjectId } from "mongodb";
import { z } from "zod";
import { route } from "@/lib/api";
import { submitPurchase } from "@/services/bazar";
import { zObjectIdStr } from "@/lib/validators";

const entry = z.object({
  itemId: zObjectIdStr.optional(),
  extraName: z.string().trim().min(1).max(60).optional(),
  unit: z.string().trim().max(20).optional(),
  purchasedQtyMilli: z.number().int().min(0).max(1_000_000_000),
  unitPricePoisha: z.number().int().min(0).max(100_000_000).optional(),
  totalPoisha: z.number().int().min(0).max(100_000_000_000).optional(),
  unavailable: z.boolean().optional(),
  notes: z.string().trim().max(200).optional(),
  receiptRef: z.string().trim().max(300).optional(),
});

const schema = z.object({ assignmentId: zObjectIdStr, entries: z.array(entry).min(1).max(100) });

export const POST = route({ rate: { limit: 15, windowMs: 60_000 } }, async (ctx) => {
  const b = await ctx.body(schema);
  const r = await submitPurchase(ctx.actor, new ObjectId(b.assignmentId), b.entries);
  return { data: r, message: r.listComplete ? "Submitted. All buyers are done; waiting for Manager approval." : "Purchase submitted", status: 201 };
});
