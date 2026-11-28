"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { MailCheck } from "lucide-react";
import { onAuthStateChanged } from "firebase/auth";
import { toast } from "sonner";
import { AuthShell } from "@/components/auth/auth-shell";
import { Button } from "@/components/ui/button";
import { checkVerifiedAndSignIn, friendlyAuthError, logout, resendVerification } from "@/lib/auth-client";
import { firebaseAuth } from "@/lib/firebase";

const COOLDOWN = 60;

export default function VerifyEmailPage() {
  const router = useRouter();
  const [email, setEmail] = useState<string | null>(null);
  const [ready, setReady] = useState(false);
  const [cooldown, setCooldown] = useState(0);
  const [checking, setChecking] = useState(false);

  const check = useCallback(
    async (silent: boolean) => {
      setChecking(true);
      try {
        if (await checkVerifiedAndSignIn()) {
          router.replace("/dashboard");
          return;
        }
        if (!silent) toast.info("Not verified yet. Open the link in your email, then try again.");
      } catch (e) {
        if (!silent) toast.error(friendlyAuthError(e));
      } finally {
        setChecking(false);
      }
    },
    [router],
  );

  useEffect(() => {
    return onAuthStateChanged(firebaseAuth(), (u) => {
      setEmail(u?.email ?? null);
      setReady(true);
    });
  }, []);

  // refresh the status when the user returns to this tab after clicking the email link
  useEffect(() => {
    if (!email) return;
    const onFocus = () => void check(true);
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onFocus);
    return () => {
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onFocus);
    };
  }, [email, check]);

  useEffect(() => {
    if (cooldown <= 0) return;
    const t = setTimeout(() => setCooldown((c) => c - 1), 1000);
    return () => clearTimeout(t);
  }, [cooldown]);

  async function resend() {
    try {
      await resendVerification();
      toast.success("Verification email sent");
      setCooldown(COOLDOWN);
    } catch (e) {
      toast.error(friendlyAuthError(e));
      if ((e as { code?: string }).code === "auth/too-many-requests") setCooldown(COOLDOWN);
    }
  }

  return (
    <AuthShell title="Verify your email" subtitle="One last step before you can use the app">
      <div className="space-y-4 text-center">
        <span className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-primary-soft text-primary">
          <MailCheck className="h-7 w-7" aria-hidden />
        </span>
        {!ready ? (
          <p className="text-sm text-muted">Loading…</p>
        ) : email ? (
          <>
            <p className="text-sm">
              We sent a verification link to <strong className="break-all">{email}</strong>. Click it, then come back here.
            </p>
            <Button className="w-full" loading={checking} onClick={() => check(false)}>
              I have verified my email
            </Button>
            <Button variant="outline" className="w-full" onClick={resend} disabled={cooldown > 0}>
              {cooldown > 0 ? `Resend in ${cooldown}s` : "Resend verification email"}
            </Button>
            <button className="text-sm text-muted hover:underline" onClick={() => void logout()}>
              Use a different account
            </button>
          </>
        ) : (
          <>
            <p className="text-sm">Please sign in to continue verifying your email.</p>
            <Link href="/login" className="inline-block text-primary hover:underline">
              Go to sign in
            </Link>
          </>
        )}
      </div>
    </AuthShell>
  );
}
