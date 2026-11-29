import { ObjectId } from "mongodb";
import { col, withTx } from "@/lib/mongodb";
import { ApiError } from "@/lib/api";
import { audit, type Actor } from "@/services/audit";
import { notify, flushEmails } from "@/services/notifications";
import { getSettings } from "@/services/settings";
import { BAZAR_CATEGORIES, BAZAR_ITEMS } from "@/constants/bazar";
import { itemTotal, purchaseStatus, qtyDifference, type PurchaseStatus } from "@/lib/domain/bazar";
import { formatBdt } from "@/lib/domain/money";
import { isStaff } from "@/lib/permissions";
import { assertMonthNotPurged } from "@/lib/purge-guard";
import type { BazarAssignmentDoc, BazarCategoryDoc, BazarItemDoc, BazarListDoc, BazarPurchaseDoc, UserDoc } from "@/models/types";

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
      const r = await items.updateOne({ categorySlug: slug, name }, { $setOnInsert: { name, nameBn, categorySlug: slug, defaultUnit: unit, active: true, deleted: false, createdAt: new Date() } }, { upsert: true });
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
  if (await c.findOne({ categorySlug: input.categorySlug, name: input.name, deleted: false })) throw new ApiError(409, "DUPLICATE", "Item already exists in this category");
  const r = await c.insertOne({ ...input, active: true, deleted: false, createdAt: new Date() } as BazarItemDoc);
  await audit(actor, { action: "bazar.item_create", targetType: "bazar_item", targetId: String(r.insertedId), after: input });
  return r.insertedId;
}

export async function updateItem(actor: Actor, id: ObjectId, patch: Partial<Pick<BazarItemDoc, "name" | "nameBn" | "categorySlug" | "defaultUnit" | "active">>) {
  const c = await col<BazarItemDoc>("bazar_items");
  const before = await c.findOneAndUpdate({ _id: id, deleted: false }, { $set: patch }, { returnDocument: "before" });
  if (!before) throw new ApiError(404, "NOT_FOUND", "Item not found");
  await audit(actor, { action: "bazar.item_update", targetType: "bazar_item", targetId: String(id), before: { name: before.name, defaultUnit: before.defaultUnit, active: before.active }, after: patch });
}

/** Unused items are hard-deleted; items referenced by any list are soft-deleted to keep history intact. */
export async function deleteItem(actor: Actor, id: ObjectId): Promise<"hard" | "soft"> {
  const c = await col<BazarItemDoc>("bazar_items");
  const item = await c.findOne({ _id: id, deleted: false });
  if (!item) throw new ApiError(404, "NOT_FOUND", "Item not found");
  const used = await (await col<BazarListDoc>("bazar_lists")).findOne({ "items.itemId": String(id) }, { projection: { _id: 1 } });
  if (used) await c.updateOne({ _id: id }, { $set: { deleted: true, active: false } });
  else await c.deleteOne({ _id: id });
  await audit(actor, { action: used ? "bazar.item_soft_delete" : "bazar.item_delete", targetType: "bazar_item", targetId: String(id), before: { name: item.name } });
  return used ? "soft" : "hard";
}

/* ------------------------------ lists ------------------------------ */

export interface CreateListInput {
  shoppingDate: string;
  items: { itemId: string; requiredQtyMilli: number; unit?: string }[];
  assignments: { memberUid: string; itemIds: string[] }[];
  instructions?: string;
  publish: boolean;
}

