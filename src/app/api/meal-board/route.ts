import { NextResponse } from "next/server";
import { route } from "@/lib/api";
import { zMonth } from "@/lib/validators";
import { currentMonth } from "@/services/mealCalc";
import { getMealBoard } from "@/services/mealBoard";
import { getSettings } from "@/services/settings";

/** Daily Meal Board — visible to every verified user (read-only, uid + name only). */
export const GET = route({}, async (ctx) => {
  const m = ctx.query.get("month");
  const month = m ? zMonth.parse(m) : currentMonth((await getSettings()).timezone);
  const data = await getMealBoard(month);
  return NextResponse.json(
    { success: true, message: "OK", data },
    { headers: { "Cache-Control": "private, max-age=15" } },
  );
});
