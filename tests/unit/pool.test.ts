import { describe, expect, it, vi } from "vitest";
import { fundSummary } from "@/services/fund";
import {
  buildPoolSeries,
  calcSuggestedRate,
  isActivePoolDeposit,
  isApprovedPoolBazar,
  isLegacyBazarFundTx,
  lastNMonths,
  poolCarryOver,
  poolRemaining,
} from "@/lib/domain/pool";

const mockFundDocs: Array<{
  type: string;
  direction: "in" | "out";
  amountPoisha: number;
  date: string;
  category: string;
  sourceType?: string;
  legacy?: boolean;
}> = [
  { type: "opening", direction: "in", amountPoisha: 100_000, date: "2026-10-01", category: "General", sourceType: "manual" },
  { type: "contribution", direction: "in", amountPoisha: 50_000, date: "2026-11-05", category: "General", sourceType: "manual" },
  { type: "expense", direction: "out", amountPoisha: 20_000, date: "2026-11-10", category: "Electricity", sourceType: "expense" },
  // Legacy bazar rows that must be ignored by fundSummary
  { type: "bazar", direction: "out", amountPoisha: 75_000, date: "2026-11-11", category: "Bazar", sourceType: "bazar" },
  { type: "expense", direction: "out", amountPoisha: 30_000, date: "2026-11-12", category: "Bazar", sourceType: "bazar", legacy: true },
];

function matchesLegacyFilter(doc: (typeof mockFundDocs)[number], match: Record<string, unknown>): boolean {
  for (const [k, v] of Object.entries(match)) {
    const val = (doc as Record<string, unknown>)[k];
    if (typeof v === "object" && v !== null && "$ne" in v) {
      if (val === (v as { $ne: unknown }).$ne) return false;
    } else if (typeof v === "object" && v !== null && ("$gte" in v || "$lte" in v)) {
      const r = v as { $gte?: string; $lte?: string };
      if (r.$gte && String(val) < r.$gte) return false;
      if (r.$lte && String(val) > r.$lte) return false;
    } else if (val !== v) {
      return false;
    }
  }
  return true;
}

vi.mock("@/lib/mongodb", () => ({
  col: async () => ({
    aggregate: (pipeline: Array<Record<string, unknown>>) => ({
      toArray: async () => {
        let rows = [...mockFundDocs];
        for (const stage of pipeline) {
          if ("$match" in stage) {
            const m = stage.$match as Record<string, unknown>;
            rows = rows.filter((d) => matchesLegacyFilter(d, m));
          } else if ("$group" in stage) {
            const g = stage.$group as { _id: unknown };
            const groups = new Map<string, { _id: unknown; sum: number }>();
            for (const r of rows) {
              let id: unknown;
              if (g._id === "$category") {
                id = r.category;
              } else if (typeof g._id === "object" && g._id !== null && "type" in g._id) {
                id = { type: r.type, direction: r.direction };
              } else {
                id = { m: r.date.slice(0, 7), d: r.direction };
              }
              const key = JSON.stringify(id);
              const cur = groups.get(key) ?? { _id: id, sum: 0 };
              cur.sum += r.amountPoisha;
              groups.set(key, cur);
            }
            return [...groups.values()];
          }
        }
        return rows;
      },
    }),
  }),
  isDuplicateKey: () => false,
  withTx: async () => undefined,
}));

