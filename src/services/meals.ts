import { ObjectId, type AnyBulkWriteOperation } from "mongodb";
import { col, withTx } from "@/lib/mongodb";
import { ApiError } from "@/lib/api";
import { getSettings } from "@/services/settings";
import { audit, type Actor } from "@/services/audit";
import { notify, flushEmails } from "@/services/notifications";
import { evaluateLowBalances } from "@/services/accounting";
import {
  currentMonth,
  loadMealCalcInputs,
  loadMonthContext,
  memberMonth,
  userJoinDate,
  type RateOverride,
} from "@/services/mealCalc";
import {
  daysOfMonth,
  editableByMember,
  getMealWindow,
  planningOpen,
  todayInTz,
  windowStatus,
} from "@/lib/domain/cutoff";
import { resolveMemberDayStatus, type StandingMealDefault } from "@/lib/domain/mealStatus";
import { MEALS, type Meal, type MealFlags, type MealPoints } from "@/lib/domain/points";
import { formatBdt } from "@/lib/domain/money";
import { isStaff } from "@/lib/permissions";
import { assertMonthNotPurged } from "@/lib/purge-guard";
import type {
  DailyMealSettingDoc,
  MealEntryDoc,
  MealRequestDoc,
  MemberDailyPointDoc,
  MemberMealDefaultDoc,
  MemberPointProfileDoc,
  MonthlyMealSettingDoc,
  MonthlyReportDoc,
  MonthlySummaryDoc,
  PurgedMonthDoc,
  RateDoc,
  UserDoc,
} from "@/models/types";

const MAX_OPS = 400;

export interface ChangeInput {
  memberUids: string[];
  dates: string[];
  meals: Partial<MealFlags>;
  reason?: string;
}

export interface ChangeResult {
  memberUid: string;
  date: string;
  status: "changed" | "unchanged" | "rejected";
  code?: string;
  message?: string;
}

async function isFinalized(month: string): Promise<boolean> {
  return !!(await (await col<MonthlyReportDoc>("monthly_reports")).findOne({ month, status: "finalized" }));
}

/**
 * Applies explicit per-date meal ON/OFF exceptions. Stores ONLY sessions passed in `input.meals`
 * so unset sessions keep following `member_meal_defaults` / `settings.defaultMeal`.
 */
