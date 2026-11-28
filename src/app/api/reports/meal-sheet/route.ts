import { route } from "@/lib/api";
import { getMealSheet } from "@/services/meals";
import { buildMealSheetWorkbook, mealSheetFileName } from "@/lib/excel";
import { audit } from "@/services/audit";
import { zMonth } from "@/lib/validators";

export const maxDuration = 30;

/** Excel export (Manager/Root). Generated on demand; nothing is stored, so it never uses DB quota. */
export const GET = route({ roles: ["root", "manager"], rate: { limit: 10, windowMs: 60_000 } }, async (ctx) => {
  const month = zMonth.parse(ctx.query.get("month"));
  const sheet = await getMealSheet(month);
  const buf = await buildMealSheetWorkbook(sheet);
  await audit(ctx.actor, { action: "report.export", targetType: "meal_sheet", targetId: month });
  return new Response(new Uint8Array(buf), {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="${mealSheetFileName(month)}"`,
      "Cache-Control": "no-store",
    },
  });
});
