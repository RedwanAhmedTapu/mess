import { col } from "@/lib/mongodb";
import { getSettings } from "@/services/settings";
import { daysOfMonth, todayInTz } from "@/lib/domain/cutoff";
import {
  dayPoints,
  resolveGuestPoints,
  resolvePoints,
  MEALS,
  type Meal,
  type MealFlags,
  type MealPoints,
} from "@/lib/domain/points";
import {
  resolveMemberDayStatus,
  type SessionOrigin,
  type StandingMealDefault,
} from "@/lib/domain/mealStatus";
import { calcMonthlyCharge } from "@/lib/domain/charge";
import type {
  DailyMealSettingDoc,
  GuestMealDoc,
  MealEntryDoc,
  MemberDailyPointDoc,
  MemberMealDefaultDoc,
  MemberPointProfileDoc,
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
  guestPointsByDate: Map<string, MealPoints>;
  monthRate: number | null;
  dateRates: Map<string, number>;
  finalized: boolean;
}

export interface RateOverride {
  ratePoisha: number;
  date?: string;
}

export interface MealCalcInputs {
  entries: Map<string, Map<string, MealEntryDoc>>;
  standingDefaults: Map<string, StandingMealDefault[]>;
  pointProfiles: Map<string, Partial<MealPoints>>;
  memberDailyPoints: Map<string, Map<string, Partial<MealPoints>>>;
  guestMeals: Map<string, Map<string, Record<Meal, number>>>; // uid -> date -> counts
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
  const guestPointsByDate = new Map<string, MealPoints>();
  for (const d of days) {
    pointsByDate.set(d, resolvePoints(settings.points, monthly?.points, dailyPoints.get(d)));
    guestPointsByDate.set(d, resolveGuestPoints(settings.points, monthly?.points, dailyPoints.get(d), settings.guestPoints));
  }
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
  return {
    month,
    days,
    settings,
    monthlyPoints: monthly?.points ?? null,
    dailyPoints,
    pointsByDate,
    guestPointsByDate,
    monthRate,
    dateRates,
    finalized: !!report,
  };
}

/**
 * Loads all monthly inputs in bulk (no N+1):
 * explicit meal_entries, standing member_meal_defaults, per-member point profiles & daily overrides, and guest_meals.
 */
export async function loadMealCalcInputs(month: string, uids?: string[]): Promise<MealCalcInputs> {
  const days = daysOfMonth(month);
  const start = days[0];
  const end = days[days.length - 1];
  const uidFilter = uids ? { memberUid: { $in: uids } } : {};
  const hostFilter = uids ? { hostUid: { $in: uids } } : {};

  const [entryRows, standingRows, profileRows, memberDailyRows, guestRows] = await Promise.all([
    (await col<MealEntryDoc>("meal_entries")).find({ date: { $gte: start, $lte: end }, ...uidFilter }).toArray(),
    (await col<MemberMealDefaultDoc>("member_meal_defaults"))
      .find({ effectiveFrom: { $lte: end }, ...uidFilter })
      .sort({ effectiveFrom: 1, setAt: 1 })
      .toArray(),
    (await col<MemberPointProfileDoc>("member_point_profiles")).find(uidFilter).toArray(),
    (await col<MemberDailyPointDoc>("member_daily_points")).find({ date: { $gte: start, $lte: end }, ...uidFilter }).toArray(),
    (await col<GuestMealDoc>("guest_meals")).find({ date: { $gte: start, $lte: end }, ...hostFilter }).toArray(),
  ]);

  const entries = new Map<string, Map<string, MealEntryDoc>>();
  for (const r of entryRows) {
    let m = entries.get(r.memberUid);
    if (!m) entries.set(r.memberUid, (m = new Map()));
    m.set(r.date, r);
  }

  const standingDefaults = new Map<string, StandingMealDefault[]>();
  for (const s of standingRows) {
    let list = standingDefaults.get(s.memberUid);
    if (!list) standingDefaults.set(s.memberUid, (list = []));
    list.push({ effectiveFrom: s.effectiveFrom, flags: s.flags, setAt: s.setAt });
  }

  const pointProfiles = new Map<string, Partial<MealPoints>>(profileRows.map((p) => [p.memberUid, p.points]));

  const memberDailyPoints = new Map<string, Map<string, Partial<MealPoints>>>();
  for (const md of memberDailyRows) {
    let m = memberDailyPoints.get(md.memberUid);
    if (!m) memberDailyPoints.set(md.memberUid, (m = new Map()));
    m.set(md.date, md.points);
  }

  const guestMeals = new Map<string, Map<string, Record<Meal, number>>>();
  for (const g of guestRows) {
    let byDate = guestMeals.get(g.hostUid);
    if (!byDate) guestMeals.set(g.hostUid, (byDate = new Map()));
    let counts = byDate.get(g.date);
    if (!counts) byDate.set(g.date, (counts = { breakfast: 0, lunch: 0, dinner: 0 }));
    counts[g.meal] = g.count;
  }

  return { entries, standingDefaults, pointProfiles, memberDailyPoints, guestMeals };
}

