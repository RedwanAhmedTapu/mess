/** Meal points are stored as integer hundredths: 0.5 -> 50, 1.25 -> 125. */
export type PointsH = number;

export const MEALS = ["breakfast", "lunch", "dinner"] as const;
export type Meal = (typeof MEALS)[number];

export type MealPoints = Record<Meal, PointsH>;
export type MealFlags = Record<Meal, boolean>;

export const DEFAULT_POINTS: MealPoints = { breakfast: 50, lunch: 100, dinner: 100 };

const PTS_RE = /^\d{1,4}(\.\d{1,2})?$/;

export function parsePoints(input: string): PointsH | null {
  const s = input.trim();
  if (!PTS_RE.test(s)) return null;
  const [w, f = ""] = s.split(".");
  return Number(w) * 100 + Number(f.padEnd(2, "0"));
}

export function formatPoints(h: PointsH): string {
  const v = h / 100;
  return Number.isInteger(v) ? String(v) : v.toFixed(2).replace(/0$/, "");
}

/** Points of one day = sum of enabled meal sessions. */
export function dayPoints(flags: MealFlags, pts: MealPoints): PointsH {
  return MEALS.reduce((sum, m) => sum + (flags[m] ? pts[m] : 0), 0);
}

/**
 * Priority (highest first): date-specific override > monthly default > mess default.
 * Each level can override individual meal sessions.
 */
export function resolvePoints(
  messDefault: MealPoints,
  monthly?: Partial<MealPoints> | null,
  daily?: Partial<MealPoints> | null,
): MealPoints {
  const out = { ...messDefault };
  for (const m of MEALS) {
    const mv = monthly?.[m];
    if (typeof mv === "number") out[m] = mv;
    const dv = daily?.[m];
    if (typeof dv === "number") out[m] = dv;
  }
  return out;
}
