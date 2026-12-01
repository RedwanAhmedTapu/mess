"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Minus, Plus, Sparkles, Users } from "lucide-react";
import { toast } from "sonner";
import { api, errMsg } from "@/lib/client-api";
import { isStaffRole, useMe, useMembers } from "@/hooks/use-me";
import { cn, thisMonthLocal } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { Badge, Empty, ErrorState, PageHeader, PageSkeleton, Toggle } from "@/components/ui/misc";
import { Field, Input, Select, Textarea } from "@/components/ui/form";
import { Modal } from "@/components/ui/dialog";
import { MonthPicker, Pts, Money } from "@/components/shared/format";
import { useI18n } from "@/lib/i18n";
import { dayName } from "@/lib/domain/cutoff";
import { formatPoints, parsePoints } from "@/lib/domain/points";

type Meal = "breakfast" | "lunch" | "dinner";
type SessionOrigin = "explicit" | "standing" | "mess_default";

interface Day {
  date: string;
  flags: Record<Meal, boolean>;
  sources?: Record<Meal, SessionOrigin>;
  points: Record<Meal, number>;
  guestCounts?: Record<Meal, number>;
  guestPoints?: Record<Meal, number>;
  ownPointsH?: number;
  guestPointsH?: number;
  pointsH: number;
  status: "upcoming" | "open" | "closed";
  editableByMember?: boolean;
}

interface MonthData {
  month: string;
  finalized: boolean;
  purged?: boolean;
  ratePoisha: number | null;
  customPointsUsed?: boolean;
  planning?: {
    open: boolean;
    currentMonth: string;
    nextMonth: string;
    opensAt: string;
  };
  days: Day[];
  ownPointsH?: number;
  guestPointsH?: number;
  totalPointsH: number;
  chargePoisha: number;
  mealTotals: Record<Meal, number>;
  guestTotals?: Record<Meal, number>;
}

interface Req {
  _id: string;
  memberName: string;
  date: string;
  meals: Partial<Record<Meal, boolean>>;
  reason: string;
  status: string;
}

interface GuestReq {
  _id: string;
  hostUid: string;
  hostName: string;
  date: string;
  meal: Meal;
  targetCount: number;
  reason: string;
  status: string;
}

interface BulkRes {
  changed: number;
  rejected: number;
  results: { date: string; status: string; message?: string }[];
}

const MEALS: Meal[] = ["breakfast", "lunch", "dinner"];

