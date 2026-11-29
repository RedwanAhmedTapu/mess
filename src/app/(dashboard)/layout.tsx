import { redirect } from "next/navigation";
import type { ReactNode } from "react";
import { getSessionUser } from "@/lib/auth";
import { getSettings } from "@/services/settings";
import { Shell } from "@/components/layout/shell";

export const dynamic = "force-dynamic";

/** Server-side gate: verified session cookie + verified email + existing, non-suspended user. */
export default async function DashboardLayout({ children }: { children: ReactNode }) {
  const user = await getSessionUser();
  if (!user) redirect("/login");
  const settings = await getSettings();
  if (user.status === "suspended" && user.role !== "root")
    return (
      <main className="flex min-h-screen items-center justify-center p-6 text-center">
        <div>
          <h1 className="text-xl font-bold">Account suspended</h1>
          <p className="mt-2 text-sm text-muted">Please contact your mess Manager.</p>
        </div>
      </main>
    );
  return (
    <Shell user={user} messName={settings.messName} defaultLang={settings.language}>
      {children}
    </Shell>
  );
}
