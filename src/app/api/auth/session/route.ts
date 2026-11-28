import { NextResponse, type NextRequest } from "next/server";
import { cookies } from "next/headers";
import { z } from "zod";
import { adminAuth } from "@/lib/firebase-admin";
import { errorResponse, ApiError } from "@/lib/api";
import { SESSION_COOKIE, SESSION_MAX_AGE_MS } from "@/lib/auth";
import { rateLimited } from "@/lib/rate-limit";
import { upsertUser } from "@/services/users";

const bodySchema = z.object({
  idToken: z.string().min(20),
  name: z.string().trim().min(1).max(80).optional(),
  phone: z.string().trim().max(20).optional(),
});

export async function POST(req: NextRequest) {
  try {
    const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "unknown";
    if (rateLimited(`session:${ip}`, 20, 60_000)) throw new ApiError(429, "RATE_LIMITED", "Too many attempts");
    const origin = req.headers.get("origin");
    if (origin && new URL(origin).host !== (req.headers.get("x-forwarded-host") ?? req.headers.get("host")))
      throw new ApiError(403, "BAD_ORIGIN", "Cross-origin request blocked");
    const { idToken, name, phone } = bodySchema.parse(await req.json());

    const auth = adminAuth();
    let decoded;
    try {
      decoded = await auth.verifyIdToken(idToken, true);
    } catch {
      throw new ApiError(401, "INVALID_TOKEN", "Invalid or expired sign-in. Please try again.");
    }
    if (!decoded.email) throw new ApiError(400, "NO_EMAIL", "Account has no email address");
    if (!decoded.email_verified) throw new ApiError(403, "EMAIL_NOT_VERIFIED", "Please verify your email first");
    // Firebase recommends only minting session cookies for recent sign-ins.
    if (Date.now() / 1000 - decoded.auth_time > 5 * 60) throw new ApiError(401, "STALE_LOGIN", "Please sign in again");

    await upsertUser({
      uid: decoded.uid,
      email: decoded.email,
      name: name ?? (decoded.name as string | undefined) ?? decoded.email.split("@")[0],
      photoURL: decoded.picture,
      phone,
    });

    const sessionCookie = await auth.createSessionCookie(idToken, { expiresIn: SESSION_MAX_AGE_MS });
    const res = NextResponse.json({ success: true, message: "Signed in" });
    res.cookies.set(SESSION_COOKIE, sessionCookie, {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax",
      path: "/",
      maxAge: SESSION_MAX_AGE_MS / 1000,
    });
    return res;
  } catch (e) {
    return errorResponse(e);
  }
}

export async function DELETE() {
  const store = await cookies();
  const cookie = store.get(SESSION_COOKIE)?.value;
  if (cookie) {
    try {
      const decoded = await adminAuth().verifySessionCookie(cookie);
      await adminAuth().revokeRefreshTokens(decoded.sub);
    } catch {
      /* already invalid */
    }
  }
  const res = NextResponse.json({ success: true, message: "Signed out" });
  res.cookies.set(SESSION_COOKIE, "", { httpOnly: true, path: "/", maxAge: 0 });
  return res;
}
