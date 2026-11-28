"use client";

import Link from "next/link";
import Script from "next/script";
import { Suspense, useCallback, useEffect, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { toast } from "sonner";
import { AuthShell, GoogleIcon } from "@/components/auth/auth-shell";
import { Button } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/form";
import { AuthFlowError, friendlyAuthError, loginWithEmail, loginWithGoogle, loginWithGoogleCredential } from "@/lib/auth-client";

const schema = z.object({ email: z.string().trim().email("Enter a valid email"), password: z.string().min(1, "Enter your password") });
type Form = z.infer<typeof schema>;

interface GoogleId {
  accounts: { id: { initialize: (c: unknown) => void; prompt: () => void; cancel: () => void } };
}

function LoginInner() {
  const router = useRouter();
  const params = useSearchParams();
  const [busy, setBusy] = useState<"google" | "email" | null>(null);
  const [error, setError] = useState<string | null>(params.get("expired") ? "Your session expired. Please sign in again." : null);
  const oneTapStarted = useRef(false);
  const { register, handleSubmit, formState } = useForm<Form>({ resolver: zodResolver(schema) });

  const finish = useCallback(() => router.replace("/dashboard"), [router]);

  const startOneTap = useCallback(() => {
    const clientId = process.env.NEXT_PUBLIC_GOOGLE_CLIENT_ID;
    const g = (window as unknown as { google?: GoogleId }).google;
    if (!clientId || !g || oneTapStarted.current) return;
    oneTapStarted.current = true;
    g.accounts.id.initialize({
      client_id: clientId,
      auto_select: false,
      cancel_on_tap_outside: true,
      use_fedcm_for_prompt: true,
      callback: async (resp: { credential: string }) => {
        setBusy("google");
        try {
          await loginWithGoogleCredential(resp.credential);
          finish();
        } catch (e) {
          setError(friendlyAuthError(e));
          setBusy(null);
        }
      },
    });
    // If One Tap is unavailable/dismissed, the visible "Continue with Google" button remains the fallback.
    g.accounts.id.prompt();
  }, [finish]);

  useEffect(() => {
    if ((window as unknown as { google?: GoogleId }).google) startOneTap();
    return () => (window as unknown as { google?: GoogleId }).google?.accounts.id.cancel();
  }, [startOneTap]);

  async function google() {
    setError(null);
    setBusy("google");
    try {
      await loginWithGoogle();
      finish();
    } catch (e) {
      const m = friendlyAuthError(e);
      if (m !== "Sign-in was cancelled.") setError(m);
      setBusy(null);
    }
  }

  async function email(v: Form) {
    setError(null);
    setBusy("email");
    try {
      await loginWithEmail(v.email, v.password);
      finish();
    } catch (e) {
      if (e instanceof AuthFlowError && e.code === "UNVERIFIED") {
        toast.info("Please verify your email to continue.");
        router.push("/verify-email");
        return;
      }
      setError(friendlyAuthError(e));
      setBusy(null);
    }
  }

  return (
    <AuthShell title="Welcome back" subtitle="Sign in to your mess account">
      {process.env.NEXT_PUBLIC_GOOGLE_CLIENT_ID && <Script src="https://accounts.google.com/gsi/client" strategy="afterInteractive" onLoad={startOneTap} />}
      <div className="space-y-4">
        <Button variant="outline" className="w-full" onClick={google} loading={busy === "google"} disabled={busy !== null}>
          <GoogleIcon /> Continue with Google
        </Button>
        <div className="flex items-center gap-3 text-xs text-muted">
          <span className="h-px flex-1 bg-border" /> or <span className="h-px flex-1 bg-border" />
        </div>
        <form onSubmit={handleSubmit(email)} className="space-y-3" noValidate>
          <Field label="Email" error={formState.errors.email?.message}>
            <Input type="email" autoComplete="email" inputMode="email" placeholder="you@example.com" {...register("email")} />
          </Field>
          <Field label="Password" error={formState.errors.password?.message}>
            <Input type="password" autoComplete="current-password" {...register("password")} />
          </Field>
          {error && (
            <p role="alert" className="rounded-xl bg-red-50 px-3 py-2 text-sm text-danger">
              {error}
            </p>
          )}
          <Button type="submit" className="w-full" loading={busy === "email"} disabled={busy !== null}>
            Sign in
          </Button>
        </form>
        <div className="flex justify-between text-sm">
          <Link href="/forgot-password" className="text-primary hover:underline">
            Forgot password?
          </Link>
          <Link href="/register" className="text-primary hover:underline">
            Create account
          </Link>
        </div>
      </div>
    </AuthShell>
  );
}

export default function LoginPage() {
  return (
    <Suspense>
      <LoginInner />
    </Suspense>
  );
}