export async function changeMeals(
  actor: Actor,
  input: ChangeInput,
  opts: { viaRequestId?: ObjectId } = {},
): Promise<ChangeResult[]> {
  const settings = await getSettings();
  const tz = settings.timezone;
  const staff = isStaff(actor.role);
  const now = new Date();
  const meals = Object.fromEntries(
    Object.entries(input.meals).filter(([k, v]) => (MEALS as readonly string[]).includes(k) && typeof v === "boolean"),
  ) as Partial<MealFlags>;
  if (Object.keys(meals).length === 0) throw new ApiError(400, "NO_MEALS", "Choose at least one meal to change");
  const uids = [...new Set(input.memberUids)];
  const dates = [...new Set(input.dates)].sort();
  if (uids.length * dates.length > MAX_OPS) throw new ApiError(400, "TOO_MANY", `Too many changes at once (max ${MAX_OPS})`);
  if (!staff && (uids.length !== 1 || uids[0] !== actor.uid)) {
    throw new ApiError(403, "FORBIDDEN", "You can only change your own meals");
  }

  const users = await (await col<UserDoc>("users")).find({ uid: { $in: uids } }).toArray();
  const userMap = new Map(users.map((u) => [u.uid, u]));
  for (const u of uids) {
    const doc = userMap.get(u);
    if (!doc) throw new ApiError(404, "NOT_FOUND", "Member not found");
    if (doc.status !== "active" && !staff) throw new ApiError(403, "ACCOUNT_SUSPENDED", "Account suspended");
  }

  const results: ChangeResult[] = [];
  const finalizedCache = new Map<string, boolean>();
  const monthsNeeded = [...new Set(dates.map((d) => d.slice(0, 7)))];
  await assertMonthNotPurged(monthsNeeded);
  for (const m of monthsNeeded) finalizedCache.set(m, await isFinalized(m));

  const maxDate = dates[dates.length - 1];
  const entryCol = await col<MealEntryDoc>("meal_entries");
  const [entryDocs, standingDocs] = await Promise.all([
    entryCol.find({ memberUid: { $in: uids }, date: { $in: dates } }).toArray(),
    (await col<MemberMealDefaultDoc>("member_meal_defaults"))
      .find({ memberUid: { $in: uids }, effectiveFrom: { $lte: maxDate } })
      .sort({ effectiveFrom: 1, setAt: 1 })
      .toArray(),
  ]);
  const existing = new Map<string, MealEntryDoc>(entryDocs.map((e) => [`${e.memberUid}|${e.date}`, e]));
  const standingByUid = new Map<string, StandingMealDefault[]>();
  for (const s of standingDocs) {
    let list = standingByUid.get(s.memberUid);
    if (!list) standingByUid.set(s.memberUid, (list = []));
    list.push({ effectiveFrom: s.effectiveFrom, flags: s.flags, setAt: s.setAt });
  }

  const ops: AnyBulkWriteOperation<MealEntryDoc>[] = [];
  const auditRows: { uid: string; date: string; before: MealFlags; after: MealFlags; late: boolean }[] = [];

  for (const uid of uids) {
    const standing = standingByUid.get(uid) ?? [];
    for (const date of dates) {
      if (finalizedCache.get(date.slice(0, 7))) {
        results.push({ memberUid: uid, date, status: "rejected", code: "MONTH_FINALIZED", message: "Month is finalized" });
        continue;
      }
      const open = editableByMember(now, date, tz, settings.cutoff, settings.nextMonthPlanningTime);
      const late = !open;
      if (!staff && !open) {
        const st = windowStatus(now, date, tz, settings.cutoff);
        results.push({
          memberUid: uid,
          date,
          status: "rejected",
          code: st === "upcoming" ? "NOT_OPEN_YET" : "CUTOFF_PASSED",
          message: st === "upcoming" ? "Changes for this date are not open yet" : "Cutoff passed. Request an exception from the Manager.",
        });
        continue;
      }
      if (staff && late && !(input.reason && input.reason.trim().length >= 3) && !opts.viaRequestId) {
        results.push({ memberUid: uid, date, status: "rejected", code: "REASON_REQUIRED", message: "A reason is required for changes outside the cutoff window" });
        continue;
      }

      const prevResolved = resolveMemberDayStatus(date, existing.get(`${uid}|${date}`), standing, settings.defaultMeal);
      const prev = prevResolved.flags;
      const next: MealFlags = { ...prev, ...meals };
      const allSameFlag = MEALS.every((m) => prev[m] === next[m]);
      const alreadyExplicit = MEALS.every((m) => meals[m] === undefined || prevResolved.sources[m] === "explicit");
      if (allSameFlag && alreadyExplicit) {
        results.push({ memberUid: uid, date, status: "unchanged" });
        continue;
      }

      // Store ONLY the changed/explicitly passed sessions
      ops.push({
        updateOne: {
          filter: { memberUid: uid, date },
          update: {
            $set: { ...meals, updatedBy: actor.uid, updatedAt: now, late },
            $setOnInsert: { memberUid: uid, date },
          },
          upsert: true,
        },
      });
      auditRows.push({ uid, date, before: prev, after: next, late });
      results.push({ memberUid: uid, date, status: "changed" });
    }
  }

  if (ops.length) {
    await entryCol.bulkWrite(ops, { ordered: false });
    const logs = await col("audit_logs");
    await logs.insertMany(
      auditRows.map((r) => ({
        actorUid: actor.uid,
        actorName: actor.name,
        actorRole: actor.role,
        action: r.uid === actor.uid ? "meal.self_change" : "meal.manager_change",
        targetType: "meal_entry",
        targetId: `${r.uid}|${r.date}`,
        subjectUid: r.uid,
        before: r.before,
        after: r.after,
        reason: input.reason ?? (r.late ? "Late change" : undefined),
        ip: actor.ip,
        createdAt: new Date(),
      })),
    );
    if (staff) {
      const others = [...new Set(auditRows.map((r) => r.uid).filter((u) => u !== actor.uid))];
      for (const u of others) {
        const n = auditRows.filter((r) => r.uid === u).length;
        await notify({
          userUid: u,
          type: "meal_override",
          title: "Your meals were updated",
          body: `${actor.name} changed your meal status for ${n} date(s).${input.reason ? ` Reason: ${input.reason}` : ""}`,
          link: "/meals",
        });
      }
      await flushEmails();
    }
  }
  return results;
}

/* ------------------------------ standing meal status ------------------------------ */

async function findClearableExceptions(
  memberUid: string,
  effectiveFrom: string,
  sessions: Meal[],
): Promise<{ docs: MealEntryDoc[]; count: number }> {
  const [finalizedReports, purgedDocs, candidateDocs] = await Promise.all([
    (await col<MonthlyReportDoc>("monthly_reports")).find({ status: "finalized" }, { projection: { month: 1 } }).toArray(),
    (await col<PurgedMonthDoc>("purged_months")).find({}, { projection: { month: 1 } }).toArray(),
    (await col<MealEntryDoc>("meal_entries"))
      .find({
        memberUid,
        date: { $gte: effectiveFrom },
        $or: sessions.map((m) => ({ [m]: { $exists: true } })),
      })
      .toArray(),
  ]);
  const lockedMonths = new Set([...finalizedReports.map((r) => r.month), ...purgedDocs.map((p) => p.month)]);
  const docs = candidateDocs.filter((d) => !lockedMonths.has(d.date.slice(0, 7)));
  return { docs, count: docs.length };
}

