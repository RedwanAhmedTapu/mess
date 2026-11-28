"use client";

import Link from "next/link";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { AuthShell } from "@/components/auth/auth-shell";
import { Button } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/form";
import { friendlyAuthError, resetPassword } from "@/lib/auth-client";

const schema = z.object({ email: z.string().trim().email("Enter a valid email") });
type Form = z.infer<typeof schema>;

export default function ForgotPasswordPage() {
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { register, handleSubmit, formState } = useForm<Form>({ resolver: zodResolver(schema) });

  async function submit(v: Form) {
    setError(null);
    try {
      await resetPassword(v.email);
    } catch (e) {
      const code = (e as { code?: string }).code;
      // do not reveal whether the account exists
      if (code !== "auth/user-not-found") {
        setError(friendlyAuthError(e));
        return;
      }
    }
    setSent(true);
  }

  return (
    <AuthShell title="Reset password" subtitle="We will email you a reset link">
      {sent ? (
        <div className="space-y-4 text-center">
          <p className="text-sm">If an account exists for that email, a reset link is on its way. Check your inbox and spam folder.</p>
          <Link href="/login" className="text-primary hover:underline">
            Back to sign in
          </Link>
        </div>
      ) : (
        <form onSubmit={handleSubmit(submit)} className="space-y-3" noValidate>
          <Field label="Email" error={formState.errors.email?.message}>
            <Input type="email" autoComplete="email" inputMode="email" {...register("email")} />
          </Field>
          {error && (
            <p role="alert" className="rounded-xl bg-red-50 px-3 py-2 text-sm text-danger">
              {error}
            </p>
          )}
          <Button type="submit" className="w-full" loading={formState.isSubmitting}>
            Send reset link
          </Button>
          <p className="text-center text-sm">
            <Link href="/login" className="text-primary hover:underline">
              Back to sign in
            </Link>
          </p>
        </form>
      )}
    </AuthShell>
  );
}
