"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { motion } from "framer-motion";
import { Check, ChevronDown, ChevronUp, Search, X } from "lucide-react";
import { api, errMsg } from "@/lib/client-api";
import { useI18n } from "@/lib/i18n";
import { cn, thisMonthLocal } from "@/lib/utils";
import { formatPoints, MEALS, type Meal } from "@/lib/domain/points";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/form";
import { Badge, Empty, ErrorState, PageHeader, PageSkeleton } from "@/components/ui/misc";
import { MonthPicker } from "@/components/shared/format";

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

type RangeFilter = "all" | "today" | "tomorrow" | "week";

function shiftIsoDate(iso: string, deltaDays: number): string {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + deltaDays)).toISOString().slice(0, 10);
}

function formatBoardDate(iso: string): { main: string; weekday: string } {
  const [y, m, d] = iso.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  const day = String(d).padStart(2, "0");
  const mon = dt.toLocaleDateString("en-GB", { month: "short", timeZone: "UTC" });
  const weekday = dt.toLocaleDateString("en-GB", { weekday: "short", timeZone: "UTC" });
  return { main: `${day} ${mon}, ${y}`, weekday };
}

function weekBounds(todayIso: string): { start: string; end: string } {
  const [y, m, d] = todayIso.split("-").map(Number);
  const dow = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  return {
    start: shiftIsoDate(todayIso, -dow),
    end: shiftIsoDate(todayIso, 6 - dow),
  };
}

