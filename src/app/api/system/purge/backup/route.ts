import { route, ApiError } from "@/lib/api";
import { zMonth } from "@/lib/validators";
import { createBackupExport } from "@/services/purge";

export const maxDuration = 30;

/** Root Admin only: streams a gzip-compressed JSON backup and records a 30-min backup token. */
export const GET = route({ roles: ["root"], rate: { limit: 10, windowMs: 60_000 } }, async (ctx) => {
  const raw = ctx.query.get("months") ?? "";
  const months = raw
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean)
    .map((m) => zMonth.parse(m));
  if (months.length === 0) throw new ApiError(400, "NO_MONTHS", "Provide months=YYYY-MM,...");

  const { stream, filename, token } = await createBackupExport(ctx.actor, months);
  return new Response(stream, {
    headers: {
      "Content-Type": "application/gzip",
      "Content-Disposition": `attachment; filename="${filename}"`,
      "X-Backup-Token": token,
      "Cache-Control": "no-store",
    },
  });
});