export async function createList(actor: Actor, input: CreateListInput) {
  await assertMonthNotPurged(input.shoppingDate.slice(0, 7));
  const ids = input.items.map((i) => i.itemId);
  if (new Set(ids).size !== ids.length) throw new ApiError(400, "DUPLICATE_ITEM", "An item appears twice in the list");
  const catalog = await (await col<BazarItemDoc>("bazar_items")).find({ _id: { $in: ids.map((i) => new ObjectId(i)) }, deleted: false, active: true }).toArray();
  const byId = new Map(catalog.map((c) => [String(c._id), c]));
  const listItems = input.items.map((i) => {
    const it = byId.get(i.itemId);
    if (!it) throw new ApiError(400, "INVALID_ITEM", "One of the selected items is unavailable");
    return { itemId: i.itemId, name: it.name, unit: i.unit ?? it.defaultUnit, requiredQtyMilli: i.requiredQtyMilli, categorySlug: it.categorySlug };
  });
  const assigned = new Set(input.assignments.flatMap((a) => a.itemIds));
  for (const a of assigned) if (!ids.includes(a)) throw new ApiError(400, "INVALID_ASSIGNMENT", "Assignment references an item not on the list");
  if (input.publish) {
    if (input.assignments.length === 0) throw new ApiError(400, "NO_ASSIGNEES", "Assign at least one member before publishing");
    for (const i of ids) if (!assigned.has(i)) throw new ApiError(400, "UNASSIGNED_ITEM", "Every item must be assigned to someone before publishing");
  }
  const members = await (await col<UserDoc>("users")).find({ uid: { $in: input.assignments.map((a) => a.memberUid) }, status: "active" }).toArray();
  if (members.length !== new Set(input.assignments.map((a) => a.memberUid)).size) throw new ApiError(400, "INVALID_MEMBER", "An assigned member is invalid or suspended");

  const listId = await withTx(async (session, db) => {
    const now = new Date();
    const r = await db.collection<BazarListDoc>("bazar_lists").insertOne({ shoppingDate: input.shoppingDate, items: listItems, assigneeUids: input.assignments.map((a) => a.memberUid), instructions: input.instructions, status: input.publish ? "published" : "draft", createdAt: now, createdBy: actor.uid } as BazarListDoc, { session });
    await db.collection<BazarAssignmentDoc>("bazar_assignments").insertMany(input.assignments.map((a) => ({ listId: r.insertedId, memberUid: a.memberUid, itemIds: a.itemIds, status: "pending", createdAt: now }) as BazarAssignmentDoc), { session });
    await audit(actor, { action: input.publish ? "bazar.list_publish" : "bazar.list_create", targetType: "bazar_list", targetId: String(r.insertedId), after: { shoppingDate: input.shoppingDate, items: listItems.length, assignees: input.assignments.length } }, session);
    if (input.publish) await notifyAssignees(r.insertedId, input.shoppingDate, input.assignments, listItems, session);
    return r.insertedId;
  });
  await flushEmails();
  return listId;
}

async function notifyAssignees(listId: ObjectId, date: string, assignments: { memberUid: string; itemIds: string[] }[], items: { itemId: string; name: string; unit: string; requiredQtyMilli: number }[], session: import("mongodb").ClientSession) {
  for (const a of assignments) {
    const lines = a.itemIds.map((id) => items.find((i) => i.itemId === id)).filter(Boolean).map((i) => `${i!.name} ${i!.requiredQtyMilli / 1000} ${i!.unit}`);
    await notify({ userUid: a.memberUid, type: "bazar_assigned", title: `Bazar assigned for ${date}`, body: `You are assigned to shop on ${date}: ${lines.join(", ")}.`, link: "/bazar", dedupeKey: `assign:${listId}:${a.memberUid}` }, session);
  }
}

export async function publishList(actor: Actor, id: ObjectId) {
  const pre = await (await col<BazarListDoc>("bazar_lists")).findOne({ _id: id }, { projection: { shoppingDate: 1 } });
  if (pre) await assertMonthNotPurged(pre.shoppingDate.slice(0, 7));
  await withTx(async (session, db) => {
    const lists = db.collection<BazarListDoc>("bazar_lists");
    const l = await lists.findOneAndUpdate({ _id: id, status: "draft" }, { $set: { status: "published" } }, { session, returnDocument: "after" });
    if (!l) throw new ApiError(404, "NOT_FOUND", "Draft list not found");
    const as = await db.collection<BazarAssignmentDoc>("bazar_assignments").find({ listId: id }, { session }).toArray();
    if (as.length === 0) throw new ApiError(400, "NO_ASSIGNEES", "Assign members first");
    await audit(actor, { action: "bazar.list_publish", targetType: "bazar_list", targetId: String(id) }, session);
    await notifyAssignees(id, l.shoppingDate, as.map((a) => ({ memberUid: a.memberUid, itemIds: a.itemIds })), l.items, session);
  });
  await flushEmails();
}

