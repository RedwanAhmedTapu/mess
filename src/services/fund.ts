import { ObjectId, type ClientSession } from "mongodb";
import { col, isDuplicateKey, withTx } from "@/lib/mongodb";
import { ApiError } from "@/lib/api";
import { audit, type Actor } from "@/services/audit";
import { assertMonthNotPurged } from "@/lib/purge-guard";
import type { ExpenseDoc, FundTxDoc } from "@/models/types";

type FundType = FundTxDoc["type"];

const DIRECTION: Partial<Record<FundType, "in" | "out">> = {
  opening: "in",
  contribution: "in",
  income: "in",
  expense: "out",
  refund: "out",
};

export interface FundInput {
  type: Exclude<FundType, "bazar" | "reversal">;
  direction?: "in" | "out";
  amountPoisha: number;
  date: string;
  category: string;
  description: string;
  attachmentRef?: string;
  clientRequestId: string;
}

export async function addFundTx(actor: Actor, input: FundInput) {
  await assertMonthNotPurged(input.date.slice(0, 7));
  const direction = DIRECTION[input.type] ?? input.direction;
  if (!direction) throw new ApiError(400, "DIRECTION_REQUIRED", "Adjustments need a direction (in/out)");
  const c = await col<FundTxDoc>("fund_transactions");
  if (input.type === "opening" && (await c.findOne({ type: "opening" })))
    throw new ApiError(409, "OPENING_EXISTS", "An opening balance already exists. Use an adjustment to correct it.");
  try {
    const out = await withTx(async (session, db) => {
      const r = await db.collection<FundTxDoc>("fund_transactions").insertOne(
        { type: input.type, direction, amountPoisha: input.amountPoisha, date: input.date, category: input.category, description: input.description, attachmentRef: input.attachmentRef, sourceType: "manual", clientRequestId: input.clientRequestId, createdAt: new Date(), createdBy: actor.uid, createdByName: actor.name } as FundTxDoc,
        { session },
      );
      await audit(actor, { action: `fund.${input.type}`, targetType: "fund_transaction", targetId: String(r.insertedId), after: { direction, amountPoisha: input.amountPoisha, date: input.date, category: input.category } }, session);
      return r.insertedId;
    });
    return { id: out, duplicate: false };
  } catch (e) {
    if (isDuplicateKey(e)) {
      const ex = await c.findOne({ clientRequestId: input.clientRequestId });
      if (ex) return { id: ex._id, duplicate: true };
    }
    throw e;
  }
}

/** Excludes legacy bazar rows that were previously posted to the Mess Fund before the Meal Pool split. */
export const NON_LEGACY_BAZAR_FILTER = {
  type: { $ne: "bazar" },
  sourceType: { $ne: "bazar" },
  legacy: { $ne: true },
} as const;

/** Used by non-bazar expenses; keyed so one source can never hit the fund twice. */
export async function postSourcedFundTx(
  session: ClientSession,
  actor: Actor,
  tx: { type: Exclude<FundType, "bazar">; direction: "in" | "out"; amountPoisha: number; date: string; category: string; description: string; sourceType: "expense"; sourceKey: string },
) {
  const db = await col<FundTxDoc>("fund_transactions");
  await db.insertOne({ ...tx, createdAt: new Date(), createdBy: actor.uid, createdByName: actor.name } as FundTxDoc, { session });
}

export async function fundSummary(month?: string) {
  const c = await col<FundTxDoc>("fund_transactions");
  const [totals, byMonth, byCategory] = await Promise.all([
    c.aggregate<{ _id: { type: string; direction: string }; sum: number }>([
      { $match: NON_LEGACY_BAZAR_FILTER },
      { $group: { _id: { type: "$type", direction: "$direction" }, sum: { $sum: "$amountPoisha" } } },
    ]).toArray(),
    c.aggregate<{ _id: { m: string; d: string }; sum: number }>([
      { $match: NON_LEGACY_BAZAR_FILTER },
      { $group: { _id: { m: { $substrBytes: ["$date", 0, 7] }, d: "$direction" }, sum: { $sum: "$amountPoisha" } } },
      { $sort: { "_id.m": 1 } },
    ]).toArray(),
    c.aggregate<{ _id: string; sum: number }>([
      { $match: { ...NON_LEGACY_BAZAR_FILTER, direction: "out", ...(month ? { date: { $gte: `${month}-01`, $lte: `${month}-31` } } : {}) } },
      { $group: { _id: "$category", sum: { $sum: "$amountPoisha" } } },
      { $sort: { sum: -1 } },
    ]).toArray(),
  ]);
  const sum = (f: (t: { type: string; direction: string }) => boolean) => totals.filter((t) => f(t._id)).reduce((s, t) => s + t.sum, 0);
  const opening = sum((t) => t.type === "opening");
  const income = sum((t) => t.direction === "in" && t.type !== "opening");
  const contributions = sum((t) => t.type === "contribution");
  const expenses = sum((t) => t.direction === "out");
  const months = [...new Set(byMonth.map((r) => r._id.m))];
  let running = 0;
  const series = months.map((m) => {
    const inn = byMonth.find((r) => r._id.m === m && r._id.d === "in")?.sum ?? 0;
    const out = byMonth.find((r) => r._id.m === m && r._id.d === "out")?.sum ?? 0;
    running += inn - out;
    return { month: m, incomePoisha: inn, expensePoisha: out, balancePoisha: running };
  });
  const sel = month ? series.find((s) => s.month === month) : undefined;
  return {
    openingPoisha: opening,
    totalIncomePoisha: income,
    totalContributionsPoisha: contributions,
    totalExpensesPoisha: expenses,
    availablePoisha: opening + income - expenses,
    monthIncomePoisha: sel?.incomePoisha ?? 0,
    monthExpensePoisha: sel?.expensePoisha ?? 0,
    series: series.slice(-12),
    byCategory: byCategory.map((r) => ({ category: r._id, totalPoisha: r.sum })),
  };
}

