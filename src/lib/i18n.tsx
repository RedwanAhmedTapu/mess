"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";

export type Lang = "en" | "bn";

const dict = {
  dashboard: { en: "Dashboard", bn: "ড্যাশবোর্ড" },
  meals: { en: "My Meals", bn: "আমার মিল" },
  mealBoard: { en: "Meal Board", bn: "মিল বোর্ড" },
  mealSheet: { en: "Meal Sheet", bn: "মিল শিট" },
  payments: { en: "Payments", bn: "পেমেন্ট" },
  bazar: { en: "Bazar", bn: "বাজার" },
  pool: { en: "Meal Pool", bn: "মিল পুল" },
  fund: { en: "Mess Fund", bn: "মেস ফান্ড" },
  expenses: { en: "Expenses", bn: "খরচ" },
  members: { en: "Members", bn: "সদস্য" },
  reports: { en: "Reports", bn: "রিপোর্ট" },
  history: { en: "History", bn: "ইতিহাস" },
  profile: { en: "Profile", bn: "প্রোফাইল" },
  settings: { en: "Settings", bn: "সেটিংস" },
  logout: { en: "Sign out", bn: "লগ আউট" },
  balance: { en: "Balance", bn: "ব্যালেন্স" },
  breakfast: { en: "Breakfast", bn: "সকালের নাস্তা" },
  lunch: { en: "Lunch", bn: "দুপুর" },
  dinner: { en: "Dinner", bn: "রাত" },
  save: { en: "Save", bn: "সংরক্ষণ" },
  cancel: { en: "Cancel", bn: "বাতিল" },
  notifications: { en: "Notifications", bn: "নোটিফিকেশন" },
  markAll: { en: "Mark all read", bn: "সব পঠিত" },
  total: { en: "Total", bn: "মোট" },
  rate: { en: "Meal rate", bn: "মিল রেট" },
  deposit: { en: "Deposited", bn: "জমা" },
  charges: { en: "Meal charges", bn: "মিল চার্জ" },
  points: { en: "Points", bn: "পয়েন্ট" },
  more: { en: "More", bn: "আরও" },
} as const;

export type DictKey = keyof typeof dict;

interface I18n {
  lang: Lang;
  setLang: (l: Lang) => void;
  syncDefaultLang: (l: Lang) => void;
  t: (k: DictKey) => string;
  tr: (en: string, bn: string) => string;
}

const Ctx = createContext<I18n>({
  lang: "en",
  setLang: () => {},
  syncDefaultLang: () => {},
  t: (k) => dict[k].en,
  tr: (en) => en,
});

export function I18nProvider({ children }: { children: ReactNode }) {
  const [lang, setLangState] = useState<Lang>("en");
  useEffect(() => {
    try {
      const saved = localStorage.getItem("mess_lang");
      if (saved === "bn" || saved === "en") {
        setLangState(saved);
        document.documentElement.lang = saved;
      }
    } catch {
      /* storage unavailable */
    }
  }, []);
  const setLang = useCallback((l: Lang) => {
    setLangState(l);
    try {
      localStorage.setItem("mess_lang", l);
    } catch {
      /* ignore */
    }
    document.documentElement.lang = l;
  }, []);
  const syncDefaultLang = useCallback((l: Lang) => {
    try {
      const saved = localStorage.getItem("mess_lang");
      if (saved === "bn" || saved === "en") return;
    } catch {
      /* ignore */
    }
    setLangState(l);
    document.documentElement.lang = l;
  }, []);
  const value = useMemo<I18n>(
    () => ({
      lang,
      setLang,
      syncDefaultLang,
      t: (k) => dict[k][lang],
      tr: (en, bn) => (lang === "bn" ? bn : en),
    }),
    [lang, setLang, syncDefaultLang],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export const useI18n = () => useContext(Ctx);
