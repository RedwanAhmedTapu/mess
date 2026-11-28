import type { ClientSession } from "mongodb";
import { col } from "@/lib/mongodb";
import type { AuditDoc, Role } from "@/models/types";

export interface Actor {
  uid: string;
  name: string;
  role: Role;
  ip?: string;
}

const SENSITIVE = /token|password|secret|privatekey|authorization/i;

function redact(v: unknown, depth = 0): unknown {
  if (v == null || depth > 4) return v;
  if (Array.isArray(v)) return v.map((x) => redact(x, depth + 1));
  if (v instanceof Date) return v;
  if (typeof v === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, val] of Object.entries(v as Record<string, unknown>))
      out[k] = SENSITIVE.test(k) ? "[redacted]" : redact(val, depth + 1);
    return out;
  }
  return v;
}

export interface AuditInput {
  action: string;
  targetType: string;
  targetId?: string;
  subjectUid?: string;
  before?: unknown;
  after?: unknown;
  reason?: string;
}

/** Append-only: there is intentionally no update/delete function for audit logs. */
export async function audit(actor: Actor, input: AuditInput, session?: ClientSession): Promise<void> {
  const c = await col<AuditDoc>("audit_logs");
  await c.insertOne(
    {
      actorUid: actor.uid,
      actorName: actor.name,
      actorRole: actor.role,
      action: input.action,
      targetType: input.targetType,
      targetId: input.targetId,
      subjectUid: input.subjectUid,
      before: redact(input.before),
      after: redact(input.after),
      reason: input.reason,
      ip: actor.ip,
      createdAt: new Date(),
    } as AuditDoc,
    { session },
  );
}
