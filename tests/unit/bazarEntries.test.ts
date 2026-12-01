import { ObjectId } from "mongodb";
import { beforeEach, describe, expect, it, vi } from "vitest";

type Doc = Record<string, unknown> & { _id?: ObjectId };
const dbStore = new Map<string, Doc[]>();
const settingsState = { bazarBuyerCredit: false };

function getStore(name: string): Doc[] {
  let arr = dbStore.get(name);
  if (!arr) dbStore.set(name, (arr = []));
  return arr;
}

function getProp(doc: Doc, path: string): unknown {
  return path.split(".").reduce<unknown>((cur, k) => (cur && typeof cur === "object" ? (cur as Record<string, unknown>)[k] : undefined), doc);
}

function matches(doc: Doc, filter: Record<string, unknown> = {}): boolean {
  for (const [k, cond] of Object.entries(filter)) {
    if (k === "$or") {
      if (!(cond as Record<string, unknown>[]).some((s) => matches(doc, s))) return false;
      continue;
    }
    const val = getProp(doc, k);
    if (cond && typeof cond === "object" && !Array.isArray(cond) && !(cond instanceof Date) && !(cond instanceof ObjectId) && !(cond instanceof RegExp)) {
      const op = cond as Record<string, unknown>;
      if ("$in" in op && !(op.$in as unknown[]).some((x) => String(x) === String(val))) return false;
      if ("$ne" in op && String(val) === String(op.$ne)) return false;
      if ("$gte" in op && (val === undefined || (val as string | number) < (op.$gte as string | number))) return false;
      if ("$lte" in op && (val === undefined || (val as string | number) > (op.$lte as string | number))) return false;
      if ("$lt" in op && (val === undefined || (val as string | number) >= (op.$lt as string | number))) return false;
    } else if (cond instanceof ObjectId && val instanceof ObjectId) {
      if (!cond.equals(val)) return false;
    } else if (val !== cond) {
      return false;
    }
  }
  return true;
}

function makeCollection(name: string) {
  return {
    async findOne(filter: Record<string, unknown> = {}) {
      return getStore(name).find((d) => matches(d, filter)) ?? null;
    },
    find(filter: Record<string, unknown> = {}) {
      const rows = getStore(name).filter((d) => matches(d, filter));
      let skipN = 0;
      let limitN = Infinity;
      const cursor = {
        sort() {
          return cursor;
        },
        skip(n: number) {
          skipN = n;
          return cursor;
        },
        limit(n: number) {
          limitN = n;
          return cursor;
        },
        async toArray() {
          return rows.slice(skipN, skipN + limitN);
        },
      };
      return cursor;
    },
    async countDocuments(filter: Record<string, unknown> = {}) {
      return getStore(name).filter((d) => matches(d, filter)).length;
    },
    async insertOne(doc: Doc) {
      const arr = getStore(name);
      if (name === "bazar_entries" && arr.some((x) => x.clientRequestId === doc.clientRequestId)) {
        const err = new Error("dup key") as Error & { code: number };
        err.code = 11000;
        throw err;
      }
      if (name === "member_account_ledger" && arr.some((x) => x.idempotencyKey === doc.idempotencyKey)) {
        const err = new Error("dup key") as Error & { code: number };
        err.code = 11000;
        throw err;
      }
      const inserted = { ...doc, _id: doc._id ?? new ObjectId() };
      arr.push(inserted);
      return { insertedId: inserted._id };
    },
    async insertMany(docs: Doc[]) {
      for (const d of docs) await this.insertOne(d);
    },
    async findOneAndUpdate(filter: Record<string, unknown>, update: { $set?: Record<string, unknown>; $unset?: Record<string, unknown> }, opts?: { returnDocument?: "before" | "after" }) {
      const arr = getStore(name);
      const idx = arr.findIndex((d) => matches(d, filter));
      if (idx === -1) return null;
      const before = { ...arr[idx] };
      const next = { ...arr[idx], ...(update.$set ?? {}) };
      for (const k of Object.keys(update.$unset ?? {})) delete (next as Record<string, unknown>)[k];
      arr[idx] = next;
      return opts?.returnDocument === "before" ? before : next;
    },
    async deleteOne(filter: Record<string, unknown>) {
      const arr = getStore(name);
      const idx = arr.findIndex((d) => matches(d, filter));
      if (idx === -1) return { deletedCount: 0 };
      arr.splice(idx, 1);
      return { deletedCount: 1 };
    },
    aggregate(pipeline: Record<string, unknown>[]) {
      return {
        async toArray() {
          let rows = [...getStore(name)];
          for (const st of pipeline) {
            if ("$match" in st) rows = rows.filter((r) => matches(r, st.$match as Record<string, unknown>));
            if ("$group" in st) {
              const g = st.$group as { _id: unknown };
              const buckets = new Map<string, { _id: unknown; sum: number; count: number }>();
              for (const r of rows) {
                const keyVal =
                  g._id === null
                    ? null
                    : g._id === "$status"
                      ? r.status
                      : typeof g._id === "object" && g._id !== null && "$substrBytes" in g._id
                        ? String(r.date ?? r.paymentDate ?? "").slice(0, 7)
                        : null;
                const k = JSON.stringify(keyVal);
                const cur = buckets.get(k) ?? { _id: keyVal, sum: 0, count: 0 };
                cur.sum += Number(r.totalPoisha ?? r.amountPoisha ?? 0);
                cur.count += 1;
                buckets.set(k, cur);
              }
              return [...buckets.values()];
            }
          }
          return rows;
        },
      };
    },
  };
}

