import { fromZonedTime, formatInTimeZone } from "date-fns-tz";

export interface CutoffConfig {
  /** How many days before the meal date the window opens (default 1 = previous day). */
  openDaysBefore: number;
  /** "HH:mm" in mess timezone, default 21:00 */
  openTime: string;
  /** "HH:mm" in mess timezone on the meal date, default 06:00 */
  closeTime: string;
}

export const DEFAULT_CUTOFF: CutoffConfig = { openDaysBefore: 1, openTime: "21:00", closeTime: "06:00" };
export const DEFAULT_NEXT_MONTH_PLANNING_TIME = "20:30";

export type WindowStatus = "upcoming" | "open" | "closed";

export interface MealWindow {
  open: Date;
  close: Date;
}

export interface PlanningWindow {
  open: boolean;
  currentMonth: string;
  nextMonth: string;
  opensAt: Date;
}

function shiftDate(date: string, days: number): string {
  const [y, m, d] = date.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  return dt.toISOString().slice(0, 10);
}

export function addMonths(month: string, delta: number): string {
  const [y, m] = month.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1 + delta, 1));
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, "0")}`;
}

export function getMealWindow(date: string, tz: string, cfg: CutoffConfig = DEFAULT_CUTOFF): MealWindow {
  const openDate = shiftDate(date, -cfg.openDaysBefore);
  return {
    open: fromZonedTime(`${openDate}T${cfg.openTime}:00`, tz),
    close: fromZonedTime(`${date}T${cfg.closeTime}:00`, tz),
  };
}

export function windowStatus(now: Date, date: string, tz: string, cfg: CutoffConfig = DEFAULT_CUTOFF): WindowStatus {
  const w = getMealWindow(date, tz, cfg);
  if (now < w.open) return "upcoming";
  if (now >= w.close) return "closed";
  return "open";
}

/**
 * Next-month planning opens on the LAST day of the current month at `planningTime` (default "20:30")
 * in the mess timezone.
 */
export function planningOpen(now: Date, tz: string, planningTime = DEFAULT_NEXT_MONTH_PLANNING_TIME): PlanningWindow {
  const today = todayInTz(tz, now);
  const curMonth = today.slice(0, 7);
  const days = daysOfMonth(curMonth);
  const lastDay = days[days.length - 1];
  const nextMonth = addMonths(curMonth, 1);
  const time = /^([01]\d|2[0-3]):[0-5]\d$/.test(planningTime) ? planningTime : DEFAULT_NEXT_MONTH_PLANNING_TIME;
  const opensAt = fromZonedTime(`${lastDay}T${time}:00`, tz);
  return {
    open: today === lastDay && now >= opensAt,
    currentMonth: curMonth,
    nextMonth,
    opensAt,
  };
}

/**
 * Members can change a meal while the normal cutoff window is open OR during the last-day planning
 * window (`planningOpen`) for any date in `nextMonth` whose own close cutoff has not passed.
 */
export function editableByMember(
  now: Date,
  date: string,
  tz: string,
  cfg: CutoffConfig = DEFAULT_CUTOFF,
  planningTime = DEFAULT_NEXT_MONTH_PLANNING_TIME,
): boolean {
  const st = windowStatus(now, date, tz, cfg);
  if (st === "open") return true;
  if (st === "closed") return false;
  const p = planningOpen(now, tz, planningTime);
  return p.open && date.slice(0, 7) === p.nextMonth;
}

/**
 * Members can change a meal only while the window is open. Dates whose window has not yet opened are
 * also editable once it opens; "upcoming" is NOT editable (spec: opens previous day 9 PM).
 */
export function canMemberModify(now: Date, date: string, tz: string, cfg: CutoffConfig = DEFAULT_CUTOFF): boolean {
  return windowStatus(now, date, tz, cfg) === "open";
}

export function todayInTz(tz: string, now: Date = new Date()): string {
  return formatInTimeZone(now, tz, "yyyy-MM-dd");
}

export function monthOf(date: string): string {
  return date.slice(0, 7);
}

export function daysOfMonth(month: string): string[] {
  const [y, m] = month.split("-").map(Number);
  const n = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return Array.from({ length: n }, (_, i) => `${month}-${String(i + 1).padStart(2, "0")}`);
}

export function dayName(date: string): string {
  const [y, m, d] = date.split("-").map(Number);
  return ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][new Date(Date.UTC(y, m - 1, d)).getUTCDay()];
}

export const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;
export const DATE_RE = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
