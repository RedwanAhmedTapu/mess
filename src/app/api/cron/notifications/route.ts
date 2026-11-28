import { NextResponse, type NextRequest } from "next/server";
import { env } from "@/lib/env";
import { flushEmails } from "@/services/notifications";
import { evaluateLowBalances } from "@/services/accounting";

/** Daily Vercel cron (Hobby plan allows once/day): retry failed emails + low-balance safety sweep. */
export async function GET(req: NextRequest) {
  const secret = env().CRON_SECRET;
  if (!secret || req.headers.get("authorization") !== `Bearer ${secret}`)
    return NextResponse.json({ success: false, message: "Unauthorized", error: { code: "UNAUTHORIZED" } }, { status: 401 });
  const emails = await flushEmails({ includeFailed: true, limit: 100 });
  const alerts = await evaluateLowBalances();
  return NextResponse.json({ success: true, message: "OK", data: { emails, alerts } });
}