export interface PurchaseEntryInput {
  itemId?: string;
  extraName?: string;
  unit?: string;
  purchasedQtyMilli: number;
  unitPricePoisha?: number;
  totalPoisha?: number;
  unavailable?: boolean;
  notes?: string;
  receiptRef?: string;
}

/** Only the assigned buyer can submit, once per assignment (atomic pending→submitted guard). */
export async function submitPurchase(actor: Actor, assignmentId: ObjectId, entries: PurchaseEntryInput[]) {
  const preAssign = await (await col<BazarAssignmentDoc>("bazar_assignments")).findOne({ _id: assignmentId }, { projection: { listId: 1 } });
  if (preAssign) {
    const preList = await (await col<BazarListDoc>("bazar_lists")).findOne({ _id: preAssign.listId }, { projection: { shoppingDate: 1 } });
    if (preList) await assertMonthNotPurged(preList.shoppingDate.slice(0, 7));
  }
  const out = await withTx(async (session, db) => {
    const assigns = db.collection<BazarAssignmentDoc>("bazar_assignments");
    const a = await assigns.findOneAndUpdate({ _id: assignmentId, memberUid: actor.uid, status: "pending" }, { $set: { status: "submitted", submittedAt: new Date() } }, { session, returnDocument: "after" });
    if (!a) {
      const exists = await assigns.findOne({ _id: assignmentId }, { session });
      if (!exists || exists.memberUid !== actor.uid) throw new ApiError(404, "NOT_FOUND", "Assignment not found");
      throw new ApiError(409, "ALREADY_SUBMITTED", "This assignment was already submitted");
    }
    const list = await db.collection<BazarListDoc>("bazar_lists").findOne({ _id: a.listId }, { session });
    if (!list || list.status === "approved") throw new ApiError(409, "LOCKED", "This bazar list is already approved");
    const docs: Omit<BazarPurchaseDoc, "_id">[] = [];
    const seen = new Set<string>();
    for (const e of entries) {
      const extra = !e.itemId;
      let name: string, unit: string, required = 0, itemId: string;
      if (extra) {
        if (!e.extraName) throw new ApiError(400, "INVALID", "Extra items need a name");
        name = e.extraName;
        unit = e.unit ?? "piece";
        itemId = `extra:${e.extraName.toLowerCase()}`;
      } else {
        if (!a.itemIds.includes(e.itemId!)) throw new ApiError(400, "INVALID_ITEM", "Item is not assigned to you");
        const li = list.items.find((i) => i.itemId === e.itemId)!;
        name = li.name;
        unit = li.unit;
        required = li.requiredQtyMilli;
        itemId = li.itemId;
      }
      if (seen.has(itemId)) throw new ApiError(400, "DUPLICATE_ITEM", `${name} entered twice`);
      seen.add(itemId);
      let total = 0;
      let unitPrice: number | null = e.unitPricePoisha ?? null;
      const unavailable = !!e.unavailable;
      if (!unavailable) {
        if (e.unitPricePoisha != null) total = itemTotal(e.purchasedQtyMilli, e.unitPricePoisha);
        else if (e.totalPoisha != null) {
          total = e.totalPoisha;
          unitPrice = null;
        } else if (e.purchasedQtyMilli > 0) throw new ApiError(400, "PRICE_REQUIRED", `Enter a unit price or total for ${name}`);
      }
      docs.push({ listId: list._id, assignmentId, buyerUid: actor.uid, itemId, name, unit, requiredQtyMilli: required, purchasedQtyMilli: unavailable ? 0 : e.purchasedQtyMilli, unitPricePoisha: unitPrice, totalPoisha: total, unavailable, extra, notes: e.notes, receiptRef: e.receiptRef, createdAt: new Date() });
    }
    for (const id of a.itemIds) if (!seen.has(id)) throw new ApiError(400, "MISSING_ITEM", "Enter a result for every assigned item (mark unavailable if not bought)");
    await db.collection<BazarPurchaseDoc>("bazar_purchase_entries").insertMany(docs as BazarPurchaseDoc[], { session });
    const pending = await assigns.countDocuments({ listId: list._id, status: "pending" }, { session });
    let total: number | undefined;
    if (pending === 0) {
      const all = await db.collection<BazarPurchaseDoc>("bazar_purchase_entries").find({ listId: list._id }, { session }).toArray();
      total = all.reduce((s, p) => s + p.totalPoisha, 0);
      await db.collection<BazarListDoc>("bazar_lists").updateOne({ _id: list._id }, { $set: { status: "submitted", totalPoisha: total } }, { session });
    }
    await audit(actor, { action: "bazar.purchase_submit", targetType: "bazar_assignment", targetId: String(assignmentId), after: { items: docs.length, totalPoisha: docs.reduce((s, d) => s + d.totalPoisha, 0) } }, session);
    const settings = await getSettings();
    if (settings.managerUid)
      await notify({ userUid: settings.managerUid, type: "bazar_submitted", title: "Bazar purchase submitted", body: `${actor.name} submitted purchases for ${list.shoppingDate}.`, link: "/bazar" }, session);
    return { listId: list._id, listComplete: pending === 0, total };
  });
  await flushEmails();
  return out;
}

