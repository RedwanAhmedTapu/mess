import { NextResponse } from "next/server";
import { route } from "@/lib/api";
import { zMonth } from "@/lib/validators";
import { getMealBoard } from "@/services/mealBoard";

/** Daily Meal Board — current month by default, supports next month as well (read-only, uid + name + customPoints + guests). */
export const GET = route({}, async (ctx) => {
  const m = ctx.query.get("month");
  const month = m ? zMonth.parse(m) : undefined;
  const data = await getMealBoard(month);
  return NextResponse.json(
    { success: true, message: "OK", data },
    { headers: { "Cache-Control": "private, max-age=15" } },
  );
});