function SessionCard({
  date,
  session,
  sessionLabel,
  data,
  pointsH,
  query,
  expanded,
  onToggleExpand,
}: {
  date: string;
  session: Meal;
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
    <div className="mt-2 flex flex-wrap gap-1.5">
      {data.on.map((m) => {
        const hit = q.length > 0 && m.name.toLowerCase().includes(q);
        return (
          <span
            key={m.uid}
            className={cn(
              "inline-flex items-center gap-1 rounded-full bg-green-100 px-2 py-0.5 text-xs font-medium text-green-700",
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
              "inline-flex items-center gap-1 rounded-full bg-red-100 px-2 py-0.5 text-xs font-medium text-red-700 line-through",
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
    <div className="min-w-[210px] rounded-xl border border-border bg-background/60 p-2.5 sm:min-w-[235px]">
      <div className="flex flex-wrap items-center justify-between gap-1.5">
        <div className="inline-flex items-center gap-1 rounded-full bg-surface px-2 py-0.5 text-xs font-semibold shadow-sm ring-1 ring-border">
          <span className="text-success">
            {tr("ON", "চালু")} {data.on.length}
          </span>
          <span className="text-muted">/</span>
          <span className="text-danger">
            {tr("OFF", "বন্ধ")} {data.off.length}
          </span>
        </div>
        <span className="text-[11px] font-medium text-muted tabular-nums">
          {formatPoints(pointsH)} {tr("pts", "পয়েন্ট")}
        </span>
      </div>

      {/* Desktop: always show names */}
      <div className="hidden md:block">{chips}</div>

      {/* Mobile: collapse names by default with accessible expand button */}
      <div className="mt-1.5 md:hidden">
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
          <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.14 }}>
            {chips}
          </motion.div>
        )}
      </div>
    </div>
  );
}

export default function MealBoardPage() {
  const { t, tr } = useI18n();
  const [month, setMonth] = useState(thisMonthLocal());
  const [filter, setFilter] = useState<RangeFilter>("all");
  const [search, setSearch] = useState("");
  const [expandedCells, setExpandedCells] = useState<Set<string>>(() => new Set());
  const todayRowRef = useRef<HTMLTableRowElement | null>(null);
  const scrolledForMonthRef = useRef<string | null>(null);

  const q = useQuery({
    queryKey: ["meal-board", month],
    queryFn: () => api<MealBoardPayload>(`/api/meal-board?month=${month}`),
    staleTime: 15_000,
  });

  const today = q.data?.today ?? new Date().toLocaleDateString("en-CA");
  const tomorrow = shiftIsoDate(today, 1);
  const week = weekBounds(today);

  useEffect(() => {
    if (!q.data || q.data.purged || filter !== "all") return;
    if (scrolledForMonthRef.current === `${month}:${q.data.today}`) return;
    if (todayRowRef.current) {
      scrolledForMonthRef.current = `${month}:${q.data.today}`;
      const reduced = typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      todayRowRef.current.scrollIntoView({ block: "center", behavior: reduced ? "auto" : "smooth" });
    }
  }, [q.data, month, filter]);

  const visibleDays = useMemo(() => {
    const days = q.data?.days ?? [];
    if (filter === "today") return days.filter((d) => d.date === today);
    if (filter === "tomorrow") return days.filter((d) => d.date === tomorrow);
    if (filter === "week") return days.filter((d) => d.date >= week.start && d.date <= week.end);
    return days;
  }, [q.data?.days, filter, today, tomorrow, week.start, week.end]);

  function toggleCell(key: string) {
    setExpandedCells((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }

  function jumpTo(nextFilter: RangeFilter) {
    if (nextFilter === "today" || nextFilter === "week") {
      setMonth(today.slice(0, 7));
    } else if (nextFilter === "tomorrow") {
      setMonth(tomorrow.slice(0, 7));
    }
    setFilter(nextFilter);
  }

  return (
    <>
      <PageHeader
        title={t("mealBoard")}
        subtitle={tr("Daily meal roster for every member — see who is ON or OFF in each session.", "প্রতিদিন সকাল, দুপুর ও রাতের মিলে কে কে চালু বা বন্ধ আছেন তার সম্পূর্ণ তালিকা।")}
        actions={
          <MonthPicker
            value={month}
            onChange={(m) => {
              setMonth(m);
              setFilter("all");
            }}
          />
        }
      />

      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap gap-1.5" role="group" aria-label={tr("Date range filter", "তারিখ ফিল্টার")}>
          {(
            [
              ["all", tr("All month", "পুরো মাস")],
              ["today", tr("Today", "আজ")],
              ["tomorrow", tr("Tomorrow", "আগামীকাল")],
              ["week", tr("This week", "এই সপ্তাহ")],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => jumpTo(key)}
              className={cn(
                "rounded-full border px-3 py-1.5 text-xs font-semibold transition-colors",
                filter === key
                  ? "border-primary bg-primary text-white"
                  : "border-border bg-surface text-foreground hover:bg-primary-soft",
              )}
            >
              {label}
            </button>
          ))}
        </div>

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
      </div>

      {q.isLoading ? (
        <PageSkeleton />
      ) : q.isError || !q.data ? (
        <ErrorState message={errMsg(q.error)} onRetry={() => q.refetch()} />
      ) : q.data.purged ? (
        <Card className="p-4">
          <Empty
            title={tr("Archived", "আর্কাইভ করা হয়েছে")}
            hint={tr(
              "Detailed meal entries for this purged month were deleted to save space. Monthly totals remain in Meal Sheet and Reports.",
              "জায়গা খালি করতে এই মাসের বিস্তারিত মিল রেকর্ড মোছা হয়েছে। মাসিক হিসাব মিল শিট ও রিপোর্টে সংরক্ষিত আছে।",
            )}
          />
        </Card>
      ) : visibleDays.length === 0 ? (
        <Card className="p-4">
          <Empty
            title={tr("No dates in this view", "এই ফিল্টারে কোনো তারিখ নেই")}
            hint={tr("Try switching back to All month.", "পুরো মাস অপশনে ফিরে গিয়ে দেখুন।")}
          />
        </Card>
      ) : (
        <motion.div
          initial={{ opacity: 0, y: 4 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.16 }}
          className="overflow-x-auto max-h-[74vh] rounded-2xl border border-border bg-surface shadow-card"
        >
          <table className="w-full min-w-[820px] border-collapse text-left text-sm">
            <thead className="sticky top-0 z-20 bg-gray-50 shadow-[0_1px_0_0_#E5E7EB]">
              <tr>
                <th className="sticky left-0 z-30 min-w-[140px] bg-gray-50 px-3 py-3 text-xs font-semibold uppercase tracking-wide text-muted">
                  {tr("Date", "তারিখ")}
                </th>
                <th className="px-3 py-3 text-xs font-semibold uppercase tracking-wide text-muted">{t("breakfast")}</th>
                <th className="px-3 py-3 text-xs font-semibold uppercase tracking-wide text-muted">{t("lunch")}</th>
                <th className="px-3 py-3 text-xs font-semibold uppercase tracking-wide text-muted">{t("dinner")}</th>
                <th className="min-w-[130px] px-3 py-3 text-right text-xs font-semibold uppercase tracking-wide text-muted">
                  {t("total")}
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {visibleDays.map((d) => {
                const isToday = d.date === q.data.today;
                const isPast = d.date < q.data.today;
                const { main, weekday } = formatBoardDate(d.date);
                const statusBadge =
                  d.status === "open"
                    ? { tone: "green" as const, label: tr("Open", "খোলা") }
                    : d.status === "upcoming"
                      ? { tone: "blue" as const, label: tr("Not open yet", "এখনো খোলেনি") }
                      : { tone: "gray" as const, label: tr("Closed", "বন্ধ") };

                return (
                  <tr
                    key={d.date}
                    ref={isToday ? todayRowRef : undefined}
                    className={cn(
                      "align-top transition-colors",
                      isToday && "bg-primary-soft/60",
                      isPast && !isToday && "bg-gray-50/40",
                    )}
                  >
                    <td
                      className={cn(
                        "sticky left-0 z-10 px-3 py-3 align-top",
                        isToday
                          ? "border-l-4 border-l-primary bg-primary-soft"
                          : isPast
                            ? "bg-gray-50 text-muted"
                            : "bg-surface",
                      )}
                    >
                      <div className="flex flex-col gap-1">
                        <span className={cn("whitespace-nowrap text-sm font-semibold", isToday && "text-primary")}>
                          {main}
                        </span>
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="text-xs text-muted">{weekday}</span>
                          {isToday && <Badge tone="orange">{tr("Today", "আজ")}</Badge>}
                          <Badge tone={statusBadge.tone}>{statusBadge.label}</Badge>
                        </div>
                      </div>
                    </td>

                    {MEALS.map((session) => (
                      <td key={session} className="px-2.5 py-2.5 align-top">
                        <SessionCard
                          date={d.date}
                          session={session}
                          sessionLabel={t(session)}
                          data={d.meals[session]}
                          pointsH={d.points[session]}
                          query={search}
                          expanded={expandedCells.has(`${d.date}:${session}`)}
                          onToggleExpand={() => toggleCell(`${d.date}:${session}`)}
                        />
                      </td>
                    ))}

                    <td className="px-3 py-3 text-right align-top">
                      <div className="whitespace-nowrap font-semibold text-foreground tabular-nums">
                        {d.totalMeals} {tr("meals", "মিল")}
                      </div>
                      <div className="mt-0.5 whitespace-nowrap text-xs font-medium text-primary tabular-nums">
                        {formatPoints(d.totalPointsH)} {tr("pts", "পয়েন্ট")}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
            <tfoot className="border-t-2 border-border bg-primary-soft/50 text-xs font-semibold">
              <tr>
                <td className="sticky left-0 z-10 bg-primary-soft/90 px-3 py-3 text-foreground">
                  {tr("Month total", "মাসের মোট")}
                </td>
                <td className="px-3 py-3 text-foreground tabular-nums">
                  {t("breakfast")}: <span className="text-success">{q.data.totals.breakfast}</span>
                </td>
                <td className="px-3 py-3 text-foreground tabular-nums">
                  {t("lunch")}: <span className="text-success">{q.data.totals.lunch}</span>
                </td>
                <td className="px-3 py-3 text-foreground tabular-nums">
                  {t("dinner")}: <span className="text-success">{q.data.totals.dinner}</span>
                </td>
                <td className="px-3 py-3 text-right text-primary tabular-nums">
                  {formatPoints(q.data.totals.pointsH)} {tr("pts", "পয়েন্ট")}
                </td>
              </tr>
            </tfoot>
          </table>
        </motion.div>
      )}
    </>
  );
}