export async function approveList(actor: Actor, id: ObjectId) {
  const pre = await (await col<BazarListDoc>("bazar_lists")).findOne({ _id: id }, { projection: { shoppingDate: 1 } });
  if (pre) await assertMonthNotPurged(pre.shoppingDate.slice(0, 7));
  const out = await withTx(async (session, db) => {
    const lists = db.collection<BazarListDoc>("bazar_lists");
    const l = await lists.findOneAndUpdate({ _id: id, status: "submitted" }, { $set: { status: "approved", approvedBy: actor.uid, approvedAt: new Date() } }, { session, returnDocument: "after" });
    if (!l) throw new ApiError(409, "NOT_APPROVABLE", "Only fully submitted lists can be approved");
    const total = l.totalPoisha ?? 0;
    // Approved bazar is tracked in the derived Meal Pool (not the non-bazar Mess Fund).
    await audit(actor, { action: "bazar.approve", targetType: "bazar_list", targetId: String(id), after: { totalPoisha: total } }, session);
    for (const uid of l.assigneeUids)
      await notify({ userUid: uid, type: "bazar_approved", title: "Bazar approved", body: `Bazar for ${l.shoppingDate} was approved (${formatBdt(total)}).`, link: "/bazar", dedupeKey: `approved:${id}:${uid}` }, session);
    return total;
  });
  await flushEmails();
  return out;
}

/* ------------------------------ queries ------------------------------ */

export interface ListQuery {
  month?: string;
  memberUid?: string;
  category?: string;
  q?: string;
  status?: string;
  sort?: "date_desc" | "date_asc";
  page: number;
  limit: number;
}

