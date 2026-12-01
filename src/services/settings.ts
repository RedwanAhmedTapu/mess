import { col } from "@/lib/mongodb";
import { env } from "@/lib/env";
import { DEFAULT_POINTS } from "@/lib/domain/points";
import { DEFAULT_CUTOFF, DEFAULT_NEXT_MONTH_PLANNING_TIME } from "@/lib/domain/cutoff";
import type { SettingsDoc } from "@/models/types";

function defaults(): SettingsDoc {
  const e = env();
  return {
    _id: "main",
    messName: "My Mess",
    currency: e.DEFAULT_CURRENCY,
    timezone: e.APP_TIMEZONE,
    dateFormat: "dd MMM yyyy",
    language: "en",
    contact: {},
    defaultMeal: { breakfast: true, lunch: true, dinner: true },
    points: DEFAULT_POINTS,
    cutoff: DEFAULT_CUTOFF,
    nextMonthPlanningTime: DEFAULT_NEXT_MONTH_PLANNING_TIME,
    bazarBuyerCredit: false,
    lowBalanceThresholdPoisha: 50000,
    notifications: { email: true, payment: true, bazar: true, mealOverride: true, lowBalance: true },
    managerUid: null,
    storageLimitMB: e.STORAGE_LIMIT_MB,
    updatedAt: new Date(),
  };
}

export async function getSettings(): Promise<SettingsDoc> {
  const c = await col<SettingsDoc>("mess_settings");
  const d = defaults();
  await c.updateOne({ _id: "main" }, { $setOnInsert: d }, { upsert: true });
  const doc = await c.findOne({ _id: "main" });
  return { ...d, ...(doc ?? {}) } as SettingsDoc;
}

export async function updateSettings(patch: Partial<Omit<SettingsDoc, "_id" | "managerUid">>): Promise<SettingsDoc> {
  const c = await col<SettingsDoc>("mess_settings");
  await getSettings();
  await c.updateOne({ _id: "main" }, { $set: { ...patch, updatedAt: new Date() } });
  return getSettings();
}
