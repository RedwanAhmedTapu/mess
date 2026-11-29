import { col } from "@/lib/mongodb";
import { getSettings } from "@/services/settings";
import { effectiveFlags, userJoinDate } from "@/services/mealCalc";
import { todayInTz, windowStatus } from "@/lib/domain/cutoff";
import { resolvePoints } from "@/lib/domain/points";
import { buildMealBoard, type MealBoardData } from "@/lib/domain/mealBoard";
import type {
  DailyMealSettingDoc,
  MealEntryDoc,
  MonthlyMealSettingDoc,
  PurgedMonthDoc,
  UserDoc,
} from "@/models/types";

export interface MealBoardResponse extends MealBoardData {
  purged: boolean;
  today: string;
}

/**
 * Builds the Daily Meal Board strictly for the current date (`today` in mess timezone).
 * Reads only today's meal_entries and daily_meal_settings (plus monthly_meal_settings and active users).
 * Exposes ONLY uid and name per member (never email, phone, or balance).
 */
export async function getMealBoard(): Promise<MealBoardResponse> {
  const settings = await getSettings();
  const tz = settings.timezone;
  const now = new Date();
  const today = todayInTz(tz, now);
  const month = today.slice(0, 7);

  const purged = await (await col<PurgedMonthDoc>("purged_months")).findOne(
    { month },
    { projection: { month: 1, totals: 1 } },
  );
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

  const [monthly, daily, users, entries] = await Promise.all([
    (await col<MonthlyMealSettingDoc>("monthly_meal_settings")).findOne({ month }),
    (await col<DailyMealSettingDoc>("daily_meal_settings")).findOne({ date: today }),
    (await col<UserDoc>("users"))
      .find({ status: "active" }, { projection: { uid: 1, name: 1, createdAt: 1 } })
      .sort({ name: 1 })
      .limit(500)
      .toArray(),
    (await col<MealEntryDoc>("meal_entries")).find({ date: today }).toArray(),
  ]);

  const entryByUid = new Map(entries.map((e) => [e.memberUid, e]));
  const points = resolvePoints(settings.points, monthly?.points, daily?.points);

  const board = buildMealBoard({
    month,
    days: [
      {
        date: today,
        status: windowStatus(now, today, tz, settings.cutoff),
        points,
      },
    ],
    members: users.map((u) => ({
      uid: u.uid,
      name: u.name,
      joinDate: userJoinDate(u, tz),
    })),
    resolveFlags: (uid) => effectiveFlags(entryByUid.get(uid), settings.defaultMeal),
  });

  return {
    ...board,
    purged: false,
    today,
  };
}
