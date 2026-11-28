import { describe, expect, it } from "vitest";
import { formatBdt, parseBdtToPoisha } from "@/lib/domain/money";
import { dayPoints, formatPoints, parsePoints, resolvePoints, DEFAULT_POINTS } from "@/lib/domain/points";
import { balanceLevel, calcBalance, calcMonthlyCharge } from "@/lib/domain/charge";
import { canMemberModify, daysOfMonth, getMealWindow, windowStatus } from "@/lib/domain/cutoff";
import { itemTotal, parseQty, purchaseStatus, qtyDifference, totalBazarCost } from "@/lib/domain/bazar";
import { availableFund, usageLevel } from "@/lib/domain/fund";

const TZ = "Asia/Dhaka";

describe("money", () => {
  it("parses decimals without float errors", () => {
    expect(parseBdtToPoisha("65")).toBe(6500);
    expect(parseBdtToPoisha("0.1")).toBe(10);
    expect(parseBdtToPoisha("1,200.25")).toBe(120025);
    expect(parseBdtToPoisha("1.234")).toBeNull();
    expect(parseBdtToPoisha("-5")).toBeNull();
    expect(parseBdtToPoisha("abc")).toBeNull();
  });
  it("formats", () => {
    expect(formatBdt(260000)).toBe("৳2,600.00");
    expect(formatBdt(-50)).toBe("-৳0.50");
  });
});

describe("meal points", () => {
  it("parses and formats hundredths", () => {
    expect(parsePoints("0.5")).toBe(50);
    expect(parsePoints("1.25")).toBe(125);
    expect(parsePoints("1.255")).toBeNull();
    expect(formatPoints(250)).toBe("2.5");
    expect(formatPoints(125)).toBe("1.25");
  });
  it("sums only enabled meals (default total 2.5)", () => {
    expect(dayPoints({ breakfast: true, lunch: true, dinner: true }, DEFAULT_POINTS)).toBe(250);
    expect(dayPoints({ breakfast: false, lunch: true, dinner: true }, DEFAULT_POINTS)).toBe(200);
    expect(dayPoints({ breakfast: false, lunch: false, dinner: false }, DEFAULT_POINTS)).toBe(0);
  });
  it("date-specific overrides monthly overrides default", () => {
    const monthly = { lunch: 110 };
    const daily = { lunch: 125, dinner: 150 };
    expect(resolvePoints(DEFAULT_POINTS, monthly, null)).toEqual({ breakfast: 50, lunch: 110, dinner: 100 });
    expect(resolvePoints(DEFAULT_POINTS, monthly, daily)).toEqual({ breakfast: 50, lunch: 125, dinner: 150 });
  });
});

describe("rate / charge / balance", () => {
  it("40 points × ৳65 = ৳2,600", () => {
    const days = Array.from({ length: 16 }, () => ({ pointsH: 250, ratePoisha: 6500 }));
    expect(calcMonthlyCharge(days)).toBe(260000);
  });
  it("supports date-specific rates and rounds once", () => {
    const days = [
      { pointsH: 250, ratePoisha: 6500 },
      { pointsH: 250, ratePoisha: 7000 },
    ];
    expect(calcMonthlyCharge(days)).toBe(Math.floor((250 * 6500 + 250 * 7000 + 50) / 100));
  });
  it("ignores days without a rate", () => {
    expect(calcMonthlyCharge([{ pointsH: 250, ratePoisha: null }])).toBe(0);
  });
  it("balance = deposits − charges − dues + refunds", () => {
    expect(calcBalance({ deposits: 450000, refunds: 10000, dues: 20000, adjustments: 0, charges: 260000 })).toBe(180000);
  });
  it("low-balance detection", () => {
    expect(balanceLevel(-1, 50000)).toBe("negative");
    expect(balanceLevel(49999, 50000)).toBe("low");
    expect(balanceLevel(50000, 50000)).toBe("ok");
    expect(balanceLevel(10, 0)).toBe("ok");
  });
});

describe("meal cutoff (Asia/Dhaka)", () => {
  it("window for Nov 28 = Nov 27 21:00 → Nov 28 06:00 local", () => {
    const w = getMealWindow("2026-11-28", TZ);
    expect(w.open.toISOString()).toBe("2026-11-27T15:00:00.000Z");
    expect(w.close.toISOString()).toBe("2026-11-28T00:00:00.000Z");
  });
  it("status transitions", () => {
    expect(windowStatus(new Date("2026-11-27T14:59:00Z"), "2026-11-28", TZ)).toBe("upcoming");
    expect(windowStatus(new Date("2026-11-27T15:00:00Z"), "2026-11-28", TZ)).toBe("open");
    expect(windowStatus(new Date("2026-11-27T23:59:59Z"), "2026-11-28", TZ)).toBe("open");
    expect(windowStatus(new Date("2026-11-28T00:00:00Z"), "2026-11-28", TZ)).toBe("closed");
  });
  it("member cannot modify when closed or not yet open", () => {
    expect(canMemberModify(new Date("2026-11-28T01:00:00Z"), "2026-11-28", TZ)).toBe(false);
    expect(canMemberModify(new Date("2026-11-27T10:00:00Z"), "2026-11-28", TZ)).toBe(false);
    expect(canMemberModify(new Date("2026-11-27T16:00:00Z"), "2026-11-28", TZ)).toBe(true);
  });
  it("custom cutoff", () => {
    const w = getMealWindow("2026-11-28", TZ, { openDaysBefore: 2, openTime: "18:00", closeTime: "05:30" });
    expect(w.open.toISOString()).toBe("2026-11-26T12:00:00.000Z");
    expect(w.close.toISOString()).toBe("2026-11-27T23:30:00.000Z");
  });
  it("lists days of a month", () => {
    expect(daysOfMonth("2026-02")).toHaveLength(28);
    expect(daysOfMonth("2026-11")[29]).toBe("2026-11-30");
  });
});

describe("bazar", () => {
  it("item total and sum", () => {
    expect(itemTotal(parseQty("1.5")!, 24000)).toBe(36000);
    expect(totalBazarCost([36000, 10000])).toBe(46000);
  });
  it("status and difference", () => {
    expect(purchaseStatus(2000, 2000)).toBe("completed");
    expect(purchaseStatus(2000, 1500)).toBe("partial");
    expect(purchaseStatus(2000, 0)).toBe("not_purchased");
    expect(purchaseStatus(2000, 2000, true)).toBe("not_purchased");
    expect(purchaseStatus(2000, 2500)).toBe("extra");
    expect(qtyDifference(2000, 1500)).toBe(-500);
  });
});

describe("fund", () => {
  it("available = opening + income − expenses", () => {
    expect(
      availableFund([
        { direction: "in", amountPoisha: 1000000 },
        { direction: "in", amountPoisha: 200000 },
        { direction: "out", amountPoisha: 350000 },
      ]),
    ).toBe(850000);
  });
  it("storage warning levels", () => {
    expect(usageLevel(69.9)).toBe("ok");
    expect(usageLevel(70)).toBe("warn70");
    expect(usageLevel(90)).toBe("warn85");
    expect(usageLevel(96)).toBe("warn95");
  });
});
