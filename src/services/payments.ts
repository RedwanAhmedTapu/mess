import { ObjectId } from "mongodb";
import { col, isDuplicateKey, withTx } from "@/lib/mongodb";
import { ApiError } from "@/lib/api";
import { audit, type Actor } from "@/services/audit";
import { notify, flushEmails } from "@/services/notifications";
import { evaluateLowBalances } from "@/services/accounting";
import { formatBdt } from "@/lib/domain/money";
import { lastNMonths } from "@/lib/domain/pool";
import { isStaff } from "@/lib/permissions";
import { assertMonthNotPurged } from "@/lib/purge-guard";
import type { LedgerBucket, LedgerDoc, PaymentDoc, UserDoc } from "@/models/types";

export type EntryType = "deposit" | "refund" | "due" | "adjustment";

export interface CreateEntryInput {
  type: EntryType;
  memberUid: string;
  amountPoisha: number;
  /** only for adjustment */
  direction?: "credit" | "debit";
  paymentDate: string;
  method?: PaymentDoc["method"];
  reference?: string;
  notes?: string;
  clientRequestId: string;
}

function effectFor(i: CreateEntryInput): number {
  switch (i.type) {
    case "deposit":
    case "refund":
      return i.amountPoisha;
    case "due":
      return -i.amountPoisha;
    case "adjustment":
      return i.direction === "debit" ? -i.amountPoisha : i.amountPoisha;
  }
}

/**
 * Manager-only. Idempotent: the same clientRequestId never creates a second record
 * (unique indexes on member_payments.clientRequestId and ledger.idempotencyKey).
 */
export async function createEntry(actor: Actor, input: CreateEntryInput): Promise<{ id: ObjectId; duplicate: boolean }> {
  await assertMonthNotPurged(input.paymentDate.slice(0, 7));
  const member = await (await col<UserDoc>("users")).findOne({ uid: input.memberUid });
  if (!member) throw new ApiError(404, "NOT_FOUND", "Member not found");
  const effect = effectFor(input);
  const bucket: LedgerBucket = input.type;
  const key = `${input.type}:${input.clientRequestId}`;
  try {
    const out = await withTx(async (session, db) => {
      const now = new Date();
      let refId: ObjectId | undefined;
      if (input.type === "deposit") {
        const r = await db.collection<PaymentDoc>("member_payments").insertOne(
          {
            memberUid: input.memberUid,
            amountPoisha: input.amountPoisha,
            paymentDate: input.paymentDate,
            method: input.method ?? "cash",
            reference: input.reference,
            notes: input.notes,
            clientRequestId: input.clientRequestId,
            reversed: false,
            createdAt: now,
            createdBy: actor.uid,
          } as PaymentDoc,
          { session },
        );
        refId = r.insertedId;
      }
      const l = await db.collection<LedgerDoc>("member_account_ledger").insertOne(
        {
          memberUid: input.memberUid,
          bucket,
          kind: "entry",
          effectPoisha: effect,
          refId,
          idempotencyKey: key,
          note: input.notes,
          date: input.paymentDate,
          createdAt: now,
          createdBy: actor.uid,
        } as LedgerDoc,
        { session },
      );
      const id = refId ?? l.insertedId;
      await audit(actor, { action: `ledger.${input.type}`, targetType: "ledger", targetId: String(id), subjectUid: input.memberUid, after: { amountPoisha: input.amountPoisha, effectPoisha: effect, method: input.method, reference: input.reference, date: input.paymentDate }, reason: input.notes }, session);
      if (input.type === "deposit")
        await notify({ userUid: input.memberUid, type: "payment", title: "Payment recorded", body: `A deposit of ${formatBdt(input.amountPoisha)} was recorded on ${input.paymentDate}.`, link: "/payments" }, session);
      return id;
    });
    await flushEmails();
    await evaluateLowBalances([input.memberUid]);
    return { id: out, duplicate: false };
  } catch (e) {
    if (isDuplicateKey(e)) {
      const existing = await (await col<LedgerDoc>("member_account_ledger")).findOne({ idempotencyKey: key });
      if (existing) return { id: existing.refId ?? existing._id, duplicate: true };
    }
    throw e;
  }
}

/** Corrections are reversal entries — original records are never edited or deleted. */
export async function reverseEntry(actor: Actor, id: ObjectId, reason: string) {
  const prePay = await (await col<PaymentDoc>("member_payments")).findOne({ _id: id }, { projection: { paymentDate: 1 } });
  const preLedger = prePay ? null : await (await col<LedgerDoc>("member_account_ledger")).findOne({ _id: id }, { projection: { date: 1 } });
  const targetMonth = (prePay?.paymentDate ?? preLedger?.date)?.slice(0, 7);
  if (targetMonth) await assertMonthNotPurged(targetMonth);
  const out = await withTx(async (session, db) => {
    const payments = db.collection<PaymentDoc>("member_payments");
    const ledger = db.collection<LedgerDoc>("member_account_ledger");
    const now = new Date();
    const pay = await payments.findOne({ _id: id }, { session });
    let orig: LedgerDoc | null;
    if (pay) {
      if (pay.reversed) throw new ApiError(409, "ALREADY_REVERSED", "Payment already reversed");
      orig = await ledger.findOne({ refId: id, kind: "entry" }, { session });
      await payments.updateOne({ _id: id }, { $set: { reversed: true, reversedAt: now, reversalReason: reason } }, { session });
    } else {
      orig = await ledger.findOne({ _id: id, kind: "entry" }, { session });
    }
    if (!orig) throw new ApiError(404, "NOT_FOUND", "Entry not found");
    try {
      await ledger.insertOne(
        { memberUid: orig.memberUid, bucket: orig.bucket, kind: "reversal", effectPoisha: -orig.effectPoisha, refId: orig._id, idempotencyKey: `reverse:${orig._id}`, note: `Reversal: ${reason}`, date: now.toISOString().slice(0, 10), createdAt: now, createdBy: actor.uid } as LedgerDoc,
        { session },
      );
    } catch (e) {
      if (isDuplicateKey(e)) throw new ApiError(409, "ALREADY_REVERSED", "Entry already reversed");
      throw e;
    }
    await audit(actor, { action: "ledger.reverse", targetType: "ledger", targetId: String(id), subjectUid: orig.memberUid, before: { bucket: orig.bucket, effectPoisha: orig.effectPoisha }, reason }, session);
    return orig.memberUid;
  });
  await evaluateLowBalances([out]);
}

