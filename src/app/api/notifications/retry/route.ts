import { route } from "@/lib/api";
import { flushEmails } from "@/services/notifications";

/** Staff can retry failed email deliveries (the notification records are never lost). */
export const POST = route({ roles: ["root", "manager"], rate: { limit: 6, windowMs: 60_000 } }, async () => {
  const r = await flushEmails({ includeFailed: true, limit: 50 });
  return { data: r, message: `${r.sent} sent, ${r.failed} failed` };
});
