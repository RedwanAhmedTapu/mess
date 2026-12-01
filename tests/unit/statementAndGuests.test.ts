import { ObjectId } from "mongodb";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type Doc = Record<string, unknown> & { _id?: ObjectId };
const dbStore = new Map<string, Doc[]>();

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
    const val = getProp(doc, k);
    if (cond && typeof cond === "object" && !Array.isArray(cond) && !(cond instanceof Date) && !(cond instanceof ObjectId)) {
      const op = cond as Record<string, unknown>;
      if ("$in" in op && !(op.$in as unknown[]).some((x) => String(x) === String(val))) return false;
      if ("$gte" in op && (val === undefined || (val as string | number) < (op.$gte as string | number))) return false;
      if ("$lte" in op && (val === undefined || (val as string | number) > (op.$lte as string | number))) return false;
    } else if (cond instanceof ObjectId && val instanceof ObjectId) {
      if (!cond.equals(val)) return false;
    } else if (val !== cond) {
      return false;
    }
  }
  return true;
}

function makeCol(name: string) {
  return {
    async findOne(filter: Record<string, unknown> = {}) {
      return getStore(name).find((d) => matches(d, filter)) ?? null;
    },
    find(filter: Record<string, unknown> = {}) {
      const rows = getStore(name).filter((d) => matches(d, filter));
      let sortSpec: Record<string, number> | null = null;
      let limitN = Infinity;
      const cursor = {
        sort(s: Record<string, number>) {
          sortSpec = s;
          return cursor;
        },
        limit(n: number) {
          limitN = n;
          return cursor;
        },
        async toArray() {
          let r = [...rows];
          if (sortSpec) {
            const [[k, dir]] = Object.entries(sortSpec);
            r.sort((a, b) => (a[k]! < b[k]! ? -1 : a[k]! > b[k]! ? 1 : 0) * (dir >= 0 ? 1 : -1));
          }
          if (Number.isFinite(limitN)) r = r.slice(0, limitN);
          return r;
        },
      };
      return cursor;
    },
    async insertOne(doc: Doc) {
      const inserted = { ...doc, _id: doc._id ?? new ObjectId() };
      getStore(name).push(inserted);
      return { insertedId: inserted._id };
    },
    async updateOne(filter: Record<string, unknown>, update: { $set?: Record<string, unknown>; $unset?: Record<string, unknown>; $setOnInsert?: Record<string, unknown> }, opts?: { upsert?: boolean }) {
      const arr = getStore(name);
      const idx = arr.findIndex((d) => matches(d, filter));
      if (idx === -1) {
        if (!opts?.upsert) return { matchedCount: 0 };
        arr.push({ _id: new ObjectId(), ...(update.$setOnInsert ?? {}), ...(update.$set ?? {}) });
        return { matchedCount: 0, upsertedCount: 1 };
      }
      const next = { ...arr[idx], ...(update.$set ?? {}) };
      for (const k of Object.keys(update.$unset ?? {})) delete (next as Record<string, unknown>)[k];
      arr[idx] = next;
      return { matchedCount: 1 };
    },
    async findOneAndUpdate(filter: Record<string, unknown>, update: { $set?: Record<string, unknown> }, opts?: { returnDocument?: "before" | "after" }) {
      const arr = getStore(name);
      const idx = arr.findIndex((d) => matches(d, filter));
      if (idx === -1) return null;
      const before = { ...arr[idx] };
      arr[idx] = { ...arr[idx], ...(update.$set ?? {}) };
      return opts?.returnDocument === "before" ? before : arr[idx];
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
              const g = st.$group as { _id: { uid?: string; bucket?: string } };
              const buckets = new Map<string, { _id: unknown; sum: number }>();
              for (const r of rows) {
                const id = { uid: r.memberUid, bucket: r.bucket };
                const k = JSON.stringify(id);
                const cur = buckets.get(k) ?? { _id: id, sum: 0 };
                cur.sum += Number(r.effectPoisha ?? 0);
                buckets.set(k, cur);
              }
              void g;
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
  col: async (name: string) => makeCol(name),
  isDuplicateKey: () => false,
  withTx: async (fn: (s: unknown, db: { collection: (n: string) => ReturnType<typeof makeCol> }) => Promise<unknown>) =>
    fn({}, { collection: (n: string) => makeCol(n) }),
}));