export async function previewStandingExceptions(actor: Actor, memberUid: string, effectiveFrom: string, meals: Partial<MealFlags>) {
  if (!isStaff(actor.role) && memberUid !== actor.uid) {
    throw new ApiError(403, "FORBIDDEN", "You can only preview your own meals");
  }
  const sessions = MEALS.filter((m) => typeof meals[m] === "boolean");
  if (sessions.length === 0) throw new ApiError(400, "NO_MEALS", "Choose at least one meal");
  const { count } = await findClearableExceptions(memberUid, effectiveFrom, sessions);
  return { count };
}

export async function setStandingMealDefault(
  actor: Actor,
  input: { memberUid: string; effectiveFrom: string; meals: Partial<MealFlags>; clearExceptions?: boolean; reason?: string },
) {
  const settings = await getSettings();
  const tz = settings.timezone;
  const staff = isStaff(actor.role);
  const now = new Date();
  const meals = Object.fromEntries(
    Object.entries(input.meals).filter(([k, v]) => (MEALS as readonly string[]).includes(k) && typeof v === "boolean"),
  ) as Partial<MealFlags>;
  const sessions = Object.keys(meals) as Meal[];
  if (sessions.length === 0) throw new ApiError(400, "NO_MEALS", "Choose at least one meal");
  if (!staff && input.memberUid !== actor.uid) {
    throw new ApiError(403, "FORBIDDEN", "You can only change your own standing meal status");
  }

  const user = await (await col<UserDoc>("users")).findOne({ uid: input.memberUid });
  if (!user) throw new ApiError(404, "NOT_FOUND", "Member not found");
  if (user.status !== "active" && !staff) throw new ApiError(403, "ACCOUNT_SUSPENDED", "Account suspended");

  const month = input.effectiveFrom.slice(0, 7);
  await assertMonthNotPurged(month);
  if (await isFinalized(month)) {
    throw new ApiError(409, "MONTH_FINALIZED", "Finalized months cannot be changed");
  }

  const editable = editableByMember(now, input.effectiveFrom, tz, settings.cutoff, settings.nextMonthPlanningTime);
  if (!staff && !editable) {
    const st = windowStatus(now, input.effectiveFrom, tz, settings.cutoff);
    throw new ApiError(
      400,
      st === "upcoming" ? "NOT_OPEN_YET" : "CUTOFF_PASSED",
      st === "upcoming"
        ? "Standing defaults can only be set starting on an editable date"
        : "Cutoff passed for that start date",
    );
  }
  if (staff && !editable && !(input.reason && input.reason.trim().length >= 3)) {
    throw new ApiError(400, "REASON_REQUIRED", "A reason is required when setting a standing rule outside the cutoff window");
  }

  const dCol = await col<MemberMealDefaultDoc>("member_meal_defaults");
  const prevDoc = await dCol.findOne({ memberUid: input.memberUid, effectiveFrom: input.effectiveFrom });
  const setFlags: Record<string, unknown> = { setBy: actor.uid, setAt: now };
  if (input.reason) setFlags.reason = input.reason.trim();
  for (const m of sessions) setFlags[`flags.${m}`] = meals[m];

  await dCol.updateOne(
    { memberUid: input.memberUid, effectiveFrom: input.effectiveFrom },
    { $set: setFlags, $setOnInsert: { memberUid: input.memberUid, effectiveFrom: input.effectiveFrom } },
    { upsert: true },
  );

  let clearedCount = 0;
  if (input.clearExceptions) {
    const { docs } = await findClearableExceptions(input.memberUid, input.effectiveFrom, sessions);
    if (docs.length > 0) {
      const eCol = await col<MealEntryDoc>("meal_entries");
      const unsetSpec = Object.fromEntries(sessions.map((m) => [m, "" as const])) as Record<string, "">;
      const ids = docs.map((d) => d._id);
      await eCol.updateMany({ _id: { $in: ids } }, { $unset: unsetSpec });
      await eCol.deleteMany({
        _id: { $in: ids },
        breakfast: { $exists: false },
        lunch: { $exists: false },
        dinner: { $exists: false },
      });
      clearedCount = docs.length;
    }
  }

  await audit(actor, {
    action: input.memberUid === actor.uid ? "meal.standing_self" : "meal.standing_manager",
    targetType: "member_meal_default",
    targetId: `${input.memberUid}|${input.effectiveFrom}`,
    subjectUid: input.memberUid,
    before: prevDoc?.flags ?? null,
    after: { effectiveFrom: input.effectiveFrom, flags: meals, clearedExceptions: clearedCount },
    reason: input.reason,
  });

  return { effectiveFrom: input.effectiveFrom, clearedCount };
}

