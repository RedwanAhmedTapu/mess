import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildMealBoard } from "@/lib/domain/mealBoard";
import { resolveMemberDayStatus } from "@/lib/domain/mealStatus";

type Doc = Record<string, unknown>;
const dbStore = new Map<string, Doc[]>();

function getStore(name: string): Doc[] {
  let arr = dbStore.get(name);
  if (!arr) dbStore.set(name, (arr = []));
  return arr;
}

function matches(doc: Doc, filter: Record<string, unknown> = {}): boolean {
  for (const [k, cond] of Object.entries(filter)) {
    const val = doc[k];
    if (cond && typeof cond === "object" && !Array.isArray(cond) && !(cond instanceof Date)) {
      const op = cond as Record<string, unknown>;
      if ("$in" in op && !(op.$in as unknown[]).includes(val)) return false;
      if ("$gte" in op && (val === undefined || (val as string | number) < (op.$gte as string | number))) return false;
      if ("$lte" in op && (val === undefined || (val as string | number) > (op.$lte as string | number))) return false;
    } else if (val !== cond) {
      return false;
    }
  }
  return true;
}

function projectDoc(doc: Doc, projection?: Record<string, number>): Doc {
  if (!projection) return { ...doc };
  const out: Doc = {};
  for (const [k, v] of Object.entries(projection)) {
    if (v && k in doc) out[k] = doc[k];
  }
  return out;
}

vi.mock("@/lib/mongodb", () => ({
  col: async (name: string) => ({
    findOne: async (filter: Record<string, unknown>, opts?: { projection?: Record<string, number> }) => {
      const hit = getStore(name).find((d) => matches(d, filter)) ?? null;
      return hit ? projectDoc(hit, opts?.projection) : null;
    },
    find: (filter: Record<string, unknown> = {}, opts?: { projection?: Record<string, number> }) => {
      const rows = getStore(name).filter((d) => matches(d, filter));
      let sortSpec: Record<string, number> | null = null;
      let limitCount = Infinity;
      const cursor = {
        sort(spec: Record<string, number>) {
          sortSpec = spec;
          return cursor;
        },
        limit(n: number) {
          limitCount = n;
          return cursor;
        },
        async toArray() {
          let result = [...rows];
          if (sortSpec) {
            const [[k, dir]] = Object.entries(sortSpec);
            result.sort((a, b) => (a[k]! < b[k]! ? -1 : a[k]! > b[k]! ? 1 : 0) * (dir >= 0 ? 1 : -1));
          }
          if (Number.isFinite(limitCount)) result = result.slice(0, limitCount);
          return result.map((d) => projectDoc(d, opts?.projection));
        },
      };
      return cursor;
    },
  }),
}));

vi.mock("@/services/settings", () => ({
  getSettings: async () => ({
    _id: "main",
    timezone: "Asia/Dhaka",
    cutoff: { openDaysBefore: 1, openTime: "21:00", closeTime: "06:00" },
    nextMonthPlanningTime: "20:30",
    points: { breakfast: 50, lunch: 100, dinner: 100 },
    defaultMeal: { breakfast: true, lunch: true, dinner: true },
    language: "en",
  }),
}));

import { getMealBoard } from "@/services/mealBoard";