describe("meal pool domain math", () => {
  it("computes cumulative carry-over across months without resetting", () => {
    const payments = [
      { month: "2026-09", amountPoisha: 500_000, reversed: false },
      { month: "2026-10", amountPoisha: 300_000, reversed: false },
      { month: "2026-11", amountPoisha: 200_000, reversed: false },
    ];
    const bazars = [
      { month: "2026-09", totalPoisha: 400_000, status: "approved" },
      { month: "2026-10", totalPoisha: 350_000, status: "approved" },
      { month: "2026-11", totalPoisha: 150_000, status: "approved" },
    ];

    const depMap = new Map<string, number>();
    for (const p of payments.filter(isActivePoolDeposit)) depMap.set(p.month, (depMap.get(p.month) ?? 0) + p.amountPoisha);
    const bazMap = new Map<string, number>();
    for (const b of bazars.filter(isApprovedPoolBazar)) bazMap.set(b.month, (bazMap.get(b.month) ?? 0) + b.totalPoisha);

    const series = buildPoolSeries(["2026-09", "2026-10", "2026-11"], 0, depMap, bazMap);
    expect(series).toEqual([
      { month: "2026-09", depositsPoisha: 500_000, bazarPoisha: 400_000, remainingPoisha: 100_000 },
      { month: "2026-10", depositsPoisha: 300_000, bazarPoisha: 350_000, remainingPoisha: 50_000 },
      { month: "2026-11", depositsPoisha: 200_000, bazarPoisha: 150_000, remainingPoisha: 100_000 },
    ]);

    const carryNov = poolCarryOver(500_000 + 300_000, 400_000 + 350_000);
    expect(carryNov).toBe(50_000);
    expect(poolRemaining(carryNov, 200_000, 150_000)).toBe(100_000);
  });

  it("excludes reversed payments and unapproved bazar lists", () => {
    const payments = [
      { amountPoisha: 100_000, reversed: false },
      { amountPoisha: 250_000, reversed: true },
    ];
    const bazars = [
      { totalPoisha: 60_000, status: "approved" },
      { totalPoisha: 90_000, status: "submitted" },
      { totalPoisha: 40_000, status: "published" },
      { totalPoisha: 30_000, status: "draft" },
    ];
    const depSum = payments.filter(isActivePoolDeposit).reduce((s, p) => s + p.amountPoisha, 0);
    const bazSum = bazars.filter(isApprovedPoolBazar).reduce((s, b) => s + b.totalPoisha, 0);
    expect(depSum).toBe(100_000);
    expect(bazSum).toBe(60_000);
    expect(poolRemaining(0, depSum, bazSum)).toBe(40_000);
  });

  it("allows and reports negative remaining when bazar exceeds collected deposits + carry-over", () => {
    const rem = poolRemaining(10_000, 50_000, 85_000);
    expect(rem).toBe(-25_000);
  });

  it("computes suggestedRate with integer round-half-up and returns null for zero points", () => {
    expect(calcSuggestedRate(100_000, 0)).toBeNull();
    expect(calcSuggestedRate(100_000, -10)).toBeNull();
    expect(calcSuggestedRate(0, 250)).toBe(0);
    // 260,000 poisha / 40.00 points (4000 hundredths) = 6,500 poisha (৳65.00)
    expect(calcSuggestedRate(260_000, 4000)).toBe(6500);
    // Exact half (.5) rounds up: 1 * 100 / 200 = 0.5 -> 1
    expect(calcSuggestedRate(1, 200)).toBe(1);
    // 3 * 100 / 200 = 1.5 -> 2
    expect(calcSuggestedRate(3, 200)).toBe(2);
    // 1 * 100 / 300 = 0.333 -> 0
    expect(calcSuggestedRate(1, 300)).toBe(0);
    // 2 * 100 / 300 = 0.666 -> 1
    expect(calcSuggestedRate(2, 300)).toBe(1);
  });

  it("generates chronological 12-month window ending at selected month", () => {
    expect(lastNMonths("2026-02", 4)).toEqual(["2025-11", "2025-12", "2026-01", "2026-02"]);
  });

  it("identifies and ignores legacy bazar rows in fundSummary", async () => {
    expect(isLegacyBazarFundTx({ type: "bazar" })).toBe(true);
    expect(isLegacyBazarFundTx({ type: "expense", sourceType: "bazar" })).toBe(true);
    expect(isLegacyBazarFundTx({ type: "expense", sourceType: "expense" })).toBe(false);

    const summary = await fundSummary("2026-11");
    expect(summary.openingPoisha).toBe(100_000);
    expect(summary.totalContributionsPoisha).toBe(50_000);
    expect(summary.totalExpensesPoisha).toBe(20_000); // 75_000 + 30_000 legacy bazar excluded
    expect(summary.availablePoisha).toBe(130_000);
    expect(summary.byCategory).toEqual([{ category: "Electricity", totalPoisha: 20_000 }]);
  });
});