/* ------------------------------ exception requests ------------------------------ */

export async function createRequest(actor: Actor, input: { date: string; meals: Partial<MealFlags>; reason: string }) {
  await assertMonthNotPurged(input.date.slice(0, 7));
  const settings = await getSettings();
  const now = new Date();
  if (editableByMember(now, input.date, settings.timezone, settings.cutoff, settings.nextMonthPlanningTime)) {
    throw new ApiError(400, "USE_DIRECT", "This date is still editable — change it directly");
  }
  const st = windowStatus(now, input.date, settings.timezone, settings.cutoff);
  if (st !== "closed") throw new ApiError(400, "NOT_OPEN_YET", "You can only request an exception after the cutoff passes");
  const today = todayInTz(settings.timezone, now);
  const age = (Date.parse(today) - Date.parse(input.date)) / 86_400_000;
  if (age > 31) throw new ApiError(400, "TOO_OLD", "Requests are limited to the last 31 days");
  if (await isFinalized(input.date.slice(0, 7))) throw new ApiError(409, "MONTH_FINALIZED", "Month is finalized");
  const c = await col<MealRequestDoc>("meal_requests");
  const dup = await c.findOne({ memberUid: actor.uid, date: input.date, status: "pending" });
  if (dup) throw new ApiError(409, "DUPLICATE", "You already have a pending request for this date");
  const doc = { memberUid: actor.uid, memberName: actor.name, date: input.date, meals: input.meals, reason: input.reason, status: "pending", createdAt: new Date() } as MealRequestDoc;
  const r = await c.insertOne(doc);
  await audit(actor, { action: "meal.exception_request", targetType: "meal_request", targetId: String(r.insertedId), subjectUid: actor.uid, after: { date: input.date, meals: input.meals }, reason: input.reason });
  const managerUid = settings.managerUid;
  if (managerUid)
    await notify({ userUid: managerUid, type: "meal_request", title: "Meal exception request", body: `${actor.name} requested a meal change for ${input.date}: ${input.reason}`, link: "/meals?tab=requests" });
  await flushEmails();
  return { id: r.insertedId };
}

export async function listRequests(actor: Actor, status?: string) {
  const c = await col<MealRequestDoc>("meal_requests");
  const filter: Record<string, unknown> = isStaff(actor.role) ? {} : { memberUid: actor.uid };
  if (status && ["pending", "approved", "rejected"].includes(status)) filter.status = status;
  return c.find(filter).sort({ createdAt: -1 }).limit(100).toArray();
}

export async function decideRequest(actor: Actor, id: ObjectId, action: "approve" | "reject", note?: string) {
  const c = await col<MealRequestDoc>("meal_requests");
  const existing = await c.findOne({ _id: id, status: "pending" });
  if (!existing) throw new ApiError(404, "NOT_FOUND", "Pending request not found");
  await assertMonthNotPurged(existing.date.slice(0, 7));
  const req = await c.findOneAndUpdate({ _id: id, status: "pending" }, { $set: { status: action === "approve" ? "approved" : "rejected", decidedBy: actor.uid, decidedAt: new Date(), decisionNote: note } }, { returnDocument: "before" });
  if (!req) throw new ApiError(404, "NOT_FOUND", "Pending request not found");
  if (action === "approve") {
    const res = await changeMeals(actor, { memberUids: [req.memberUid], dates: [req.date], meals: req.meals, reason: `Approved exception: ${req.reason}` }, { viaRequestId: id });
    if (res[0]?.status === "rejected") {
      await c.updateOne({ _id: id }, { $set: { status: "pending" }, $unset: { decidedBy: "", decidedAt: "" } });
      throw new ApiError(409, res[0].code ?? "REJECTED", res[0].message ?? "Could not apply change");
    }
  }
  await audit(actor, { action: `meal.exception_${action}`, targetType: "meal_request", targetId: String(id), subjectUid: req.memberUid, after: { date: req.date, meals: req.meals }, reason: note });
  await notify({ userUid: req.memberUid, type: "meal_override", title: `Meal request ${action === "approve" ? "approved" : "rejected"}`, body: `Your request for ${req.date} was ${action === "approve" ? "approved" : "rejected"}.${note ? ` ${note}` : ""}`, link: "/meals" });
  await flushEmails();
}