vi.mock("@/services/settings", () => ({
  getSettings: async () => ({
    _id: "main",
    messName: "Test Mess",
    timezone: "Asia/Dhaka",
    currency: "BDT",
    cutoff: { openDaysBefore: 1, openTime: "21:00", closeTime: "06:00" },
    nextMonthPlanningTime: "20:30",
    bazarBuyerCredit: true,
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

import { computeBalances } from "@/services/accounting";
import { getMealSheet } from "@/services/meals";
import { createGuestRequest, decideGuestRequest, setGuestMeal } from "@/services/guests";
import { getMonthlyStatement } from "@/services/statement";

const alice = { uid: "u1", name: "Alice", role: "member" as const };
const mgr = { uid: "mgr1", name: "Manager", role: "manager" as const };

describe("rice-only custom points, guest meals + requests, and monthly statement parity", () => {
  beforeEach(() => {
    dbStore.clear();
    vi.useFakeTimers();
    // 2026-11-15 22:00 Asia/Dhaka = 16:00Z -> window for 2026-11-16 is OPEN
    vi.setSystemTime(new Date("2026-11-15T16:00:00Z"));

    getStore("users").push(
      { _id: new ObjectId(), uid: "u1", name: "Alice", status: "active", createdAt: new Date("2026-10-01T00:00:00Z") },
      { _id: new ObjectId(), uid: "u2", name: "Bob", status: "active", createdAt: new Date("2026-10-01T00:00:00Z") },
    );
    getStore("meal_rate_history").push(
      { _id: new ObjectId(), month: "2026-10", ratePoisha: 5000, active: true },
      { _id: new ObjectId(), month: "2026-11", ratePoisha: 6000, active: true },
    );
    getStore("monthly_reports").push({ _id: new ObjectId(), month: "2026-10", status: "finalized" });
    getStore("monthly_meal_summaries").push(
      { _id: new ObjectId(), month: "2026-10", memberUid: "u1", memberName: "Alice", pointsH: 2000, chargePoisha: 100_000 },
      { _id: new ObjectId(), month: "2026-10", memberUid: "u2", memberName: "Bob", pointsH: 2000, chargePoisha: 100_000 },
    );
    getStore("member_account_ledger").push(
      // October deposits
      { _id: new ObjectId(), memberUid: "u1", bucket: "deposit", kind: "entry", effectPoisha: 200_000, idempotencyKey: "d1", date: "2026-10-05" },
      { _id: new ObjectId(), memberUid: "u2", bucket: "deposit", kind: "entry", effectPoisha: 200_000, idempotencyKey: "d2", date: "2026-10-05" },
      // November deposit, refund, due, and bazar credit for Alice
      { _id: new ObjectId(), memberUid: "u1", bucket: "deposit", kind: "entry", effectPoisha: 150_000, idempotencyKey: "d3", date: "2026-11-02" },
      { _id: new ObjectId(), memberUid: "u1", bucket: "refund", kind: "entry", effectPoisha: 20_000, idempotencyKey: "r1", date: "2026-11-04" },
      { _id: new ObjectId(), memberUid: "u1", bucket: "due", kind: "entry", effectPoisha: -15_000, idempotencyKey: "due1", date: "2026-11-06" },
      { _id: new ObjectId(), memberUid: "u1", bucket: "adjustment", kind: "entry", effectPoisha: 40_000, idempotencyKey: "bazar:b1", date: "2026-11-08" },
    );
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("applies rice-only lower points to Alice only while Bob remains unchanged", async () => {
    getStore("member_point_profiles").push({
      _id: new ObjectId(),
      memberUid: "u1",
      points: { lunch: 50, dinner: 50 }, // Alice rice-only = 1.5/day instead of 2.5/day
    });

    const sheet = await getMealSheet("2026-11");
    const rowAlice = sheet.rows.find((r) => r.uid === "u1")!;
    const rowBob = sheet.rows.find((r) => r.uid === "u2")!;
    expect(rowAlice.totalPointsH).toBe(30 * 150);
    expect(rowBob.totalPointsH).toBe(30 * 250);
    expect(rowAlice.customPointsUsed).toBe(true);
    expect(rowBob.customPointsUsed).toBe(false);
    expect(rowAlice.chargePoisha).toBe(45 * 6000);
    expect(rowBob.chargePoisha).toBe(75 * 6000);
  });

  it("enforces cutoff on direct guest meals, handles guest requests, and charges guest points to host", async () => {
    // 2026-11-16 is OPEN: Alice can add 2 lunch guests directly
    await setGuestMeal(alice, { hostUid: "u1", date: "2026-11-16", meal: "lunch", count: 2 });
    // 2026-11-20 is UPCOMING: direct edit fails, guest request succeeds
    await expect(setGuestMeal(alice, { hostUid: "u1", date: "2026-11-20", meal: "dinner", count: 1 })).rejects.toMatchObject({ status: 400 });
    const req = await createGuestRequest(alice, { date: "2026-11-20", meal: "dinner", targetCount: 1, reason: "Friend visiting" });
    await decideGuestRequest(mgr, req.id, "approve", "OK");
    expect(getStore("guest_meals")).toHaveLength(2);

    // Past closed day 2026-11-10 request -> reject leaves guest_meals untouched
    const rejReq = await createGuestRequest(alice, { date: "2026-11-10", meal: "lunch", targetCount: 3, reason: "Forgot to log" });
    await decideGuestRequest(mgr, rejReq.id, "reject", "Too late");
    expect(getStore("guest_meals")).toHaveLength(2);

    // Even if Alice has rice-only profile, guests use global session points (1.00 = 100 each)
    getStore("member_point_profiles").push({ _id: new ObjectId(), memberUid: "u1", points: { lunch: 50, dinner: 50 } });
    // Balances on Nov 15 only include guest meals up to Nov 15 (let's move guest on Nov 12 to test Nov 15 balance)
    await setGuestMeal(mgr, { hostUid: "u1", date: "2026-11-12", meal: "lunch", count: 2, reason: "Forgot earlier" });

    const bals = await computeBalances(["u1", "u2"]);
    const bAlice = bals.find((b) => b.uid === "u1")!;
    const bBob = bals.find((b) => b.uid === "u2")!;
    // Alice Nov days 1..15 = 15 days * 150 own + 200 guest = 2450 pointsH * 6000 = 147,000; plus Oct 100,000 = 247,000
    expect(bAlice.chargesPoisha).toBe(247_000);
    // Bob Nov days 1..15 = 15 * 250 = 3750 * 6000 = 225,000; plus Oct 100,000 = 325,000
    expect(bBob.chargesPoisha).toBe(325_000);
  });

  it("matches monthly statement closing balance with computeBalances(upToMonth)", async () => {
    await setGuestMeal(mgr, { hostUid: "u1", date: "2026-11-10", meal: "lunch", count: 2, reason: "Guest lunch" });

    const stmtOct = await getMonthlyStatement("2026-10", "u1");
    const balOct = await computeBalances(["u1"], { upToMonth: "2026-10" });
    expect(stmtOct.rows[0].finalized).toBe(true);
    expect(stmtOct.rows[0].closingBalancePoisha).toBe(balOct[0].balancePoisha);
    expect(stmtOct.rows[0].closingBalancePoisha).toBe(100_000);

    const stmtNov = await getMonthlyStatement("2026-11", "u1");
    const balNov = await computeBalances(["u1"], { upToMonth: "2026-11" });
    const row = stmtNov.rows[0];
    expect(row.finalized).toBe(false);
    expect(row.openingBalancePoisha).toBe(100_000);
    expect(row.plus.depositsPoisha).toBe(150_000);
    expect(row.plus.refundsPoisha).toBe(20_000);
    expect(row.plus.bazarCreditPoisha).toBe(40_000);
    expect(row.minus.duesPoisha).toBe(15_000);
    expect(row.closingBalancePoisha).toBe(balNov[0].balancePoisha);
  });
});