export default function MealsPage() {
  const { t, tr } = useI18n();
  const me = useMe();
  const staff = isStaffRole(me.data?.user.role);
  const members = useMembers();
  const qc = useQueryClient();

  const [month, setMonth] = useState(thisMonthLocal());
  const manualMonthRef = useRef(false);
  const autoSwitchedRef = useRef(false);

  const [memberUid, setMemberUid] = useState<string>("");
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [reqFor, setReqFor] = useState<Day | null>(null);
  const [reason, setReason] = useState("");
  const [bulkReason, setBulkReason] = useState("");
  const [tab, setTab] = useState<"days" | "requests" | "guests" | "points">("days");

  // Standing / scope modal state
  const [pendingToggle, setPendingToggle] = useState<{ day: Day; meal: Meal; value: boolean } | null>(null);
  const [toggleScope, setToggleScope] = useState<"day" | "from_day">("day");
  const [clearExceptions, setClearExceptions] = useState(true);
  const [clearPreviewCount, setClearPreviewCount] = useState<number | null>(null);
  const [toggleReason, setToggleReason] = useState("");

  // Guest request modal state
  const [guestReqDay, setGuestReqDay] = useState<Day | null>(null);
  const [guestReqMeal, setGuestReqMeal] = useState<Meal>("lunch");
  const [guestReqCount, setGuestReqCount] = useState("1");
  const [guestReqReason, setGuestReqReason] = useState("");

  const target = staff && memberUid ? memberUid : me.data?.user.uid ?? "";
  const viewingOther = staff && !!memberUid && memberUid !== me.data?.user.uid;

  const q = useQuery({
    queryKey: ["meals", month, target],
    queryFn: () => api<MonthData>(`/api/meals?month=${month}&memberUid=${target}`),
    enabled: !!target,
  });
  const reqs = useQuery({ queryKey: ["meal-requests"], queryFn: () => api<Req[]>("/api/meals/override"), enabled: !!me.data });
  const guestReqs = useQuery({ queryKey: ["guest-requests"], queryFn: () => api<GuestReq[]>("/api/guests/requests"), enabled: !!me.data });

  // Automatically open next month once on last day after nextMonthPlanningTime
  useEffect(() => {
    if (manualMonthRef.current || autoSwitchedRef.current) return;
    if (q.data?.planning?.open && q.data.planning.nextMonth && month === q.data.planning.currentMonth) {
      autoSwitchedRef.current = true;
      setMonth(q.data.planning.nextMonth);
    }
  }, [q.data?.planning, month]);

  // Preview future explicit exceptions count when switching scope to "from_day"
  useEffect(() => {
    if (!pendingToggle || toggleScope !== "from_day" || !target) {
      setClearPreviewCount(null);
      return;
    }
    let cancelled = false;
    api<{ count: number }>(
      `/api/meals/standing?memberUid=${encodeURIComponent(target)}&effectiveFrom=${pendingToggle.day.date}&meals=${pendingToggle.meal}`,
    )
      .then((res) => {
        if (!cancelled) setClearPreviewCount(res.count);
      })
      .catch(() => {
        if (!cancelled) setClearPreviewCount(0);
      });
    return () => {
      cancelled = true;
    };
  }, [pendingToggle, toggleScope, target]);

  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ["meals"] });
    void qc.invalidateQueries({ queryKey: ["meal-board"] });
    void qc.invalidateQueries({ queryKey: ["dashboard"] });
    void qc.invalidateQueries({ queryKey: ["meal-requests"] });
    void qc.invalidateQueries({ queryKey: ["guest-requests"] });
    void qc.invalidateQueries({ queryKey: ["balances"] });
  };

  const change = useMutation({
    mutationFn: (b: { dates: string[]; meals: Partial<Record<Meal, boolean>>; reason?: string }) =>
      api<BulkRes>("/api/meals/bulk", { method: "POST", body: { ...b, memberUids: [target] } }),
    onSuccess: (r) => {
      if (r.rejected > 0) toast.warning(`${r.changed} changed, ${r.rejected} rejected: ${r.results.find((x) => x.status === "rejected")?.message ?? ""}`);
      else if (r.changed > 0) toast.success(`${r.changed} day(s) updated`);
      setPendingToggle(null);
      setToggleReason("");
      refresh();
    },
    onError: (e) => {
      toast.error(errMsg(e));
      refresh();
    },
  });

  const saveStanding = useMutation({
    mutationFn: (b: {
      memberUid: string;
      effectiveFrom: string;
      meals: Partial<Record<Meal, boolean>>;
      clearExceptions: boolean;
      reason?: string;
    }) => api<{ clearedCount: number }>("/api/meals/standing", { method: "POST", body: b }),
    onSuccess: (res) => {
      toast.success(
        res.clearedCount > 0
          ? tr(`Standing status updated (${res.clearedCount} later exception(s) cleared)`, `চলমান মিলের অবস্থা সংরক্ষিত (${res.clearedCount}টি পরবর্তী ব্যতিক্রম মুছে ফেলা হয়েছে)`)
          : tr("Standing meal status updated", "চলমান মিলের অবস্থা সংরক্ষিত হয়েছে"),
      );
      setPendingToggle(null);
      setToggleReason("");
      refresh();
    },
    onError: (e) => toast.error(errMsg(e)),
  });

  const setGuests = useMutation({
    mutationFn: (b: { hostUid: string; date: string; meal: Meal; count: number; reason?: string }) =>
      api("/api/guests", { method: "POST", body: b }),
    onSuccess: () => {
      toast.success(tr("Guest count updated", "গেস্ট সংখ্যা আপডেট হয়েছে"));
      refresh();
    },
    onError: (e) => toast.error(errMsg(e)),
  });

  const request = useMutation({
    mutationFn: (b: { date: string; meals: Partial<Record<Meal, boolean>>; reason: string }) =>
      api("/api/meals/override", { method: "POST", body: b }),
    onSuccess: () => {
      toast.success(tr("Request sent to the Manager", "ম্যানেজারের কাছে অনুরোধ পাঠানো হয়েছে"));
      setReqFor(null);
      setReason("");
      refresh();
    },
    onError: (e) => toast.error(errMsg(e)),
  });

  const decide = useMutation({
    mutationFn: (b: { id: string; action: "approve" | "reject" }) => api("/api/meals/override", { method: "PATCH", body: b }),
    onSuccess: () => {
      toast.success(tr("Done", "সম্পন্ন"));
      refresh();
    },
    onError: (e) => toast.error(errMsg(e)),
  });

  const createGuestReq = useMutation({
    mutationFn: (b: { date: string; meal: Meal; targetCount: number; reason: string }) =>
      api("/api/guests/requests", { method: "POST", body: b }),
    onSuccess: () => {
      toast.success(tr("Guest request sent to the Manager", "গেস্ট অনুরোধ পাঠানো হয়েছে"));
      setGuestReqDay(null);
      setGuestReqReason("");
      refresh();
    },
    onError: (e) => toast.error(errMsg(e)),
  });

  const decideGuestReq = useMutation({
    mutationFn: (b: { id: string; action: "approve" | "reject" }) => api("/api/guests/requests", { method: "PATCH", body: b }),
    onSuccess: () => {
      toast.success(tr("Done", "সম্পন্ন"));
      refresh();
    },
    onError: (e) => toast.error(errMsg(e)),
  });

  const editable = (d: Day) => !q.data?.finalized && !q.data?.purged && (staff || !!d.editableByMember || d.status === "open");
  const needsReason = (d: Day) => staff && !d.editableByMember && d.status !== "open";
  const selectable = useMemo(() => (q.data?.days ?? []).filter(editable), [q.data, staff]); // eslint-disable-line react-hooks/exhaustive-deps

  function startToggle(d: Day, m: Meal, v: boolean) {
    setPendingToggle({ day: d, meal: m, value: v });
    setToggleScope("day");
    setClearExceptions(true);
    setToggleReason("");
  }

  function submitToggle() {
    if (!pendingToggle) return;
    const { day, meal, value } = pendingToggle;
    const needR = needsReason(day);
    if (needR && toggleReason.trim().length < 3) {
      return toast.error(tr("A reason is required for dates outside the cutoff window", "সময়সীমার বাইরের তারিখের জন্য কারণ আবশ্যক"));
    }
    if (toggleScope === "day") {
      change.mutate({ dates: [day.date], meals: { [meal]: value }, reason: needR ? toggleReason.trim() : undefined });
    } else {
      saveStanding.mutate({
        memberUid: target,
        effectiveFrom: day.date,
        meals: { [meal]: value },
        clearExceptions,
        reason: needR ? toggleReason.trim() : undefined,
      });
    }
  }

  function stepGuest(d: Day, meal: Meal, nextCount: number) {
    const clamped = Math.max(0, Math.min(20, nextCount));
    if (needsReason(d)) {
      const r = window.prompt(tr("Enter a reason for modifying guests outside the cutoff window:", "সময়সীমার বাইরে গেস্ট পরিবর্তনের কারণ লিখুন:"));
      if (!r || r.trim().length < 3) return toast.error(tr("A reason is required", "কারণ আবশ্যক"));
      setGuests.mutate({ hostUid: target, date: d.date, meal, count: clamped, reason: r.trim() });
    } else {
      setGuests.mutate({ hostUid: target, date: d.date, meal, count: clamped });
    }
  }

  function bulk(m: Meal, v: boolean) {
    const dates = [...selected];
    if (dates.length === 0) return toast.error(tr("Select at least one date", "অন্তত একটি তারিখ নির্বাচন করুন"));
    if (staff && selectable.some((d) => selected.has(d.date) && needsReason(d)) && bulkReason.trim().length < 3) {
      return toast.error(tr("Enter a reason (needed for late dates)", "কারণ লিখুন (দেরি তারিখের জন্য আবশ্যক)"));
    }
    change.mutate({ dates, meals: { [m]: v }, reason: bulkReason.trim() || undefined });
    setSelected(new Set());
  }

  if (me.isLoading) return <PageSkeleton />;
  const pending = (reqs.data ?? []).filter((r) => r.status === "pending");
  const pendingGuest = (guestReqs.data ?? []).filter((r) => r.status === "pending");

  return (
    <>
      <PageHeader
        title={viewingOther ? `${tr("Meals", "মিল")} — ${members.data?.find((m) => m.uid === memberUid)?.name}` : t("meals")}
        subtitle={tr(
          "Standing meal status carries forward automatically until changed. Add guests or choose per-day exceptions anytime while open.",
          "আপনার নির্ধারিত মিল স্ট্যাটাস পরবর্তী দিনগুলোতে স্বয়ংক্রিয়ভাবে চালু থাকে। খোলা থাকলে গেস্ট মিল বা একদিনের পরিবর্তন যোগ করুন।",
        )}
        actions={
          <>
            {staff && (
              <Select aria-label={tr("Member", "সদস্য")} value={memberUid} onChange={(e) => setMemberUid(e.target.value)} className="w-44">
                <option value="">{tr("My meals", "আমার মিল")}</option>
                {members.data?.filter((m) => m.uid !== me.data?.user.uid).map((m) => (
                  <option key={m.uid} value={m.uid}>
                    {m.name}
                  </option>
                ))}
              </Select>
            )}
            <MonthPicker
              value={month}
              onChange={(m) => {
                manualMonthRef.current = true;
                setMonth(m);
              }}
            />
          </>
        }
      />

      {q.data?.planning?.open && (
        <div role="status" className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-primary/40 bg-primary-soft px-4 py-3 text-sm">
          <div className="flex items-center gap-2 font-medium text-primary">
            <Sparkles className="h-4 w-4 shrink-0" aria-hidden />
            <span>
              {tr(
                `Next month's meal list (${q.data.planning.nextMonth}) is now open — all next-month dates are editable.`,
                `পরবর্তী মাসের মিল তালিকা (${q.data.planning.nextMonth}) এখন খোলা হয়েছে — পুরো মাস এখন সম্পাদনা করা যাবে।`,
              )}
            </span>
          </div>
          {month !== q.data.planning.nextMonth && (
            <Button
              size="sm"
              onClick={() => {
                manualMonthRef.current = true;
                setMonth(q.data!.planning!.nextMonth);
              }}
            >
              {tr(`Open ${q.data.planning.nextMonth}`, `${q.data.planning.nextMonth} খুলুন`)}
            </Button>
          )}
        </div>
      )}

      <div className="mb-3 flex gap-2 overflow-x-auto" role="tablist">
        {(["days", "requests", "guests", ...(staff ? ["points"] : [])] as const).map((k) => (
          <button
            key={k}
            role="tab"
            aria-selected={tab === k}
            onClick={() => setTab(k as typeof tab)}
            className={`whitespace-nowrap rounded-full px-4 py-1.5 text-sm font-medium ${tab === k ? "bg-primary text-white" : "border border-border bg-surface text-foreground"}`}
          >
            {k === "days"
              ? tr("Daily meals", "দৈনিক মিল")
              : k === "requests"
                ? `${tr("Exceptions", "ব্যতিক্রম অনুরোধ")}${pending.length ? ` (${pending.length})` : ""}`
                : k === "guests"
                  ? `${tr("Guest requests", "গেস্ট অনুরোধ")}${pendingGuest.length ? ` (${pendingGuest.length})` : ""}`
                  : tr("Meal points", "মিল পয়েন্ট")}
          </button>
        ))}
      </div>

      {tab === "requests" && (
        <Card>
          <CardHeader title={staff ? tr("Exception requests", "ব্যতিক্রম অনুরোধসমূহ") : tr("My exception requests", "আমার ব্যতিক্রম অনুরোধ")} />
          <CardBody>
            {reqs.isLoading ? (
              <PageSkeleton />
            ) : !reqs.data?.length ? (
              <Empty title={tr("No requests", "কোনো অনুরোধ নেই")} hint={tr("If you miss the cutoff, request an exception from the daily list.", "সময়সীমা শেষ হয়ে গেলে দৈনিক তালিকা থেকে পরিবর্তনের অনুরোধ করুন।")} />
            ) : (
              <ul className="divide-y divide-border">
                {reqs.data.map((r) => (
                  <li key={r._id} className="flex flex-wrap items-center justify-between gap-2 py-3 text-sm">
                    <div>
                      <p className="font-medium">
                        {r.memberName} · {r.date}{" "}
                        <Badge tone={r.status === "approved" ? "green" : r.status === "rejected" ? "red" : "yellow"}>
                          {r.status === "approved" ? tr("approved", "অনুমোদিত") : r.status === "rejected" ? tr("rejected", "বাতিল") : tr("pending", "অপেক্ষমাণ")}
                        </Badge>
                      </p>
                      <p className="text-xs text-muted">
                        {Object.entries(r.meals).map(([k, v]) => `${t(k as Meal)} ${v ? tr("ON", "চালু") : tr("OFF", "বন্ধ")}`).join(", ")} — {r.reason}
                      </p>
                    </div>
                    {staff && r.status === "pending" && (
                      <div className="flex gap-2">
                        <Button size="sm" onClick={() => decide.mutate({ id: r._id, action: "approve" })} loading={decide.isPending}>
                          {tr("Approve", "অনুমোদন")}
                        </Button>
                        <Button size="sm" variant="outline" onClick={() => decide.mutate({ id: r._id, action: "reject" })} disabled={decide.isPending}>
                          {tr("Reject", "বাতিল")}
                        </Button>
                      </div>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </CardBody>
        </Card>
      )}

      {tab === "guests" && (
        <Card>
          <CardHeader title={staff ? tr("Guest meal requests", "গেস্ট মিল অনুরোধসমূহ") : tr("My guest meal requests", "আমার গেস্ট মিল অনুরোধ")} />
          <CardBody>
            {guestReqs.isLoading ? (
              <PageSkeleton />
            ) : !guestReqs.data?.length ? (
              <Empty title={tr("No guest requests", "কোনো গেস্ট অনুরোধ নেই")} hint={tr("When a window is closed or not open yet, you can request guest meals from the daily list.", "সময়সীমা বন্ধ থাকলে দৈনিক তালিকা থেকে গেস্ট মিলের অনুরোধ করতে পারবেন।")} />
            ) : (
              <ul className="divide-y divide-border">
                {guestReqs.data.map((r) => (
                  <li key={r._id} className="flex flex-wrap items-center justify-between gap-2 py-3 text-sm">
                    <div>
                      <p className="font-medium">
                        {r.hostName} · {r.date} · {t(r.meal)} ({r.targetCount} {tr("guest(s)", "জন গেস্ট")}){" "}
                        <Badge tone={r.status === "approved" ? "green" : r.status === "rejected" ? "red" : "yellow"}>
                          {r.status === "approved" ? tr("approved", "অনুমোদিত") : r.status === "rejected" ? tr("rejected", "বাতিল") : tr("pending", "অপেক্ষমাণ")}
                        </Badge>
                      </p>
                      <p className="text-xs text-muted">{r.reason}</p>
                    </div>
                    {staff && r.status === "pending" && (
                      <div className="flex gap-2">
                        <Button size="sm" onClick={() => decideGuestReq.mutate({ id: r._id, action: "approve" })} loading={decideGuestReq.isPending}>
                          {tr("Approve", "অনুমোদন")}
                        </Button>
                        <Button size="sm" variant="outline" onClick={() => decideGuestReq.mutate({ id: r._id, action: "reject" })} disabled={decideGuestReq.isPending}>
                          {tr("Reject", "বাতিল")}
                        </Button>
                      </div>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </CardBody>
        </Card>
      )}

      {tab === "points" && staff && <PointsConfig month={month} />}

      {tab === "days" && (
        <>
          {q.isLoading ? (
            <PageSkeleton />
          ) : q.isError || !q.data ? (
            <ErrorState message={errMsg(q.error)} onRetry={() => q.refetch()} />
          ) : (
            <>
              <div className="mb-3 grid grid-cols-2 gap-3 sm:grid-cols-4">
                <Card className="p-3">
                  <p className="text-xs text-muted">{tr("Month points", "মাসের পয়েন্ট")}</p>
                  <p className="text-xl font-bold text-primary">
                    <Pts h={q.data.totalPointsH} />
                  </p>
                  {(q.data.guestPointsH ?? 0) > 0 && (
                    <p className="text-[11px] text-muted">
                      {tr("Incl. guest:", "গেস্টসহ:")} <Pts h={q.data.guestPointsH ?? 0} />
                    </p>
                  )}
                </Card>
                <Card className="p-3">
                  <p className="text-xs text-muted">{t("rate")}</p>
                  <p className="text-xl font-bold">{q.data.ratePoisha == null ? tr("Not set", "সেট হয়নি") : <Money poisha={q.data.ratePoisha} />}</p>
                </Card>
                <Card className="p-3">
                  <p className="text-xs text-muted">{tr("Charge (estimate)", "আনুমানিক চার্জ")}</p>
                  <p className="text-xl font-bold"><Money poisha={q.data.chargePoisha} /></p>
                </Card>
                <Card className="p-3">
                  <p className="text-xs text-muted">{tr("Status", "অবস্থা")}</p>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <p className="text-xl font-bold">{q.data.finalized ? tr("Finalized", "চূড়ান্ত") : tr("Open", "খোলা")}</p>
                    {q.data.customPointsUsed && <Badge tone="blue">{tr("Custom points", "কাস্টম পয়েন্ট")}</Badge>}
                  </div>
                </Card>
              </div>

              {selected.size > 0 && (
                <Card className="sticky top-14 z-20 mb-3 border-primary p-3">
                  <p className="mb-2 text-sm font-semibold">{selected.size} {tr("date(s) selected", "টি তারিখ নির্বাচিত")}</p>
                  {staff && <Input className="mb-2" placeholder={tr("Reason (required for late dates)", "কারণ (সময়সীমা পার হওয়া তারিখের জন্য)")} value={bulkReason} onChange={(e) => setBulkReason(e.target.value)} maxLength={300} />}
                  <div className="flex flex-wrap gap-2">
                    {MEALS.map((m) => (
                      <span key={m} className="flex gap-1">
                        <Button size="sm" variant="outline" onClick={() => bulk(m, false)} loading={change.isPending}>{t(m)} {tr("OFF", "বন্ধ")}</Button>
                        <Button size="sm" variant="soft" onClick={() => bulk(m, true)} disabled={change.isPending}>{tr("ON", "চালু")}</Button>
                      </span>
                    ))}
                    <Button size="sm" variant="ghost" onClick={() => setSelected(new Set())}>{tr("Clear", "মুছুন")}</Button>
                  </div>
                </Card>
              )}

              <Card>
                <div className="flex items-center justify-between border-b border-border px-4 py-2 text-xs text-muted">
                  <label className="flex items-center gap-2">
                    <input
                      type="checkbox"
                      aria-label={tr("Select all editable dates", "পরিবর্তনযোগ্য সব তারিখ নির্বাচন করুন")}
                      checked={selectable.length > 0 && selectable.every((d) => selected.has(d.date))}
                      onChange={(e) => setSelected(e.target.checked ? new Set(selectable.map((d) => d.date)) : new Set())}
                    />
                    {tr("Select all editable", "পরিবর্তনযোগ্য সব নির্বাচন")}
                  </label>
                  <span>{q.data.days.length} {tr("days", "দিন")}</span>
                </div>
                <ul>
                  {q.data.days.map((d) => {
                    const ed = editable(d);
                    const totalGuestsToday = (d.guestCounts?.breakfast ?? 0) + (d.guestCounts?.lunch ?? 0) + (d.guestCounts?.dinner ?? 0);
                    return (
                      <li key={d.date} className="flex flex-col gap-2 border-b border-border px-4 py-3 last:border-0">
                        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
                          <input
                            type="checkbox"
                            aria-label={`Select ${d.date}`}
                            disabled={!ed}
                            checked={selected.has(d.date)}
                            onChange={(e) =>
                              setSelected((s) => {
                                const n = new Set(s);
                                if (e.target.checked) n.add(d.date);
                                else n.delete(d.date);
                                return n;
                              })
                            }
                          />
                          <div className="w-28">
                            <p className="text-sm font-semibold">{d.date.slice(8)} {dayName(d.date)}</p>
                            <Badge tone={ed ? "green" : d.status === "upcoming" ? "blue" : "gray"}>
                              {ed ? tr("Open", "খোলা") : d.status === "upcoming" ? tr("Not open yet", "এখনো খোলেনি") : tr("Closed", "বন্ধ")}
                            </Badge>
                          </div>

                          <div className="flex flex-1 flex-wrap items-center gap-4">
                            {MEALS.map((m) => {
                              const origin = d.sources?.[m];
                              const gCount = d.guestCounts?.[m] ?? 0;
                              return (
                                <div key={m} className="flex flex-col gap-1 rounded-xl border border-border/60 bg-background/40 px-2.5 py-1.5">
                                  <div className="flex items-center gap-2">
                                    <Toggle label={`${t(m)} ${d.date}`} checked={d.flags[m]} disabled={!ed || change.isPending} onChange={(v) => startToggle(d, m, v)} />
                                    <span className="text-xs font-medium">
                                      {t(m)} <span className="text-muted">({formatPoints(d.points[m])})</span>
                                    </span>
                                    {origin === "explicit" && (
                                      <Badge tone="orange" className="text-[10px]">
                                        {tr("Changed by you", "পরিবর্তিত")}
                                      </Badge>
                                    )}
                                    {origin === "standing" && (
                                      <Badge tone="blue" className="text-[10px]">
                                        {tr("Auto (carried forward)", "স্বয়ংক্রিয়")}
                                      </Badge>
                                    )}
                                  </div>
                                  <div className="flex items-center justify-between gap-2 text-[11px] text-muted">
                                    <span className="inline-flex items-center gap-1">
                                      <Users className="h-3 w-3" aria-hidden /> {tr("Guests", "গেস্ট")}
                                    </span>
                                    {ed ? (
                                      <div className="inline-flex items-center gap-1">
                                        <button
                                          type="button"
                                          aria-label={`Remove ${m} guest on ${d.date}`}
                                          disabled={gCount <= 0 || setGuests.isPending}
                                          onClick={() => stepGuest(d, m, gCount - 1)}
                                          className="flex h-5 w-5 items-center justify-center rounded border border-border bg-surface text-foreground hover:bg-primary-soft disabled:opacity-40"
                                        >
                                          <Minus className="h-3 w-3" />
                                        </button>
                                        <span className="min-w-[1.25rem] text-center font-semibold text-foreground tabular-nums">{gCount}</span>
                                        <button
                                          type="button"
                                          aria-label={`Add ${m} guest on ${d.date}`}
                                          disabled={gCount >= 20 || setGuests.isPending}
                                          onClick={() => stepGuest(d, m, gCount + 1)}
                                          className="flex h-5 w-5 items-center justify-center rounded border border-border bg-surface text-foreground hover:bg-primary-soft disabled:opacity-40"
                                        >
                                          <Plus className="h-3 w-3" />
                                        </button>
                                      </div>
                                    ) : (
                                      <span className="font-semibold text-foreground tabular-nums">{gCount}</span>
                                    )}
                                  </div>
                                </div>
                              );
                            })}
                          </div>

                          <div className="ml-auto flex flex-col items-end gap-1">
                            <span className="text-sm font-bold tabular-nums">
                              {formatPoints(d.pointsH)} {tr("pts", "পয়েন্ট")}
                            </span>
                            {totalGuestsToday > 0 && (
                              <span className="text-[11px] text-blue-700 tabular-nums">
                                +{totalGuestsToday} {tr("guests", "গেস্ট")} ({formatPoints(d.guestPointsH ?? 0)} {tr("pts", "পয়েন্ট")})
                              </span>
                            )}
                            <div className="flex flex-wrap gap-1.5">
                              {!staff && d.status === "closed" && !q.data!.finalized && (
                                <Button size="sm" variant="outline" onClick={() => setReqFor(d)}>
                                  {tr("Request change", "পরিবর্তনের অনুরোধ")}
                                </Button>
                              )}
                              {!staff && !ed && !q.data!.finalized && (
                                <Button
                                  size="sm"
                                  variant="soft"
                                  onClick={() => {
                                    setGuestReqDay(d);
                                    setGuestReqMeal("lunch");
                                    setGuestReqCount("1");
                                    setGuestReqReason("");
                                  }}
                                >
                                  {tr("Request guest", "গেস্ট অনুরোধ")}
                                </Button>
                              )}
                            </div>
                          </div>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              </Card>
            </>
          )}
        </>
      )}

      {/* Standing vs Only this day scope modal */}
      <Modal
        open={!!pendingToggle}
        onOpenChange={(o) => !o && setPendingToggle(null)}
        title={
          pendingToggle
            ? `${t(pendingToggle.meal)} → ${pendingToggle.value ? tr("ON", "চালু") : tr("OFF", "বন্ধ")} (${pendingToggle.day.date})`
            : ""
        }
        description={tr("Choose whether this applies only to this date or carries forward.", "শুধু আজকের জন্য নাকি পরবর্তী সব দিনের জন্য কার্যকর হবে তা বেছে নিন।")}
      >
        {pendingToggle && (
          <div className="space-y-3">
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2" role="radiogroup" aria-label={tr("Change scope", "পরিবর্তনের পরিসর")}>
              <button
                type="button"
                role="radio"
                aria-checked={toggleScope === "day"}
                onClick={() => setToggleScope("day")}
                className={cn(
                  "rounded-xl border p-3 text-left text-xs transition-colors",
                  toggleScope === "day" ? "border-primary bg-primary-soft ring-1 ring-primary" : "border-border bg-surface hover:bg-gray-50",
                )}
              >
                <p className="font-semibold text-foreground">{tr("Only this day", "শুধু এই দিন")}</p>
                <p className="mt-0.5 text-muted">{tr("Sets an explicit exception for this date only.", "শুধু এই তারিখের জন্য পরিবর্তন হবে।")}</p>
              </button>
              <button
                type="button"
                role="radio"
                aria-checked={toggleScope === "from_day"}
                onClick={() => setToggleScope("from_day")}
                className={cn(
                  "rounded-xl border p-3 text-left text-xs transition-colors",
                  toggleScope === "from_day" ? "border-primary bg-primary-soft ring-1 ring-primary" : "border-border bg-surface hover:bg-gray-50",
                )}
              >
                <p className="font-semibold text-foreground">{tr("From this day onward", "এই দিন থেকে পরবর্তী সব দিন")}</p>
                <p className="mt-0.5 text-muted">{tr("Carries forward automatically every day until changed again.", "পুনরায় পরিবর্তন না করা পর্যন্ত প্রতিদিন স্বয়ংক্রিয়ভাবে চালু থাকবে।")}</p>
              </button>
            </div>

            {toggleScope === "from_day" && (
              <div className="rounded-xl border border-border bg-background/70 p-3 text-xs">
                <label className="flex cursor-pointer items-start gap-2">
                  <input type="checkbox" checked={clearExceptions} onChange={(e) => setClearExceptions(e.target.checked)} className="mt-0.5" />
                  <span>
                    {tr(
                      `Remove ${clearPreviewCount ?? "…"} existing explicit exception(s) on or after ${pendingToggle.day.date} in open months for this session`,
                      `খোলা মাসগুলোতে ${pendingToggle.day.date} থেকে পরবর্তী ${clearPreviewCount ?? "…"}টি পূর্বের পরিবর্তন মুছে এই নিয়ম কার্যকর করুন`,
                    )}
                  </span>
                </label>
              </div>
            )}

            {needsReason(pendingToggle.day) && (
              <Field label={tr("Reason (required outside cutoff window)", "কারণ (সময়সীমার বাইরের জন্য আবশ্যক)")}>
                <Textarea value={toggleReason} onChange={(e) => setToggleReason(e.target.value)} maxLength={300} />
              </Field>
            )}

            <div className="flex justify-end gap-2">
              <Button variant="outline" onClick={() => setPendingToggle(null)}>
                {tr("Cancel", "বাতিল")}
              </Button>
              <Button loading={change.isPending || saveStanding.isPending} onClick={submitToggle}>
                {tr("Confirm", "নিশ্চিত করুন")}
              </Button>
            </div>
          </div>
        )}
      </Modal>

      {/* Meal exception request modal */}
      <Modal
        open={!!reqFor}
        onOpenChange={(o) => !o && setReqFor(null)}
        title={tr(`Request exception for ${reqFor?.date ?? ""}`, `${reqFor?.date ?? ""} তারিখের জন্য অনুরোধ`)}
        description={tr("The cutoff has passed. Choose the meals you want changed and explain why.", "সময়সীমা শেষ হয়েছে। যে মিল পরিবর্তন করতে চান তা নির্বাচন করে কারণ লিখুন।")}
      >
        {reqFor && <RequestForm day={reqFor} reason={reason} setReason={setReason} loading={request.isPending} onSubmit={(meals) => request.mutate({ date: reqFor.date, meals, reason: reason.trim() })} />}
      </Modal>

      {/* Guest request modal */}
      <Modal
        open={!!guestReqDay}
        onOpenChange={(o) => !o && setGuestReqDay(null)}
        title={tr(`Request guest meal (${guestReqDay?.date ?? ""})`, `গেস্ট মিলের অনুরোধ (${guestReqDay?.date ?? ""})`)}
        description={tr("The cutoff window is closed or not open yet. Send a request to the Manager.", "সময়সীমা বন্ধ বা এখনো খোলেনি। ম্যানেজারের কাছে অনুরোধ পাঠান।")}
      >
        {guestReqDay && (
          <div className="space-y-3">
            <div className="grid grid-cols-2 gap-3">
              <Field label={tr("Session", "বেলা")}>
                <Select value={guestReqMeal} onChange={(e) => setGuestReqMeal(e.target.value as Meal)}>
                  {MEALS.map((m) => (
                    <option key={m} value={m}>
                      {t(m)}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label={tr("Target guest count (0-20)", "গেস্ট সংখ্যা (০-২০)")}>
                <Input type="number" min={0} max={20} value={guestReqCount} onChange={(e) => setGuestReqCount(e.target.value)} />
              </Field>
            </div>
            <Field label={tr("Reason", "কারণ")}>
              <Textarea value={guestReqReason} onChange={(e) => setGuestReqReason(e.target.value)} maxLength={300} />
            </Field>
            <Button
              className="w-full"
              loading={createGuestReq.isPending}
              disabled={guestReqReason.trim().length < 3}
              onClick={() =>
                createGuestReq.mutate({
                  date: guestReqDay.date,
                  meal: guestReqMeal,
                  targetCount: Math.max(0, Math.min(20, Number(guestReqCount) || 0)),
                  reason: guestReqReason.trim(),
                })
              }
            >
              {tr("Send guest request", "গেস্ট অনুরোধ পাঠান")}
            </Button>
          </div>
        )}
      </Modal>
    </>
  );
}

function RequestForm({ day, reason, setReason, onSubmit, loading }: { day: Day; reason: string; setReason: (r: string) => void; onSubmit: (m: Partial<Record<Meal, boolean>>) => void; loading: boolean }) {
  const [meals, setMeals] = useState<Partial<Record<Meal, boolean>>>({});
  const { t, tr } = useI18n();
  return (
    <div className="space-y-3">
      {MEALS.map((m) => (
        <div key={m} className="flex items-center justify-between">
          <span className="text-sm">{t(m)} ({tr("now", "এখন")} {day.flags[m] ? tr("ON", "চালু") : tr("OFF", "বন্ধ")})</span>
          <Select className="w-32" value={meals[m] === undefined ? "" : meals[m] ? "on" : "off"} onChange={(e) => setMeals((s) => { const n = { ...s }; if (e.target.value === "") delete n[m]; else n[m] = e.target.value === "on"; return n; })}>
            <option value="">{tr("No change", "অপরিবর্তিত")}</option>
            <option value="on">{tr("Turn ON", "চালু করুন")}</option>
            <option value="off">{tr("Turn OFF", "বন্ধ করুন")}</option>
          </Select>
        </div>
      ))}
      <Field label={tr("Reason", "কারণ")}>
        <Textarea value={reason} onChange={(e) => setReason(e.target.value)} maxLength={300} />
      </Field>
      <Button className="w-full" loading={loading} disabled={Object.keys(meals).length === 0 || reason.trim().length < 3} onClick={() => onSubmit(meals)}>
        {tr("Send request", "অনুরোধ পাঠান")}
      </Button>
    </div>
  );
}

function PointsConfig({ month }: { month: string }) {
  const { t, tr } = useI18n();
  const qc = useQueryClient();
  const me = useMe();
  const members = useMembers();
  const cfg = useQuery({ queryKey: ["points-cfg", month], queryFn: () => api<{ monthly: Partial<Record<Meal, number>>; daily: Record<string, Partial<Record<Meal, number>>> }>(`/api/meal-settings?month=${month}`) });
  const mCfg = useQuery({
    queryKey: ["member-points-cfg", month],
    queryFn: () =>
      api<{
        profiles: { memberUid: string; points: Partial<Record<Meal, number>> }[];
        daily: { _id: string; memberUid: string; date: string; points: Partial<Record<Meal, number>> }[];
      }>(`/api/meal-settings/member?month=${month}`),
  });

  const [vals, setVals] = useState<Record<Meal, string>>({ breakfast: "", lunch: "", dinner: "" });
  const [date, setDate] = useState("");
  const [dvals, setDvals] = useState<Record<Meal, string>>({ breakfast: "", lunch: "", dinner: "" });

  const [mUid, setMUid] = useState("");
  const [mVals, setMVals] = useState<Record<Meal, string>>({ breakfast: "", lunch: "", dinner: "" });
  const [mDate, setMDate] = useState("");
  const [mdVals, setMdVals] = useState<Record<Meal, string>>({ breakfast: "", lunch: "", dinner: "" });

  const save = useMutation({
    mutationFn: (b: unknown) => api("/api/meal-settings", { method: "PUT", body: b }),
    onSuccess: () => {
      toast.success(tr("Meal points saved; charges recalculated", "মিল পয়েন্ট সংরক্ষিত হয়েছে; চার্জ পুনরায় হিসাব করা হয়েছে"));
      void qc.invalidateQueries();
    },
    onError: (e) => toast.error(errMsg(e)),
  });

  const saveMember = useMutation({
    mutationFn: (b: unknown) => api("/api/meal-settings/member", { method: "PUT", body: b }),
    onSuccess: () => {
      toast.success(tr("Member-specific points saved", "সদস্যভিত্তিক পয়েন্ট সংরক্ষিত হয়েছে"));
      void qc.invalidateQueries();
    },
    onError: (e) => toast.error(errMsg(e)),
  });

  const toPts = (v: Record<Meal, string>) => {
    const out: Partial<Record<Meal, number>> = {};
    for (const m of MEALS) {
      if (v[m].trim() !== "") {
        const p = parsePoints(v[m]);
        if (p == null) throw new Error(`Invalid points for ${m} (max 2 decimals)`);
        out[m] = p;
      }
    }
    return out;
  };

  const selectedProfile = mCfg.data?.profiles.find((p) => p.memberUid === mUid);
  useEffect(() => {
    if (!mUid) {
      setMVals({ breakfast: "", lunch: "", dinner: "" });
      return;
    }
    const p = mCfg.data?.profiles.find((x) => x.memberUid === mUid)?.points;
    setMVals({
      breakfast: typeof p?.breakfast === "number" ? formatPoints(p.breakfast) : "",
      lunch: typeof p?.lunch === "number" ? formatPoints(p.lunch) : "",
      dinner: typeof p?.dinner === "number" ? formatPoints(p.dinner) : "",
    });
  }, [mUid, mCfg.data]);

  const def = me.data?.settings.points;
  const memberDailyRows = (mCfg.data?.daily ?? []).filter((d) => !mUid || d.memberUid === mUid);

  return (
    <div className="space-y-4">
      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader title={tr(`Monthly default points — ${month}`, `মাসিক ডিফল্ট পয়েন্ট — ${month}`)} />
          <CardBody className="space-y-3">
            <p className="text-xs text-muted">
              {tr("Leave a field empty to use the mess default", "মেসের ডিফল্ট ব্যবহার করতে ঘরটি ফাঁকা রাখুন")} ({def ? MEALS.map((m) => `${t(m)} ${formatPoints(def[m])}`).join(", ") : ""}).{" "}
              {tr("Current override:", "বর্তমান পরিবর্তন:")}{" "}
              {cfg.data && Object.keys(cfg.data.monthly).length
                ? MEALS.filter((m) => cfg.data!.monthly[m] !== undefined).map((m) => `${t(m)} ${formatPoints(cfg.data!.monthly[m]!)}`).join(", ")
                : tr("none", "নেই")}.
            </p>
            <div className="grid grid-cols-3 gap-2">
              {MEALS.map((m) => (
                <Field key={m} label={t(m)}>
                  <Input inputMode="decimal" placeholder="e.g. 1" value={vals[m]} onChange={(e) => setVals((s) => ({ ...s, [m]: e.target.value }))} />
                </Field>
              ))}
            </div>
            <Button loading={save.isPending} onClick={() => { try { save.mutate({ month, points: toPts(vals) }); } catch (e) { toast.error(errMsg(e)); } }}>
              {tr("Save monthly points", "মাসিক পয়েন্ট সংরক্ষণ")}
            </Button>
          </CardBody>
        </Card>

        <Card>
          <CardHeader title={tr("Date-specific points", "নির্দিষ্ট দিনের পয়েন্ট")} />
          <CardBody className="space-y-3">
            <Field label={tr("Date", "তারিখ")}>
              <Input type="date" value={date} min={`${month}-01`} max={`${month}-31`} onChange={(e) => setDate(e.target.value)} />
            </Field>
            {date && cfg.data?.daily[date] && (
              <p className="text-xs text-muted">
                {tr("Current override:", "বর্তমান পরিবর্তন:")} {MEALS.filter((m) => cfg.data!.daily[date][m] !== undefined).map((m) => `${t(m)} ${formatPoints(cfg.data!.daily[date][m]!)}`).join(", ")}
              </p>
            )}
            <div className="grid grid-cols-3 gap-2">
              {MEALS.map((m) => (
                <Field key={m} label={t(m)}>
                  <Input inputMode="decimal" placeholder={tr("default", "ডিফল্ট")} value={dvals[m]} onChange={(e) => setDvals((s) => ({ ...s, [m]: e.target.value }))} />
                </Field>
              ))}
            </div>
            <div className="flex gap-2">
              <Button disabled={!date} loading={save.isPending} onClick={() => { try { save.mutate({ date, points: toPts(dvals) }); } catch (e) { toast.error(errMsg(e)); } }}>
                {tr("Save for date", "তারিখের জন্য সংরক্ষণ")}
              </Button>
              <Button variant="outline" disabled={!date || !cfg.data?.daily[date]} onClick={() => save.mutate({ date, points: null })}>
                {tr("Remove override", "পরিবর্তন মুছুন")}
              </Button>
            </div>
          </CardBody>
        </Card>
      </div>

      {/* B. Member-specific points card */}
      <Card>
        <CardHeader title={tr("Member-specific points (e.g. rice-only)", "সদস্যভিত্তিক পয়েন্ট (যেমন শুধু ভাত)")} />
        <CardBody className="space-y-4">
          <p className="text-xs text-muted">
            {tr("Overrides global points for a single member without affecting anyone else.", "অন্য সবার হিসাব অপরিবর্তিত রেখে নির্দিষ্ট সদস্যের পয়েন্ট কাস্টমাইজ করুন।")}
          </p>
          <div className="grid gap-4 lg:grid-cols-2">
            <div className="space-y-3 rounded-xl border border-border p-3">
              <p className="text-xs font-semibold uppercase text-muted">{tr("1. Member default profile", "১. সদস্যের ডিফল্ট পয়েন্ট প্রোফাইল")}</p>
              <Field label={tr("Choose member", "সদস্য নির্বাচন করুন")}>
                <Select value={mUid} onChange={(e) => setMUid(e.target.value)}>
                  <option value="">{tr("Select member…", "সদস্য নির্বাচন করুন…")}</option>
                  {members.data?.filter((m) => m.status === "active").map((m) => (
                    <option key={m.uid} value={m.uid}>
                      {m.name} {m.customPoints ? "★" : ""}
                    </option>
                  ))}
                </Select>
              </Field>
              <div className="grid grid-cols-3 gap-2">
                {MEALS.map((m) => (
                  <Field key={m} label={t(m)}>
                    <Input inputMode="decimal" placeholder={tr("Global", "গ্লোবাল")} value={mVals[m]} onChange={(e) => setMVals((s) => ({ ...s, [m]: e.target.value }))} />
                  </Field>
                ))}
              </div>
              <div className="flex flex-wrap gap-2">
                <Button
                  disabled={!mUid}
                  loading={saveMember.isPending}
                  onClick={() => {
                    try {
                      saveMember.mutate({ memberUid: mUid, points: toPts(mVals) });
                    } catch (e) {
                      toast.error(errMsg(e));
                    }
                  }}
                >
                  {tr("Save member points", "সংরক্ষণ করুন")}
                </Button>
                {selectedProfile && (
                  <Button variant="outline" disabled={saveMember.isPending} onClick={() => saveMember.mutate({ memberUid: mUid, points: null })}>
                    {tr("Reset to global", "গ্লোবালে ফেরান")}
                  </Button>
                )}
              </div>
            </div>

            <div className="space-y-3 rounded-xl border border-border p-3">
              <p className="text-xs font-semibold uppercase text-muted">{tr("2. Member date-specific override", "২. সদস্যের নির্দিষ্ট দিনের পয়েন্ট")}</p>
              <Field label={tr("Date", "তারিখ")}>
                <Input type="date" value={mDate} min={`${month}-01`} max={`${month}-31`} onChange={(e) => setMDate(e.target.value)} />
              </Field>
              <div className="grid grid-cols-3 gap-2">
                {MEALS.map((m) => (
                  <Field key={m} label={t(m)}>
                    <Input inputMode="decimal" placeholder={tr("Default", "ডিফল্ট")} value={mdVals[m]} onChange={(e) => setMdVals((s) => ({ ...s, [m]: e.target.value }))} />
                  </Field>
                ))}
              </div>
              <Button
                disabled={!mUid || !mDate}
                loading={saveMember.isPending}
                onClick={() => {
                  try {
                    saveMember.mutate({ memberUid: mUid, date: mDate, points: toPts(mdVals) });
                    setMdVals({ breakfast: "", lunch: "", dinner: "" });
                  } catch (e) {
                    toast.error(errMsg(e));
                  }
                }}
              >
                {tr("Save date override", "তারিখের পরিবর্তন সংরক্ষণ")}
              </Button>
            </div>
          </div>

          {/* Active custom profiles & overrides */}
          <div className="grid gap-3 md:grid-cols-2">
            <div>
              <p className="mb-1.5 text-xs font-semibold uppercase text-muted">{tr("Members with custom profile", "কাস্টম প্রোফাইলযুক্ত সদস্য")}</p>
              {!mCfg.data?.profiles.length ? (
                <p className="text-xs text-muted">{tr("None", "কেউ নেই")}</p>
              ) : (
                <ul className="space-y-1 text-xs">
                  {mCfg.data.profiles.map((p) => (
                    <li key={p.memberUid} className="flex items-center justify-between rounded-lg border border-border px-2.5 py-1.5">
                      <span>
                        <strong>{members.data?.find((m) => m.uid === p.memberUid)?.name ?? p.memberUid}</strong>:{" "}
                        {MEALS.filter((m) => typeof p.points[m] === "number").map((m) => `${t(m)} ${formatPoints(p.points[m]!)}`).join(", ")}
                      </span>
                      <Button size="sm" variant="ghost" onClick={() => saveMember.mutate({ memberUid: p.memberUid, points: null })}>
                        {tr("Clear", "মুছুন")}
                      </Button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
            <div>
              <p className="mb-1.5 text-xs font-semibold uppercase text-muted">{tr(`Daily overrides (${month})`, `দৈনিক কাস্টম পয়েন্ট (${month})`)}</p>
              {memberDailyRows.length === 0 ? (
                <p className="text-xs text-muted">{tr("None", "কোনোটিই নেই")}</p>
              ) : (
                <ul className="space-y-1 text-xs">
                  {memberDailyRows.map((d) => (
                    <li key={d._id} className="flex items-center justify-between rounded-lg border border-border px-2.5 py-1.5">
                      <span>
                        <strong>{members.data?.find((m) => m.uid === d.memberUid)?.name ?? d.memberUid}</strong> ({d.date}):{" "}
                        {MEALS.filter((m) => typeof d.points[m] === "number").map((m) => `${t(m)} ${formatPoints(d.points[m]!)}`).join(", ")}
                      </span>
                      <Button size="sm" variant="ghost" onClick={() => saveMember.mutate({ memberUid: d.memberUid, date: d.date, points: null })}>
                        {tr("Remove", "মুছুন")}
                      </Button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        </CardBody>
      </Card>
    </div>
  );
}
