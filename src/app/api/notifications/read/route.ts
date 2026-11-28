import { ObjectId } from "mongodb";
import { z } from "zod";
import { route } from "@/lib/api";
import { markRead } from "@/services/notifications";
import { zObjectIdStr } from "@/lib/validators";

const schema = z.union([z.object({ all: z.literal(true) }), z.object({ ids: z.array(zObjectIdStr).min(1).max(100) })]);

/** Scoped to the caller's own notifications; ids of other users silently match nothing. */
export const POST = route({}, async (ctx) => {
  const b = await ctx.body(schema);
  const n = await markRead(ctx.user.uid, "all" in b ? "all" : b.ids.map((i) => new ObjectId(i)));
  return { data: { updated: n } };
});
