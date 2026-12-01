import { createHash } from "node:crypto";
import { ObjectId } from "mongodb";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  MIN_KEEP_MONTHS,
  checkMonthEligibility,
  expectedConfirmText,
  foldMemberNetBalance,
  isBackupTokenValid,
  isMonthEligibleForAge,
  verifyBalanceSnapshot,
} from "@/lib/domain/purge";
import { computeBalances } from "@/services/accounting";
import { mealPoolSummary } from "@/services/pool";
import { fundSummary } from "@/services/fund";
import { startPurgeJob, continuePurgeJob } from "@/services/purge";
import { assertMonthNotPurged } from "@/lib/purge-guard";

/* ------------------------------ in-memory Mongo mock for purge integration ------------------------------ */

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
    if (k === "$or") {
      const list = cond as Record<string, unknown>[];
      if (!list.some((sub) => matches(doc, sub))) return false;
      continue;
    }
    const val = getProp(doc, k);
    if (cond && typeof cond === "object" && !Array.isArray(cond) && !(cond instanceof Date) && !(cond instanceof ObjectId) && !(cond instanceof RegExp)) {
      const op = cond as Record<string, unknown>;
      if ("$in" in op) {
        const arr = op.$in as unknown[];
        if (!arr.some((x) => String(x) === String(val))) return false;
      }
      if ("$ne" in op && String(val) === String(op.$ne)) return false;
      if ("$not" in op && op.$not instanceof RegExp && typeof val === "string" && op.$not.test(val)) return false;
      if ("$exists" in op && Boolean(val !== undefined) !== Boolean(op.$exists)) return false;
      if ("$gte" in op && (val === undefined || (val as number | string | Date) < (op.$gte as number | string | Date))) return false;
      if ("$gt" in op && (val === undefined || (val as number | string | Date) <= (op.$gt as number | string | Date))) return false;
      if ("$lte" in op && (val === undefined || (val as number | string | Date) > (op.$lte as number | string | Date))) return false;
      if ("$lt" in op && (val === undefined || (val as number | string | Date) >= (op.$lt as number | string | Date))) return false;
    } else if (cond instanceof RegExp) {
      if (typeof val !== "string" || !cond.test(val)) return false;
    } else {
      if (val instanceof ObjectId && cond instanceof ObjectId) {
        if (!val.equals(cond)) return false;
      } else if (val !== cond) {
        return false;
      }
    }
  }
  return true;
}

function applyUpdate(doc: Doc, update: Record<string, unknown>) {
  if (update.$set) Object.assign(doc, update.$set as Record<string, unknown>);
  if (update.$unset) for (const k of Object.keys(update.$unset as Record<string, unknown>)) delete doc[k];
}