/* ------------------------------ meal list / sheet ------------------------------ */

export async function getMemberDays(actor: Actor, memberUid: string, month: string) {
  const settings = await getSettings();
  const now = new Date();
  const planning = planningOpen(now, settings.timezone, settings.nextMonthPlanningTime);
  const purged = await (await col<PurgedMonthDoc>("purged_months")).findOne({ month });
  if (purged) {
    const rep = await (await col<MonthlyReportDoc>("monthly_reports")).findOne({ month });
    const mSnap = rep?.snapshot.members.find((m) => m.uid === memberUid);
    return {
      month,
      finalized: true,
      purged: true,
      ratePoisha: purged.totals.ratePoisha,
      days: [],
      ownPointsH: mSnap?.pointsH ?? 0,
      guestPointsH: 0,
      totalPointsH: mSnap?.pointsH ?? 0,
      chargePoisha: mSnap?.chargePoisha ?? 0,
      mealTotals: { breakfast: 0, lunch: 0, dinner: 0 },
      guestTotals: { breakfast: 0, lunch: 0, dinner: 0 },
      customPointsUsed: false,
      planning,
    };
  }
  const [ctx, inputs] = await Promise.all([loadMonthContext(month, settings), loadMealCalcInputs(month, [memberUid])]);
  const mm = memberMonth(ctx, inputs, memberUid);
  void actor;
  return {
    month,
    finalized: ctx.finalized,
    ratePoisha: ctx.monthRate,
    customPointsUsed: mm.customPointsUsed,
    planning: {
      open: planning.open,
      currentMonth: planning.currentMonth,
      nextMonth: planning.nextMonth,
      opensAt: planning.opensAt,
    },
    days: mm.rows.map((r) => {
      const w = getMealWindow(r.date, settings.timezone, settings.cutoff);
      const st = windowStatus(now, r.date, settings.timezone, settings.cutoff);
      const editable = !ctx.finalized && editableByMember(now, r.date, settings.timezone, settings.cutoff, settings.nextMonthPlanningTime);
      return {
        date: r.date,
        flags: r.flags,
        sources: r.sources,
        points: r.points,
        guestCounts: r.guestCounts,
        guestPoints: r.guestPoints,
        ownPointsH: r.ownPointsH,
        guestPointsH: r.guestPointsH,
        pointsH: r.pointsH,
        status: st,
        editableByMember: editable,
        opensAt: w.open,
        closesAt: w.close,
        ratePoisha: r.ratePoisha,
      };
    }),
    ownPointsH: mm.ownPointsH,
    guestPointsH: mm.guestPointsH,
    totalPointsH: mm.pointsH,
    chargePoisha: mm.chargePoisha,
    mealTotals: mm.mealTotals,
    guestTotals: mm.guestTotals,
  };
}

export interface SheetRow {
  uid: string;
  name: string;
  cells: Record<string, { b: boolean; l: boolean; d: boolean; guests: number; pointsH: number }>;
  totalPointsH: number;
  guestPointsH: number;
  chargePoisha: number;
  customPointsUsed: boolean;
}

