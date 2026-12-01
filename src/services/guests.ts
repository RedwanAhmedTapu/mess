import { ObjectId } from "mongodb";
import { col } from "@/lib/mongodb";
import { ApiError } from "@/lib/api";
import { getSettings } from "@/services/settings";
import { audit, type Actor } from "@/services/audit";
import { notify, flushEmails } from "@/services/notifications";
import { evaluateLowBalances } from "@/services/accounting";
import { editableByMember, todayInTz, windowStatus } from "@/lib/domain/cutoff";
import type { Meal } from "@/lib/domain/points";
import { isStaff } from "@/lib/permissions";
import { assertMonthNotPurged } from "@/lib/purge-guard";
import type { GuestMealDoc, GuestRequestDoc, MonthlyReportDoc, UserDoc } from "@/models/types";

async function isFinalized(month: string): Promise<boolean> {
  return !!(await (await col<MonthlyReportDoc>("monthly_reports")).findOne({ month, status: "finalized" }));
}

export async function setGuestMeal(
  actor: Actor,
  input: { hostUid: string; date: string; meal: Meal; count: number; reason?: string },
  opts: { viaRequestId?: ObjectId } = {},
) {
  const settings = await getSettings();
  const tz = settings.timezone;
  const staff = isStaff(actor.role);
  const now = new Date();
  const month = input.date.slice(0, 7);

  if (!staff && input.hostUid !== actor.uid) {
    throw new ApiError(403, "FORBIDDEN", "You can only update your own guest meals");
  }
  await assertMonthNotPurged(month);
  if (await isFinalized(month)) {
    throw new ApiError(409, "MONTH_FINALIZED", "Month is finalized");
  }

  const host = await (await col<UserDoc>("users")).findOne({ uid: input.hostUid });
  if (!host) throw new ApiError(404, "NOT_FOUND", "Member not found");
  if (host.status !== "active" && !staff) throw new ApiError(403, "ACCOUNT_SUSPENDED", "Account suspended");

  const editable = editableByMember(now, input.date, tz, settings.cutoff, settings.nextMonthPlanningTime);
  if (!staff && !editable) {
    const st = windowStatus(now, input.date, tz, settings.cutoff);
    throw new ApiError(
      400,
      st === "upcoming" ? "NOT_OPEN_YET" : "CUTOFF_PASSED",
      st === "upcoming" ? "Window not open yet. Send a guest request instead." : "Cutoff passed. Send a guest request instead.",
    );
  }
  if (staff && !editable && !(input.reason && input.reason.trim().length >= 3) && !opts.viaRequestId) {
    throw new ApiError(400, "REASON_REQUIRED", "A reason is required for guest meal changes outside the cutoff window");
  }

  const gCol = await col<GuestMealDoc>("guest_meals");
  const prev = await gCol.findOne({ hostUid: input.hostUid, date: input.date, meal: input.meal });
  const prevCount = prev?.count ?? 0;

  if (prevCount === input.count) {
    return { changed: false, count: input.count };
  }

  if (input.count === 0) {
    await gCol.deleteOne({ hostUid: input.hostUid, date: input.date, meal: input.meal });
  } else {
    await gCol.updateOne(
      { hostUid: input.hostUid, date: input.date, meal: input.meal },
      {
        $set: { count: input.count, updatedBy: actor.uid, updatedAt: now },
        $setOnInsert: { hostUid: input.hostUid, date: input.date, meal: input.meal },
      },
      { upsert: true },
    );
  }

  await audit(actor, {
    action: input.hostUid === actor.uid ? "guest.self_change" : "guest.manager_change",
    targetType: "guest_meal",
    targetId: `${input.hostUid}|${input.date}|${input.meal}`,
    subjectUid: input.hostUid,
    before: { date: input.date, meal: input.meal, count: prevCount },
    after: { date: input.date, meal: input.meal, count: input.count },
    reason: input.reason,
  });

  if (staff && input.hostUid !== actor.uid) {
    await notify({
      userUid: input.hostUid,
      type: "meal_override",
      title: "Guest meals updated",
      body: `${actor.name} updated your ${input.meal} guest count for ${input.date} from ${prevCount} to ${input.count}.${input.reason ? ` Reason: ${input.reason}` : ""}`,
      link: "/meals",
    });
    await flushEmails();
  }

  return { changed: true, count: input.count };
}

