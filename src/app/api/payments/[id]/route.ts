import { ObjectId } from "mongodb";
import { z } from "zod";
import { route } from "@/lib/api";
import { reverseEntry } from "@/services/payments";
import { zObjectIdStr } from "@/lib/validators";

const schema = z.object({ reason: z.string().trim().min(3, "Reason is required").max(300) });

/** "Delete" = reversal entry. The original record is preserved and flagged. Staff only. */
export const POST = route({ roles: ["root", "manager"], rate: { limit: 20, windowMs: 60_000 } }, async (ctx) => {
  const id = zObjectIdStr.parse(ctx.params.id);
  const { reason } = await ctx.body(schema);
  await reverseEntry(ctx.actor, new ObjectId(id), reason);
  return { message: "Entry reversed" };
});