export async function getMealSheet(month: string, onlyUid?: string, rateOverride?: RateOverride) {
  const settings = await getSettings();
  const purged = !rateOverride ? await (await col<PurgedMonthDoc>("purged_months")).findOne({ month }) : null;
  if (purged) {
    const rep = await (await col<MonthlyReportDoc>("monthly_reports")).findOne({ month });
    const members = rep?.snapshot.members ?? purged.memberClosing.map((m) => ({ uid: m.uid, name: m.name, pointsH: 0, chargePoisha: 0 }));
    const filtered = onlyUid ? members.filter((m) => m.uid === onlyUid) : members;
    return {
      month,
      days: [] as string[],
      finalized: true,
      purged: true,
      purgedAt: purged.purgedAt,
      ratePoisha: purged.totals.ratePoisha ?? rep?.snapshot.ratePoisha ?? null,
      dateRates: rep?.snapshot.dateRates ?? {},
      messName: settings.messName,
      rows: filtered.map((m) => ({ uid: m.uid, name: m.name, cells: {}, totalPointsH: m.pointsH, guestPointsH: 0, chargePoisha: m.chargePoisha, customPointsUsed: false })),
      totalPointsH: filtered.reduce((s, r) => s + r.pointsH, 0),
      totalChargePoisha: filtered.reduce((s, r) => s + r.chargePoisha, 0),
    };
  }
  const ctx = await loadMonthContext(month, settings, rateOverride);
  const userQ = onlyUid ? { uid: onlyUid } : {};
  const users = await (await col<UserDoc>("users")).find(userQ).sort({ name: 1 }).limit(500).toArray();
  const lastDay = ctx.days[ctx.days.length - 1];
  const joined = users.filter((u) => userJoinDate(u, settings.timezone) <= lastDay);
  const uids = joined.map((u) => u.uid);
  const inputs = await loadMealCalcInputs(month, uids);

  let rows: SheetRow[];
  if (ctx.finalized) {
    const sums = await (await col<MonthlySummaryDoc>("monthly_meal_summaries")).find({ month }).toArray();
    const sm = new Map(sums.map((s) => [s.memberUid, s]));
    rows = joined.map((u) => {
      const mm = memberMonth(ctx, inputs, u.uid, { from: userJoinDate(u, settings.timezone) });
      return toRow(u, mm.rows, sm.get(u.uid)?.pointsH ?? mm.pointsH, mm.guestPointsH, sm.get(u.uid)?.chargePoisha ?? mm.chargePoisha, mm.customPointsUsed);
    });
  } else {
    rows = joined.map((u) => {
      const mm = memberMonth(ctx, inputs, u.uid, { from: userJoinDate(u, settings.timezone) });
      return toRow(u, mm.rows, mm.pointsH, mm.guestPointsH, mm.chargePoisha, mm.customPointsUsed);
    });
  }
  return {
    month,
    days: ctx.days,
    finalized: ctx.finalized,
    purged: false,
    ratePoisha: ctx.monthRate,
    dateRates: Object.fromEntries(ctx.dateRates),
    messName: settings.messName,
    rows,
    totalPointsH: rows.reduce((s, r) => s + r.totalPointsH, 0),
    totalChargePoisha: rows.reduce((s, r) => s + r.chargePoisha, 0),
  };
}

function toRow(
  u: UserDoc,
  rows: { date: string; flags: MealFlags; guestCounts: Record<Meal, number>; pointsH: number }[],
  totalPointsH: number,
  guestPointsH: number,
  chargePoisha: number,
  customPointsUsed: boolean,
): SheetRow {
  const cells: SheetRow["cells"] = {};
  for (const r of rows) {
    const g = r.guestCounts.breakfast + r.guestCounts.lunch + r.guestCounts.dinner;
    cells[r.date] = { b: r.flags.breakfast, l: r.flags.lunch, d: r.flags.dinner, guests: g, pointsH: r.pointsH };
  }
  return { uid: u.uid, name: u.name, cells, totalPointsH, guestPointsH, chargePoisha, customPointsUsed };
}

/* ------------------------------ points configuration ------------------------------ */

export async function setMonthlyPoints(actor: Actor, month: string, points: Partial<MealPoints>) {
  await assertMonthNotPurged(month);
  if (await isFinalized(month)) throw new ApiError(409, "MONTH_FINALIZED", "Month is finalized. Reopen it first.");
  const c = await col<MonthlyMealSettingDoc>("monthly_meal_settings");
  const before = await c.findOne({ month });
  await c.updateOne({ month }, { $set: { points, updatedBy: actor.uid, updatedAt: new Date() }, $setOnInsert: { month } }, { upsert: true });
  await audit(actor, { action: "meal_points.monthly", targetType: "monthly_meal_settings", targetId: month, before: before?.points, after: points });
  await evaluateLowBalances();
}

export async function setDailyPoints(actor: Actor, date: string, points: Partial<MealPoints> | null) {
  await assertMonthNotPurged(date.slice(0, 7));
  if (await isFinalized(date.slice(0, 7))) throw new ApiError(409, "MONTH_FINALIZED", "Month is finalized. Reopen it first.");
  const c = await col<DailyMealSettingDoc>("daily_meal_settings");
  const before = await c.findOne({ date });
  if (!points || Object.keys(points).length === 0) await c.deleteOne({ date });
  else await c.updateOne({ date }, { $set: { points, updatedBy: actor.uid, updatedAt: new Date() }, $setOnInsert: { date } }, { upsert: true });
  await audit(actor, { action: "meal_points.daily", targetType: "daily_meal_settings", targetId: date, before: before?.points, after: points });
  await evaluateLowBalances();
}

export async function getPointsConfig(month: string) {
  const days = daysOfMonth(month);
  const [monthly, daily] = await Promise.all([
    (await col<MonthlyMealSettingDoc>("monthly_meal_settings")).findOne({ month }),
    (await col<DailyMealSettingDoc>("daily_meal_settings")).find({ date: { $gte: days[0], $lte: days[days.length - 1] } }).toArray(),
  ]);
  return { monthly: monthly?.points ?? {}, daily: Object.fromEntries(daily.map((d) => [d.date, d.points])) };
}

