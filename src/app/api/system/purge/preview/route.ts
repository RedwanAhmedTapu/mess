import { route } from "@/lib/api";
import { zMonth } from "@/lib/validators";
import { previewPurge } from "@/services/purge";

/** Root Admin only: inspects candidate or requested months for cleanup eligibility & sizes. */
export const GET = route({ roles: ["root"], rate: { limit: 30, windowMs: 60_000 } }, async (ctx) => {
  const raw = ctx.query.get("months");
  const months = raw
    ? raw
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean)
        .map((m) => zMonth.parse(m))
    : undefined;
  return { data: await previewPurge(months) };
});
