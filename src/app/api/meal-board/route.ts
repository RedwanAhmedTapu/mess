import { NextResponse } from "next/server";
import { route } from "@/lib/api";
import { getMealBoard } from "@/services/mealBoard";

/** Daily Meal Board — current date only, visible to every verified user (read-only, uid + name only). */
export const GET = route({}, async () => {
  const data = await getMealBoard();
  return NextResponse.json(
    { success: true, message: "OK", data },
    { headers: { "Cache-Control": "private, max-age=15" } },
  );
});
