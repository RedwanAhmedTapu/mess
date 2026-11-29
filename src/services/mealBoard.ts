import { col } from "@/lib/mongodb";
import { getSettings } from "@/services/settings";
import { effectiveFlags, loadEntries, loadMonthContext, userJoinDate } from "@/services/mealCalc";
import { todayInTz, windowStatus } from "@/lib/domain/cutoff";
import { buildMealBoard, type MealBoardData } from "@/lib/domain/mealBoard";
import type { PurgedMonthDoc, UserDoc } from "@/models/types";

export interface MealBoardResponse extends MealBoardData {
  purged: boolean;
  today: string;
}

/**
 * Builds the Daily Meal Board for `month` (YYYY-MM).
 * Uses at most one query for active users, one for meal_entries (via loadEntries), and one month context.
 * Exposes ONLY uid and name per member (never email, phone, or balance).
 */
export async function getMealBoard(month: string): Promise<MealBoardResponse> {
  const settings = await getSettings();
  const tz = settings.timezone;
  const today = todayInTz(tz);

  const purged = await (await col<PurgedMonthDoc>("purged_months")).findOne({ month }, { projection: { month: 1, totals: 1 } });
  if (purged) {
    return {
      month,
      purged: true,
      today,
      days: [],
      totals: {
        breakfast: 0,
        lunch: 0,
        dinner: 0,
        pointsH: purged.totals.totalPointsH,
      },
    };
  }

  const [ctx, users, entries] = await Promise.all([
    loadMonthContext(month, settings),
    (await col<UserDoc>("users"))
      .find({ status: "active" }, { projection: { uid: 1, name: 1, createdAt: 1 } })
      .sort({ name: 1 })
      .limit(500)
      .toArray(),
    loadEntries(month),
  ]);

  const now = new Date();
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
    })),
    resolveFlags: (uid, date) => effectiveFlags(entries.get(uid)?.get(date), settings.defaultMeal),
  });

  return {
    ...board,
    purged: false,
    today,
  };
}