export async function listLists(actor: Actor, f: ListQuery) {
  const c = await col<BazarListDoc>("bazar_lists");
  const filter: Record<string, unknown> = {};
  if (f.month) filter.shoppingDate = { $gte: `${f.month}-01`, $lte: `${f.month}-31` };
  if (f.memberUid) filter.assigneeUids = f.memberUid;
  if (f.category) filter["items.categorySlug"] = f.category;
  if (f.status) filter.status = f.status;
  if (f.q) filter["items.name"] = { $regex: f.q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").slice(0, 40), $options: "i" };
  if (!isStaff(actor.role)) filter.status = f.status ?? { $ne: "draft" };
  const [lists, total] = await Promise.all([
    c.find(filter).sort({ shoppingDate: f.sort === "date_asc" ? 1 : -1 }).skip((f.page - 1) * f.limit).limit(f.limit).toArray(),
    c.countDocuments(filter),
  ]);
  const ids = lists.map((l) => l._id);
  const [assigns, purchases, users] = await Promise.all([
    (await col<BazarAssignmentDoc>("bazar_assignments")).find({ listId: { $in: ids } }).toArray(),
    (await col<BazarPurchaseDoc>("bazar_purchase_entries")).find({ listId: { $in: ids } }).toArray(),
    (await col<UserDoc>("users")).find({}, { projection: { uid: 1, name: 1 } }).limit(500).toArray(),
  ]);
  const names = new Map(users.map((u) => [u.uid, u.name]));
  const items = lists.map((l) => {
    const ps = purchases.filter((p) => String(p.listId) === String(l._id));
    const rows = comparison(l, ps).map((r) => r);
    return {
      ...l,
      assignees: assigns.filter((a) => String(a.listId) === String(l._id)).map((a) => ({ assignmentId: a._id, memberUid: a.memberUid, memberName: names.get(a.memberUid) ?? "Unknown", itemIds: a.itemIds, status: a.status, submittedAt: a.submittedAt })),
      comparison: rows,
      purchases: ps.map((p) => canSeePrice(actor, p) ? p : { ...p, unitPricePoisha: null, totalPoisha: 0 }),
      totalPoisha: isStaff(actor.role) || l.status === "approved" ? l.totalPoisha : undefined,
    };
  });
  return { items, total };
}

function canSeePrice(actor: Actor, p: BazarPurchaseDoc): boolean {
  return isStaff(actor.role) || p.buyerUid === actor.uid;
}

export interface ComparisonRow {
  itemId: string;
  name: string;
  unit: string;
  requiredQtyMilli: number;
  purchasedQtyMilli: number;
  differenceMilli: number;
  status: PurchaseStatus | "pending";
  extra: boolean;
}

/** Required quantities are immutable list snapshots; purchases are compared without altering them. */
export function comparison(list: BazarListDoc, purchases: BazarPurchaseDoc[]): ComparisonRow[] {
  const rows: ComparisonRow[] = list.items.map((i) => {
    const ps = purchases.filter((p) => p.itemId === i.itemId);
    if (ps.length === 0) return { itemId: i.itemId, name: i.name, unit: i.unit, requiredQtyMilli: i.requiredQtyMilli, purchasedQtyMilli: 0, differenceMilli: -i.requiredQtyMilli, status: "pending", extra: false };
    const got = ps.reduce((s, p) => s + p.purchasedQtyMilli, 0);
    const unavailable = ps.every((p) => p.unavailable);
    return { itemId: i.itemId, name: i.name, unit: i.unit, requiredQtyMilli: i.requiredQtyMilli, purchasedQtyMilli: got, differenceMilli: qtyDifference(i.requiredQtyMilli, got), status: purchaseStatus(i.requiredQtyMilli, got, unavailable), extra: false };
  });
  for (const p of purchases.filter((p) => p.extra))
    rows.push({ itemId: p.itemId, name: p.name, unit: p.unit, requiredQtyMilli: 0, purchasedQtyMilli: p.purchasedQtyMilli, differenceMilli: p.purchasedQtyMilli, status: "extra", extra: true });
  return rows;
}

export async function myAssignments(uid: string) {
  const assigns = await (await col<BazarAssignmentDoc>("bazar_assignments")).find({ memberUid: uid }).sort({ createdAt: -1 }).limit(50).toArray();
  const lists = await (await col<BazarListDoc>("bazar_lists")).find({ _id: { $in: assigns.map((a) => a.listId) }, status: { $ne: "draft" } }).toArray();
  const lm = new Map(lists.map((l) => [String(l._id), l]));
  return assigns
    .map((a) => {
      const l = lm.get(String(a.listId));
      if (!l) return null;
      return { assignmentId: a._id, listId: l._id, shoppingDate: l.shoppingDate, status: a.status, listStatus: l.status, instructions: l.instructions, items: l.items.filter((i) => a.itemIds.includes(i.itemId)) };
    })
    .filter(Boolean);
}
