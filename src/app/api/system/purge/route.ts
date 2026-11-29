import { z } from "zod";
import { route } from "@/lib/api";
import { zMonth } from "@/lib/validators";
import { startPurgeJob } from "@/services/purge";

export const maxDuration = 30;

const schema = z.object({
  months: z.array(zMonth).min(1).max(24),
  reason: z.string().trim().min(5, "Reason must be at least 5 characters").max(300),
  confirmText: z.string().min(1),
  backupToken: z.string().min(16),
  alsoDeleteAudit: z.boolean().optional(),
});

/** Root Admin only: validates backup token + typed phrase, folds balances, and runs first purge chunk. */
export const POST = route({ roles: ["root"], rate: { limit: 10, windowMs: 60_000 } }, async (ctx) => {
  const body = await ctx.body(schema);
  const res = await startPurgeJob(ctx.actor, body);
  return { data: res, message: res.done ? "Data cleanup complete" : "Purge started" };
});
