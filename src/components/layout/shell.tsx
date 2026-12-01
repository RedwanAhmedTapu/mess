"use client";

import Image from "next/image";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { BarChart3, Bell, Calendar, ChevronLeft, ChevronRight, Coins, Home, History, LayoutGrid, LogOut, Menu, Receipt, Settings, ShoppingBasket, Table2, UserCircle, Users, Utensils, Wallet, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { logout } from "@/lib/auth-client";
import { useI18n, type DictKey, type Lang } from "@/lib/i18n";
import { NotificationBell } from "@/components/layout/notification-bell";

interface User {
  uid: string;
  name: string;
  email: string;
  photoURL?: string;
  role: "root" | "manager" | "member";
}

interface Item {
  href: string;
  key: DictKey;
  icon: typeof Home;
  staff?: boolean;
  mobile?: boolean;
}

const ITEMS: Item[] = [
  { href: "/dashboard", key: "dashboard", icon: Home, mobile: true },
  { href: "/meals", key: "meals", icon: Utensils, mobile: true },
  { href: "/meal-board", key: "mealBoard", icon: LayoutGrid },
  { href: "/meal-sheet", key: "mealSheet", icon: Table2 },
  { href: "/payments", key: "payments", icon: Wallet, mobile: true },
  { href: "/bazar", key: "bazar", icon: ShoppingBasket, mobile: true },
  { href: "/pool", key: "pool", icon: Coins },
  { href: "/fund", key: "fund", icon: Receipt },
  { href: "/expenses", key: "expenses", icon: Calendar },
  { href: "/members", key: "members", icon: Users },
  { href: "/reports", key: "reports", icon: BarChart3, staff: true },
  { href: "/history", key: "history", icon: History },
  { href: "/profile", key: "profile", icon: UserCircle },
  { href: "/settings", key: "settings", icon: Settings },
];

const roleLabel = {
  root: { en: "Root Admin", bn: "রুট অ্যাডমিন" },
  manager: { en: "Manager", bn: "ম্যানেজার" },
  member: { en: "Member", bn: "সদস্য" },
} as const;

export function Shell({ user, messName, defaultLang = "en", children }: { user: User; messName: string; defaultLang?: Lang; children: ReactNode }) {
  const path = usePathname();
  const { t, tr, lang, setLang, syncDefaultLang } = useI18n();
  const [collapsed, setCollapsed] = useState(false);
  const [drawer, setDrawer] = useState(false);
  useEffect(() => {
    syncDefaultLang(defaultLang);
  }, [defaultLang, syncDefaultLang]);
  const staff = user.role !== "member";
  const items = ITEMS.filter((i) => !i.staff || staff);
  const active = (h: string) => path === h || path.startsWith(`${h}/`);

  const nav = (onNavigate?: () => void, compact = false) => (
    <nav className="flex flex-col gap-1" aria-label="Main">
      {items.map((i) => (
        <Link
          key={i.href}
          href={i.href}
          onClick={onNavigate}
          title={t(i.key)}
          aria-current={active(i.href) ? "page" : undefined}
          className={cn("flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium transition-colors", active(i.href) ? "bg-primary text-white" : "text-foreground hover:bg-primary-soft")}
        >
          <i.icon className="h-5 w-5 shrink-0" aria-hidden />
          {!compact && <span className="truncate">{t(i.key)}</span>}
        </Link>
      ))}
    </nav>
  );

  return (
    <div className="min-h-screen lg:flex">
      <aside className={cn("sticky top-0 hidden h-screen shrink-0 flex-col border-r border-border bg-surface p-3 transition-[width] lg:flex", collapsed ? "w-[72px]" : "w-64")}>
        <div className="mb-4 flex items-center justify-between gap-2 px-1">
          {!collapsed && <span className="truncate text-base font-bold text-primary">{messName}</span>}
          <Button variant="ghost" size="icon" onClick={() => setCollapsed((c) => !c)} aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}>
            {collapsed ? <ChevronRight className="h-4 w-4" /> : <ChevronLeft className="h-4 w-4" />}
          </Button>
        </div>
        <div className="flex-1 overflow-y-auto">{nav(undefined, collapsed)}</div>
      </aside>

      <div className="min-w-0 flex-1">
        <header className="sticky top-0 z-30 flex items-center justify-between gap-2 border-b border-border bg-surface/95 px-3 py-2 backdrop-blur sm:px-5">
          <div className="flex items-center gap-2">
            <Button variant="ghost" size="icon" className="lg:hidden" onClick={() => setDrawer(true)} aria-label="Open menu">
              <Menu className="h-5 w-5" />
            </Button>
            <span className="truncate text-sm font-bold text-primary lg:hidden">{messName}</span>
          </div>
          <div className="flex items-center gap-1 sm:gap-2">
            <button onClick={() => setLang(lang === "en" ? "bn" : "en")} className="rounded-lg px-2 py-1 text-xs font-semibold text-muted hover:bg-gray-100" aria-label="Switch language">
              {lang === "en" ? "বাংলা" : "EN"}
            </button>
            <NotificationBell />
            <div className="flex items-center gap-2 pl-1">
              {user.photoURL ? (
                <Image src={user.photoURL} alt="" width={32} height={32} className="h-8 w-8 rounded-full" referrerPolicy="no-referrer" />
              ) : (
                <span className="flex h-8 w-8 items-center justify-center rounded-full bg-primary-soft text-sm font-bold text-primary">{user.name.slice(0, 1).toUpperCase()}</span>
              )}
              <div className="hidden text-left leading-tight sm:block">
                <p className="max-w-[140px] truncate text-sm font-semibold">{user.name}</p>
                <p className="text-xs text-muted">{tr(roleLabel[user.role].en, roleLabel[user.role].bn)}</p>
              </div>
              <Button variant="ghost" size="icon" onClick={() => void logout()} aria-label={t("logout")}>
                <LogOut className="h-4 w-4" />
              </Button>
            </div>
          </div>
        </header>

        <AnimatePresence>
          {drawer && (
            <>
              <motion.div className="fixed inset-0 z-40 bg-black/40 lg:hidden" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={() => setDrawer(false)} />
              <motion.aside className="fixed inset-y-0 left-0 z-50 w-72 overflow-y-auto bg-surface p-3 shadow-xl lg:hidden" initial={{ x: -288 }} animate={{ x: 0 }} exit={{ x: -288 }} transition={{ duration: 0.2 }}>
                <div className="mb-3 flex items-center justify-between">
                  <span className="font-bold text-primary">{messName}</span>
                  <Button variant="ghost" size="icon" onClick={() => setDrawer(false)} aria-label="Close menu">
                    <X className="h-5 w-5" />
                  </Button>
                </div>
                {nav(() => setDrawer(false))}
              </motion.aside>
            </>
          )}
        </AnimatePresence>

        <motion.main key={path} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.15 }} className="mx-auto w-full max-w-7xl px-3 pb-24 pt-4 sm:px-5 lg:pb-8">
          {children}
        </motion.main>

        <nav className="safe-bottom fixed inset-x-0 bottom-0 z-30 grid grid-cols-5 border-t border-border bg-surface lg:hidden" aria-label="Quick navigation">
          {items
            .filter((i) => i.mobile)
            .map((i) => (
              <Link key={i.href} href={i.href} aria-current={active(i.href) ? "page" : undefined} className={cn("flex flex-col items-center gap-0.5 py-2 text-[11px] font-medium", active(i.href) ? "text-primary" : "text-muted")}>
                <i.icon className="h-5 w-5" aria-hidden />
                <span className="max-w-full truncate px-1">{t(i.key)}</span>
              </Link>
            ))}
          <button onClick={() => setDrawer(true)} className="flex flex-col items-center gap-0.5 py-2 text-[11px] font-medium text-muted">
            <Bell className="hidden" aria-hidden />
            <Menu className="h-5 w-5" aria-hidden />
            <span>{t("more")}</span>
          </button>
        </nav>
      </div>
    </div>
  );
}
