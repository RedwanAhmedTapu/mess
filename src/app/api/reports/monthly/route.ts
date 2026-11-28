import { route } from "@/lib/api";
import { monthlyReport } from "@/services/reports";
import { zMonth } from "@/lib/validators";

export const GET = route({ roles: ["root", "manager"] }, async (ctx) => ({ data: await monthlyReport(zMonth.parse(ctx.query.get("month"))) }));
