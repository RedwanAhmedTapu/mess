"use client";

import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { motion } from "framer-motion";
import { CalendarCheck, Check, ChevronDown, ChevronUp, Search, Users, X } from "lucide-react";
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
  customPoints?: boolean;
}

interface GuestEntry {
  hostUid: string;
  hostName: string;
  count: number;
  pointsH: number;
}

interface SessionCell {
  on: MemberLite[];
  off: MemberLite[];
  guests?: GuestEntry[];
  guestCount?: number;
}

interface BoardDay {
  date: string;
  status: "upcoming" | "open" | "closed";
  points: Record<Meal, number>;
  meals: Record<Meal, SessionCell>;
  totalMeals: number;
  totalGuestMeals?: number;
  totalPointsH: number;
}

interface MealBoardPayload {
  month: string;
  purged: boolean;
  today: string;
  planningOpen?: boolean;
  nextMonth?: string;
  days: BoardDay[];
  totals: {
    breakfast: number;
    lunch: number;
    dinner: number;
    guestMeals?: number;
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

function GuestSummary({ guests, guestCount }: { guests: GuestEntry[]; guestCount: number }) {
  const { tr } = useI18n();
  if (guestCount <= 0) return null;
  const hostText = guests.map((g) => `${g.hostName} ${g.count}`).join(", ");
  return (
    <div className="mt-2.5 flex items-start gap-1.5 rounded-xl border border-blue-200 bg-blue-50/70 px-2.5 py-1.5 text-xs text-blue-900">
      <Users className="mt-0.5 h-3.5 w-3.5 shrink-0 text-blue-700" aria-hidden />
      <span>
        <strong>{tr("Guests", "গেস্ট")} {guestCount}:</strong> {hostText}
      </span>
    </div>
  );
}

function SessionBlock({
  date,
  sessionLabel,
  data,
  pointsH,
  query,
  expanded,
  onToggleExpand,
  cardMode,
}: {
  date: string;
  sessionLabel: string;
  data: SessionCell;
  pointsH: number;
  query: string;
  expanded: boolean;
  onToggleExpand: () => void;
  cardMode?: boolean;
}) {
  const { tr } = useI18n();
  const q = query.trim().toLowerCase();
  const guests = data.guests ?? [];
  const guestCount = data.guestCount ?? guests.reduce((s, g) => s + g.count, 0);
  const hasMatch =
    q.length > 0 &&
    (data.on.some((m) => m.name.toLowerCase().includes(q)) ||
      data.off.some((m) => m.name.toLowerCase().includes(q)) ||
      guests.some((g) => g.hostName.toLowerCase().includes(q)));

  const showMobileNames = expanded || hasMatch;

  const chips = (
    <div className="mt-2.5 flex flex-wrap gap-1.5">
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
            {m.customPoints && (
              <span className="rounded bg-blue-100 px-1 text-[10px] font-semibold text-blue-700" title={tr("Custom points", "কাস্টম পয়েন্ট")}>
                *
              </span>
            )}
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

  const inner = (
    <>
      <div className="flex flex-wrap items-start justify-between gap-1.5">
        <div>
          {cardMode && <h2 className="text-base font-semibold text-foreground">{sessionLabel}</h2>}
          <span className="text-[11px] font-medium text-muted tabular-nums">
            {formatPoints(pointsH)} {tr("pts", "পয়েন্ট")}
          </span>
        </div>
        <div className="inline-flex items-center gap-1 rounded-full bg-surface px-2 py-0.5 text-xs font-semibold shadow-sm ring-1 ring-border">
          <span className="text-success">
            {tr("ON", "চালু")} {data.on.length}
          </span>
          <span className="text-muted">/</span>
          <span className="text-danger">
            {tr("OFF", "বন্ধ")} {data.off.length}
          </span>
          {guestCount > 0 && <span className="ml-1 text-blue-700">+{guestCount}G</span>}
        </div>
      </div>

      <GuestSummary guests={guests} guestCount={guestCount} />

      <div className="hidden md:block">{chips}</div>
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
          <motion.div initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: "auto" }} transition={{ duration: 0.14 }}>
            {chips}
          </motion.div>
        )}
      </div>
    </>
  );

  if (cardMode) return <Card className="flex flex-col p-4">{inner}</Card>;
  return <div className="min-w-[215px] rounded-xl border border-border bg-background/60 p-2.5 sm:min-w-[235px]">{inner}</div>;
}

