import { route } from "@/lib/api";
import { getStorageInfo } from "@/services/storage";

export const GET = route({ roles: ["root", "manager"], rate: { limit: 10, windowMs: 60_000 } }, async (ctx) => ({
  data: await getStorageInfo(ctx.query.get("refresh") === "1"),
}));
