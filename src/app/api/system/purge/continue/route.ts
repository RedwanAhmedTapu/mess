import { route, ApiError } from "@/lib/api";
import { zObjectIdStr } from "@/lib/validators";
import { continuePurgeJob } from "@/services/purge";

export const maxDuration = 30;

/** Root Admin only: resumes/continues chunked deletion for an existing purge job. */
export const POST = route({ roles: ["root"], rate: { limit: 60, windowMs: 60_000 } }, async (ctx) => {
  const jobId = ctx.query.get("jobId");
  if (!jobId) throw new ApiError(400, "MISSING_JOB_ID", "Missing jobId query parameter");
  const validId = zObjectIdStr.parse(jobId);
  const res = await continuePurgeJob(validId);
  return { data: res, message: res.done ? "Data cleanup complete" : "Chunk completed" };
});
