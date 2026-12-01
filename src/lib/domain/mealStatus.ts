import { MEALS, type Meal, type MealFlags } from "./points";

export interface StandingMealDefault {
  effectiveFrom: string; // YYYY-MM-DD inclusive
  flags: Partial<MealFlags>;
  setAt?: Date;
}

export type SessionOrigin = "explicit" | "standing" | "mess_default";

export interface ResolvedDayStatus {
  flags: MealFlags;
  sources: Record<Meal, SessionOrigin>;
}

/**
 * Central meal ON/OFF resolver for one member on one date.
 * Precedence per session:
 *   1. Explicit session value on `meal_entries` (if defined boolean)
 *   2. Latest `member_meal_defaults` rule with `effectiveFrom <= date` that defines that session
 *   3. `messDefault` from mess settings
 *
 * Assumes `standingDefaults` are ordered chronologically (oldest first, e.g. sorted by
 * `{ effectiveFrom: 1, setAt: 1 }` so later items win on ties). Still sorts defensively if needed.
 */
export function resolveMemberDayStatus(
  date: string,
  entry: Partial<MealFlags> | undefined,
  standingDefaults: readonly StandingMealDefault[],
  messDefault: MealFlags,
): ResolvedDayStatus {
  const flags = { ...messDefault };
  const sources: Record<Meal, SessionOrigin> = {
    breakfast: "mess_default",
    lunch: "mess_default",
    dinner: "mess_default",
  };

  // Pick the latest applicable standing rule per session for effectiveFrom <= date
  const ordered =
    standingDefaults.length <= 1
      ? standingDefaults
      : [...standingDefaults].sort((a, b) => {
          if (a.effectiveFrom !== b.effectiveFrom) return a.effectiveFrom < b.effectiveFrom ? -1 : 1;
          const ta = a.setAt ? a.setAt.getTime() : 0;
          const tb = b.setAt ? b.setAt.getTime() : 0;
          return ta - tb;
        });

  for (const rule of ordered) {
    if (rule.effectiveFrom > date) continue;
    for (const m of MEALS) {
      const v = rule.flags[m];
      if (typeof v === "boolean") {
        flags[m] = v;
        sources[m] = "standing";
      }
    }
  }

  if (entry) {
    for (const m of MEALS) {
      const v = entry[m];
      if (typeof v === "boolean") {
        flags[m] = v;
        sources[m] = "explicit";
      }
    }
  }

  return { flags, sources };
}