function makeCol(name: string) {
  const arr = getStore(name);
  return {
    find: (filter: Record<string, unknown> = {}) => {
      let res = arr.filter((d) => matches(d, filter)).map((d) => ({ ...d }));
      const cursor = {
        sort: (s: Record<string, 1 | -1>) => {
          const [[k, dir]] = Object.entries(s);
          res.sort((a, b) => {
            const av = a[k] as number | string | Date;
            const bv = b[k] as number | string | Date;
            if (av === bv) return 0;
            return (av < bv ? -1 : 1) * dir;
          });
          return cursor;
        },
        limit: (n: number) => {
          res = res.slice(0, n);
          return cursor;
        },
        toArray: async () => res,
        [Symbol.asyncIterator]: async function* () {
          for (const item of res) yield item;
        },
      };
      return cursor;
    },
    findOne: async (filter: Record<string, unknown> = {}) => {
      const found = arr.find((d) => matches(d, filter));
      return found ? { ...found } : null;
    },
    countDocuments: async (filter: Record<string, unknown> = {}) => arr.filter((d) => matches(d, filter)).length,
    insertOne: async (doc: Doc) => {
      const _id = doc._id ?? new ObjectId();
      arr.push({ ...doc, _id });
      return { insertedId: _id };
    },
    updateOne: async (filter: Record<string, unknown>, update: Record<string, unknown>, opts?: { upsert?: boolean }) => {
      const idx = arr.findIndex((d) => matches(d, filter));
      if (idx >= 0) {
        applyUpdate(arr[idx], update);
        return { matchedCount: 1, modifiedCount: 1, upsertedCount: 0 };
      }
      if (opts?.upsert) {
        const created: Doc = { _id: new ObjectId(), ...(update.$setOnInsert as Record<string, unknown> | undefined), ...(update.$set as Record<string, unknown> | undefined) };
        arr.push(created);
        return { matchedCount: 0, modifiedCount: 0, upsertedCount: 1 };
      }
      return { matchedCount: 0, modifiedCount: 0, upsertedCount: 0 };
    },
    updateMany: async (filter: Record<string, unknown>, update: Record<string, unknown>) => {
      let modifiedCount = 0;
      for (const d of arr) {
        if (matches(d, filter)) {
          applyUpdate(d, update);
          modifiedCount++;
        }
      }
      return { modifiedCount };
    },
    findOneAndUpdate: async (filter: Record<string, unknown>, update: Record<string, unknown>) => {
      const idx = arr.findIndex((d) => matches(d, filter));
      if (idx < 0) return null;
      const before = { ...arr[idx] };
      applyUpdate(arr[idx], update);
      return before;
    },
    deleteMany: async (filter: Record<string, unknown>) => {
      let deletedCount = 0;
      for (let i = arr.length - 1; i >= 0; i--) {
        if (matches(arr[i], filter)) {
          arr.splice(i, 1);
          deletedCount++;
        }
      }
      return { deletedCount };
    },
    aggregate: (pipeline: Array<Record<string, unknown>>) => ({
      toArray: async () => {
        let rows = [...arr];
        for (const stage of pipeline) {
          if ("$match" in stage) {
            rows = rows.filter((d) => matches(d, stage.$match as Record<string, unknown>));
          } else if ("$group" in stage) {
            const g = stage.$group as { _id: unknown; sum?: unknown };
            const groups = new Map<string, { _id: unknown; sum: number }>();
            for (const r of rows) {
              let id: unknown = null;
              if (typeof g._id === "string" && g._id.startsWith("$")) {
                id = r[g._id.slice(1)];
              } else if (g._id && typeof g._id === "object" && "$substrBytes" in g._id) {
                const [field] = (g._id as { $substrBytes: [string, number, number] }).$substrBytes;
                id = String(r[field.slice(1)] ?? "").slice(0, 7);
              } else if (g._id && typeof g._id === "object") {
                const out: Record<string, unknown> = {};
                for (const [ok, ov] of Object.entries(g._id as Record<string, unknown>)) {
                  if (typeof ov === "string" && ov.startsWith("$")) out[ok] = r[ov.slice(1)];
                  else if (ov && typeof ov === "object" && "$substrBytes" in ov) {
                    const [field] = (ov as { $substrBytes: [string, number, number] }).$substrBytes;
                    out[ok] = String(r[field.slice(1)] ?? "").slice(0, 7);
                  }
                }
                id = out;
              }
              const key = JSON.stringify(id);
              const cur = groups.get(key) ?? { _id: id, sum: 0 };
              const sumExpr = g.sum as { $sum?: unknown };
              let add = 0;
              if (typeof sumExpr?.$sum === "string" && sumExpr.$sum.startsWith("$")) add = Number(r[sumExpr.$sum.slice(1)] ?? 0);
              else if (sumExpr?.$sum && typeof sumExpr.$sum === "object" && "$ifNull" in sumExpr.$sum) {
                const [f] = (sumExpr.$sum as { $ifNull: [string, number] }).$ifNull;
                add = Number(r[f.slice(1)] ?? 0);
              }
              cur.sum += add;
              groups.set(key, cur);
            }
            return [...groups.values()];
          }
        }
        return rows;
      },
    }),
  };
}

vi.mock("@/lib/mongodb", () => ({
  col: async (name: string) => makeCol(name),
  withTx: async (fn: (s: unknown, db: { collection: (n: string) => ReturnType<typeof makeCol> }) => Promise<unknown>) =>
    fn({}, { collection: (n: string) => makeCol(n) }),
  isDuplicateKey: () => false,
}));

