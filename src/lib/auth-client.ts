"use client";

import {
  GoogleAuthProvider,
  createUserWithEmailAndPassword,
  sendEmailVerification,
  sendPasswordResetEmail,
  signInWithCredential,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut,
  updateProfile,
  type User,
} from "firebase/auth";
import { firebaseAuth } from "@/lib/firebase";
import { api } from "@/lib/client-api";

export class AuthFlowError extends Error {
  constructor(
    message: string,
    public code: "UNVERIFIED" | "OTHER",
  ) {
    super(message);
  }
}

export function friendlyAuthError(e: unknown): string {
  const code = (e as { code?: string })?.code ?? "";
  const map: Record<string, string> = {
    "auth/invalid-credential": "Incorrect email or password.",
    "auth/wrong-password": "Incorrect email or password.",
    "auth/user-not-found": "Incorrect email or password.",
    "auth/email-already-in-use": "An account with this email already exists.",
    "auth/weak-password": "Password must be at least 8 characters.",
    "auth/too-many-requests": "Too many attempts. Please wait a few minutes and try again.",
    "auth/popup-closed-by-user": "Sign-in was cancelled.",
    "auth/cancelled-popup-request": "Sign-in was cancelled.",
    "auth/popup-blocked": "Popup was blocked by your browser. Allow popups and try again.",
    "auth/network-request-failed": "Network error. Check your connection.",
    "auth/invalid-email": "Enter a valid email address.",
    "auth/user-disabled": "This account has been disabled.",
  };
  return map[code] ?? (e instanceof Error && !code ? e.message : "Sign-in failed. Please try again.");
}

/** Exchanges a fresh Firebase ID token for the httpOnly server session cookie. */
export async function establishSession(user: User, extra?: { name?: string; phone?: string }): Promise<void> {
  const idToken = await user.getIdToken(true);
  await api("/api/auth/session", { method: "POST", body: { idToken, ...extra } });
}

export async function loginWithGoogle(): Promise<void> {
  const auth = firebaseAuth();
  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({ prompt: "select_account" });
  const cred = await signInWithPopup(auth, provider);
  await establishSession(cred.user);
}

/** Google One Tap returns a Google ID token credential → Firebase credential → server session. */
export async function loginWithGoogleCredential(idToken: string): Promise<void> {
  const auth = firebaseAuth();
  const cred = await signInWithCredential(auth, GoogleAuthProvider.credential(idToken));
  await establishSession(cred.user);
}

export async function loginWithEmail(email: string, password: string): Promise<void> {
  const auth = firebaseAuth();
  const cred = await signInWithEmailAndPassword(auth, email, password);
  if (!cred.user.emailVerified) throw new AuthFlowError("Please verify your email first.", "UNVERIFIED");
  await establishSession(cred.user);
}

export async function registerWithEmail(input: { name: string; email: string; password: string; phone?: string }): Promise<void> {
  const auth = firebaseAuth();
  const cred = await createUserWithEmailAndPassword(auth, input.email, input.password);
  await updateProfile(cred.user, { displayName: input.name });
  await sendEmailVerification(cred.user, { url: `${window.location.origin}/verify-email` });
  try {
    localStorage.setItem("mess_pending_profile", JSON.stringify({ name: input.name, phone: input.phone ?? "" }));
  } catch {
    /* ignore */
  }
}

export async function resendVerification(): Promise<void> {
  const u = firebaseAuth().currentUser;
  if (!u) throw new AuthFlowError("Please sign in again to resend the email.", "OTHER");
  await sendEmailVerification(u, { url: `${window.location.origin}/verify-email` });
}

/** Reloads the Firebase user; when verified, creates the server session. Returns true when verified. */
export async function checkVerifiedAndSignIn(): Promise<boolean> {
  const u = firebaseAuth().currentUser;
  if (!u) return false;
  await u.reload();
  if (!u.emailVerified) return false;
  let extra: { name?: string; phone?: string } = {};
  try {
    const raw = localStorage.getItem("mess_pending_profile");
    if (raw) extra = JSON.parse(raw) as typeof extra;
    if (extra.phone === "") delete extra.phone;
    localStorage.removeItem("mess_pending_profile");
  } catch {
    /* ignore */
  }
  await establishSession(u, extra);
  return true;
}

export async function resetPassword(email: string): Promise<void> {
  await sendPasswordResetEmail(firebaseAuth(), email, { url: `${window.location.origin}/login` });
}

export async function logout(): Promise<void> {
  try {
    await api("/api/auth/session", { method: "DELETE" });
  } finally {
    try {
      await signOut(firebaseAuth());
    } catch {
      /* ignore */
    }
    window.location.href = "/login";
  }
}
