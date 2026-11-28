import { route } from "@/lib/api";
import { dashboardFor } from "@/services/dashboard";

export const GET = route({}, async (ctx) => ({ data: await dashboardFor(ctx.actor) }));