vi.mock("@/services/settings", () => ({
  getSettings: async () => ({
    _id: "main",
    messName: "Test Mess",
    currency: "BDT",
    timezone: "UTC",
    dateFormat: "dd MMM yyyy",
    language: "en",
    contact: {},
    defaultMeal: { breakfast: true, lunch: true, dinner: true },
    points: { breakfast: 50, lunch: 100, dinner: 100 },
    cutoff: { openDaysBefore: 1, openTime: "21:00", closeTime: "06:00" },
    lowBalanceThresholdPoisha: 50000,
    notifications: { email: false, payment: false, bazar: false, mealOverride: false, lowBalance: false },
    managerUid: "u2",
    storageLimitMB: 512,
    updatedAt: new Date(),
  }),
}));

vi.mock("@/services/mealCalc", async () => {
  const actual = await vi.importActual<typeof import("@/services/mealCalc")>("@/services/mealCalc");
  return {
    ...actual,
    currentMonth: () => "2026-11",
  };
});

describe("purge domain helpers", () => {
  it("enforces MIN_KEEP_MONTHS = 2 eligibility rules", () => {
    expect(MIN_KEEP_MONTHS).toBe(2);
    expect(isMonthEligibleForAge("2026-11", "2026-11")).toBe(false);
    expect(isMonthEligibleForAge("2026-10", "2026-11")).toBe(false);
    expect(isMonthEligibleForAge("2026-09", "2026-11")).toBe(true);
    expect(isMonthEligibleForAge("2025-12", "2026-01")).toBe(false);
    expect(isMonthEligibleForAge("2025-11", "2026-01")).toBe(true);

    expect(
      checkMonthEligibility({
        month: "2026-10",
        currentMonth: "2026-11",
        finalized: true,
        alreadyPurged: false,
        pendingBazarCount: 0,
        pendingMealRequestCount: 0,
      }).eligible,
    ).toBe(false);

    expect(
      checkMonthEligibility({
        month: "2026-08",
        currentMonth: "2026-11",
        finalized: false,
        alreadyPurged: false,
        pendingBazarCount: 0,
        pendingMealRequestCount: 0,
      }),
    ).toEqual({ eligible: false, reason: "Month is not finalized" });

    expect(
      checkMonthEligibility({
        month: "2026-08",
        currentMonth: "2026-11",
        finalized: true,
        alreadyPurged: false,
        pendingBazarCount: 1,
        pendingMealRequestCount: 0,
      }),
    ).toEqual({ eligible: false, reason: "Has unapproved bazar lists (draft/published/submitted)" });

    expect(
      checkMonthEligibility({
        month: "2026-08",
        currentMonth: "2026-11",
        finalized: true,
        alreadyPurged: false,
        pendingBazarCount: 0,
        pendingMealRequestCount: 2,
      }),
    ).toEqual({ eligible: false, reason: "Has pending meal exception requests" });

    expect(
      checkMonthEligibility({
        month: "2026-08",
        currentMonth: "2026-11",
        finalized: true,
        alreadyPurged: false,
        pendingBazarCount: 0,
        pendingMealRequestCount: 0,
      }),
    ).toEqual({ eligible: true });
  });

  it("matches expectedConfirmText in sorted order", () => {
    expect(expectedConfirmText(["2026-09", "2026-08", "2026-08"])).toBe("DELETE 2026-08, 2026-09");
  });

  it("validates backup tokens including expiry, uid, months, ready, and used flags", () => {
    const now = new Date("2026-11-29T10:00:00Z");
    const valid = {
      months: ["2026-08", "2026-09"],
      uid: "root1",
      ready: true,
      expiresAt: new Date("2026-11-29T10:30:00Z"),
    };
    expect(isBackupTokenValid(valid, ["2026-09", "2026-08"], "root1", now)).toBe(true);
    expect(isBackupTokenValid({ ...valid, expiresAt: new Date("2026-11-29T09:59:59Z") }, ["2026-08", "2026-09"], "root1", now)).toBe(false);
    expect(isBackupTokenValid(valid, ["2026-08"], "root1", now)).toBe(false);
    expect(isBackupTokenValid(valid, ["2026-08", "2026-09"], "other", now)).toBe(false);
    expect(isBackupTokenValid({ ...valid, ready: false }, ["2026-08", "2026-09"], "root1", now)).toBe(false);
    expect(isBackupTokenValid({ ...valid, usedAt: now }, ["2026-08", "2026-09"], "root1", now)).toBe(false);
  });

  it("folds member net balance and verifies snapshot equality", () => {
    expect(
      foldMemberNetBalance({
        depositsPoisha: 200_000,
        refundsPoisha: 10_000,
        adjustmentsPoisha: -5_000,
        duesPoisha: 15_000,
        chargesPoisha: 250_000,
      }),
    ).toBe(-60_000);

    expect(
      verifyBalanceSnapshot(
        { balances: { a: 100, b: -50 }, poolRemainingPoisha: 500, fundAvailablePoisha: 300 },
        { balances: { a: 100, b: -50 }, poolRemainingPoisha: 500, fundAvailablePoisha: 300 },
      ).verified,
    ).toBe(true);

    expect(
      verifyBalanceSnapshot(
        { balances: { a: 100, b: -50 }, poolRemainingPoisha: 500, fundAvailablePoisha: 300 },
        { balances: { a: 101, b: -50 }, poolRemainingPoisha: 500, fundAvailablePoisha: 300 },
      ),
    ).toEqual({
      verified: false,
      balancesMatch: false,
      poolMatch: true,
      fundMatch: true,
      mismatchedUids: ["a"],
    });
  });
});

