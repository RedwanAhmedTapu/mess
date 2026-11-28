import { z } from "zod";
import { route } from "@/lib/api";
import { appointManager, getManagerInfo } from "@/services/users";

export const GET = route({ roles: ["root", "manager"] }, async () => ({ data: await getManagerInfo() }));

const schema = z.object({ uid: z.string().min(1).nullable(), reason: z.string().trim().max(300).optional() });

/** Only the Root Admin can appoint, replace or remove the Manager. */
export const POST = route({ roles: ["root"], rate: { limit: 10, windowMs: 60_000 } }, async (ctx) => {
  const { uid, reason } = await ctx.body(schema);
  await appointManager(ctx.actor, uid, reason);
  return { message: uid ? "Manager appointed" : "Manager removed" };
});
