import { cache } from "react";
import { cookies } from "next/headers";
import { adminAuth } from "@/lib/firebase-admin";
import { col } from "@/lib/mongodb";
import { env } from "@/lib/env";
import { getSettings } from "@/services/settings";
import type { Role, UserDoc } from "@/models/types";

export const SESSION_COOKIE = "mess_session";
export const SESSION_MAX_AGE_MS = 5 * 24 * 60 * 60 * 1000;

export interface SessionUser {
  uid: string;
  email: string;
  name: string;
  photoURL?: string;
  phone?: string;
  status: "active" | "suspended";
  role: Role;
}

/** Role is ALWAYS derived on the server: env root UID, or the manager recorded in settings. */
export function deriveRole(uid: string, email: string, managerUid: string | null): Role {
  const e = env();
  if (uid === e.ROOT_ADMIN_UID && (!e.ROOT_ADMIN_EMAIL || e.ROOT_ADMIN_EMAIL.toLowerCase() === email.toLowerCase()))
    return "root";
  if (managerUid && uid === managerUid) return "manager";
  return "member";
}

/** Verifies the httpOnly session cookie (checking revocation + email_verified) and loads the user. */
export const getSessionUser = cache(async (): Promise<SessionUser | null> => {
  const store = await cookies();
  const cookie = store.get(SESSION_COOKIE)?.value;
  if (!cookie) return null;
  try {
    const decoded = await adminAuth().verifySessionCookie(cookie, true);
    if (!decoded.email_verified || !decoded.email) return null;
    const users = await col<UserDoc>("users");
    const doc = await users.findOne({ uid: decoded.uid });
    if (!doc) return null;
    const settings = await getSettings();
    return {
      uid: doc.uid,
      email: doc.email,
      name: doc.name,
      photoURL: doc.photoURL,
      phone: doc.phone,
      status: doc.status,
      role: deriveRole(doc.uid, doc.email, settings.managerUid),
    };
  } catch {
    return null;
  }
});
