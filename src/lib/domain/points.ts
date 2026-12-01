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
 * Priority (highest first):
 * member daily override > member profile default > date-specific global > monthly default > mess default.
 * Each level can override individual meal sessions.
 */
export function resolvePoints(
  messDefault: MealPoints,
  monthly?: Partial<MealPoints> | null,
  daily?: Partial<MealPoints> | null,
  memberProfile?: Partial<MealPoints> | null,
  memberDaily?: Partial<MealPoints> | null,
): MealPoints {
  const out = { ...messDefault };
  for (const m of MEALS) {
    const mv = monthly?.[m];
    if (typeof mv === "number") out[m] = mv;
    const dv = daily?.[m];
    if (typeof dv === "number") out[m] = dv;
    const mp = memberProfile?.[m];
    if (typeof mp === "number") out[m] = mp;
    const md = memberDaily?.[m];
    if (typeof md === "number") out[m] = md;
  }
  return out;
}

/**
 * Guest meal points per session = global date points (mess default -> monthly -> daily)
 * optionally overridden by settings.guestPoints (never member-specific rice-only overrides).
 */
export function resolveGuestPoints(
  messDefault: MealPoints,
  monthly?: Partial<MealPoints> | null,
  daily?: Partial<MealPoints> | null,
  guestOverride?: Partial<MealPoints> | null,
): MealPoints {
  const base = resolvePoints(messDefault, monthly, daily);
  if (!guestOverride) return base;
  for (const m of MEALS) {
    const gv = guestOverride[m];
    if (typeof gv === "number") base[m] = gv;
  }
  return base;
}
