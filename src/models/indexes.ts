import type { Db } from "mongodb";

/** Idempotent index creation; runs once per server instance. */
export async function ensureIndexes(db: Db): Promise<void> {
  await Promise.all([
    db.collection("users").createIndexes([
      { key: { uid: 1 }, unique: true },
      { key: { email: 1 } },
    ]),
    db.collection("manager_history").createIndex({ from: -1 }),
    db.collection("meal_entries").createIndexes([
      { key: { memberUid: 1, date: 1 }, unique: true },
      { key: { date: 1 } },
    ]),
    db.collection("member_meal_defaults").createIndex({ memberUid: 1, effectiveFrom: 1 }),
    db.collection("member_point_profiles").createIndex({ memberUid: 1 }, { unique: true }),
    db.collection("member_daily_points").createIndexes([
      { key: { memberUid: 1, date: 1 }, unique: true },
      { key: { date: 1 } },
    ]),
    db.collection("guest_meals").createIndexes([
      { key: { hostUid: 1, date: 1, meal: 1 }, unique: true },
      { key: { date: 1 } },
    ]),
    db.collection("guest_requests").createIndexes([
      { key: { status: 1, createdAt: -1 } },
      { key: { hostUid: 1, createdAt: -1 } },
      { key: { date: 1, status: 1 } },
    ]),
    db.collection("meal_requests").createIndexes([
      { key: { status: 1, createdAt: -1 } },
      { key: { memberUid: 1, createdAt: -1 } },
      { key: { date: 1, status: 1 } },
    ]),
    db.collection("monthly_meal_settings").createIndex({ month: 1 }, { unique: true }),
    db.collection("daily_meal_settings").createIndex({ date: 1 }, { unique: true }),
    db.collection("meal_rate_history").createIndexes([
      { key: { month: 1, active: 1 } },
      { key: { month: 1, date: 1, active: 1 } },
    ]),
    db.collection("monthly_reports").createIndex({ month: 1 }, { unique: true }),
    db.collection("monthly_meal_summaries").createIndexes([
      { key: { month: 1, memberUid: 1 }, unique: true },
      { key: { memberUid: 1 } },
    ]),
    db.collection("member_payments").createIndexes([
      { key: { memberUid: 1, paymentDate: -1 } },
      { key: { clientRequestId: 1 }, unique: true },
      { key: { paymentDate: -1 } },
      { key: { reversed: 1, paymentDate: 1 } },
    ]),
    db.collection("member_account_ledger").createIndexes([
      { key: { memberUid: 1, createdAt: -1 } },
      { key: { idempotencyKey: 1 }, unique: true },
      { key: { date: 1 } },
    ]),
    db.collection("fund_transactions").createIndexes([
      { key: { date: -1 } },
      { key: { category: 1 } },
      { key: { type: 1, sourceType: 1, date: -1 } },
      { key: { sourceKey: 1 }, unique: true, partialFilterExpression: { sourceKey: { $type: "string" } } },
      { key: { clientRequestId: 1 }, unique: true, partialFilterExpression: { clientRequestId: { $type: "string" } } },
    ]),
    db.collection("expenses").createIndexes([
      { key: { date: -1 } },
      { key: { clientRequestId: 1 }, unique: true },
    ]),
    db.collection("bazar_categories").createIndex({ slug: 1 }, { unique: true }),
    db.collection("bazar_items").createIndexes([{ key: { categorySlug: 1, name: 1 } }, { key: { deleted: 1, active: 1 } }]),
    db.collection("bazar_entries").createIndexes([
      { key: { clientRequestId: 1 }, unique: true },
      { key: { status: 1, date: -1 } },
      { key: { buyerUid: 1, date: -1 } },
      { key: { date: -1 } },
    ]),
    db.collection("bazar_lists").createIndexes([
      { key: { shoppingDate: 1, status: 1 } },
      { key: { status: 1, shoppingDate: 1 } },
      { key: { assigneeUids: 1 } },
    ]),
    db.collection("bazar_assignments").createIndexes([
      { key: { memberUid: 1, status: 1 } },
      { key: { listId: 1, memberUid: 1 }, unique: true },
    ]),
    db.collection("bazar_purchase_entries").createIndexes([
      { key: { listId: 1 } },
      { key: { assignmentId: 1, itemId: 1 }, unique: true },
    ]),
    db.collection("notifications").createIndexes([
      { key: { userUid: 1, read: 1, createdAt: -1 } },
      { key: { dedupeKey: 1 }, unique: true, partialFilterExpression: { dedupeKey: { $type: "string" } } },
      { key: { emailStatus: 1 } },
      { key: { createdAt: 1 } },
    ]),
    db.collection("audit_logs").createIndexes([
      { key: { actorUid: 1, createdAt: -1 } },
      { key: { subjectUid: 1, createdAt: -1 } },
      { key: { createdAt: -1 } },
    ]),
    db.collection("purged_months").createIndex({ month: 1 }, { unique: true }),
    db.collection("purge_jobs").createIndex({ status: 1, createdAt: -1 }),
    db.collection("purge_tokens").createIndexes([
      { key: { tokenHash: 1 }, unique: true },
      { key: { expiresAt: 1 }, expireAfterSeconds: 0 },
    ]),
  ]);
}
