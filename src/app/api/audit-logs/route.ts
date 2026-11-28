import { route, pageParams } from "@/lib/api";
import { col } from "@/lib/mongodb";
import { isStaff } from "@/lib/permissions";
import type { AuditDoc } from "@/models/types";

/**
 * Members: only entries about themselves. Manager: mess-wide activity.
 * Root: everything (including administrative actions). Read-only — there is no write path.
 */
export const GET = route({}, async (ctx) => {
  const { skip, limit, page } = pageParams(ctx.query, 100);
  const c = await col<AuditDoc>("audit_logs");
  const filter: Record<string, unknown> = {};
  if (!isStaff(ctx.user.role)) filter.$or = [{ subjectUid: ctx.user.uid }, { actorUid: ctx.user.uid }];
  else {
    const m = ctx.query.get("memberUid");
    if (m) filter.$or = [{ subjectUid: m }, { actorUid: m }];
    if (ctx.user.role === "manager") filter.action = { $not: { $regex: "^manager\\." } };
  }
  const prefix = ctx.query.get("action");
  if (prefix && /^[a-z_.]{1,30}$/.test(prefix)) filter.action = { ...(filter.action as object), $regex: `^${prefix}` };
  const [items, total] = await Promise.all([c.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).toArray(), c.countDocuments(filter)]);
  return { data: { items, total, page, limit } };
});
