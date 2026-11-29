"use client";

import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { api, errMsg } from "@/lib/client-api";
import { isStaffRole, useMe, useMembers } from "@/hooks/use-me";
import { thisMonthLocal } from "@/lib/utils";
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
interface Day {
  date: string;
  flags: Record<Meal, boolean>;
  points: Record<Meal, number>;
  pointsH: number;
  status: "upcoming" | "open" | "closed";
}
interface MonthData {
  month: string;
  finalized: boolean;
  ratePoisha: number | null;
  days: Day[];
  totalPointsH: number;
  chargePoisha: number;
  mealTotals: Record<Meal, number>;
}
interface Req {
  _id: string;
  memberName: string;
  date: string;
  meals: Partial<Record<Meal, boolean>>;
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
  const [memberUid, setMemberUid] = useState<string>("");
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [reqFor, setReqFor] = useState<Day | null>(null);
  const [reason, setReason] = useState("");
  const [bulkReason, setBulkReason] = useState("");
  const [tab, setTab] = useState<"days" | "requests" | "points">("days");
  const target = staff && memberUid ? memberUid : me.data?.user.uid ?? "";
  const viewingOther = staff && !!memberUid && memberUid !== me.data?.user.uid;

  const q = useQuery({ queryKey: ["meals", month, target], queryFn: () => api<MonthData>(`/api/meals?month=${month}&memberUid=${target}`), enabled: !!target });
  const reqs = useQuery({ queryKey: ["meal-requests"], queryFn: () => api<Req[]>("/api/meals/override"), enabled: !!me.data });

  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ["meals"] });
    void qc.invalidateQueries({ queryKey: ["meal-board"] });
    void qc.invalidateQueries({ queryKey: ["dashboard"] });
    void qc.invalidateQueries({ queryKey: ["meal-requests"] });
  };

  const change = useMutation({
    mutationFn: (b: { dates: string[]; meals: Partial<Record<Meal, boolean>>; reason?: string }) => api<BulkRes>("/api/meals/bulk", { method: "POST", body: { ...b, memberUids: [target] } }),
    onSuccess: (r) => {
      if (r.rejected > 0) toast.warning(`${r.changed} changed, ${r.rejected} rejected: ${r.results.find((x) => x.status === "rejected")?.message ?? ""}`);
      else if (r.changed > 0) toast.success(`${r.changed} day(s) updated`);
      refresh();
    },
    onError: (e) => {
      toast.error(errMsg(e));
      refresh();
    },
  });

  const request = useMutation({
    mutationFn: (b: { date: string; meals: Partial<Record<Meal, boolean>>; reason: string }) => api("/api/meals/override", { method: "POST", body: b }),
    onSuccess: () => {
      toast.success("Request sent to the Manager");
      setReqFor(null);
      setReason("");
      refresh();
    },
    onError: (e) => toast.error(errMsg(e)),
  });

  const decide = useMutation({
    mutationFn: (b: { id: string; action: "approve" | "reject" }) => api("/api/meals/override", { method: "PATCH", body: b }),
    onSuccess: () => {
      toast.success("Done");
      refresh();
    },
    onError: (e) => toast.error(errMsg(e)),
  });

  const editable = (d: Day) => !q.data?.finalized && (staff || d.status === "open");
  const needsReason = (d: Day) => staff && d.status !== "open";
  const selectable = useMemo(() => (q.data?.days ?? []).filter(editable), [q.data, staff]); // eslint-disable-line react-hooks/exhaustive-deps

  function toggle(d: Day, m: Meal, v: boolean) {
    if (needsReason(d)) {
      const r = window.prompt("This date is outside the cutoff window. Enter a reason for the change:");
      if (!r || r.trim().length < 3) return toast.error("A reason is required");
      change.mutate({ dates: [d.date], meals: { [m]: v }, reason: r.trim() });
    } else change.mutate({ dates: [d.date], meals: { [m]: v } });
  }

  function bulk(m: Meal, v: boolean) {
    const dates = [...selected];
    if (dates.length === 0) return toast.error("Select at least one date");
    if (staff && selectable.some((d) => selected.has(d.date) && needsReason(d)) && bulkReason.trim().length < 3) return toast.error("Enter a reason (needed for late dates)");
    change.mutate({ dates, meals: { [m]: v }, reason: bulkReason.trim() || undefined });
    setSelected(new Set());
  }

  if (me.isLoading) return <PageSkeleton />;
  const pending = (reqs.data ?? []).filter((r) => r.status === "pending");

  return (
    <>
      <PageHeader
        title={viewingOther ? `${tr("Meals", "মিল")} — ${members.data?.find((m) => m.uid === memberUid)?.name}` : t("meals")}
        subtitle={tr("Turn meals ON/OFF from 9:00 PM the day before until 6:00 AM on the meal day (configurable).", "আগের দিন রাত ৯টা থেকে মিলের দিন সকাল ৬টা পর্যন্ত মিল চালু/বন্ধ করা যায় (পরিবর্তনযোগ্য)।")}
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
            <MonthPicker value={month} onChange={setMonth} />
          </>
        }
      />

      <div className="mb-3 flex gap-2 overflow-x-auto" role="tablist">
        {(["days", "requests", ...(staff ? ["points"] : [])] as const).map((k) => (
          <button key={k} role="tab" aria-selected={tab === k} onClick={() => setTab(k as typeof tab)} className={`whitespace-nowrap rounded-full px-4 py-1.5 text-sm font-medium ${tab === k ? "bg-primary text-white" : "bg-surface text-foreground border border-border"}`}>
            {k === "days" ? tr("Daily meals", "দৈনিক মিল") : k === "requests" ? `${tr("Exceptions", "অনুরোধ")}${pending.length ? ` (${pending.length})` : ""}` : tr("Meal points", "মিল পয়েন্ট")}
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
                        {r.memberName} · {r.date} <Badge tone={r.status === "approved" ? "green" : r.status === "rejected" ? "red" : "yellow"}>{r.status === "approved" ? tr("approved", "অনুমোদিত") : r.status === "rejected" ? tr("rejected", "বাতিল") : tr("pending", "অপেক্ষমাণ")}</Badge>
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
                  <p className="text-xl font-bold text-primary"><Pts h={q.data.totalPointsH} /></p>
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
                  <p className="text-xl font-bold">{q.data.finalized ? tr("Finalized", "চূড়ান্ত") : tr("Open", "খোলা")}</p>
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
                    <input type="checkbox" aria-label={tr("Select all editable dates", "পরিবর্তনযোগ্য সব তারিখ নির্বাচন করুন")} checked={selectable.length > 0 && selectable.every((d) => selected.has(d.date))} onChange={(e) => setSelected(e.target.checked ? new Set(selectable.map((d) => d.date)) : new Set())} />
                    {tr("Select all editable", "পরিবর্তনযোগ্য সব নির্বাচন")}
                  </label>
                  <span>{q.data.days.length} {tr("days", "দিন")}</span>
                </div>
                <ul>
                  {q.data.days.map((d) => {
                    const ed = editable(d);
                    return (
                      <li key={d.date} className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-border px-4 py-3 last:border-0">
                        <input type="checkbox" aria-label={`Select ${d.date}`} disabled={!ed} checked={selected.has(d.date)} onChange={(e) => setSelected((s) => { const n = new Set(s); if (e.target.checked) n.add(d.date); else n.delete(d.date); return n; })} />
                        <div className="w-24">
                          <p className="text-sm font-semibold">{d.date.slice(8)} {dayName(d.date)}</p>
                          <Badge tone={d.status === "open" ? "green" : d.status === "upcoming" ? "blue" : "gray"}>{d.status === "open" ? tr("Open", "খোলা") : d.status === "upcoming" ? tr("Not open yet", "এখনো খোলেনি") : tr("Closed", "বন্ধ")}</Badge>
                        </div>
                        <div className="flex flex-1 flex-wrap items-center gap-4">
                          {MEALS.map((m) => (
                            <div key={m} className="flex items-center gap-2">
                              <Toggle label={`${t(m)} ${d.date}`} checked={d.flags[m]} disabled={!ed || change.isPending} onChange={(v) => toggle(d, m, v)} />
                              <span className="text-xs">{t(m)} <span className="text-muted">({formatPoints(d.points[m])})</span></span>
                            </div>
                          ))}
                        </div>
                        <div className="ml-auto flex items-center gap-2">
                          <span className="text-sm font-bold tabular-nums">{formatPoints(d.pointsH)} {tr("pts", "পয়েন্ট")}</span>
                          {!staff && d.status === "closed" && !q.data!.finalized && (
                            <Button size="sm" variant="outline" onClick={() => setReqFor(d)}>{tr("Request change", "পরিবর্তনের অনুরোধ")}</Button>
                          )}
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

      <Modal open={!!reqFor} onOpenChange={(o) => !o && setReqFor(null)} title={tr(`Request exception for ${reqFor?.date ?? ""}`, `${reqFor?.date ?? ""} তারিখের জন্য অনুরোধ`)} description={tr("The cutoff has passed. Choose the meals you want changed and explain why.", "সময়সীমা শেষ হয়েছে। যে মিল পরিবর্তন করতে চান তা নির্বাচন করে কারণ লিখুন।")}>
        {reqFor && <RequestForm day={reqFor} reason={reason} setReason={setReason} loading={request.isPending} onSubmit={(meals) => request.mutate({ date: reqFor.date, meals, reason: reason.trim() })} />}
      </Modal>
    </>
  );
}

function RequestForm({ day, reason, setReason, onSubmit, loading }: { day: Day; reason: string; setReason: (r: string) => void; onSubmit: (m: Partial<Record<Meal, boolean>>) => void; loading: boolean }) {
  const [meals, setMeals] = useState<Partial<Record<Meal, boolean>>>({});
  const { t, tr } = useI18n();
  return (
    <div className="space-y-3">
      {(["breakfast", "lunch", "dinner"] as Meal[]).map((m) => (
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
  const cfg = useQuery({ queryKey: ["points-cfg", month], queryFn: () => api<{ monthly: Partial<Record<Meal, number>>; daily: Record<string, Partial<Record<Meal, number>>> }>(`/api/meal-settings?month=${month}`) });
  const [vals, setVals] = useState<Record<Meal, string>>({ breakfast: "", lunch: "", dinner: "" });
  const [date, setDate] = useState("");
  const [dvals, setDvals] = useState<Record<Meal, string>>({ breakfast: "", lunch: "", dinner: "" });
  const save = useMutation({
    mutationFn: (b: unknown) => api("/api/meal-settings", { method: "PUT", body: b }),
    onSuccess: () => {
      toast.success("Meal points saved; charges recalculated");
      void qc.invalidateQueries();
    },
    onError: (e) => toast.error(errMsg(e)),
  });
  const toPts = (v: Record<Meal, string>) => {
    const out: Partial<Record<Meal, number>> = {};
    for (const m of MEALS) if (v[m].trim() !== "") {
      const p = parsePoints(v[m]);
      if (p == null) throw new Error(`Invalid points for ${m} (max 2 decimals)`);
      out[m] = p;
    }
    return out;
  };
  const def = me.data?.settings.points;
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <Card>
        <CardHeader title={tr(`Monthly default points — ${month}`, `মাসিক ডিফল্ট পয়েন্ট — ${month}`)} />
        <CardBody className="space-y-3">
          <p className="text-xs text-muted">{tr("Leave a field empty to use the mess default", "মেসের ডিফল্ট ব্যবহার করতে ঘরটি ফাঁকা রাখুন")} ({def ? MEALS.map((m) => `${t(m)} ${formatPoints(def[m])}`).join(", ") : ""}). {tr("Current override:", "বর্তমান পরিবর্তন:")} {cfg.data && Object.keys(cfg.data.monthly).length ? MEALS.filter((m) => cfg.data!.monthly[m] !== undefined).map((m) => `${t(m)} ${formatPoints(cfg.data!.monthly[m]!)}`).join(", ") : tr("none", "নেই")}.</p>
          <div className="grid grid-cols-3 gap-2">
            {MEALS.map((m) => (
              <Field key={m} label={t(m)}>
                <Input inputMode="decimal" placeholder="e.g. 1" value={vals[m]} onChange={(e) => setVals((s) => ({ ...s, [m]: e.target.value }))} />
              </Field>
            ))}
          </div>
          <Button loading={save.isPending} onClick={() => { try { save.mutate({ month, points: toPts(vals) }); } catch (e) { toast.error(errMsg(e)); } }}>{tr("Save monthly points", "মাসিক পয়েন্ট সংরক্ষণ")}</Button>
        </CardBody>
      </Card>
      <Card>
        <CardHeader title={tr("Date-specific points", "নির্দিষ্ট দিনের পয়েন্ট")} />
        <CardBody className="space-y-3">
          <Field label={tr("Date", "তারিখ")}>
            <Input type="date" value={date} min={`${month}-01`} max={`${month}-31`} onChange={(e) => setDate(e.target.value)} />
          </Field>
          {date && cfg.data?.daily[date] && <p className="text-xs text-muted">{tr("Current override:", "বর্তমান পরিবর্তন:")} {MEALS.filter((m) => cfg.data!.daily[date][m] !== undefined).map((m) => `${t(m)} ${formatPoints(cfg.data!.daily[date][m]!)}`).join(", ")}</p>}
          <div className="grid grid-cols-3 gap-2">
            {MEALS.map((m) => (
              <Field key={m} label={t(m)}>
                <Input inputMode="decimal" placeholder={tr("default", "ডিফল্ট")} value={dvals[m]} onChange={(e) => setDvals((s) => ({ ...s, [m]: e.target.value }))} />
              </Field>
            ))}
          </div>
          <div className="flex gap-2">
            <Button disabled={!date} loading={save.isPending} onClick={() => { try { save.mutate({ date, points: toPts(dvals) }); } catch (e) { toast.error(errMsg(e)); } }}>{tr("Save for date", "তারিখের জন্য সংরক্ষণ")}</Button>
            <Button variant="outline" disabled={!date || !cfg.data?.daily[date]} onClick={() => save.mutate({ date, points: null })}>{tr("Remove override", "পরিবর্তন মুছুন")}</Button>
          </div>
        </CardBody>
      </Card>
    </div>
  );
}
