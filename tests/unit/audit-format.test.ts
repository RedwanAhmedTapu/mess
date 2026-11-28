import { describe, expect, it } from "vitest";
import { formatAuditEntry, type AuditEntry } from "@/lib/audit-format";

const members: Record<string, string> = {
  u1: "Redwan",
  u2: "Sajib",
};
const resolveMember = (uid?: string | null) => (uid ? members[uid] : undefined);

function makeEntry(partial: Partial<AuditEntry>): AuditEntry {
  return {
    _id: "1",
    actorUid: "u1",
    actorName: "Redwan",
    actorRole: "root",
    action: "meal.self_change",
    targetType: "meal_entry",
    createdAt: "2026-11-28T10:00:00.000Z",
    ...partial,
  };
}

describe("audit-format", () => {
  it("formats meal self change with ON/OFF highlights", () => {
    const res = formatAuditEntry(
      makeEntry({
        action: "meal.self_change",
        targetId: "u1|2026-11-29",
        before: { breakfast: true, lunch: true, dinner: false },
        after: { breakfast: false, lunch: true, dinner: true },
      }),
      resolveMember,
    );
    expect(res.title).toBe("Updated own meals");
    expect(res.targetLabel).toBe("29 Nov 2026");
    expect(res.highlights).toEqual([
      { label: "Breakfast", value: "ON → OFF", tone: "red" },
      { label: "Dinner", value: "OFF → ON", tone: "green" },
    ]);
    expect(res.changes).toEqual([
      { label: "Breakfast", before: "ON", after: "OFF", changed: true },
      { label: "Lunch", before: "ON", after: "ON", changed: false },
      { label: "Dinner", before: "OFF", after: "ON", changed: true },
    ]);
  });

  it("formats ledger deposit with BDT currency and member name", () => {
    const res = formatAuditEntry(
      makeEntry({
        action: "ledger.deposit",
        targetType: "ledger",
        subjectUid: "u2",
        after: { amountPoisha: 150050, effectPoisha: 150050, method: "bkash", date: "2026-11-28" },
      }),
      resolveMember,
    );
    expect(res.title).toBe("Recorded deposit for Sajib");
    expect(res.highlights).toEqual([
      { label: "Amount", value: "৳1,500.50", tone: "green" },
      { label: "Method", value: "bKash", tone: "gray" },
      { label: "Date", value: "28 Nov 2026", tone: "gray" },
    ]);
  });

  it("formats manager appointment resolving UIDs to names", () => {
    const res = formatAuditEntry(
      makeEntry({
        action: "manager.appoint",
        targetType: "manager",
        subjectUid: "u2",
        before: { managerUid: null },
        after: { managerUid: "u2" },
      }),
      resolveMember,
    );
    expect(res.title).toBe("Appointed Sajib as Manager");
    expect(res.highlights).toEqual([{ label: "New Manager", value: "Sajib", tone: "orange" }]);
    expect(res.changes).toEqual([{ label: "Manager", before: "None", after: "Sajib", changed: true }]);
  });

  it("formats month reopen snapshot without raw JSON arrays", () => {
    const res = formatAuditEntry(
      makeEntry({
        action: "month.reopen",
        targetType: "monthly_report",
        targetId: "2026-11",
        before: {
          ratePoisha: 6500,
          dateRates: { "2026-11-15": 7000 },
          totalPointsH: 4000,
          totalChargePoisha: 260000,
          members: [{ uid: "u2", name: "Sajib", pointsH: 2500, chargePoisha: 162500 }],
        },
      }),
      resolveMember,
    );
    expect(res.title).toBe("Reopened monthly meal sheet");
    expect(res.targetLabel).toBe("Nov 2026");
    expect(res.memberSnapshots).toEqual([{ uid: "u2", name: "Sajib", points: "25 pts", charge: "৳1,625.00" }]);
    expect(res.changes.find((c) => c.label === "Rate (15 Nov 2026)")?.before).toBe("৳70.00");
  });

  it("formats nested settings updates cleanly", () => {
    const res = formatAuditEntry(
      makeEntry({
        action: "settings.update",
        targetType: "settings",
        before: { cutoff: { openTime: "21:00", closeTime: "06:00" }, lowBalanceThresholdPoisha: 50000 },
        after: { cutoff: { openTime: "20:00", closeTime: "06:00" }, lowBalanceThresholdPoisha: 100000 },
      }),
      resolveMember,
    );
    expect(res.changes).toEqual([
      { label: "Opens At", before: "21:00", after: "20:00", changed: true },
      { label: "Closes At", before: "06:00", after: "06:00", changed: false },
      { label: "Low Balance Threshold", before: "৳500.00", after: "৳1,000.00", changed: true },
    ]);
  });
});
