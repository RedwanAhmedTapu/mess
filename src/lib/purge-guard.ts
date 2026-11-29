import { col } from "@/lib/mongodb";
import { ApiError } from "@/lib/api";
import type { PurgeJobDoc, PurgedMonthDoc } from "@/models/types";

/**
 * Blocks any new financial write (payments, fund transactions, expenses, meal changes, rates, bazar)
 * for a month that has already been purged or is currently being purged.
 */
export async function assertMonthNotPurged(monthOrMonths: string | string[]): Promise<void> {
  const months = [...new Set(Array.isArray(monthOrMonths) ? monthOrMonths : [monthOrMonths])].filter(Boolean);
  if (months.length === 0) return;

  const [purged, running] = await Promise.all([
    (await col<PurgedMonthDoc>("purged_months")).findOne({ month: { $in: months } }, { projection: { month: 1 } }),
    (await col<PurgeJobDoc>("purge_jobs")).findOne({ status: "running", months: { $in: months } }, { projection: { months: 1 } }),
  ]);

  if (purged) {
    throw new ApiError(409, "MONTH_PURGED", `Month ${purged.month} has been archived and purged (read-only)`);
  }
  if (running) {
    const overlap = running.months.find((m) => months.includes(m)) ?? months[0];
    throw new ApiError(409, "MONTH_PURGING", `Month ${overlap} is currently being purged and cannot be modified`);
  }
}
