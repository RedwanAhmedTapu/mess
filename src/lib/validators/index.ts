import { z } from "zod";
import { DATE_RE, MONTH_RE } from "@/lib/domain/cutoff";

export const zMonth = z.string().regex(MONTH_RE, "Use YYYY-MM");
export const zDate = z.string().regex(DATE_RE, "Use YYYY-MM-DD");
export const zUid = z.string().min(1).max(128);
export const zPoisha = z.number().int().positive().max(100_000_000_000);
export const zMealFlags = z
  .object({ breakfast: z.boolean(), lunch: z.boolean(), dinner: z.boolean() })
  .partial()
  .strict();
export const zMealPoints = z
  .object({
    breakfast: z.number().int().min(0).max(100000),
    lunch: z.number().int().min(0).max(100000),
    dinner: z.number().int().min(0).max(100000),
  })
  .partial()
  .strict();
export const zRequestId = z.string().min(8).max(64);
export const zObjectIdStr = z.string().regex(/^[a-f0-9]{24}$/i, "Invalid id");
export const zMeal = z.enum(["breakfast", "lunch", "dinner"]);
export const zTime = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Use HH:mm");
