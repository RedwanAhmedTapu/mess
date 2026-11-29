import { beforeEach, describe, expect, it, vi } from "vitest";
import { buildMealBoard } from "@/lib/domain/mealBoard";
import { effectiveFlags } from "@/services/mealCalc";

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
      let rows = getStore(name).filter((d) => matches(d, filter));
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
    _id: "default",
    timezone: "Asia/Dhaka",
    cutoff: { openDaysBefore: 1, openTime: "21:00", closeTime: "06:00" },
    points: { breakfast: 50, lunch: 100, dinner: 100 },
    defaultMeal: { breakfast: true, lunch: true, dinner: true },
    language: "en",
  }),
}));

import { getMealBoard } from "@/services/mealBoard";

describe("Daily Meal Board domain logic (buildMealBoard)", () => {
  it("handles default ON, explicit OFF, mid-month join date exclusion, counts, ON-before-OFF lists, and per-date points overrides", () => {
    const entries = new Map<string, Map<string, { breakfast: boolean; lunch: boolean; dinner: boolean }>>([
      [
        "u1",
        new Map([
          ["2026-11-01", { breakfast: false, lunch: true, dinner: false }],
        ]),
      ],
    ]);
    const def = { breakfast: true, lunch: true, dinner: true };

    const board = buildMealBoard({
      month: "2026-11",
      days: [
        { date: "2026-11-01", status: "closed", points: { breakfast: 50, lunch: 100, dinner: 100 } },
        { date: "2026-11-05", status: "open", points: { breakfast: 75, lunch: 150, dinner: 125 } }, // per-date override
      ],
      members: [
        { uid: "u1", name: "Alice", joinDate: "2026-10-01" },
        { uid: "u2", name: "Bob", joinDate: "2026-11-05" }, // joined mid-month
      ],
      resolveFlags: (uid, date) => effectiveFlags(entries.get(uid)?.get(date) as never, def),
    });

    const day1 = board.days[0];
    expect(day1.date).toBe("2026-11-01");
    // Bob excluded on 2026-11-01 (before joinDate 2026-11-05)
    expect(day1.meals.breakfast.on).toEqual([]);
    expect(day1.meals.breakfast.off).toEqual([{ uid: "u1", name: "Alice" }]);
    expect(day1.meals.lunch.on).toEqual([{ uid: "u1", name: "Alice" }]);
    expect(day1.meals.lunch.off).toEqual([]);
    expect(day1.meals.dinner.on).toEqual([]);
    expect(day1.meals.dinner.off).toEqual([{ uid: "u1", name: "Alice" }]);
    expect(day1.totalMeals).toBe(1);
    expect(day1.totalPointsH).toBe(100);

    const day5 = board.days[1];
    // Both Alice and Bob included with default ON on 2026-11-05; custom points applied
    expect(day5.meals.breakfast.on.map((m) => m.name)).toEqual(["Alice", "Bob"]);
    expect(day5.meals.lunch.on.map((m) => m.name)).toEqual(["Alice", "Bob"]);
    expect(day5.meals.dinner.on.map((m) => m.name)).toEqual(["Alice", "Bob"]);
    expect(day5.totalMeals).toBe(6);
    expect(day5.totalPointsH).toBe((75 + 150 + 125) * 2);

    // Keys preserve on-then-off order & counts match list lengths
    expect(Object.keys(day1.meals.breakfast)).toEqual(["on", "off"]);
    expect(board.totals.breakfast).toBe(day1.meals.breakfast.on.length + day5.meals.breakfast.on.length);
    expect(board.totals.lunch).toBe(day1.meals.lunch.on.length + day5.meals.lunch.on.length);
    expect(board.totals.dinner).toBe(day1.meals.dinner.on.length + day5.meals.dinner.on.length);
    expect(board.totals.pointsH).toBe(day1.totalPointsH + day5.totalPointsH);
  });
});

describe("Daily Meal Board service (getMealBoard)", () => {
  beforeEach(() => {
    dbStore.clear();
  });

  it("excludes suspended users, enforces join dates, applies daily points override, and omits sensitive fields", async () => {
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
        createdAt: new Date("2026-11-10T00:00:00Z"), // Dhaka joinDate: 2026-11-10
      },
      {
        uid: "u3",
        name: "Suspended User",
        email: "susp@example.com",
        phone: "01700000003",
        balance: 0,
        status: "suspended",
        createdAt: new Date("2026-10-01T00:00:00Z"),
      }
    );

    getStore("meal_entries").push({
      memberUid: "u1",
      date: "2026-11-01",
      breakfast: false,
      lunch: true,
      dinner: true,
    });

    getStore("daily_meal_settings").push({
      date: "2026-11-10",
      points: { breakfast: 100, lunch: 200, dinner: 200 },
    });

    const board = await getMealBoard("2026-11");
    expect(board.purged).toBe(false);
    expect(board.days).toHaveLength(30);

    const d1 = board.days.find((d) => d.date === "2026-11-01")!;
    // u1 explicit OFF breakfast, ON lunch/dinner; u2 not yet joined; u3 suspended
    expect(d1.meals.breakfast.on).toEqual([]);
    expect(d1.meals.breakfast.off).toEqual([{ uid: "u1", name: "Rahim" }]);
    expect(d1.meals.lunch.on).toEqual([{ uid: "u1", name: "Rahim" }]);
    expect(d1.meals.dinner.on).toEqual([{ uid: "u1", name: "Rahim" }]);
    expect(d1.totalPointsH).toBe(200);

    const d10 = board.days.find((d) => d.date === "2026-11-10")!;
    // Both active members ON by default; daily override gives 100+200+200 = 500 per member = 1000 total
    expect(d10.meals.breakfast.on.map((m) => m.uid).sort()).toEqual(["u1", "u2"]);
    expect(d10.totalPointsH).toBe(1000);

    // Suspended user never appears & no email/phone/balance keys anywhere
    const serialized = JSON.stringify(board);
    expect(serialized).not.toContain("Suspended User");
    expect(serialized).not.toContain("email");
    expect(serialized).not.toContain("phone");
    expect(serialized).not.toContain("balance");

    for (const day of board.days) {
      for (const session of ["breakfast", "lunch", "dinner"] as const) {
        for (const m of [...day.meals[session].on, ...day.meals[session].off]) {
          expect(Object.keys(m).sort()).toEqual(["name", "uid"]);
        }
      }
    }
  });
});
