import { describe, expect, it } from "vitest";
import { formatBdt, parseBdtToPoisha } from "@/lib/domain/money";
import { dayPoints, formatPoints, parsePoints, resolveGuestPoints, resolvePoints, DEFAULT_POINTS } from "@/lib/domain/points";
import { balanceLevel, calcBalance, calcMonthlyCharge } from "@/lib/domain/charge";
import { canMemberModify, daysOfMonth, editableByMember, getMealWindow, planningOpen, windowStatus } from "@/lib/domain/cutoff";
import { hasItemizedMismatch, itemTotal, parseQty, purchaseStatus, qtyDifference, totalBazarCost } from "@/lib/domain/bazar";
import { availableFund, usageLevel } from "@/lib/domain/fund";
import { buildMonthlyStatement } from "@/lib/domain/statement";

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
  it("date-specific overrides monthly overrides default, and member overrides win", () => {
    const monthly = { lunch: 110 };
    const daily = { lunch: 125, dinner: 150 };
    const memberProfile = { lunch: 40, dinner: 50 }; // rice-only profile
    const memberDaily = { dinner: 75 };
    expect(resolvePoints(DEFAULT_POINTS, monthly, null)).toEqual({ breakfast: 50, lunch: 110, dinner: 100 });
    expect(resolvePoints(DEFAULT_POINTS, monthly, daily)).toEqual({ breakfast: 50, lunch: 125, dinner: 150 });
    expect(resolvePoints(DEFAULT_POINTS, monthly, daily, memberProfile, null)).toEqual({ breakfast: 50, lunch: 40, dinner: 50 });
    expect(resolvePoints(DEFAULT_POINTS, monthly, daily, memberProfile, memberDaily)).toEqual({ breakfast: 50, lunch: 40, dinner: 75 });
    expect(resolveGuestPoints(DEFAULT_POINTS, monthly, daily, { breakfast: 100 })).toEqual({ breakfast: 100, lunch: 125, dinner: 150 });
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
  it("planningOpen triggers at 20:30 on last day, rolls Dec -> Jan and Feb 28/29", () => {
    // Dec 31 20:29 Asia/Dhaka = 14:29Z -> not open yet
    expect(planningOpen(new Date("2026-12-31T14:29:00Z"), TZ, "20:30").open).toBe(false);
    // Dec 31 20:30 Asia/Dhaka = 14:30Z -> opens 2027-01
    const decOpen = planningOpen(new Date("2026-12-31T14:30:00Z"), TZ, "20:30");
    expect(decOpen.open).toBe(true);
    expect(decOpen.currentMonth).toBe("2026-12");
    expect(decOpen.nextMonth).toBe("2027-01");
    // Whole next month editable during planning window, previous months / closed excluded
    expect(editableByMember(new Date("2026-12-31T14:30:00Z"), "2027-01-20", TZ, undefined, "20:30")).toBe(true);
    expect(editableByMember(new Date("2026-12-31T14:30:00Z"), "2026-12-31", TZ, undefined, "20:30")).toBe(false);

    // Non-leap Feb 2026 (28 days): Feb 28 20:30 Asia/Dhaka = 14:30Z
    const feb28 = planningOpen(new Date("2026-02-28T14:30:00Z"), TZ, "20:30");
    expect(feb28.open).toBe(true);
    expect(feb28.nextMonth).toBe("2026-03");

    // Leap year Feb 2024 (29 days): Feb 28 20:30 is NOT last day; Feb 29 20:30 IS last day
    expect(planningOpen(new Date("2024-02-28T14:30:00Z"), TZ, "20:30").open).toBe(false);
    const feb29 = planningOpen(new Date("2024-02-29T14:30:00Z"), TZ, "20:30");
    expect(feb29.open).toBe(true);
    expect(feb29.nextMonth).toBe("2024-03");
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
  it("flags itemized mismatch cleanly while allowing total", () => {
    const items = [
      { qtyMilli: 1000, unitPricePoisha: 12000 }, // 120 BDT
      { totalPoisha: 8000 }, // 80 BDT
    ];
    expect(hasItemizedMismatch(20000, items)).toEqual({ sumPoisha: 20000, pricedCount: 2, mismatch: false });
    expect(hasItemizedMismatch(25000, items)).toEqual({ sumPoisha: 20000, pricedCount: 2, mismatch: true });
    expect(hasItemizedMismatch(25000, [{ qtyMilli: 1000 }])).toEqual({ sumPoisha: 0, pricedCount: 0, mismatch: false });
  });
});

describe("statement", () => {
  it("computes Plus/Minus statement and exact closing balance", () => {
    const s = buildMonthlyStatement({
      openingBalancePoisha: 50_000,
      depositsPoisha: 200_000,
      refundsPoisha: 10_000,
      bazarCreditPoisha: 30_000,
      otherAdjustmentsNetPoisha: -5_000,
      duesPoisha: 15_000,
      mealChargePoisha: 180_000,
    });
    expect(s.plus.totalPoisha).toBe(240_000);
    expect(s.minus.totalPoisha).toBe(200_000);
    expect(s.monthNetPoisha).toBe(40_000);
    expect(s.closingBalancePoisha).toBe(90_000);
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