export interface ListFilter {
  memberUid?: string;
  month?: string;
  from?: string;
  to?: string;
  page: number;
  limit: number;
}

export async function listPayments(actor: Actor, f: ListFilter) {
  const memberUid = isStaff(actor.role) ? f.memberUid : actor.uid;
  const filter: Record<string, unknown> = {};
  if (memberUid) filter.memberUid = memberUid;
  const range: Record<string, string> = {};
  if (f.month) {
    range.$gte = `${f.month}-01`;
    range.$lte = `${f.month}-31`;
  }
  if (f.from) range.$gte = f.from;
  if (f.to) range.$lte = f.to;
  if (Object.keys(range).length) filter.paymentDate = range;
  const pc = await col<PaymentDoc>("member_payments");
  const [items, total, totals] = await Promise.all([
    pc.find(filter).sort({ paymentDate: -1, createdAt: -1 }).skip((f.page - 1) * f.limit).limit(f.limit).toArray(),
    pc.countDocuments(filter),
    pc.aggregate<{ _id: null; sum: number }>([{ $match: { ...filter, reversed: false } }, { $group: { _id: null, sum: { $sum: "$amountPoisha" } } }]).toArray(),
  ]);
  const lfilter: Record<string, unknown> = { bucket: { $ne: "deposit" } };
  if (memberUid) lfilter.memberUid = memberUid;
  if (Object.keys(range).length) lfilter.date = range;
  const other = await (await col<LedgerDoc>("member_account_ledger")).find(lfilter).sort({ createdAt: -1 }).limit(100).toArray();
  const uids = [...new Set([...items.map((i) => i.memberUid), ...other.map((o) => o.memberUid)])];
  const users = await (await col<UserDoc>("users")).find({ uid: { $in: uids } }, { projection: { uid: 1, name: 1 } }).toArray();
  const names = Object.fromEntries(users.map((u) => [u.uid, u.name]));
  return { items: items.map((i) => ({ ...i, memberName: names[i.memberUid] })), other: other.map((o) => ({ ...o, memberName: names[o.memberUid] })), total, totalDepositedPoisha: totals[0]?.sum ?? 0 };
}

/**
 * Staff "Monthly summary" matrix: members x last 12 months deposit totals using ONE $group aggregation.
 */
export async function monthlyDepositMatrix(endingMonth: string, count = 12) {
  const months = lastNMonths(endingMonth, count);
  const start = `${months[0]}-01`;
  const end = `${months[months.length - 1]}-31`;

  const [users, agg] = await Promise.all([
    (await col<UserDoc>("users")).find({}, { projection: { uid: 1, name: 1, status: 1 } }).sort({ name: 1 }).limit(500).toArray(),
    (await col<PaymentDoc>("member_payments"))
      .aggregate<{ _id: { uid: string; month: string }; sum: number; count: number }>([
        { $match: { reversed: false, paymentDate: { $gte: start, $lte: end } } },
        {
          $group: {
            _id: { uid: "$memberUid", month: { $substrBytes: ["$paymentDate", 0, 7] } },
            sum: { $sum: "$amountPoisha" },
            count: { $sum: 1 },
          },
        },
      ])
      .toArray(),
  ]);

  const cellMap = new Map<string, { sum: number; count: number }>();
  for (const row of agg) {
    cellMap.set(`${row._id.uid}|${row._id.month}`, { sum: row.sum, count: row.count });
  }

  const rows = users.map((u) => {
    const byMonth: Record<string, { totalPoisha: number; count: number }> = {};
    let totalPoisha = 0;
    for (const m of months) {
      const cell = cellMap.get(`${u.uid}|${m}`);
      const amt = cell?.sum ?? 0;
      byMonth[m] = { totalPoisha: amt, count: cell?.count ?? 0 };
      totalPoisha += amt;
    }
    return { uid: u.uid, name: u.name, status: u.status, byMonth, totalPoisha };
  });

  const columnTotals: Record<string, number> = {};
  for (const m of months) {
    columnTotals[m] = rows.reduce((s, r) => s + r.byMonth[m].totalPoisha, 0);
  }

  return {
    months,
    rows,
    columnTotals,
    grandTotalPoisha: rows.reduce((s, r) => s + r.totalPoisha, 0),
  };
}
