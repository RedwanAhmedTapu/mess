"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Bell } from "lucide-react";
import { AnimatePresence, motion } from "framer-motion";
import { api } from "@/lib/client-api";
import { fmtDateTime } from "@/lib/utils";
import { useI18n } from "@/lib/i18n";
import { cn } from "@/lib/utils";

interface N {
  _id: string;
  title: string;
  body: string;
  link?: string;
  read: boolean;
  createdAt: string;
}

export function NotificationBell() {
  const [open, setOpen] = useState(false);
  const qc = useQueryClient();
  const router = useRouter();
  const { t, tr } = useI18n();
  const q = useQuery({ queryKey: ["notifications"], queryFn: () => api<{ items: N[]; unread: number; total: number }>("/api/notifications?limit=15"), refetchInterval: 120_000, refetchOnWindowFocus: true });
  const read = useMutation({
    mutationFn: (body: { all: true } | { ids: string[] }) => api("/api/notifications/read", { method: "POST", body }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["notifications"] }),
  });
  const unread = q.data?.unread ?? 0;

  return (
    <div className="relative">
      <button onClick={() => setOpen((o) => !o)} className="relative rounded-xl p-2 hover:bg-gray-100" aria-label={`${t("notifications")}${unread ? `, ${unread} unread` : ""}`} aria-expanded={open}>
        <Bell className="h-5 w-5" />
        {unread > 0 && <span className="absolute right-0.5 top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-primary px-1 text-[10px] font-bold text-white">{unread > 9 ? "9+" : unread}</span>}
      </button>
      <AnimatePresence>
        {open && (
          <>
            <div className="fixed inset-0 z-40" onClick={() => setOpen(false)} />
            <motion.div initial={{ opacity: 0, y: -6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -6 }} transition={{ duration: 0.12 }} className="fixed inset-x-3 top-14 z-50 max-h-[70vh] overflow-y-auto rounded-2xl border border-border bg-surface shadow-xl sm:absolute sm:inset-x-auto sm:right-0 sm:top-11 sm:w-96">
              <div className="flex items-center justify-between border-b border-border px-4 py-3">
                <h2 className="text-sm font-semibold">{t("notifications")}</h2>
                <button className="text-xs font-medium text-primary disabled:opacity-40" disabled={unread === 0} onClick={() => read.mutate({ all: true })}>
                  {t("markAll")}
                </button>
              </div>
              {q.isLoading ? (
                <p className="p-4 text-sm text-muted">{tr("Loading…", "লোড হচ্ছে…")}</p>
              ) : q.isError ? (
                <p className="p-4 text-sm text-danger">{tr("Could not load notifications.", "নোটিফিকেশন লোড করা যায়নি।")}</p>
              ) : q.data && q.data.items.length > 0 ? (
                <ul>
                  {q.data.items.map((n) => (
                    <li key={n._id}>
                      <button
                        className={cn("block w-full border-b border-border px-4 py-3 text-left last:border-0 hover:bg-gray-50", !n.read && "bg-primary-soft/50")}
                        onClick={() => {
                          if (!n.read) read.mutate({ ids: [n._id] });
                          setOpen(false);
                          if (n.link) router.push(n.link);
                        }}
                      >
                        <p className="text-sm font-semibold">{n.title}</p>
                        <p className="mt-0.5 line-clamp-2 text-xs text-muted">{n.body}</p>
                        <p className="mt-1 text-[11px] text-muted">{fmtDateTime(n.createdAt)}</p>
                      </button>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="p-6 text-center text-sm text-muted">{tr("No notifications yet", "এখনো কোনো নোটিফিকেশন নেই")}</p>
              )}
              <Link href="/history" onClick={() => setOpen(false)} className="block border-t border-border px-4 py-2 text-center text-xs font-medium text-primary">
                {tr("View activity history", "সব কার্যকলাপ দেখুন")}
              </Link>
            </motion.div>
          </>
        )}
      </AnimatePresence>
    </div>
  );
}