describe("purge end-to-end flow (mocked MongoDB)", () => {
  beforeEach(() => {
    dbStore.clear();
    const join = new Date("2026-08-01T00:00:00Z");
    getStore("users").push(
      { _id: new ObjectId(), uid: "u1", name: "Alice", email: "a@x.com", status: "active", createdAt: join },
      { _id: new ObjectId(), uid: "u2", name: "Bob", email: "b@x.com", status: "active", createdAt: join },
    );

    // Month 2026-08 (finalized, eligible)
    getStore("monthly_reports").push({
      _id: new ObjectId(),
      month: "2026-08",
      status: "finalized",
      finalizedAt: new Date("2026-09-01T00:00:00Z"),
      finalizedBy: "root1",
      snapshot: {
        ratePoisha: 5000,
        dateRates: {},
        totalPointsH: 6000,
        totalChargePoisha: 300_000,
        members: [
          { uid: "u1", name: "Alice", pointsH: 3000, chargePoisha: 150_000 },
          { uid: "u2", name: "Bob", pointsH: 3000, chargePoisha: 150_000 },
        ],
      },
    });
    getStore("monthly_meal_summaries").push(
      { _id: new ObjectId(), month: "2026-08", memberUid: "u1", memberName: "Alice", pointsH: 3000, chargePoisha: 150_000 },
      { _id: new ObjectId(), month: "2026-08", memberUid: "u2", memberName: "Bob", pointsH: 3000, chargePoisha: 150_000 },
    );
    getStore("meal_entries").push({ _id: new ObjectId(), memberUid: "u1", date: "2026-08-05", breakfast: false, lunch: true, dinner: true });
    getStore("member_payments").push(
      { _id: new ObjectId(), memberUid: "u1", amountPoisha: 200_000, paymentDate: "2026-08-02", method: "cash", reversed: false },
      { _id: new ObjectId(), memberUid: "u2", amountPoisha: 80_000, paymentDate: "2026-08-03", method: "bkash", reversed: false },
    );
    getStore("member_account_ledger").push(
      { _id: new ObjectId(), memberUid: "u1", bucket: "deposit", kind: "entry", effectPoisha: 200_000, idempotencyKey: "dep:1", date: "2026-08-02" },
      { _id: new ObjectId(), memberUid: "u2", bucket: "deposit", kind: "entry", effectPoisha: 80_000, idempotencyKey: "dep:2", date: "2026-08-03" },
      { _id: new ObjectId(), memberUid: "u2", bucket: "due", kind: "entry", effectPoisha: -10_000, idempotencyKey: "due:2", date: "2026-08-10" },
    );
    const bazId = new ObjectId();
    getStore("bazar_entries").push({
      _id: bazId,
      buyerUid: "u1",
      date: "2026-08-15",
      items: [{ name: "Rice", unit: "kg", qtyMilli: 5000, categorySlug: "rice-grains" }],
      status: "approved",
      totalPoisha: 220_000,
      clientRequestId: "purge-test-1",
    });
    getStore("bazar_lists").push({
      _id: bazId,
      shoppingDate: "2026-08-15",
      items: [{ itemId: "i1", name: "Rice", unit: "kg", requiredQtyMilli: 5000, categorySlug: "rice-grains" }],
      assigneeUids: ["u1"],
      status: "approved",
      totalPoisha: 220_000,
    });
    getStore("bazar_assignments").push({ _id: new ObjectId(), listId: bazId, memberUid: "u1", itemIds: ["i1"], status: "submitted" });
    getStore("bazar_purchase_entries").push({ _id: new ObjectId(), listId: bazId, buyerUid: "u1", itemId: "i1", totalPoisha: 220_000 });
    getStore("fund_transactions").push(
      { _id: new ObjectId(), type: "opening", direction: "in", amountPoisha: 100_000, date: "2026-08-01", category: "General", description: "Opening" },
      { _id: new ObjectId(), type: "expense", direction: "out", amountPoisha: 25_000, date: "2026-08-12", category: "Electricity", description: "Bill", sourceType: "expense" },
    );
    getStore("expenses").push({ _id: new ObjectId(), title: "Bill", category: "Electricity", amountPoisha: 25_000, date: "2026-08-12", voided: false });

    // Month 2026-11 (current month)
    getStore("member_payments").push({ _id: new ObjectId(), memberUid: "u2", amountPoisha: 100_000, paymentDate: "2026-11-02", method: "cash", reversed: false });
    getStore("member_account_ledger").push({ _id: new ObjectId(), memberUid: "u2", bucket: "deposit", kind: "entry", effectPoisha: 100_000, idempotencyKey: "dep:3", date: "2026-11-02" });
    getStore("bazar_entries").push({ _id: new ObjectId(), buyerUid: "u2", date: "2026-11-10", status: "approved", totalPoisha: 40_000, clientRequestId: "purge-test-2" });
  });

  it("preserves exact member balances (including negative), pool carry-over, fund available, and is idempotent on re-run", async () => {

    const beforeBalances = await computeBalances();
    const beforeAlice = beforeBalances.find((b) => b.uid === "u1")!.balancePoisha;
    const beforeBob = beforeBalances.find((b) => b.uid === "u2")!.balancePoisha;
    // Alice: +200,000 - 150,000 = +50,000; Bob: +80,000 - 10,000 - 150,000 + 100,000 = +20,000
    // Test negative balance too: let's add a member u3 with negative balance!
    expect(beforeAlice).toBe(50_000);
    expect(beforeBob).toBe(20_000);

    // Add member u3 with negative balance in 2026-08
    getStore("users").push({ _id: new ObjectId(), uid: "u3", name: "Charlie", email: "c@x.com", status: "active", createdAt: new Date("2026-08-01T00:00:00Z") });
    getStore("monthly_meal_summaries").push({ _id: new ObjectId(), month: "2026-08", memberUid: "u3", memberName: "Charlie", pointsH: 2000, chargePoisha: 100_000 });
    getStore("member_payments").push({ _id: new ObjectId(), memberUid: "u3", amountPoisha: 30_000, paymentDate: "2026-08-04", method: "cash", reversed: false });
    getStore("member_account_ledger").push({ _id: new ObjectId(), memberUid: "u3", bucket: "deposit", kind: "entry", effectPoisha: 30_000, idempotencyKey: "dep:u3", date: "2026-08-04" });

    const preBal = await computeBalances();
    const preCharlie = preBal.find((b) => b.uid === "u3")!.balancePoisha;
    expect(preCharlie).toBe(-70_000);

    const prePool = await mealPoolSummary("2026-11");
    const preFund = await fundSummary();
    // Pool 2026-08: (200k + 80k + 30k) - 220k = +90k; 2026-11: +100k - 40k = +60k => 150k
    expect(prePool.remainingPoisha).toBe(150_000);
    expect(preFund.availablePoisha).toBe(75_000);

    // Insert ready backup token
    const rawToken = "test-backup-token-1234567890";
    getStore("purge_tokens").push({
      _id: new ObjectId(),
      tokenHash: createHash("sha256").update(rawToken).digest("hex"),
      months: ["2026-08"],
      uid: "root1",
      ready: true,
      createdAt: new Date(),
      expiresAt: new Date(Date.now() + 600_000),
    });

    const job = await startPurgeJob(
      { uid: "root1", name: "Root", role: "root" },
      { months: ["2026-08"], reason: "Free Atlas storage", confirmText: "DELETE 2026-08", backupToken: rawToken, alsoDeleteAudit: false },
    );

    expect(job.done).toBe(true);
    expect(job.postCheck?.verified).toBe(true);

    // Detailed 2026-08 docs deleted, monthly_reports preserved with purged: true
    expect(getStore("meal_entries").length).toBe(0);
    expect(getStore("bazar_entries").filter((b) => b.date === "2026-08-15").length).toBe(0);
    expect(getStore("bazar_lists").filter((b) => b.shoppingDate === "2026-08-15").length).toBe(0);
    expect(getStore("bazar_assignments").length).toBe(0);
    expect(getStore("bazar_purchase_entries").length).toBe(0);
    expect(getStore("monthly_reports").find((r) => r.month === "2026-08")?.purged).toBe(true);
    expect(getStore("audit_logs").find((a) => a.action === "data.purge")).toBeTruthy();

    // Balances, pool, and fund match 100% identically
    const postBal = await computeBalances();
    expect(postBal.find((b) => b.uid === "u1")!.balancePoisha).toBe(50_000);
    expect(postBal.find((b) => b.uid === "u2")!.balancePoisha).toBe(20_000);
    expect(postBal.find((b) => b.uid === "u3")!.balancePoisha).toBe(-70_000);

    const postPool = await mealPoolSummary("2026-11");
    expect(postPool.remainingPoisha).toBe(150_000);
    expect(postPool.carryOverPoisha).toBe(90_000);

    const postFund = await fundSummary();
    expect(postFund.availablePoisha).toBe(75_000);

    // Re-running continuePurgeJob is idempotent
    const rerun = await continuePurgeJob(job.jobId);
    expect(rerun.done).toBe(true);

    // Future writes to purged month are blocked with 409
    await expect(assertMonthNotPurged("2026-08")).rejects.toMatchObject({ status: 409, code: "MONTH_PURGED" });
  });

  it("rejects purge with invalid backup token, wrong confirmText, or current/previous month", async () => {
    const rootActor = { uid: "root1", name: "Root", role: "root" as const };

    await expect(
      startPurgeJob(rootActor, {
        months: ["2026-11"],
        reason: "try current",
        confirmText: "DELETE 2026-11",
        backupToken: "x".repeat(24),
      }),
    ).rejects.toMatchObject({ status: 400, code: "MONTH_INELIGIBLE" });

    await expect(
      startPurgeJob(rootActor, {
        months: ["2026-10"],
        reason: "try previous",
        confirmText: "DELETE 2026-10",
        backupToken: "x".repeat(24),
      }),
    ).rejects.toMatchObject({ status: 400, code: "MONTH_INELIGIBLE" });

    await expect(
      startPurgeJob(rootActor, {
        months: ["2026-08"],
        reason: "wrong phrase",
        confirmText: "DELETE WRONG",
        backupToken: "x".repeat(24),
      }),
    ).rejects.toMatchObject({ status: 400, code: "INVALID_CONFIRMATION" });

    await expect(
      startPurgeJob(rootActor, {
        months: ["2026-08"],
        reason: "missing token",
        confirmText: "DELETE 2026-08",
        backupToken: "invalid-token-1234567890",
      }),
    ).rejects.toMatchObject({ status: 400, code: "INVALID_BACKUP_TOKEN" });
  });
});