export interface DayRow {
  date: string;
  flags: MealFlags;
  sources: Record<Meal, SessionOrigin>;
  points: MealPoints;
  guestCounts: Record<Meal, number>;
  guestPoints: MealPoints;
  ownPointsH: number;
  guestPointsH: number;
  pointsH: number;
  ratePoisha: number | null;
}

export interface MemberMonth {
  rows: DayRow[];
  ownPointsH: number;
  guestPointsH: number;
  pointsH: number;
  chargePoisha: number;
  mealTotals: Record<Meal, number>;
  guestTotals: Record<Meal, number>;
  customPointsUsed: boolean;
}

export function resolveMemberDay(ctx: MonthContext, inputs: MealCalcInputs, uid: string, date: string): DayRow {
  const status = resolveMemberDayStatus(
    date,
    inputs.entries.get(uid)?.get(date),
    inputs.standingDefaults.get(uid) ?? [],
    ctx.settings.defaultMeal,
  );
  const points = resolvePoints(
    ctx.settings.points,
    ctx.monthlyPoints,
    ctx.dailyPoints.get(date),
    inputs.pointProfiles.get(uid),
    inputs.memberDailyPoints.get(uid)?.get(date),
  );
  const guestCounts = inputs.guestMeals.get(uid)?.get(date) ?? { breakfast: 0, lunch: 0, dinner: 0 };
  const guestPoints = ctx.guestPointsByDate.get(date)!;
  const ownPointsH = dayPoints(status.flags, points);
  let guestPointsH = 0;
  for (const m of MEALS) guestPointsH += guestCounts[m] * guestPoints[m];

  return {
    date,
    flags: status.flags,
    sources: status.sources,
    points,
    guestCounts: { ...guestCounts },
    guestPoints,
    ownPointsH,
    guestPointsH,
    pointsH: ownPointsH + guestPointsH,
    ratePoisha: ctx.dateRates.get(date) ?? ctx.monthRate,
  };
}

/** joinDate/upTo are inclusive YYYY-MM-DD bounds; days outside are ignored. */
export function memberMonth(
  ctx: MonthContext,
  inputs: MealCalcInputs,
  uid: string,
  bounds: { from?: string; upTo?: string } = {},
): MemberMonth {
  const rows: DayRow[] = [];
  const mealTotals: Record<Meal, number> = { breakfast: 0, lunch: 0, dinner: 0 };
  const guestTotals: Record<Meal, number> = { breakfast: 0, lunch: 0, dinner: 0 };

  for (const date of ctx.days) {
    if (bounds.from && date < bounds.from) continue;
    if (bounds.upTo && date > bounds.upTo) continue;
    const row = resolveMemberDay(ctx, inputs, uid, date);
    for (const m of MEALS) {
      if (row.flags[m]) mealTotals[m] += 1;
      guestTotals[m] += row.guestCounts[m];
    }
    rows.push(row);
  }

  const ownPointsH = rows.reduce((s, r) => s + r.ownPointsH, 0);
  const guestPointsH = rows.reduce((s, r) => s + r.guestPointsH, 0);
  const pointsH = ownPointsH + guestPointsH;
  const hasProfile = Object.keys(inputs.pointProfiles.get(uid) ?? {}).length > 0;
  const hasDaily = (inputs.memberDailyPoints.get(uid)?.size ?? 0) > 0;

  return {
    rows,
    ownPointsH,
    guestPointsH,
    pointsH,
    chargePoisha: calcMonthlyCharge(rows.map((r) => ({ pointsH: r.pointsH, ratePoisha: r.ratePoisha }))),
    mealTotals,
    guestTotals,
    customPointsUsed: hasProfile || hasDaily,
  };
}

export function userJoinDate(u: Pick<UserDoc, "createdAt">, tz: string): string {
  return formatInTimeZone(u.createdAt, tz, "yyyy-MM-dd");
}

export function currentMonth(tz: string): string {
  return todayInTz(tz).slice(0, 7);
}
