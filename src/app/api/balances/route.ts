import { route } from "@/lib/api";
import { isStaff } from "@/lib/permissions";
import { computeBalances } from "@/services/accounting";
import { getSettings } from "@/services/settings";

export const GET = route({}, async (ctx) => {
  const rows = await computeBalances(isStaff(ctx.user.role) ? undefined : [ctx.user.uid]);
  const s = await getSettings();
  return { data: { rows, thresholdPoisha: s.lowBalanceThresholdPoisha } };
});
