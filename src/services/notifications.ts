import type { ClientSession, ObjectId } from "mongodb";
import { col, isDuplicateKey } from "@/lib/mongodb";
import { emailConfigured, renderEmail, sendEmail } from "@/lib/email";
import { getSettings } from "@/services/settings";
import type { NotificationDoc, NotificationPrefs, UserDoc } from "@/models/types";

export type NotifyType =
  | "payment"
  | "low_balance"
  | "negative_balance"
  | "bazar_submitted"
  | "bazar_approved"
  | "bazar_rejected"
  | "bazar_voided"
  | "meal_override"
  | "meal_request"
  | "manager_changed"
  | "month_finalized";

const PREF_FOR: Record<NotifyType, keyof NotificationPrefs> = {
  payment: "payment",
  low_balance: "lowBalance",
  negative_balance: "lowBalance",
  bazar_submitted: "bazar",
  bazar_approved: "bazar",
  bazar_rejected: "bazar",
  bazar_voided: "bazar",
  meal_override: "mealOverride",
  meal_request: "mealOverride",
  manager_changed: "email",
  month_finalized: "email",
};

export interface NotifyInput {
  userUid: string;
  type: NotifyType;
  title: string;
  body: string;
  link?: string;
  dedupeKey?: string;
  sendEmail?: boolean;
}

/**
 * Stores the in-app notification (and an email outbox entry) — safe to call inside a transaction.
 * Actual email delivery happens AFTER commit via flushEmails(), so provider failures never affect money.
 * Returns false when a duplicate (same dedupeKey) was suppressed.
 */
export async function notify(input: NotifyInput, session?: ClientSession): Promise<boolean> {
  const settings = await getSettings();
  const users = await col<UserDoc>("users");
  const user = await users.findOne({ uid: input.userUid }, { session });
  if (!user) return false;
  const wantEmail =
    input.sendEmail !== false && settings.notifications.email && settings.notifications[PREF_FOR[input.type]];
  const doc: Omit<NotificationDoc, "_id"> = {
    userUid: input.userUid,
    type: input.type,
    title: input.title,
    body: input.body,
    link: input.link,
    read: false,
    dedupeKey: input.dedupeKey,
    emailStatus: wantEmail ? "pending" : "none",
    email: wantEmail
      ? {
          to: user.email,
          subject: `${settings.messName}: ${input.title}`,
          html: renderEmail({
            messName: settings.messName,
            title: input.title,
            lines: [input.body],
            ctaLabel: input.link ? "Open" : undefined,
            ctaPath: input.link,
          }),
        }
      : undefined,
    emailAttempts: 0,
    createdAt: new Date(),
  };
  const c = await col<NotificationDoc>("notifications");
  try {
    await c.insertOne(doc as NotificationDoc, { session });
    return true;
  } catch (e) {
    if (isDuplicateKey(e)) return false;
    throw e;
  }
}

/** Sends pending/failed emails. Never throws; failures are recorded for retry. */
export async function flushEmails(opts: { includeFailed?: boolean; limit?: number } = {}): Promise<{ sent: number; failed: number }> {
  let sent = 0;
  let failed = 0;
  try {
    const c = await col<NotificationDoc>("notifications");
    const statuses: NotificationDoc["emailStatus"][] = opts.includeFailed ? ["pending", "failed"] : ["pending"];
    const rows = await c
      .find({ emailStatus: { $in: statuses }, emailAttempts: { $lt: 5 } })
      .sort({ createdAt: 1 })
      .limit(opts.limit ?? 20)
      .toArray();
    for (const n of rows) {
      if (!n.email) continue;
      if (!emailConfigured()) {
        await c.updateOne({ _id: n._id }, { $set: { emailStatus: "failed", emailError: "Email provider not configured" } });
        failed++;
        continue;
      }
      try {
        await sendEmail(n.email.to, n.email.subject, n.email.html);
        await c.updateOne({ _id: n._id }, { $set: { emailStatus: "sent" }, $unset: { emailError: "" }, $inc: { emailAttempts: 1 } });
        sent++;
      } catch (e) {
        await c.updateOne(
          { _id: n._id },
          { $set: { emailStatus: "failed", emailError: e instanceof Error ? e.message.slice(0, 200) : "send failed" }, $inc: { emailAttempts: 1 } },
        );
        failed++;
      }
    }
  } catch (e) {
    console.error("[email] flush failed", e instanceof Error ? e.message : "unknown");
  }
  return { sent, failed };
}

export async function listNotifications(uid: string, page: number, limit: number) {
  const c = await col<NotificationDoc>("notifications");
  const [items, total, unread] = await Promise.all([
    c
      .find({ userUid: uid }, { projection: { email: 0 } })
      .sort({ createdAt: -1 })
      .skip((page - 1) * limit)
      .limit(limit)
      .toArray(),
    c.countDocuments({ userUid: uid }),
    c.countDocuments({ userUid: uid, read: false }),
  ]);
  return { items, total, unread };
}

export async function markRead(uid: string, ids: ObjectId[] | "all"): Promise<number> {
  const c = await col<NotificationDoc>("notifications");
  const filter = ids === "all" ? { userUid: uid, read: false } : { userUid: uid, _id: { $in: ids } };
  const r = await c.updateMany(filter, { $set: { read: true } });
  return r.modifiedCount;
}
