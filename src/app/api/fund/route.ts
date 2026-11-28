import { route } from "@/lib/api";
import { fundSummary } from "@/services/fund";
import { zMonth } from "@/lib/validators";

/** Shared fund summary — visible to all verified members. Completely separate from member balances. */
export const GET = route({}, async (ctx) => {
  const m = ctx.query.get("month");
  return { data: await fundSummary(m ? zMonth.parse(m) : undefined) };
});