vi.mock("@/lib/mongodb", () => ({
  col: async (name: string) => makeCollection(name),
  isDuplicateKey: (e: unknown) => (e as { code?: number })?.code === 11000,
  withTx: async (fn: (session: unknown, db: { collection: (n: string) => ReturnType<typeof makeCollection> }) => Promise<unknown>) =>
    fn({}, { collection: (n: string) => makeCollection(n) }),
}));

vi.mock("@/services/settings", () => ({
  getSettings: async () => ({
    _id: "main",
    messName: "Test Mess",
    timezone: "Asia/Dhaka",
    currency: "BDT",
    cutoff: { openDaysBefore: 1, openTime: "21:00", closeTime: "06:00" },
    nextMonthPlanningTime: "20:30",
    bazarBuyerCredit: settingsState.bazarBuyerCredit,
    points: { breakfast: 50, lunch: 100, dinner: 100 },
    defaultMeal: { breakfast: true, lunch: true, dinner: true },
    lowBalanceThresholdPoisha: 50000,
    notifications: { email: false, payment: false, bazar: false, mealOverride: false, lowBalance: false },
    managerUid: "mgr1",
  }),
}));

vi.mock("@/services/notifications", () => ({
  notify: async () => false,
  flushEmails: async () => {},
}));

vi.mock("@/services/accounting", () => ({
  evaluateLowBalances: async () => 0,
}));

vi.mock("@/services/meals", () => ({
  getMealSheet: async () => ({
    month: "2026-11",
    days: [],
    finalized: false,
    purged: false,
    ratePoisha: null,
    dateRates: {},
    messName: "Test Mess",
    rows: [],
    totalPointsH: 1000,
    totalChargePoisha: 0,
  }),
}));

import {
  approveBazarEntry,
  createBazarEntry,
  deleteBazarEntry,
  listBazarEntries,
  rejectBazarEntry,
  updateBazarEntry,
  voidBazarEntry,
} from "@/services/bazar";
import { mealPoolSummary } from "@/services/pool";

const buyerActor = { uid: "u1", name: "Alice", role: "member" as const };
const otherActor = { uid: "u2", name: "Bob", role: "member" as const };
const mgrActor = { uid: "mgr1", name: "Manager", role: "manager" as const };