export async function createGuestRequest(
  actor: Actor,
  input: { date: string; meal: Meal; targetCount: number; reason: string },
) {
  const month = input.date.slice(0, 7);
  await assertMonthNotPurged(month);
  if (await isFinalized(month)) {
    throw new ApiError(409, "MONTH_FINALIZED", "Month is finalized");
  }
  const settings = await getSettings();
  const now = new Date();
  const editable = editableByMember(now, input.date, settings.timezone, settings.cutoff, settings.nextMonthPlanningTime);
  if (editable) {
    throw new ApiError(400, "USE_DIRECT", "This date is currently editable — update your guest count directly");
  }
  const today = todayInTz(settings.timezone, now);
  const age = (Date.parse(today) - Date.parse(input.date)) / 86_400_000;
  if (age > 31) throw new ApiError(400, "TOO_OLD", "Requests are limited to the last 31 days");

  const c = await col<GuestRequestDoc>("guest_requests");
  const dup = await c.findOne({ hostUid: actor.uid, date: input.date, meal: input.meal, status: "pending" });
  if (dup) throw new ApiError(409, "DUPLICATE", "You already have a pending guest request for this session");

  const r = await c.insertOne({
    hostUid: actor.uid,
    hostName: actor.name,
    date: input.date,
    meal: input.meal,
    targetCount: input.targetCount,
    reason: input.reason,
    status: "pending",
    createdAt: now,
  } as GuestRequestDoc);

  await audit(actor, {
    action: "guest.request_create",
    targetType: "guest_request",
    targetId: String(r.insertedId),
    subjectUid: actor.uid,
    after: { date: input.date, meal: input.meal, targetCount: input.targetCount },
    reason: input.reason,
  });

  if (settings.managerUid) {
    await notify({
      userUid: settings.managerUid,
      type: "meal_request",
      title: "Guest meal request",
      body: `${actor.name} requested ${input.targetCount} guest(s) for ${input.meal} on ${input.date}: ${input.reason}`,
      link: "/meals?tab=guests",
    });
  }
  await flushEmails();
  return { id: r.insertedId };
}

export async function listGuestRequests(actor: Actor, status?: string) {
  const c = await col<GuestRequestDoc>("guest_requests");
  const filter: Record<string, unknown> = isStaff(actor.role) ? {} : { hostUid: actor.uid };
  if (status && ["pending", "approved", "rejected"].includes(status)) filter.status = status;
  return c.find(filter).sort({ createdAt: -1 }).limit(100).toArray();
}

export async function decideGuestRequest(actor: Actor, id: ObjectId, action: "approve" | "reject", note?: string) {
  const c = await col<GuestRequestDoc>("guest_requests");
  const existing = await c.findOne({ _id: id, status: "pending" });
  if (!existing) throw new ApiError(404, "NOT_FOUND", "Pending guest request not found");
  await assertMonthNotPurged(existing.date.slice(0, 7));

  const req = await c.findOneAndUpdate(
    { _id: id, status: "pending" },
    {
      $set: {
        status: action === "approve" ? "approved" : "rejected",
        decidedBy: actor.uid,
        decidedAt: new Date(),
        decisionNote: note,
      },
    },
    { returnDocument: "before" },
  );
  if (!req) throw new ApiError(404, "NOT_FOUND", "Pending guest request not found");

  if (action === "approve") {
    try {
      await setGuestMeal(
        actor,
        {
          hostUid: req.hostUid,
          date: req.date,
          meal: req.meal,
          count: req.targetCount,
          reason: `Approved guest request: ${req.reason}`,
        },
        { viaRequestId: id },
      );
    } catch (e) {
      await c.updateOne({ _id: id }, { $set: { status: "pending" }, $unset: { decidedBy: "", decidedAt: "", decisionNote: "" } });
      throw e;
    }
  }

  await audit(actor, {
    action: `guest.request_${action}`,
    targetType: "guest_request",
    targetId: String(id),
    subjectUid: req.hostUid,
    after: { date: req.date, meal: req.meal, targetCount: req.targetCount },
    reason: note,
  });

  await notify({
    userUid: req.hostUid,
    type: "meal_override",
    title: `Guest request ${action === "approve" ? "approved" : "rejected"}`,
    body: `Your guest request (${req.targetCount} for ${req.meal} on ${req.date}) was ${action === "approve" ? "approved" : "rejected"}.${note ? ` ${note}` : ""}`,
    link: "/meals?tab=guests",
  });
  await flushEmails();
  await evaluateLowBalances([req.hostUid]);
}