export default function MealBoardPage() {
  const { t, tr } = useI18n();
  const [month, setMonth] = useState(thisMonthLocal());
  const [view, setView] = useState<"today" | "month">("today");
  const [search, setSearch] = useState("");
  const [expandedCells, setExpandedCells] = useState<Set<string>>(() => new Set());

  const q = useQuery({
    queryKey: ["meal-board", month],
    queryFn: () => api<MealBoardPayload>(`/api/meal-board?month=${month}`),
    staleTime: 15_000,
  });

  const today = q.data?.today ?? "";
  const isCurrentMonth = !!today && month === today.slice(0, 7);
  const todayDay = useMemo(() => (q.data?.days ?? []).find((d) => d.date === today) ?? null, [q.data?.days, today]);
  const showTodayCards = view === "today" && isCurrentMonth && !!todayDay;

  function toggleCell(key: string) {
    setExpandedCells((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }

  return (
    <>
      <PageHeader
        title={t("mealBoard")}
        subtitle={tr(
          "Live meal roster per session — see who is ON/OFF, guest meals, and custom-point members (*).",
          "প্রতি সেশনের লাইভ মিল বোর্ড — কে চালু/বন্ধ, গেস্ট মিল ও কাস্টম পয়েন্ট (*) সদস্যদের তালিকা।",
        )}
        actions={
          <MonthPicker
            value={month}
            onChange={(m) => {
              setMonth(m);
              if (today && m !== today.slice(0, 7)) setView("month");
            }}
          />
        }
      />

      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap gap-1.5">
          {isCurrentMonth && (
            <button
              type="button"
              onClick={() => setView("today")}
              className={cn(
                "rounded-full border px-3 py-1.5 text-xs font-semibold transition-colors",
                view === "today" ? "border-primary bg-primary text-white" : "border-border bg-surface text-foreground hover:bg-primary-soft",
              )}
            >
              {tr("Today only", "শুধু আজ")}
            </button>
          )}
          <button
            type="button"
            onClick={() => setView("month")}
            className={cn(
              "rounded-full border px-3 py-1.5 text-xs font-semibold transition-colors",
              view === "month" || !isCurrentMonth ? "border-primary bg-primary text-white" : "border-border bg-surface text-foreground hover:bg-primary-soft",
            )}
          >
            {tr("Full month", "পুরো মাস")}
          </button>
          {q.data?.planningOpen && q.data.nextMonth && month !== q.data.nextMonth && (
            <button
              type="button"
              onClick={() => {
                setMonth(q.data!.nextMonth!);
                setView("month");
              }}
              className="rounded-full border border-primary/40 bg-primary-soft px-3 py-1.5 text-xs font-semibold text-primary hover:bg-primary hover:text-white"
            >
              {tr(`Next month (${q.data.nextMonth})`, `পরবর্তী মাস (${q.data.nextMonth})`)}
            </button>
          )}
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
            hint={tr("Detailed meal entries for this purged month were deleted.", "জায়গা খালি করতে এই মাসের বিস্তারিত মিল রেকর্ড মোছা হয়েছে।")}
          />
        </Card>
      ) : showTodayCards && todayDay ? (
        <motion.div initial={{ opacity: 0, y: 4 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.16 }} className="space-y-4">
          {(() => {
            const info = formatBoardDate(todayDay.date);
            const sb =
              todayDay.status === "open"
                ? { tone: "green" as const, label: tr("Open", "খোলা") }
                : todayDay.status === "upcoming"
                  ? { tone: "blue" as const, label: tr("Not open yet", "এখনো খোলেনি") }
                  : { tone: "gray" as const, label: tr("Closed", "বন্ধ") };
            return (
              <Card className="border-l-4 border-l-primary bg-primary-soft/60 p-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex flex-wrap items-center gap-2.5">
                    <span className="inline-flex h-10 w-10 items-center justify-center rounded-xl bg-primary text-white shadow-sm">
                      <CalendarCheck className="h-5 w-5" aria-hidden />
                    </span>
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-lg font-bold text-primary">{info.main}</span>
                        <span className="text-xs font-medium text-muted">({info.weekday})</span>
                        <Badge tone="orange">{tr("Today", "আজ")}</Badge>
                        <Badge tone={sb.tone}>{sb.label}</Badge>
                      </div>
                      <p className="mt-0.5 text-xs text-muted">
                        {t("breakfast")}: <span className="font-semibold text-success">{todayDay.meals.breakfast.on.length}</span>
                        {" · "}
                        {t("lunch")}: <span className="font-semibold text-success">{todayDay.meals.lunch.on.length}</span>
                        {" · "}
                        {t("dinner")}: <span className="font-semibold text-success">{todayDay.meals.dinner.on.length}</span>
                        {(todayDay.totalGuestMeals ?? 0) > 0 && ` · ${tr("Guests", "গেস্ট")}: ${todayDay.totalGuestMeals}`}
                      </p>
                    </div>
                  </div>
                  <div className="text-left sm:text-right">
                    <div className="text-base font-bold text-foreground tabular-nums">
                      {todayDay.totalMeals} {tr("meals", "মিল")}
                    </div>
                    <div className="text-xs font-semibold text-primary tabular-nums">
                      {formatPoints(todayDay.totalPointsH)} {tr("pts", "পয়েন্ট")}
                    </div>
                  </div>
                </div>
              </Card>
            );
          })()}

          <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
            {MEALS.map((session) => (
              <SessionBlock
                key={session}
                date={todayDay.date}
                sessionLabel={t(session)}
                data={todayDay.meals[session]}
                pointsH={todayDay.points[session]}
                query={search}
                expanded={expandedCells.has(`${todayDay.date}:${session}`)}
                onToggleExpand={() => toggleCell(`${todayDay.date}:${session}`)}
                cardMode
              />
            ))}
          </div>
        </motion.div>
      ) : (
        <motion.div
          initial={{ opacity: 0, y: 4 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.16 }}
          className="overflow-x-auto max-h-[74vh] rounded-2xl border border-border bg-surface shadow-card"
        >
          <table className="w-full min-w-[860px] border-collapse text-left text-sm">
            <thead className="sticky top-0 z-20 bg-gray-50 shadow-[0_1px_0_0_#E5E7EB]">
              <tr>
                <th className="sticky left-0 z-30 min-w-[140px] bg-gray-50 px-3 py-3 text-xs font-semibold uppercase tracking-wide text-muted">
                  {tr("Date", "তারিখ")}
                </th>
                <th className="px-3 py-3 text-xs font-semibold uppercase tracking-wide text-muted">{t("breakfast")}</th>
                <th className="px-3 py-3 text-xs font-semibold uppercase tracking-wide text-muted">{t("lunch")}</th>
                <th className="px-3 py-3 text-xs font-semibold uppercase tracking-wide text-muted">{t("dinner")}</th>
                <th className="min-w-[130px] px-3 py-3 text-right text-xs font-semibold uppercase tracking-wide text-muted">{t("total")}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {q.data.days.map((d) => {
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
                  <tr key={d.date} className={cn("align-top transition-colors", isToday && "bg-primary-soft/60", isPast && !isToday && "bg-gray-50/40")}>
                    <td className={cn("sticky left-0 z-10 px-3 py-3 align-top", isToday ? "border-l-4 border-l-primary bg-primary-soft" : isPast ? "bg-gray-50 text-muted" : "bg-surface")}>
                      <div className="flex flex-col gap-1">
                        <span className={cn("whitespace-nowrap text-sm font-semibold", isToday && "text-primary")}>{main}</span>
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="text-xs text-muted">{weekday}</span>
                          {isToday && <Badge tone="orange">{tr("Today", "আজ")}</Badge>}
                          <Badge tone={statusBadge.tone}>{statusBadge.label}</Badge>
                        </div>
                      </div>
                    </td>

                    {MEALS.map((session) => (
                      <td key={session} className="px-2.5 py-2.5 align-top">
                        <SessionBlock
                          date={d.date}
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
                      {(d.totalGuestMeals ?? 0) > 0 && (
                        <div className="text-[11px] text-blue-700 tabular-nums">
                          +{d.totalGuestMeals} {tr("guests", "গেস্ট")}
                        </div>
                      )}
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
                <td className="sticky left-0 z-10 bg-primary-soft/90 px-3 py-3 text-foreground">{tr("Month total", "মাসের মোট")}</td>
                <td className="px-3 py-3 text-foreground tabular-nums">{t("breakfast")}: <span className="text-success">{q.data.totals.breakfast}</span></td>
                <td className="px-3 py-3 text-foreground tabular-nums">{t("lunch")}: <span className="text-success">{q.data.totals.lunch}</span></td>
                <td className="px-3 py-3 text-foreground tabular-nums">{t("dinner")}: <span className="text-success">{q.data.totals.dinner}</span></td>
                <td className="px-3 py-3 text-right text-primary tabular-nums">{formatPoints(q.data.totals.pointsH)} {tr("pts", "পয়েন্ট")}</td>
              </tr>
            </tfoot>
          </table>
        </motion.div>
      )}
    </>
  );
}