export async function getMemberPointsConfig(month: string, memberUid?: string) {
  const days = daysOfMonth(month);
  const [profiles, daily] = await Promise.all([
    (await col<MemberPointProfileDoc>("member_point_profiles")).find(memberUid ? { memberUid } : {}).toArray(),
    (await col<MemberDailyPointDoc>("member_daily_points"))
      .find({ date: { $gte: days[0], $lte: days[days.length - 1] }, ...(memberUid ? { memberUid } : {}) })
      .sort({ date: 1 })
      .toArray(),
  ]);
  return {
    profiles: profiles.map((p) => ({ memberUid: p.memberUid, points: p.points, updatedAt: p.updatedAt })),
    daily: daily.map((d) => ({ _id: String(d._id), memberUid: d.memberUid, date: d.date, points: d.points })),
  };
}

export async function setMemberPointProfile(actor: Actor, memberUid: string, points: Partial<MealPoints> | null) {
  const user = await (await col<UserDoc>("users")).findOne({ uid: memberUid });
  if (!user) throw new ApiError(404, "NOT_FOUND", "Member not found");

  const c = await col<MemberPointProfileDoc>("member_point_profiles");
  const before = await c.findOne({ memberUid });
  const clean = points
    ? (Object.fromEntries(Object.entries(points).filter(([, v]) => typeof v === "number")) as Partial<MealPoints>)
    : {};

  if (Object.keys(clean).length === 0) {
    await c.deleteOne({ memberUid });
  } else {
    await c.updateOne(
      { memberUid },
      { $set: { points: clean, updatedBy: actor.uid, updatedAt: new Date() }, $setOnInsert: { memberUid } },
      { upsert: true },
    );
  }

  await audit(actor, {
    action: "meal_points.member_profile",
    targetType: "member_point_profile",
    targetId: memberUid,
    subjectUid: memberUid,
    before: before?.points ?? null,
    after: Object.keys(clean).length ? clean : null,
  });
  await evaluateLowBalances([memberUid]);
}

export async function setMemberDailyPoints(actor: Actor, memberUid: string, date: string, points: Partial<MealPoints> | null) {
  const user = await (await col<UserDoc>("users")).findOne({ uid: memberUid });
  if (!user) throw new ApiError(404, "NOT_FOUND", "Member not found");
  const month = date.slice(0, 7);
  await assertMonthNotPurged(month);
  if (await isFinalized(month)) throw new ApiError(409, "MONTH_FINALIZED", "Month is finalized. Reopen it first.");

  const c = await col<MemberDailyPointDoc>("member_daily_points");
  const before = await c.findOne({ memberUid, date });
  const clean = points
    ? (Object.fromEntries(Object.entries(points).filter(([, v]) => typeof v === "number")) as Partial<MealPoints>)
    : {};

  if (Object.keys(clean).length === 0) {
    await c.deleteOne({ memberUid, date });
  } else {
    await c.updateOne(
      { memberUid, date },
      { $set: { points: clean, updatedBy: actor.uid, updatedAt: new Date() }, $setOnInsert: { memberUid, date } },
      { upsert: true },
    );
  }

  await audit(actor, {
    action: "meal_points.member_daily",
    targetType: "member_daily_point",
    targetId: `${memberUid}|${date}`,
    subjectUid: memberUid,
    before: before?.points ?? null,
    after: Object.keys(clean).length ? { date, points: clean } : null,
  });
  await evaluateLowBalances([memberUid]);
}

/* ------------------------------ rates ------------------------------ */

export async function getRates(month: string) {
  const c = await col<RateDoc>("meal_rate_history");
  const all = await c.find({ month }).sort({ setAt: -1 }).limit(100).toArray();
  return { active: all.filter((r) => r.active), history: all, finalized: await isFinalized(month) };
}

export async function setRate(actor: Actor, input: { month: string; ratePoisha: number; date?: string }) {
  if (input.date && input.date.slice(0, 7) !== input.month) throw new ApiError(400, "INVALID", "Date must belong to the month");
  await assertMonthNotPurged(input.month);
  if (await isFinalized(input.month)) throw new ApiError(409, "MONTH_FINALIZED", "Month is finalized. Reopen it first.");
  const now = new Date();
  await withTx(async (session, db) => {
    const c = db.collection<RateDoc>("meal_rate_history");
    const filter = { month: input.month, active: true, ...(input.date ? { date: input.date } : { date: { $exists: false } }) };
    const prev = await c.findOne(filter, { session });
    await c.updateMany(filter, { $set: { active: false, supersededAt: now } }, { session });
    await c.insertOne({ month: input.month, ...(input.date ? { date: input.date } : {}), ratePoisha: input.ratePoisha, active: true, setBy: actor.uid, setAt: now } as RateDoc, { session });
    await audit(actor, { action: input.date ? "meal_rate.date_set" : "meal_rate.set", targetType: "meal_rate", targetId: input.date ?? input.month, before: prev ? { ratePoisha: prev.ratePoisha } : null, after: { ratePoisha: input.ratePoisha } }, session);
  });
  await evaluateLowBalances();
}

