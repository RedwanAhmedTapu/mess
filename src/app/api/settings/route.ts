import { z } from "zod";
import { route } from "@/lib/api";
import { getSettings, updateSettings } from "@/services/settings";
import { audit } from "@/services/audit";
import { DATE_RE } from "@/lib/domain/cutoff";

void DATE_RE;
const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
const pts = z.number().int().min(0).max(100000);

const schema = z
  .object({
    messName: z.string().trim().min(1).max(80),
    logoUrl: z.string().url().max(500).or(z.literal("")),
    currency: z.string().trim().min(1).max(8),
    timezone: z.string().trim().min(1).max(64).refine((tz) => {
      try {
        new Intl.DateTimeFormat("en", { timeZone: tz });
        return true;
      } catch {
        return false;
      }
    }, "Invalid timezone"),
    dateFormat: z.string().trim().min(1).max(30),
    language: z.enum(["en", "bn"]),
    contact: z.object({ phone: z.string().max(30).optional(), email: z.string().max(120).optional(), address: z.string().max(200).optional() }),
    defaultMeal: z.object({ breakfast: z.boolean(), lunch: z.boolean(), dinner: z.boolean() }),
    points: z.object({ breakfast: pts, lunch: pts, dinner: pts }),
    guestPoints: z.object({ breakfast: pts, lunch: pts, dinner: pts }).partial(),
    cutoff: z.object({ openDaysBefore: z.number().int().min(0).max(7), openTime: time, closeTime: time }),
    nextMonthPlanningTime: time,
    bazarBuyerCredit: z.boolean(),
    lowBalanceThresholdPoisha: z.number().int().min(0).max(100_000_000),
    notifications: z.object({ email: z.boolean(), payment: z.boolean(), bazar: z.boolean(), mealOverride: z.boolean(), lowBalance: z.boolean() }),
    storageLimitMB: z.number().positive().max(1_000_000),
  })
  .partial()
  .strict();

export const GET = route({}, async () => ({ data: await getSettings() }));

export const PUT = route({ roles: ["root", "manager"], rate: { limit: 20, windowMs: 60_000 } }, async (ctx) => {
  const patch = await ctx.body(schema);
  const before = await getSettings();
  const after = await updateSettings(patch);
  const changed = Object.keys(patch);
  await audit(ctx.actor, {
    action: "settings.update",
    targetType: "settings",
    before: Object.fromEntries(changed.map((k) => [k, (before as unknown as Record<string, unknown>)[k]])),
    after: patch,
  });
  return { data: after, message: "Settings saved" };
});
