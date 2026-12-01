import { ObjectId } from "mongodb";
import { col, isDuplicateKey, withTx } from "@/lib/mongodb";
import { ApiError } from "@/lib/api";
import { audit, type Actor } from "@/services/audit";
import { notify, flushEmails } from "@/services/notifications";
import { getSettings } from "@/services/settings";
import { evaluateLowBalances } from "@/services/accounting";
import { BAZAR_CATEGORIES, BAZAR_ITEMS } from "@/constants/bazar";
import { hasItemizedMismatch } from "@/lib/domain/bazar";
import { formatBdt } from "@/lib/domain/money";
import { isStaff } from "@/lib/permissions";
import { assertMonthNotPurged } from "@/lib/purge-guard";
import type {
  BazarCategoryDoc,
  BazarEntryDoc,
  BazarEntryItem,
  BazarItemDoc,
  LedgerDoc,
  UserDoc,
} from "@/models/types";

/* ------------------------------ catalog ------------------------------ */

export async function ensureSeed(): Promise<{ categories: number; items: number }> {
  const cats = await col<BazarCategoryDoc>("bazar_categories");
  const items = await col<BazarItemDoc>("bazar_items");
  let c = 0;
  let i = 0;
  for (const cat of BAZAR_CATEGORIES) {
    const r = await cats.updateOne({ slug: cat.slug }, { $setOnInsert: { ...cat, active: true, builtin: true } }, { upsert: true });
    if (r.upsertedCount) c++;
  }
  for (const [slug, list] of Object.entries(BAZAR_ITEMS)) {
    for (const [name, nameBn, unit] of list) {
      const r = await items.updateOne(
        { categorySlug: slug, name },
        { $setOnInsert: { name, nameBn, categorySlug: slug, defaultUnit: unit, active: true, deleted: false, createdAt: new Date() } },
        { upsert: true },
      );
      if (r.upsertedCount) i++;
    }
  }
  return { categories: c, items: i };
}

export async function listCategories() {
  const cats = await col<BazarCategoryDoc>("bazar_categories");
  if ((await cats.estimatedDocumentCount()) === 0) await ensureSeed();
  return cats.find({}).sort({ builtin: -1, name: 1 }).toArray();
}

export async function createCategory(actor: Actor, name: string, nameBn?: string) {
  const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || `cat-${Date.now()}`;
  const c = await col<BazarCategoryDoc>("bazar_categories");
  if (await c.findOne({ slug })) throw new ApiError(409, "DUPLICATE", "Category already exists");
  await c.insertOne({ slug, name, nameBn, active: true, builtin: false } as BazarCategoryDoc);
  await audit(actor, { action: "bazar.category_create", targetType: "bazar_category", targetId: slug, after: { name } });
  return slug;
}