export async function previewRate(month: string, ratePoisha: number, date?: string) {
  const current = await getMealSheet(month);
  const next = await getMealSheet(month, undefined, { ratePoisha, date });
  const cm = new Map(current.rows.map((r) => [r.uid, r.chargePoisha]));
  return {
    month,
    members: next.rows.map((r) => ({ uid: r.uid, name: r.name, pointsH: r.totalPointsH, currentChargePoisha: cm.get(r.uid) ?? 0, newChargePoisha: r.chargePoisha, deltaPoisha: r.chargePoisha - (cm.get(r.uid) ?? 0) })),
    currentTotalPoisha: current.totalChargePoisha,
    newTotalPoisha: next.totalChargePoisha,
  };
}

/* ------------------------------ finalize / reopen ------------------------------ */

export async function finalizeMonth(actor: Actor, month: string) {
  await assertMonthNotPurged(month);
  const settings = await getSettings();
  const today = todayInTz(settings.timezone);
  if (daysOfMonth(month).at(-1)! >= today) throw new ApiError(400, "MONTH_NOT_ENDED", "A month can be finalized only after it has ended");
  const sheet = await getMealSheet(month);
  if (sheet.finalized) throw new ApiError(409, "ALREADY_FINALIZED", "Month is already finalized");
  if (sheet.ratePoisha == null) throw new ApiError(400, "NO_RATE", "Set a monthly meal rate before finalizing");
  const now = new Date();
  await withTx(async (session, db) => {
    const reports = db.collection<MonthlyReportDoc>("monthly_reports");
    const snapshot = {
      ratePoisha: sheet.ratePoisha,
      dateRates: sheet.dateRates,
      totalPointsH: sheet.totalPointsH,
      totalChargePoisha: sheet.totalChargePoisha,
      members: sheet.rows.map((r) => ({ uid: r.uid, name: r.name, pointsH: r.totalPointsH, chargePoisha: r.chargePoisha })),
    };
    await reports.updateOne({ month }, { $set: { month, status: "finalized", finalizedAt: now, finalizedBy: actor.uid, snapshot }, $unset: { reopenedAt: "", reopenedBy: "", reopenReason: "" } }, { upsert: true, session });
    const sums = db.collection<MonthlySummaryDoc>("monthly_meal_summaries");
    await sums.deleteMany({ month }, { session });
    if (sheet.rows.length)
      await sums.insertMany(sheet.rows.map((r) => ({ month, memberUid: r.uid, memberName: r.name, pointsH: r.totalPointsH, chargePoisha: r.chargePoisha, finalizedAt: now }) as MonthlySummaryDoc), { session });
    await audit(actor, { action: "month.finalize", targetType: "monthly_report", targetId: month, after: { ratePoisha: sheet.ratePoisha, totalChargePoisha: sheet.totalChargePoisha, members: sheet.rows.length } }, session);
    for (const r of sheet.rows)
      await notify({ userUid: r.uid, type: "month_finalized", title: `${month} meal sheet finalized`, body: `Your meal charge for ${month} is ${formatBdt(r.chargePoisha)}.`, link: "/meal-sheet", dedupeKey: `final:${month}:${r.uid}:${now.getTime()}` }, session);
  });
  await flushEmails();
  await evaluateLowBalances();
  return { month, totalChargePoisha: sheet.totalChargePoisha };
}

export async function reopenMonth(actor: Actor, month: string, reason: string) {
  await assertMonthNotPurged(month);
  await withTx(async (session, db) => {
    const reports = db.collection<MonthlyReportDoc>("monthly_reports");
    const rep = await reports.findOne({ month, status: "finalized" }, { session });
    if (!rep) throw new ApiError(404, "NOT_FOUND", "Month is not finalized");
    await reports.updateOne({ month }, { $set: { status: "reopened", reopenedAt: new Date(), reopenedBy: actor.uid, reopenReason: reason } }, { session });
    await db.collection("monthly_meal_summaries").deleteMany({ month }, { session });
    await audit(actor, { action: "month.reopen", targetType: "monthly_report", targetId: month, before: rep.snapshot, reason }, session);
  });
  await evaluateLowBalances();
}

export async function getReport(month: string) {
  return (await col<MonthlyReportDoc>("monthly_reports")).findOne({ month });
}

export { currentMonth };
