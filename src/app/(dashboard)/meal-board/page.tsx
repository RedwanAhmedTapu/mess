"use client";

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { motion } from "framer-motion";
import { CalendarCheck, Check, ChevronDown, ChevronUp, Search, X } from "lucide-react";
import { api, errMsg } from "@/lib/client-api";
import { useI18n } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import { formatPoints, MEALS, type Meal } from "@/lib/domain/points";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/form";
import { Badge, Empty, ErrorState, PageHeader, PageSkeleton } from "@/components/ui/misc";

interface MemberLite {
  uid: string;
  name: string;
}

interface SessionCell {
  on: MemberLite[];
  off: MemberLite[];
}

interface BoardDay {
  date: string;
  status: "upcoming" | "open" | "closed";
  points: Record<Meal, number>;
  meals: Record<Meal, SessionCell>;
  totalMeals: number;
  totalPointsH: number;
}

interface MealBoardPayload {
  month: string;
  purged: boolean;
  today: string;
  days: BoardDay[];
  totals: {
    breakfast: number;
    lunch: number;
    dinner: number;
    pointsH: number;
  };
}

function formatBoardDate(iso: string): { main: string; weekday: string } {
  const [y, m, d] = iso.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  const day = String(d).padStart(2, "0");
  const mon = dt.toLocaleDateString("en-GB", { month: "short", timeZone: "UTC" });
  const weekday = dt.toLocaleDateString("en-GB", { weekday: "short", timeZone: "UTC" });
  return { main: `${day} ${mon}, ${y}`, weekday };
}

function SessionCard({
  date,
  sessionLabel,
  data,
  pointsH,
  query,
  expanded,
  onToggleExpand,
}: {
  date: string;
  sessionLabel: string;
  data: SessionCell;
  pointsH: number;
  query: string;
  expanded: boolean;
  onToggleExpand: () => void;
}) {
  const { tr } = useI18n();
  const q = query.trim().toLowerCase();
  const hasMatch =
    q.length > 0 &&
    (data.on.some((m) => m.name.toLowerCase().includes(q)) || data.off.some((m) => m.name.toLowerCase().includes(q)));

  const showMobileNames = expanded || hasMatch;

  const chips = (
    <div className="mt-3 flex flex-wrap gap-1.5">
      {data.on.map((m) => {
        const hit = q.length > 0 && m.name.toLowerCase().includes(q);
        return (
          <span
            key={m.uid}
            className={cn(
              "inline-flex items-center gap-1 rounded-full bg-green-100 px-2.5 py-1 text-xs font-medium text-green-700",
              hit && "font-bold ring-2 ring-primary ring-offset-1",
            )}
          >
            <Check className="h-3 w-3 shrink-0" aria-hidden />
            <span>{m.name}</span>
          </span>
        );
      })}
      {data.off.map((m) => {
        const hit = q.length > 0 && m.name.toLowerCase().includes(q);
        return (
          <span
            key={m.uid}
            className={cn(
              "inline-flex items-center gap-1 rounded-full bg-red-100 px-2.5 py-1 text-xs font-medium text-red-700 line-through",
              hit && "font-bold ring-2 ring-primary ring-offset-1",
            )}
          >
            <X className="h-3 w-3 shrink-0" aria-hidden />
            <span>{m.name}</span>
          </span>
        );
      })}
      {data.on.length === 0 && data.off.length === 0 && (
        <span className="text-xs text-muted">{tr("No active members", "কোনো সক্রিয় সদস্য নেই")}</span>
      )}
    </div>
  );

  return (
    <Card className="flex flex-col p-4">
      <div className="flex items-start justify-between gap-2">
        <div>
          <h2 className="text-base font-semibold text-foreground">{sessionLabel}</h2>
          <p className="mt-0.5 text-xs font-medium text-muted tabular-nums">
            {formatPoints(pointsH)} {tr("pts per meal", "পয়েন্ট প্রতি মিল")}
          </p>
        </div>
        <div className="inline-flex items-center gap-1.5 rounded-full bg-background px-2.5 py-1 text-xs font-semibold shadow-sm ring-1 ring-border">
          <span className="text-success">
            {tr("ON", "চালু")} {data.on.length}
          </span>
          <span className="text-muted">/</span>
          <span className="text-danger">
            {tr("OFF", "বন্ধ")} {data.off.length}
          </span>
        </div>
      </div>

      {/* Desktop: always show names */}
      <div className="hidden md:block">{chips}</div>

      {/* Mobile: collapse names by default with accessible expand button */}
      <div className="mt-2 md:hidden">
        <button
          type="button"
          onClick={onToggleExpand}
          aria-expanded={showMobileNames}
          aria-label={`${showMobileNames ? tr("Hide names", "নাম লুকান") : tr("Show names", "নাম দেখুন")} — ${sessionLabel} ${date}`}
          className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-medium text-primary hover:bg-primary-soft focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
        >
          {showMobileNames ? tr("Hide names", "নাম লুকান") : tr("Show names", "নাম দেখুন")}
          {showMobileNames ? <ChevronUp className="h-3.5 w-3.5" aria-hidden /> : <ChevronDown className="h-3.5 w-3.5" aria-hidden />}
        </button>
        {showMobileNames && (
          <motion.div
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: "auto" }}
            transition={{ duration: 0.14 }}
          >
            {chips}
          </motion.div>
        )}
      </div>
    </Card>
  );
}

