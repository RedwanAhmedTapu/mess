import { route } from "@/lib/api";
import { myAssignments } from "@/services/bazar";

/** The caller's own assignments only (no uid parameter → no IDOR). */
export const GET = route({}, async (ctx) => ({ data: await myAssignments(ctx.user.uid) }));