describe("bazar_entries workflow, pool sync & buyer credit", () => {
  beforeEach(() => {
    dbStore.clear();
    settingsState.bazarBuyerCredit = false;
    getStore("users").push(
      { _id: new ObjectId(), uid: "u1", name: "Alice", status: "active", createdAt: new Date("2026-10-01Z") },
      { _id: new ObjectId(), uid: "u2", name: "Bob", status: "active", createdAt: new Date("2026-10-01Z") },
      { _id: new ObjectId(), uid: "mgr1", name: "Manager", status: "active", createdAt: new Date("2026-10-01Z") },
    );
  });

  it("enforces owner-only pending edit/delete, idempotent submission, itemized mismatch reporting, and pool-only approval", async () => {
    const res = await createBazarEntry(buyerActor, {
      date: "2026-11-10",
      totalPoisha: 150_000,
      items: [{ name: "Rice", qtyMilli: 5000, unit: "kg", totalPoisha: 120_000 }],
      note: "Morning bazar",
      clientRequestId: "req-bazar-1",
    });
    expect(res.duplicate).toBe(false);
    expect(res.status).toBe("pending");

    // Duplicate clientRequestId is idempotent
    const dup = await createBazarEntry(buyerActor, {
      date: "2026-11-10",
      totalPoisha: 150_000,
      clientRequestId: "req-bazar-1",
    });
    expect(dup.duplicate).toBe(true);
    expect(String(dup.id)).toBe(String(res.id));

    // Other member cannot edit or delete u1's entry (IDOR protection)
    await expect(updateBazarEntry(otherActor, res.id, { totalPoisha: 100_000 })).rejects.toMatchObject({ status: 403 });
    await expect(deleteBazarEntry(otherActor, res.id)).rejects.toMatchObject({ status: 403 });

    // Only approved entries count in Pool
    const listed = await listBazarEntries({ month: "2026-11", page: 1, limit: 20 });
    expect(listed.items[0].itemizedMismatch).toBe(true);
    expect(listed.items[0].itemizedSumPoisha).toBe(120_000);
    expect((await mealPoolSummary("2026-11")).bazarPoisha).toBe(0);

    // Owner edits pending entry, then manager approves
    await updateBazarEntry(buyerActor, res.id, { totalPoisha: 160_000 });
    await approveBazarEntry(mgrActor, res.id);
    expect((await mealPoolSummary("2026-11")).bazarPoisha).toBe(160_000);

    // Approving again fails cleanly (counted at most once) & approved cannot be edited or deleted
    await expect(approveBazarEntry(mgrActor, res.id)).rejects.toMatchObject({ status: 409 });
    await expect(updateBazarEntry(buyerActor, res.id, { totalPoisha: 170_000 })).rejects.toMatchObject({ status: 409 });
    await expect(deleteBazarEntry(buyerActor, res.id)).rejects.toMatchObject({ status: 409 });

    // No buyer credit when bazarBuyerCredit is false
    expect(getStore("member_account_ledger")).toHaveLength(0);

    // Reject & resubmit flow
    const res2 = await createBazarEntry(buyerActor, {
      date: "2026-11-12",
      totalPoisha: 50_000,
      clientRequestId: "req-bazar-2",
    });
    await rejectBazarEntry(mgrActor, res2.id, "Receipt unclear");
    const resubmitted = await updateBazarEntry(buyerActor, res2.id, { totalPoisha: 45_000 });
    expect(resubmitted.status).toBe("pending");
    await deleteBazarEntry(buyerActor, res2.id);
    expect(getStore("bazar_entries")).toHaveLength(1);
  });

  it("credits buyer idempotently when bazarBuyerCredit=true and reverses cleanly on void", async () => {
    settingsState.bazarBuyerCredit = true;
    const res = await createBazarEntry(buyerActor, {
      date: "2026-11-15",
      totalPoisha: 85_000,
      clientRequestId: "req-bazar-credit-1",
    });

    await approveBazarEntry(mgrActor, res.id);
    const ledger = getStore("member_account_ledger");
    expect(ledger).toHaveLength(1);
    expect(ledger[0]).toMatchObject({
      memberUid: "u1",
      bucket: "adjustment",
      kind: "entry",
      effectPoisha: 85_000,
      idempotencyKey: `bazar:${res.id}`,
      note: "Bazar paid by member",
    });
    expect((await mealPoolSummary("2026-11")).bazarPoisha).toBe(85_000);

    // Void reverses buyer credit and excludes from Pool
    await voidBazarEntry(mgrActor, res.id, "Duplicate paper bill");
    expect(ledger).toHaveLength(2);
    expect(ledger[1]).toMatchObject({
      memberUid: "u1",
      bucket: "adjustment",
      kind: "reversal",
      effectPoisha: -85_000,
      idempotencyKey: `bazar_void:${res.id}`,
    });
    expect((await mealPoolSummary("2026-11")).bazarPoisha).toBe(0);
    await expect(voidBazarEntry(mgrActor, res.id, "Twice")).rejects.toMatchObject({ status: 409 });
  });
});
