import { col } from "@/lib/mongodb";
import { getSettings } from "@/services/settings";
import { currentMonth, loadMealCalcInputs, loadMonthContext, userJoinDate } from "@/services/mealCalc";
import { planningOpen, todayInTz, windowStatus } from "@/lib/domain/cutoff";
import { resolveMemberDayStatus } from "@/lib/domain/mealStatus";
import { MEALS, resolvePoints, type Meal } from "@/lib/domain/points";
import { buildMealBoard, type BoardGuestEntry, type MealBoardData } from "@/lib/domain/mealBoard";
import type { PurgedMonthDoc, UserDoc } from "@/models/types";

export interface MealBoardResponse extends MealBoardData {
  purged: boolean;
  today: string;
  planningOpen: boolean;
  nextMonth: string;
}

/**
 * Builds the Daily Meal Board for `month` (defaults to current month, supports next month too).
 * Uses centralized standing/explicit meal status, per-member point profiles/overrides, and guest meals.
 * Exposes ONLY uid, name, and customPoints indicator per member (never email, phone, or balance).
 */
export async function getMealBoard(monthIn?: string): Promise<MealBoardResponse> {
  const settings = await getSettings();
  const tz = settings.timezone;
  const now = new Date();
  const today = todayInTz(tz, now);
  const planning = planningOpen(now, tz, settings.nextMonthPlanningTime);
  const month = monthIn ?? currentMonth(tz);

  const purged = await (await col<PurgedMonthDoc>("purged_months")).findOne(
    { month },
    { projection: { month: 1, totals: 1 } },
  );
  if (purged) {
    return {
      month,
      purged: true,
      today,
      planningOpen: planning.open,
      nextMonth: planning.nextMonth,
      days: [],
      totals: {
        breakfast: 0,
        lunch: 0,
        dinner: 0,
        guestMeals: 0,
        pointsH: purged.totals.totalPointsH,
      },
    };
  }

  const [ctx, users, inputs] = await Promise.all([
    loadMonthContext(month, settings),
    (await col<UserDoc>("users"))
      .find({ status: "active" }, { projection: { uid: 1, name: 1, createdAt: 1 } })
      .sort({ name: 1 })
      .limit(500)
      .toArray(),
    loadMealCalcInputs(month),
  ]);

  const userNameMap = new Map(users.map((u) => [u.uid, u.name]));

  const board = buildMealBoard({
    month,
    days: ctx.days.map((date) => ({
      date,
      status: windowStatus(now, date, tz, settings.cutoff),
      points: ctx.pointsByDate.get(date)!,
    })),
    members: users.map((u) => ({
      uid: u.uid,
      name: u.name,
      joinDate: userJoinDate(u, tz),
      customPoints:
        Object.keys(inputs.pointProfiles.get(u.uid) ?? {}).length > 0 ||
        (inputs.memberDailyPoints.get(u.uid)?.size ?? 0) > 0,
    })),
    resolveFlags: (uid, date) =>
      resolveMemberDayStatus(
        date,
        inputs.entries.get(uid)?.get(date),
        inputs.standingDefaults.get(uid) ?? [],
        settings.defaultMeal,
      ).flags,
    resolveMemberPoints: (uid, date) =>
      resolvePoints(
        settings.points,
        ctx.monthlyPoints,
        ctx.dailyPoints.get(date),
        inputs.pointProfiles.get(uid),
        inputs.memberDailyPoints.get(uid)?.get(date),
      ),
    guestsForDay: (date) => {
      const out: Record<Meal, BoardGuestEntry[]> = { breakfast: [], lunch: [], dinner: [] };
      const gPts = ctx.guestPointsByDate.get(date)!;
      for (const [hostUid, byDate] of inputs.guestMeals.entries()) {
        const counts = byDate.get(date);
        if (!counts) continue;
        const hostName = userNameMap.get(hostUid) ?? "Member";
        for (const meal of MEALS) {
          const count = counts[meal] ?? 0;
          if (count > 0) {
            out[meal].push({ hostUid, hostName, count, pointsH: count * gPts[meal] });
          }
        }
      }
      for (const meal of MEALS) out[meal].sort((a, b) => a.hostName.localeCompare(b.hostName));
      return out;
    },
  });

  return {
    ...board,
    purged: false,
    today,
    planningOpen: planning.open,
    nextMonth: planning.nextMonth,
  };
}
