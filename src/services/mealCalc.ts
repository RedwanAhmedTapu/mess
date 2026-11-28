import { col } from "@/lib/mongodb";
import { getSettings } from "@/services/settings";
import { daysOfMonth, todayInTz } from "@/lib/domain/cutoff";
import { dayPoints, resolvePoints, MEALS, type MealFlags, type MealPoints } from "@/lib/domain/points";
import { calcMonthlyCharge } from "@/lib/domain/charge";
import type {
  DailyMealSettingDoc,
  MealEntryDoc,
  MonthlyMealSettingDoc,
  MonthlyReportDoc,
  RateDoc,
  SettingsDoc,
  UserDoc,
} from "@/models/types";
import { formatInTimeZone } from "date-fns-tz";

export interface MonthContext {
  month: string;
  days: string[];
  settings: SettingsDoc;
  monthlyPoints: Partial<MealPoints> | null;
  dailyPoints: Map<string, Partial<MealPoints>>;
  pointsByDate: Map<string, MealPoints>;
  monthRate: number | null;
  dateRates: Map<string, number>;
  finalized: boolean;
}

export interface RateOverride {
  ratePoisha: number;
  date?: string;
}

export async function loadMonthContext(month: string, settingsIn?: SettingsDoc, override?: RateOverride): Promise<MonthContext> {
  const settings = settingsIn ?? (await getSettings());
  const days = daysOfMonth(month);
  const [monthly, daily, rates, report] = await Promise.all([
    (await col<MonthlyMealSettingDoc>("monthly_meal_settings")).findOne({ month }),
    (await col<DailyMealSettingDoc>("daily_meal_settings")).find({ date: { $gte: days[0], $lte: days[days.length - 1] } }).toArray(),
    (await col<RateDoc>("meal_rate_history")).find({ month, active: true }).toArray(),
    (await col<MonthlyReportDoc>("monthly_reports")).findOne({ month, status: "finalized" }),
  ]);
  const dailyPoints = new Map(daily.map((d) => [d.date, d.points]));
  const pointsByDate = new Map<string, MealPoints>();
  for (const d of days) pointsByDate.set(d, resolvePoints(settings.points, monthly?.points, dailyPoints.get(d)));
  let monthRate: number | null = null;
  const dateRates = new Map<string, number>();
  for (const r of rates) {
    if (r.date) dateRates.set(r.date, r.ratePoisha);
    else monthRate = r.ratePoisha;
  }
  if (override) {
    if (override.date) dateRates.set(override.date, override.ratePoisha);
    else monthRate = override.ratePoisha;
  }
  return { month, days, settings, monthlyPoints: monthly?.points ?? null, dailyPoints, pointsByDate, monthRate, dateRates, finalized: !!report };
}

export async function loadEntries(month: string, uids?: string[]): Promise<Map<string, Map<string, MealEntryDoc>>> {
  const days = daysOfMonth(month);
  const c = await col<MealEntryDoc>("meal_entries");
  const rows = await c
    .find({ date: { $gte: days[0], $lte: days[days.length - 1] }, ...(uids ? { memberUid: { $in: uids } } : {}) })
    .toArray();
  const out = new Map<string, Map<string, MealEntryDoc>>();
  for (const r of rows) {
    let m = out.get(r.memberUid);
    if (!m) out.set(r.memberUid, (m = new Map()));
    m.set(r.date, r);
  }
  return out;
}

export function effectiveFlags(entry: MealEntryDoc | undefined, def: MealFlags): MealFlags {
  return entry ? { breakfast: entry.breakfast, lunch: entry.lunch, dinner: entry.dinner } : { ...def };
}

export interface DayRow {
  date: string;
  flags: MealFlags;
  points: MealPoints;
  pointsH: number;
  ratePoisha: number | null;
}

export interface MemberMonth {
  rows: DayRow[];
  pointsH: number;
  chargePoisha: number;
  mealTotals: Record<(typeof MEALS)[number], number>;
}

/** joinDate/upTo are inclusive YYYY-MM-DD bounds; days outside are ignored. */
export function memberMonth(ctx: MonthContext, entries: Map<string, MealEntryDoc> | undefined, bounds: { from?: string; upTo?: string } = {}): MemberMonth {
  const rows: DayRow[] = [];
  const mealTotals = { breakfast: 0, lunch: 0, dinner: 0 };
  for (const date of ctx.days) {
    if (bounds.from && date < bounds.from) continue;
    if (bounds.upTo && date > bounds.upTo) continue;
    const flags = effectiveFlags(entries?.get(date), ctx.settings.defaultMeal);
    const points = ctx.pointsByDate.get(date)!;
    const pointsH = dayPoints(flags, points);
    for (const m of MEALS) if (flags[m]) mealTotals[m] += 1;
    rows.push({ date, flags, points, pointsH, ratePoisha: ctx.dateRates.get(date) ?? ctx.monthRate });
  }
  return {
    rows,
    pointsH: rows.reduce((s, r) => s + r.pointsH, 0),
    chargePoisha: calcMonthlyCharge(rows.map((r) => ({ pointsH: r.pointsH, ratePoisha: r.ratePoisha }))),
    mealTotals,
  };
}

export function userJoinDate(u: Pick<UserDoc, "createdAt">, tz: string): string {
  return formatInTimeZone(u.createdAt, tz, "yyyy-MM-dd");
}

export function currentMonth(tz: string): string {
  return todayInTz(tz).slice(0, 7);
}