describe("Daily Meal Board domain logic (buildMealBoard)", () => {
  it("handles default ON, explicit OFF, standing defaults, custom points, mid-month join dates, and guest breakdown", () => {
    const entries = new Map<string, Map<string, { breakfast?: boolean; lunch?: boolean; dinner?: boolean }>>([
      ["u1", new Map([["2026-11-01", { breakfast: false, lunch: true, dinner: false }]])],
    ]);
    const def = { breakfast: true, lunch: true, dinner: true };

    const board = buildMealBoard({
      month: "2026-11",
      days: [
        { date: "2026-11-01", status: "closed", points: { breakfast: 50, lunch: 100, dinner: 100 } },
        { date: "2026-11-05", status: "open", points: { breakfast: 75, lunch: 150, dinner: 125 } },
      ],
      members: [
        { uid: "u1", name: "Alice", joinDate: "2026-10-01", customPoints: true },
        { uid: "u2", name: "Bob", joinDate: "2026-11-05" },
      ],
      resolveFlags: (uid, date) => resolveMemberDayStatus(date, entries.get(uid)?.get(date), [], def).flags,
      resolveMemberPoints: (uid, date) =>
        uid === "u1"
          ? { breakfast: 50, lunch: 50, dinner: 50 } // rice-only custom points
          : date === "2026-11-05"
            ? { breakfast: 75, lunch: 150, dinner: 125 }
            : { breakfast: 50, lunch: 100, dinner: 100 },
      guestsForDay: (date) =>
        date === "2026-11-05"
          ? {
              breakfast: [],
              lunch: [
                { hostUid: "u1", hostName: "Alice", count: 2, pointsH: 300 },
                { hostUid: "u2", hostName: "Bob", count: 1, pointsH: 150 },
              ],
              dinner: [],
            }
          : { breakfast: [], lunch: [], dinner: [] },
    });

    const day1 = board.days[0];
    expect(day1.meals.breakfast.off).toEqual([{ uid: "u1", name: "Alice", customPoints: true }]);
    expect(day1.meals.lunch.on).toEqual([{ uid: "u1", name: "Alice", customPoints: true }]);
    expect(day1.totalMeals).toBe(1);
    expect(day1.totalPointsH).toBe(50);

    const day5 = board.days[1];
    // Alice: 50+50+50 = 150; Bob: 75+150+125 = 350; Guests: 300+150 = 450 => total 950
    expect(day5.meals.lunch.guestCount).toBe(3);
    expect(day5.meals.lunch.guests.map((g) => `${g.hostName} ${g.count}`)).toEqual(["Alice 2", "Bob 1"]);
    expect(day5.totalGuestMeals).toBe(3);
    expect(day5.totalMeals).toBe(9);
    expect(day5.totalPointsH).toBe(950);
    expect(board.totals.guestMeals).toBe(3);
  });
});

describe("Daily Meal Board service (getMealBoard)", () => {
  beforeEach(() => {
    dbStore.clear();
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-11-30T14:45:00Z")); // 20:45 Asia/Dhaka on Nov 30 -> planningOpen = true for 2026-12
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("supports next month, standing defaults, custom points badge, guest hosts, and omits sensitive fields", async () => {
    getStore("users").push(
      {
        uid: "u1",
        name: "Rahim",
        email: "rahim@example.com",
        phone: "01700000001",
        balance: 5000,
        status: "active",
        createdAt: new Date("2026-10-01T00:00:00Z"),
      },
      {
        uid: "u2",
        name: "Karim",
        email: "karim@example.com",
        phone: "01700000002",
        balance: 3000,
        status: "active",
        createdAt: new Date("2026-10-01T00:00:00Z"),
      },
      {
        uid: "u3",
        name: "Suspended",
        email: "susp@example.com",
        status: "suspended",
        createdAt: new Date("2026-10-01T00:00:00Z"),
      },
    );

    // Rahim set Lunch OFF starting 2026-11-01 onward
    getStore("member_meal_defaults").push({
      memberUid: "u1",
      effectiveFrom: "2026-11-01",
      flags: { lunch: false },
      setBy: "u1",
      setAt: new Date("2026-11-01T00:00:00Z"),
    });

    // Rahim has a rice-only custom point profile for lunch/dinner
    getStore("member_point_profiles").push({
      memberUid: "u1",
      points: { lunch: 50, dinner: 50 },
    });

    // Guests on 2026-12-01 lunch: Rahim 2, Karim 1
    getStore("guest_meals").push(
      { hostUid: "u1", date: "2026-12-01", meal: "lunch", count: 2 },
      { hostUid: "u2", date: "2026-12-01", meal: "lunch", count: 1 },
    );

    const board = await getMealBoard("2026-12");
    expect(board.month).toBe("2026-12");
    expect(board.planningOpen).toBe(true);
    expect(board.nextMonth).toBe("2026-12");
    expect(board.days).toHaveLength(31);

    const dec1 = board.days[0];
    // Rahim lunch is OFF due to standing rule from Nov; Karim lunch is ON
    expect(dec1.meals.lunch.off).toEqual([{ uid: "u1", name: "Rahim", customPoints: true }]);
    expect(dec1.meals.lunch.on).toEqual([{ uid: "u2", name: "Karim" }]);
    expect(dec1.meals.lunch.guestCount).toBe(3);
    expect(dec1.meals.lunch.guests.map((g) => `${g.hostName} ${g.count}`)).toEqual(["Karim 1", "Rahim 2"]);

    // Rahim points: B=50 + D=50 = 100; Karim: B=50 + L=100 + D=100 = 250; Guests: 3 * 100 = 300 -> 650
    expect(dec1.totalPointsH).toBe(650);

    const serialized = JSON.stringify(board);
    expect(serialized).not.toContain("Suspended");
    expect(serialized).not.toContain("email");
    expect(serialized).not.toContain("phone");
    expect(serialized).not.toContain("balance");
  });
});
