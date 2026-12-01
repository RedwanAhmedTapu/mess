import { route } from "@/lib/api";
import { getSettings } from "@/services/settings";
import { can, PERMISSIONS, type Permission } from "@/lib/permissions";

export const GET = route({}, async ({ user }) => {
  const s = await getSettings();
  const permissions = (Object.keys(PERMISSIONS) as Permission[]).filter((p) => can(user.role, p));
  return {
    data: {
      user,
      permissions,
      settings: {
        messName: s.messName,
        currency: s.currency,
        timezone: s.timezone,
        language: s.language,
        points: s.points,
        guestPoints: s.guestPoints,
        defaultMeal: s.defaultMeal,
        cutoff: s.cutoff,
        nextMonthPlanningTime: s.nextMonthPlanningTime,
        bazarBuyerCredit: s.bazarBuyerCredit,
        lowBalanceThresholdPoisha: s.lowBalanceThresholdPoisha,
      },
    },
  };
});