export async function listItems(f: { category?: string; q?: string; includeInactive?: boolean }) {
  const filter: Record<string, unknown> = { deleted: false };
  if (!f.includeInactive) filter.active = true;
  if (f.category) filter.categorySlug = f.category;
  if (f.q) filter.name = { $regex: f.q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").slice(0, 40), $options: "i" };
  const items = await col<BazarItemDoc>("bazar_items");
  if ((await items.estimatedDocumentCount()) === 0) await ensureSeed();
  return items.find(filter).sort({ categorySlug: 1, name: 1 }).limit(500).toArray();
}

export async function createItem(actor: Actor, input: { name: string; nameBn?: string; categorySlug: string; defaultUnit: string }) {
  const cat = await (await col<BazarCategoryDoc>("bazar_categories")).findOne({ slug: input.categorySlug });
  if (!cat) throw new ApiError(400, "INVALID_CATEGORY", "Unknown category");
  const c = await col<BazarItemDoc>("bazar_items");
  if (await c.findOne({ categorySlug: input.categorySlug, name: input.name, deleted: false })) {
    throw new ApiError(409, "DUPLICATE", "Item already exists in this category");
  }
  const r = await c.insertOne({ ...input, active: true, deleted: false, createdAt: new Date() } as BazarItemDoc);
  await audit(actor, { action: "bazar.item_create", targetType: "bazar_item", targetId: String(r.insertedId), after: input });
  return r.insertedId;
}

export async function updateItem(actor: Actor, id: ObjectId, patch: Partial<Pick<BazarItemDoc, "name" | "nameBn" | "categorySlug" | "defaultUnit" | "active">>) {
  const c = await col<BazarItemDoc>("bazar_items");
  const before = await c.findOneAndUpdate({ _id: id, deleted: false }, { $set: patch }, { returnDocument: "before" });
  if (!before) throw new ApiError(404, "NOT_FOUND", "Item not found");
  await audit(actor, {
    action: "bazar.item_update",
    targetType: "bazar_item",
    targetId: String(id),
    before: { name: before.name, defaultUnit: before.defaultUnit, active: before.active },
    after: patch,
  });
}

/** Unused items are hard-deleted; items referenced in bazar entries are soft-deleted. */
export async function deleteItem(actor: Actor, id: ObjectId): Promise<"hard" | "soft"> {
  const c = await col<BazarItemDoc>("bazar_items");
  const item = await c.findOne({ _id: id, deleted: false });
  if (!item) throw new ApiError(404, "NOT_FOUND", "Item not found");
  const used = await (await col<BazarEntryDoc>("bazar_entries")).findOne({ "items.name": item.name }, { projection: { _id: 1 } });
  if (used) await c.updateOne({ _id: id }, { $set: { deleted: true, active: false } });
  else await c.deleteOne({ _id: id });
  await audit(actor, {
    action: used ? "bazar.item_soft_delete" : "bazar.item_delete",
    targetType: "bazar_item",
    targetId: String(id),
    before: { name: item.name },
  });
  return used ? "soft" : "hard";
}

/* ------------------------------ bazar entries ------------------------------ */

export interface CreateBazarEntryInput {
  buyerUid?: string;
  date: string;
  totalPoisha: number;
  items?: BazarEntryItem[];
  note?: string;
  clientRequestId: string;
  approveNow?: boolean;
}

export async function createBazarEntry(actor: Actor, input: CreateBazarEntryInput): Promise<{ id: ObjectId; duplicate: boolean; status: BazarEntryDoc["status"] }> {
  const staff = isStaff(actor.role);
  const buyerUid = input.buyerUid ?? actor.uid;
  if (!staff && buyerUid !== actor.uid) {
    throw new ApiError(403, "FORBIDDEN", "Only staff can add a bazar entry on behalf of another member");
  }
  if (!staff && input.approveNow) {
    throw new ApiError(403, "FORBIDDEN", "Only staff can approve a bazar entry");
  }

  await assertMonthNotPurged(input.date.slice(0, 7));

  const buyer = await (await col<UserDoc>("users")).findOne({ uid: buyerUid });
  if (!buyer) throw new ApiError(404, "NOT_FOUND", "Member not found");
  if (buyer.status !== "active" && !staff) throw new ApiError(403, "ACCOUNT_SUSPENDED", "Account suspended");

  const settings = await getSettings();
  const status: BazarEntryDoc["status"] = staff && input.approveNow ? "approved" : "pending";
  const now = new Date();
  const cleanItems = input.items?.length ? input.items : undefined;

  try {
    const insertedId = await withTx(async (session, db) => {
      const colEntries = db.collection<BazarEntryDoc>("bazar_entries");
      const doc: Omit<BazarEntryDoc, "_id"> = {
        buyerUid,
        date: input.date,
        totalPoisha: input.totalPoisha,
        ...(cleanItems ? { items: cleanItems } : {}),
        ...(input.note ? { note: input.note } : {}),
        status,
        ...(status === "approved" ? { approvedBy: actor.uid, approvedAt: now } : {}),
        clientRequestId: input.clientRequestId,
        createdAt: now,
        updatedAt: now,
        createdBy: actor.uid,
      };
      const res = await colEntries.insertOne(doc as BazarEntryDoc, { session });

      if (status === "approved" && settings.bazarBuyerCredit) {
        await db.collection<LedgerDoc>("member_account_ledger").insertOne(
          {
            memberUid: buyerUid,
            bucket: "adjustment",
            kind: "entry",
            effectPoisha: input.totalPoisha,
            refId: res.insertedId,
            idempotencyKey: `bazar:${res.insertedId}`,
            note: "Bazar paid by member",
            date: input.date,
            createdAt: now,
            createdBy: actor.uid,
          } as LedgerDoc,
          { session },
        );
      }

      await audit(
        actor,
        {
          action: status === "approved" ? "bazar.entry_approve" : "bazar.entry_create",
          targetType: "bazar_entry",
          targetId: String(res.insertedId),
          subjectUid: buyerUid,
          after: {
            date: input.date,
            totalPoisha: input.totalPoisha,
            status,
            itemCount: cleanItems?.length ?? 0,
            buyerCredited: status === "approved" && settings.bazarBuyerCredit,
          },
          reason: input.note,
        },
        session,
      );

      if (status === "pending" && settings.managerUid && settings.managerUid !== actor.uid) {
        await notify(
          {
            userUid: settings.managerUid,
            type: "bazar_submitted",
            title: "Bazar entry awaiting approval",
            body: `${buyer.name} submitted bazar of ${formatBdt(input.totalPoisha)} for ${input.date}.`,
            link: "/bazar",
            dedupeKey: `bazar_pending:${res.insertedId}`,
          },
          session,
        );
      } else if (status === "approved" && buyerUid !== actor.uid) {
        await notify(
          {
            userUid: buyerUid,
            type: "bazar_approved",
            title: "Bazar approved",
            body: `Bazar for ${input.date} (${formatBdt(input.totalPoisha)}) was recorded & approved by ${actor.name}.`,
            link: "/bazar",
            dedupeKey: `bazar_approved:${res.insertedId}`,
          },
          session,
        );
      }

      return res.insertedId;
    });

    await flushEmails();
    if (status === "approved" && settings.bazarBuyerCredit) {
      await evaluateLowBalances([buyerUid]);
    }
    return { id: insertedId, duplicate: false, status };
  } catch (e) {
    if (isDuplicateKey(e)) {
      const existing = await (await col<BazarEntryDoc>("bazar_entries")).findOne({ clientRequestId: input.clientRequestId });
      if (existing) return { id: existing._id, duplicate: true, status: existing.status };
    }
    throw e;
  }
}

export async function updateBazarEntry(
  actor: Actor,
  id: ObjectId,
  patch: { date?: string; totalPoisha?: number; items?: BazarEntryItem[] | null; note?: string | null },
) {
  const c = await col<BazarEntryDoc>("bazar_entries");
  const before = await c.findOne({ _id: id });
  if (!before) throw new ApiError(404, "NOT_FOUND", "Bazar entry not found");
  if (before.buyerUid !== actor.uid) {
    throw new ApiError(403, "FORBIDDEN", "You can only edit your own bazar entries");
  }
  if (before.status !== "pending" && before.status !== "rejected") {
    throw new ApiError(409, "LOCKED", "Approved or voided entries cannot be edited");
  }
  const targetDate = patch.date ?? before.date;
  await assertMonthNotPurged([before.date.slice(0, 7), targetDate.slice(0, 7)]);

  const now = new Date();
  const $set: Record<string, unknown> = {
    date: targetDate,
    totalPoisha: patch.totalPoisha ?? before.totalPoisha,
    status: "pending",
    updatedAt: now,
  };
  const $unset: Record<string, ""> = { rejectionReason: "" };

  if (patch.items === null) $unset.items = "";
  else if (patch.items !== undefined) $set.items = patch.items;

  if (patch.note === null || patch.note === "") $unset.note = "";
  else if (patch.note !== undefined) $set.note = patch.note;

  const updated = await c.findOneAndUpdate(
    { _id: id, buyerUid: actor.uid, status: { $in: ["pending", "rejected"] } },
    { $set, $unset },
    { returnDocument: "after" },
  );
  if (!updated) throw new ApiError(409, "LOCKED", "Entry status changed; refresh and retry");

  await audit(actor, {
    action: "bazar.entry_update",
    targetType: "bazar_entry",
    targetId: String(id),
    subjectUid: actor.uid,
    before: { date: before.date, totalPoisha: before.totalPoisha, status: before.status, note: before.note },
    after: { date: updated.date, totalPoisha: updated.totalPoisha, status: updated.status, note: updated.note },
  });

  if (before.status === "rejected") {
    const settings = await getSettings();
    if (settings.managerUid && settings.managerUid !== actor.uid) {
      await notify({
        userUid: settings.managerUid,
        type: "bazar_submitted",
        title: "Bazar entry resubmitted",
        body: `${actor.name} updated and resubmitted bazar of ${formatBdt(updated.totalPoisha)} for ${updated.date}.`,
        link: "/bazar",
      });
      await flushEmails();
    }
  }
  return updated;
}

export async function deleteBazarEntry(actor: Actor, id: ObjectId) {
  const c = await col<BazarEntryDoc>("bazar_entries");
  const before = await c.findOne({ _id: id });
  if (!before) throw new ApiError(404, "NOT_FOUND", "Bazar entry not found");
  if (before.buyerUid !== actor.uid) {
    throw new ApiError(403, "FORBIDDEN", "You can only delete your own bazar entries");
  }
  if (before.status !== "pending") {
    throw new ApiError(409, "LOCKED", "Only pending entries can be deleted");
  }
  await assertMonthNotPurged(before.date.slice(0, 7));

  const del = await c.deleteOne({ _id: id, buyerUid: actor.uid, status: "pending" });
  if (del.deletedCount === 0) throw new ApiError(409, "LOCKED", "Entry is no longer pending");

  await audit(actor, {
    action: "bazar.entry_delete",
    targetType: "bazar_entry",
    targetId: String(id),
    subjectUid: actor.uid,
    before: { date: before.date, totalPoisha: before.totalPoisha, status: before.status },
  });
}

export async function approveBazarEntry(actor: Actor, id: ObjectId) {
  const c = await col<BazarEntryDoc>("bazar_entries");
  const pre = await c.findOne({ _id: id });
  if (!pre) throw new ApiError(404, "NOT_FOUND", "Bazar entry not found");
  await assertMonthNotPurged(pre.date.slice(0, 7));

  const settings = await getSettings();
  const now = new Date();

  const approved = await withTx(async (session, db) => {
    const entryCol = db.collection<BazarEntryDoc>("bazar_entries");
    const entry = await entryCol.findOneAndUpdate(
      { _id: id, status: "pending" },
      { $set: { status: "approved", approvedBy: actor.uid, approvedAt: now, updatedAt: now } },
      { session, returnDocument: "after" },
    );
    if (!entry) throw new ApiError(409, "NOT_APPROVABLE", "Only pending bazar entries can be approved");

    if (settings.bazarBuyerCredit) {
      try {
        await db.collection<LedgerDoc>("member_account_ledger").insertOne(
          {
            memberUid: entry.buyerUid,
            bucket: "adjustment",
            kind: "entry",
            effectPoisha: entry.totalPoisha,
            refId: entry._id,
            idempotencyKey: `bazar:${entry._id}`,
            note: "Bazar paid by member",
            date: entry.date,
            createdAt: now,
            createdBy: actor.uid,
          } as LedgerDoc,
          { session },
        );
      } catch (e) {
        if (!isDuplicateKey(e)) throw e;
      }
    }

    await audit(
      actor,
      {
        action: "bazar.entry_approve",
        targetType: "bazar_entry",
        targetId: String(id),
        subjectUid: entry.buyerUid,
        before: { status: "pending" },
        after: { status: "approved", totalPoisha: entry.totalPoisha, buyerCredited: settings.bazarBuyerCredit },
      },
      session,
    );

    await notify(
      {
        userUid: entry.buyerUid,
        type: "bazar_approved",
        title: "Bazar approved",
        body: `Your bazar entry for ${entry.date} (${formatBdt(entry.totalPoisha)}) was approved.`,
        link: "/bazar",
        dedupeKey: `bazar_approved:${id}`,
      },
      session,
    );
    return entry;
  });

  await flushEmails();
  if (settings.bazarBuyerCredit) await evaluateLowBalances([approved.buyerUid]);
  return approved;
}

export async function rejectBazarEntry(actor: Actor, id: ObjectId, reason: string) {
  const c = await col<BazarEntryDoc>("bazar_entries");
  const pre = await c.findOne({ _id: id });
  if (!pre) throw new ApiError(404, "NOT_FOUND", "Bazar entry not found");
  await assertMonthNotPurged(pre.date.slice(0, 7));

  const now = new Date();
  const updated = await c.findOneAndUpdate(
    { _id: id, status: "pending" },
    { $set: { status: "rejected", rejectionReason: reason, updatedAt: now } },
    { returnDocument: "after" },
  );
  if (!updated) throw new ApiError(409, "NOT_REJECTABLE", "Only pending bazar entries can be rejected");

  await audit(actor, {
    action: "bazar.entry_reject",
    targetType: "bazar_entry",
    targetId: String(id),
    subjectUid: updated.buyerUid,
    before: { status: "pending" },
    after: { status: "rejected", totalPoisha: updated.totalPoisha },
    reason,
  });

  await notify({
    userUid: updated.buyerUid,
    type: "bazar_rejected",
    title: "Bazar entry rejected",
    body: `Your bazar entry for ${updated.date} (${formatBdt(updated.totalPoisha)}) was rejected: ${reason}`,
    link: "/bazar",
  });
  await flushEmails();
  return updated;
}

export async function voidBazarEntry(actor: Actor, id: ObjectId, reason: string) {
  const c = await col<BazarEntryDoc>("bazar_entries");
  const pre = await c.findOne({ _id: id });
  if (!pre) throw new ApiError(404, "NOT_FOUND", "Bazar entry not found");
  await assertMonthNotPurged(pre.date.slice(0, 7));

  const now = new Date();
  const voided = await withTx(async (session, db) => {
    const entryCol = db.collection<BazarEntryDoc>("bazar_entries");
    const entry = await entryCol.findOneAndUpdate(
      { _id: id, status: "approved" },
      { $set: { status: "voided", voidedBy: actor.uid, voidedAt: now, voidReason: reason, updatedAt: now } },
      { session, returnDocument: "after" },
    );
    if (!entry) throw new ApiError(409, "NOT_VOIDABLE", "Only approved bazar entries can be voided");

    const ledgerCol = db.collection<LedgerDoc>("member_account_ledger");
    const origCredit = await ledgerCol.findOne({ idempotencyKey: `bazar:${id}`, kind: "entry" }, { session });
    if (origCredit) {
      try {
        await ledgerCol.insertOne(
          {
            memberUid: origCredit.memberUid,
            bucket: "adjustment",
            kind: "reversal",
            effectPoisha: -origCredit.effectPoisha,
            refId: origCredit._id,
            idempotencyKey: `bazar_void:${id}`,
            note: `Bazar voided: ${reason}`,
            date: entry.date,
            createdAt: now,
            createdBy: actor.uid,
          } as LedgerDoc,
          { session },
        );
      } catch (e) {
        if (!isDuplicateKey(e)) throw e;
      }
    }

    await audit(
      actor,
      {
        action: "bazar.entry_void",
        targetType: "bazar_entry",
        targetId: String(id),
        subjectUid: entry.buyerUid,
        before: { status: "approved", totalPoisha: entry.totalPoisha },
        after: { status: "voided", reversedBuyerCredit: !!origCredit },
        reason,
      },
      session,
    );

    await notify(
      {
        userUid: entry.buyerUid,
        type: "bazar_voided",
        title: "Bazar entry voided",
        body: `Your approved bazar entry for ${entry.date} (${formatBdt(entry.totalPoisha)}) was voided: ${reason}`,
        link: "/bazar",
        dedupeKey: `bazar_voided:${id}`,
      },
      session,
    );

    return entry;
  });

  await flushEmails();
  await evaluateLowBalances([voided.buyerUid]);
  return voided;
}

export interface BazarEntryQuery {
  month?: string;
  buyerUid?: string;
  status?: string;
  q?: string;
  sort?: "date_desc" | "date_asc" | "amount_desc" | "amount_asc";
  page: number;
  limit: number;
}

export async function listBazarEntries(f: BazarEntryQuery) {
  const c = await col<BazarEntryDoc>("bazar_entries");
  const filter: Record<string, unknown> = {};
  const monthFilter: Record<string, unknown> = {};

  if (f.month) {
    const r = { $gte: `${f.month}-01`, $lte: `${f.month}-31` };
    filter.date = r;
    monthFilter.date = r;
  }
  if (f.buyerUid) {
    filter.buyerUid = f.buyerUid;
    monthFilter.buyerUid = f.buyerUid;
  }
  if (f.status) filter.status = f.status;
  if (f.q) {
    const rx = { $regex: f.q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").slice(0, 40), $options: "i" };
    filter.$or = [{ "items.name": rx }, { note: rx }];
  }

  const sortSpec: Record<string, 1 | -1> =
    f.sort === "date_asc"
      ? { date: 1, createdAt: 1 }
      : f.sort === "amount_desc"
        ? { totalPoisha: -1, date: -1 }
        : f.sort === "amount_asc"
          ? { totalPoisha: 1, date: -1 }
          : { date: -1, createdAt: -1 };

  const [rows, total, agg, users] = await Promise.all([
    c.find(filter).sort(sortSpec).skip((f.page - 1) * f.limit).limit(f.limit).toArray(),
    c.countDocuments(filter),
    c
      .aggregate<{ _id: string; sum: number; count: number }>([
        { $match: monthFilter },
        { $group: { _id: "$status", sum: { $sum: "$totalPoisha" }, count: { $sum: 1 } } },
      ])
      .toArray(),
    (await col<UserDoc>("users")).find({}, { projection: { uid: 1, name: 1 } }).limit(500).toArray(),
  ]);

  const names = new Map(users.map((u) => [u.uid, u.name]));
  const summaryMap = new Map(agg.map((a) => [a._id, a]));

  const items = rows.map((r) => {
    const itemized = hasItemizedMismatch(r.totalPoisha, r.items);
    return {
      ...r,
      buyerName: names.get(r.buyerUid) ?? "Unknown",
      itemizedSumPoisha: itemized.sumPoisha,
      pricedItemCount: itemized.pricedCount,
      itemizedMismatch: itemized.mismatch,
    };
  });

  return {
    items,
    total,
    summary: {
      approvedTotalPoisha: summaryMap.get("approved")?.sum ?? 0,
      approvedCount: summaryMap.get("approved")?.count ?? 0,
      pendingTotalPoisha: summaryMap.get("pending")?.sum ?? 0,
      pendingCount: summaryMap.get("pending")?.count ?? 0,
      rejectedCount: summaryMap.get("rejected")?.count ?? 0,
      voidedCount: summaryMap.get("voided")?.count ?? 0,
    },
  };
}
