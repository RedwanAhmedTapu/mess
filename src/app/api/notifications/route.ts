import { route, pageParams } from "@/lib/api";
import { listNotifications } from "@/services/notifications";

export const GET = route({}, async (ctx) => {
  const { page, limit } = pageParams(ctx.query, 50);
  return { data: await listNotifications(ctx.user.uid, page, limit) };
});