export async function listFundTx(f: { month?: string; category?: string; page: number; limit: number }) {
  const c = await col<FundTxDoc>("fund_transactions");
  const filter: Record<string, unknown> = { ...NON_LEGACY_BAZAR_FILTER };
  if (f.month) filter.date = { $gte: `${f.month}-01`, $lte: `${f.month}-31` };
  if (f.category) filter.category = f.category;
  const [items, total] = await Promise.all([c.find(filter).sort({ date: -1, createdAt: -1 }).skip((f.page - 1) * f.limit).limit(f.limit).toArray(), c.countDocuments(filter)]);
  return { items, total };
}

/* ------------------------------ expenses ------------------------------ */

export interface ExpenseInput {
  title: string;
  category: string;
  amountPoisha: number;
  date: string;
  description?: string;
  paidBy?: string;
  paymentSource?: string;
  notes?: string;
  clientRequestId: string;
}

export async function createExpense(actor: Actor, input: ExpenseInput) {
  await assertMonthNotPurged(input.date.slice(0, 7));
  const c = await col<ExpenseDoc>("expenses");
  try {
    const id = await withTx(async (session, db) => {
      const r = await db.collection<ExpenseDoc>("expenses").insertOne({ ...input, voided: false, createdAt: new Date(), createdBy: actor.uid } as ExpenseDoc, { session });
      await postSourcedFundTx(session, actor, { type: "expense", direction: "out", amountPoisha: input.amountPoisha, date: input.date, category: input.category, description: input.title, sourceType: "expense", sourceKey: `expense:${r.insertedId}` });
      await audit(actor, { action: "expense.create", targetType: "expense", targetId: String(r.insertedId), after: { title: input.title, category: input.category, amountPoisha: input.amountPoisha, date: input.date } }, session);
      return r.insertedId;
    });
    return { id, duplicate: false };
  } catch (e) {
    if (isDuplicateKey(e)) {
      const ex = await c.findOne({ clientRequestId: input.clientRequestId });
      if (ex) return { id: ex._id, duplicate: true };
    }
    throw e;
  }
}

export async function voidExpense(actor: Actor, id: ObjectId, reason: string) {
  const pre = await (await col<ExpenseDoc>("expenses")).findOne({ _id: id }, { projection: { date: 1 } });
  if (pre) await assertMonthNotPurged(pre.date.slice(0, 7));
  await withTx(async (session, db) => {
    const exp = await db.collection<ExpenseDoc>("expenses").findOneAndUpdate({ _id: id, voided: false }, { $set: { voided: true, voidReason: reason } }, { session, returnDocument: "before" });
    if (!exp) throw new ApiError(404, "NOT_FOUND", "Expense not found or already voided");
    await postSourcedFundTx(session, actor, { type: "reversal", direction: "in", amountPoisha: exp.amountPoisha, date: new Date().toISOString().slice(0, 10), category: exp.category, description: `Void: ${exp.title}`, sourceType: "expense", sourceKey: `expense-void:${id}` });
    await audit(actor, { action: "expense.void", targetType: "expense", targetId: String(id), before: { amountPoisha: exp.amountPoisha, title: exp.title }, reason }, session);
  });
}

export async function listExpenses(f: { month?: string; category?: string; from?: string; to?: string; page: number; limit: number }) {
  const c = await col<ExpenseDoc>("expenses");
  const filter: Record<string, unknown> = {};
  const range: Record<string, string> = {};
  if (f.month) {
    range.$gte = `${f.month}-01`;
    range.$lte = `${f.month}-31`;
  }
  if (f.from) range.$gte = f.from;
  if (f.to) range.$lte = f.to;
  if (Object.keys(range).length) filter.date = range;
  if (f.category) filter.category = f.category;
  const [items, total, agg] = await Promise.all([
    c.find(filter).sort({ date: -1, createdAt: -1 }).skip((f.page - 1) * f.limit).limit(f.limit).toArray(),
    c.countDocuments(filter),
    c.aggregate<{ _id: string; sum: number }>([{ $match: { ...filter, voided: false } }, { $group: { _id: "$category", sum: { $sum: "$amountPoisha" } } }, { $sort: { sum: -1 } }]).toArray(),
  ]);
  return { items, total, byCategory: agg.map((a) => ({ category: a._id, totalPoisha: a.sum })), totalPoisha: agg.reduce((s, a) => s + a.sum, 0) };
}