export default function MealBoardPage() {
  const { t, tr } = useI18n();
  const [search, setSearch] = useState("");
  const [expandedCells, setExpandedCells] = useState<Set<string>>(() => new Set());

  const q = useQuery({
    queryKey: ["meal-board"],
    queryFn: () => api<MealBoardPayload>("/api/meal-board"),
    staleTime: 15_000,
  });

  const todayEntry = q.data?.days.find((d) => d.date === q.data?.today) ?? q.data?.days[0] ?? null;

  function toggleCell(session: Meal) {
    setExpandedCells((prev) => {
      const next = new Set(prev);
      if (next.has(session)) next.delete(session);
      else next.add(session);
      return next;
    });
  }

  const todayBadgeInfo = todayEntry ? formatBoardDate(todayEntry.date) : null;
  const statusBadge =
    todayEntry?.status === "open"
      ? { tone: "green" as const, label: tr("Open", "খোলা") }
      : todayEntry?.status === "upcoming"
        ? { tone: "blue" as const, label: tr("Not open yet", "এখনো খোলেনি") }
        : { tone: "gray" as const, label: tr("Closed", "বন্ধ") };

  return (
    <>
      <PageHeader
        title={t("mealBoard")}
        subtitle={tr(
          "Today's meal roster for every member — see who is ON or OFF in each session.",
          "আজ সকাল, দুপুর ও রাতের মিলে কে কে চালু বা বন্ধ আছেন তার সম্পূর্ণ তালিকা।",
        )}
        actions={
          <div className="relative w-full sm:w-64">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" aria-hidden />
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={tr("Highlight member…", "সদস্যের নাম খুঁজুন…")}
              aria-label={tr("Highlight member name", "সদস্যের নাম হাইলাইট করুন")}
              className="pl-9"
            />
          </div>
        }
      />

      {q.isLoading ? (
        <PageSkeleton />
      ) : q.isError || !q.data ? (
        <ErrorState message={errMsg(q.error)} onRetry={() => q.refetch()} />
      ) : q.data.purged || !todayEntry || !todayBadgeInfo ? (
        <Card className="p-4">
          <Empty
            title={tr("No meal board available for today", "আজকের মিল বোর্ড পাওয়া যায়নি")}
            hint={tr("Check back once the current date is active.", "আজকের তারিখ সক্রিয় হলে এখানে দেখা যাবে।")}
          />
        </Card>
      ) : (
        <motion.div
          initial={{ opacity: 0, y: 4 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.16 }}
          className="space-y-4"
        >
          <Card className="border-l-4 border-l-primary bg-primary-soft/60 p-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2.5">
                <span className="inline-flex h-10 w-10 items-center justify-center rounded-xl bg-primary text-white shadow-sm">
                  <CalendarCheck className="h-5 w-5" aria-hidden />
                </span>
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-lg font-bold text-primary">{todayBadgeInfo.main}</span>
                    <span className="text-xs font-medium text-muted">({todayBadgeInfo.weekday})</span>
                    <Badge tone="orange">{tr("Today", "আজ")}</Badge>
                    <Badge tone={statusBadge.tone}>{statusBadge.label}</Badge>
                  </div>
                  <p className="mt-0.5 text-xs text-muted">
                    {t("breakfast")}: <span className="font-semibold text-success">{todayEntry.meals.breakfast.on.length}</span>
                    {" · "}
                    {t("lunch")}: <span className="font-semibold text-success">{todayEntry.meals.lunch.on.length}</span>
                    {" · "}
                    {t("dinner")}: <span className="font-semibold text-success">{todayEntry.meals.dinner.on.length}</span>
                  </p>
                </div>
              </div>

              <div className="text-left sm:text-right">
                <div className="text-base font-bold text-foreground tabular-nums">
                  {todayEntry.totalMeals} {tr("meals", "মিল")}
                </div>
                <div className="text-xs font-semibold text-primary tabular-nums">
                  {formatPoints(todayEntry.totalPointsH)} {tr("pts", "পয়েন্ট")}
                </div>
              </div>
            </div>
          </Card>

          <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
            {MEALS.map((session) => (
              <SessionCard
                key={session}
                date={todayEntry.date}
                sessionLabel={t(session)}
                data={todayEntry.meals[session]}
                pointsH={todayEntry.points[session]}
                query={search}
                expanded={expandedCells.has(session)}
                onToggleExpand={() => toggleCell(session)}
              />
            ))}
          </div>
        </motion.div>
      )}
    </>
  );
}
