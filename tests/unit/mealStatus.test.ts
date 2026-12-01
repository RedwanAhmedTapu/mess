import { describe, expect, it } from "vitest";
import { resolveMemberDayStatus } from "@/lib/domain/mealStatus";

const MESS_DEFAULT = { breakfast: true, lunch: true, dinner: true };

describe("Standing meal status resolution (resolveMemberDayStatus)", () => {
  it("falls back to mess default when neither entry nor standing rules exist", () => {
    const res = resolveMemberDayStatus("2026-12-05", undefined, [], MESS_DEFAULT);
    expect(res.flags).toEqual({ breakfast: true, lunch: true, dinner: true });
    expect(res.sources).toEqual({
      breakfast: "mess_default",
      lunch: "mess_default",
      dinner: "mess_default",
    });
  });

  it("carries standing OFF and ON rules forward across effectiveFrom boundaries per session", () => {
    const rules = [
      { effectiveFrom: "2026-12-05", flags: { lunch: false } },
      { effectiveFrom: "2026-12-10", flags: { dinner: false } },
      { effectiveFrom: "2026-12-15", flags: { lunch: true } },
    ];

    // Before Dec 5: mess default
    const d4 = resolveMemberDayStatus("2026-12-04", undefined, rules, MESS_DEFAULT);
    expect(d4.flags).toEqual({ breakfast: true, lunch: true, dinner: true });
    expect(d4.sources.lunch).toBe("mess_default");

    // Dec 5 (inclusive boundary): lunch OFF carried forward, dinner still mess default
    const d5 = resolveMemberDayStatus("2026-12-05", undefined, rules, MESS_DEFAULT);
    expect(d5.flags).toEqual({ breakfast: true, lunch: false, dinner: true });
    expect(d5.sources).toEqual({ breakfast: "mess_default", lunch: "standing", dinner: "mess_default" });

    // Dec 12: lunch OFF (from Dec 5), dinner OFF (from Dec 10)
    const d12 = resolveMemberDayStatus("2026-12-12", undefined, rules, MESS_DEFAULT);
    expect(d12.flags).toEqual({ breakfast: true, lunch: false, dinner: false });

    // Dec 15: lunch turned back ON, dinner still OFF
    const d15 = resolveMemberDayStatus("2026-12-15", undefined, rules, MESS_DEFAULT);
    expect(d15.flags).toEqual({ breakfast: true, lunch: true, dinner: false });
    expect(d15.sources.lunch).toBe("standing");
    expect(d15.sources.dinner).toBe("standing");
  });

  it("lets partial explicit meal_entries override ONLY the explicitly set sessions", () => {
    const rules = [{ effectiveFrom: "2026-12-01", flags: { breakfast: false, lunch: false, dinner: false } }];
    // Explicit lunch=true on Dec 8 overrides standing lunch=false, while breakfast & dinner remain standing OFF
    const res = resolveMemberDayStatus("2026-12-08", { lunch: true }, rules, MESS_DEFAULT);
    expect(res.flags).toEqual({ breakfast: false, lunch: true, dinner: false });
    expect(res.sources).toEqual({
      breakfast: "standing",
      lunch: "explicit",
      dinner: "standing",
    });
  });

  it("handles legacy full 3-field meal_entries rows seamlessly", () => {
    const rules = [{ effectiveFrom: "2026-12-01", flags: { breakfast: false } }];
    const res = resolveMemberDayStatus("2026-12-08", { breakfast: true, lunch: false, dinner: true }, rules, MESS_DEFAULT);
    expect(res.flags).toEqual({ breakfast: true, lunch: false, dinner: true });
    expect(res.sources).toEqual({ breakfast: "explicit", lunch: "explicit", dinner: "explicit" });
  });
});
