"use client";

import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Download } from "lucide-react";
import { toast } from "sonner";
import { api, errMsg } from "@/lib/client-api";
import { isStaffRole, useMe } from "@/hooks/use-me";
import { thisMonthLocal } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input, Select, Field } from "@/components/ui/form";
import { Badge, Empty, ErrorState, PageHeader, PageSkeleton, Pager } from "@/components/ui/misc";
import { ConfirmDialog, Modal } from "@/components/ui/dialog";
import { MonthPicker, Money, Pts, parseBdtToPoisha } from "@/components/shared/format";
import { useI18n } from "@/lib/i18n";
import { dayName } from "@/lib/domain/cutoff";
import { formatPoints } from "@/lib/domain/points";

interface Row {
  uid: string;
  name: string;
  cells: Record<string, { b: boolean; l: boolean; d: boolean; pointsH: number }>;
  totalPointsH: number;
  chargePoisha: number;
}
interface Sheet {
  month: string;
  days: string[];
  finalized: boolean;
  purged?: boolean;
  purgedAt?: string;
  ratePoisha: number | null;
  dateRates: Record<string, number>;
  rows: Row[];
  totalPointsH: number;
  totalChargePoisha: number;
}
interface Preview {
  members: { uid: string; name: string; currentChargePoisha: number; newChargePoisha: number; deltaPoisha: number }[];
  currentTotalPoisha: number;
  newTotalPoisha: number;
}

const PAGE = 15;

export default function MealSheetPage() {
  const { tr } = useI18n();
  const me = useMe();
  const staff = isStaffRole(me.data?.user.role);
  const qc = useQueryClient();
  const [month, setMonth] = useState(thisMonthLocal());
  const [search, setSearch] = useState("");
  const [mealF, setMealF] = useState<"all" | "b" | "l" | "d">("all");
  const [dayF, setDayF] = useState("");
  const [sort, setSort] = useState<"name" | "points" | "charge">("name");
  const [page, setPage] = useState(1);
  const [rateOpen, setRateOpen] = useState(false);
  const [rateStr, setRateStr] = useState("");
  const [rateDate, setRateDate] = useState("");
  const [preview, setPreview] = useState<Preview | null>(null);
  const [confirm, setConfirm] = useState<"finalize" | "reopen" | null>(null);
  const [reason, setReason] = useState("");
  const [exporting, setExporting] = useState(false);

  const q = useQuery({ queryKey: ["sheet", month], queryFn: () => api<Sheet>(`/api/meal-sheets?month=${month}`) });

  const rows = useMemo(() => {
    let r = q.data?.rows ?? [];
    if (search.trim()) r = r.filter((x) => x.name.toLowerCase().includes(search.trim().toLowerCase()));
    return [...r].sort((a, b) => (sort === "name" ? a.name.localeCompare(b.name) : sort === "points" ? b.totalPointsH - a.totalPointsH : b.chargePoisha - a.chargePoisha));
  }, [q.data, search, sort]);
  const days = useMemo(() => (q.data?.days ?? []).filter((d) => !dayF || d === dayF), [q.data, dayF]);
  const paged = rows.slice((page - 1) * PAGE, page * PAGE);

  const done = () => {
    void qc.invalidateQueries();
  };
  const rateCall = useMutation({
    mutationFn: (b: unknown) => api<Preview | { month: string }>("/api/meal-rates", { method: "POST", body: b }),
    onError: (e) => toast.error(errMsg(e)),
  });

  function ratePoisha(): number | null {
    const p = parseBdtToPoisha(rateStr);
    if (p == null || p <= 0) {
      toast.error("Enter a valid rate (up to 2 decimals)");
      return null;
    }
    return p;
  }

  async function doPreview() {
    const p = ratePoisha();
    if (p == null) return;
    const r = (await rateCall.mutateAsync({ action: "preview", month, ratePoisha: p, date: rateDate || undefined })) as Preview;
    setPreview(r);
  }
  async function doSave() {
    const p = ratePoisha();
    if (p == null) return;
    await rateCall.mutateAsync({ action: "set", month, ratePoisha: p, date: rateDate || undefined });
    toast.success("Rate saved; charges recalculated");
    setRateOpen(false);
    setPreview(null);
    done();
  }
  async function doFinal() {
    try {
      if (confirm === "finalize") {
        await rateCall.mutateAsync({ action: "finalize", month });
        toast.success("Month finalized");
      } else {
        await rateCall.mutateAsync({ action: "reopen", month, reason: reason.trim() });
        toast.success("Month reopened");
      }
      setConfirm(null);
      setReason("");
      done();
    } catch {
      /* toast shown by onError */
    }
  }

  async function exportXlsx() {
    setExporting(true);
    try {
      const res = await fetch(`/api/reports/meal-sheet?month=${month}`);
      if (!res.ok) throw new Error((await res.json().catch(() => null))?.message ?? "Export failed");
      const blob = await res.blob();
      const name = /filename="([^"]+)"/.exec(res.headers.get("Content-Disposition") ?? "")?.[1] ?? "meal-sheet.xlsx";
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = name;
      a.click();
      URL.revokeObjectURL(a.href);
    } catch (e) {
      toast.error(errMsg(e));
    } finally {
      setExporting(false);
    }
  }

  return (
    <>
      <PageHeader
        title={tr("Monthly meal sheet", "মাসিক মিল শিট")}
        subtitle={q.data ? (q.data.finalized ? tr("Finalized — figures are frozen", "চূড়ান্ত — হিসাব লক করা হয়েছে") : tr("Provisional — updates as meals and rates change", "অস্থায়ী — মিল ও রেট পরিবর্তনের সাথে আপডেট হয়")) : undefined}
        actions={
          <>
            <MonthPicker value={month} onChange={(m) => { setMonth(m); setPage(1); setDayF(""); }} />
            {staff && (
              <>
                <Button variant="outline" onClick={exportXlsx} loading={exporting}>
                  <Download className="h-4 w-4" /> {tr("Excel", "এক্সেল")}
                </Button>
                <Button variant="soft" onClick={() => setRateOpen(true)} disabled={q.data?.finalized || q.data?.purged}>{tr("Set rate", "রেট সেট করুন")}</Button>
                {!q.data?.purged && (q.data?.finalized ? <Button variant="outline" onClick={() => setConfirm("reopen")}>{tr("Reopen", "পুনরায় খুলুন")}</Button> : <Button onClick={() => setConfirm("finalize")}>{tr("Finalize", "চূড়ান্ত করুন")}</Button>)}
              </>
            )}
          </>
        }
      />
      <div className="mb-3 grid gap-2 sm:grid-cols-4">
        <Input placeholder={tr("Search member…", "সদস্য খুঁজুন…")} aria-label={tr("Search member", "সদস্য খুঁজুন")} value={search} onChange={(e) => { setSearch(e.target.value); setPage(1); }} />
        <Select aria-label={tr("Meal filter", "মিল ফিল্টার")} value={mealF} onChange={(e) => setMealF(e.target.value as typeof mealF)}>
          <option value="all">{tr("All meals", "সব মিল")}</option>
          <option value="b">{tr("Breakfast only", "শুধু সকালের নাস্তা")}</option>
          <option value="l">{tr("Lunch only", "শুধু দুপুর")}</option>
          <option value="d">{tr("Dinner only", "শুধু রাত")}</option>
        </Select>
        <Select aria-label={tr("Date filter", "তারিখ ফিল্টার")} value={dayF} onChange={(e) => setDayF(e.target.value)}>
          <option value="">{tr("All dates", "সব তারিখ")}</option>
          {q.data?.days.map((d) => <option key={d} value={d}>{d}</option>)}
        </Select>
        <Select aria-label={tr("Sort", "সাজান")} value={sort} onChange={(e) => setSort(e.target.value as typeof sort)}>
          <option value="name">{tr("Sort: name", "সাজান: নাম")}</option>
          <option value="points">{tr("Sort: points", "সাজান: পয়েন্ট")}</option>
          <option value="charge">{tr("Sort: charge", "সাজান: চার্জ")}</option>
        </Select>
      </div>

      {q.isLoading ? <PageSkeleton /> : q.isError || !q.data ? <ErrorState message={errMsg(q.error)} onRetry={() => q.refetch()} /> : rows.length === 0 ? <Card><Empty title={tr("No members found", "কোনো সদস্য পাওয়া যায়নি")} /></Card> : (
        <Card>
          <div className="mb-2 flex flex-wrap gap-4 px-4 pt-4 text-sm">
            <span>{tr("Rate:", "রেট:")} <strong>{q.data.ratePoisha == null ? tr("Not set", "সেট হয়নি") : <Money poisha={q.data.ratePoisha} />}</strong></span>
            <span>{tr("Total points:", "মোট পয়েন্ট:")} <strong><Pts h={q.data.totalPointsH} /></strong></span>
            <span>{tr("Total charges:", "মোট চার্জ:")} <strong><Money poisha={q.data.totalChargePoisha} /></strong></span>
            {q.data.finalized && <Badge tone="green">{tr("Finalized", "চূড়ান্ত")}</Badge>}
            {q.data.purged && <Badge tone="yellow">{tr("Archived (details deleted)", "আর্কাইভ (বিস্তারিত মোছা হয়েছে)")}</Badge>}
          </div>
          {q.data.purged && (
            <div className="mx-4 mb-3 rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
              {tr("Archived (details deleted): daily meal cells for this month were purged to save database space. Saved monthly member totals and charges are shown below.", "আর্কাইভ (বিস্তারিত মোছা হয়েছে): স্টোরেজ খালি করতে এই মাসের দৈনিক তথ্য মুছে ফেলা হয়েছে। সংরক্ষিত মাসিক পয়েন্ট ও চার্জ নিচে দেখানো হয়েছে।")}
            </div>
          )}
          <div className="overflow-x-auto px-2 pb-2">
            <table className="min-w-full border-collapse text-xs">
              <thead>
                <tr>
                  <th className="sticky left-0 z-10 min-w-32 bg-gray-50 px-2 py-2 text-left font-semibold">{tr("Member", "সদস্য")}</th>
                  {days.map((d) => (
                    <th key={d} className="min-w-14 bg-gray-50 px-1 py-2 text-center font-semibold">{d.slice(8)}<br /><span className="font-normal text-muted">{dayName(d)}</span></th>
                  ))}
                  <th className="bg-gray-50 px-2 py-2 text-right">{tr("Points", "পয়েন্ট")}</th>
                  <th className="bg-gray-50 px-2 py-2 text-right">{tr("Charge", "চার্জ")}</th>
                </tr>
              </thead>
              <tbody>
                {paged.map((r) => (
                  <tr key={r.uid} className="border-t border-border">
                    <td className="sticky left-0 z-10 bg-surface px-2 py-2 font-medium">{r.name}</td>
                    {days.map((d) => {
                      const c = r.cells[d];
                      if (!c) return <td key={d} className="text-center text-muted">·</td>;
                      const show = (on: boolean, k: string, f: string) => (mealF === "all" || mealF === f ? <span className={on ? "font-bold text-primary" : "text-gray-300"}>{k}</span> : null);
                      return (
                        <td key={d} className="px-1 py-1 text-center" title={`${formatPoints(c.pointsH)} pts`}>
                          <span className="tracking-tight">{show(c.b, "B", "b")}{show(c.l, "L", "l")}{show(c.d, "D", "d")}</span>
                          <div className="text-[10px] text-muted">{formatPoints(c.pointsH)}</div>
                        </td>
                      );
                    })}
                    <td className="px-2 text-right font-semibold tabular-nums">{formatPoints(r.totalPointsH)}</td>
                    <td className="px-2 text-right font-semibold tabular-nums"><Money poisha={r.chargePoisha} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="px-4 pb-3"><Pager page={page} total={rows.length} limit={PAGE} onPage={setPage} /></div>
        </Card>
      )}

      <Modal open={rateOpen} onOpenChange={(o) => { setRateOpen(o); if (!o) setPreview(null); }} title={tr(`Meal rate — ${month}`, `মিল রেট — ${month}`)} description={tr("Preview the impact before saving. Saving recalculates every member's charge.", "সংরক্ষণের আগে প্রভাব দেখে নিন। সংরক্ষণ করলে সবার চার্জ পুনরায় হিসাব হবে।")}>
        <div className="space-y-3">
          <Field label={tr("Rate per point (৳)", "প্রতি পয়েন্টের রেট (৳)")}><Input inputMode="decimal" placeholder="65" value={rateStr} onChange={(e) => { setRateStr(e.target.value); setPreview(null); }} /></Field>
          <Field label={tr("Specific date (optional)", "নির্দিষ্ট তারিখ (ঐচ্ছিক)")} hint={tr("Leave empty to set the monthly rate.", "মাসিক রেট সেট করতে এটি ফাঁকা রাখুন।")}>
            <Input type="date" min={`${month}-01`} max={`${month}-31`} value={rateDate} onChange={(e) => { setRateDate(e.target.value); setPreview(null); }} />
          </Field>
          {preview && (
            <div className="max-h-52 overflow-y-auto rounded-xl border border-border text-sm">
              {preview.members.map((m) => (
                <div key={m.uid} className="flex justify-between border-b border-border px-3 py-1.5 last:border-0">
                  <span>{m.name}</span>
                  <span className="tabular-nums"><Money poisha={m.currentChargePoisha} /> → <Money poisha={m.newChargePoisha} /></span>
                </div>
              ))}
              <div className="flex justify-between bg-primary-soft px-3 py-2 font-semibold"><span>{tr("Total", "মোট")}</span><span><Money poisha={preview.currentTotalPoisha} /> → <Money poisha={preview.newTotalPoisha} /></span></div>
            </div>
          )}
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={doPreview} loading={rateCall.isPending && !preview}>{tr("Preview impact", "প্রভাব দেখুন")}</Button>
            <Button onClick={doSave} disabled={!preview} loading={rateCall.isPending && !!preview}>{tr("Save rate", "রেট সংরক্ষণ")}</Button>
          </div>
        </div>
      </Modal>

      <ConfirmDialog
        open={confirm !== null}
        onOpenChange={(o) => !o && setConfirm(null)}
        title={confirm === "finalize" ? tr(`Finalize ${month}?`, `${month} চূড়ান্ত করবেন?`) : tr(`Reopen ${month}?`, `${month} পুনরায় খুলবেন?`)}
        description={confirm === "finalize" ? tr("Rates, points and meal entries for this month will be frozen. Only the month's end allows finalizing.", "এই মাসের রেট, পয়েন্ট ও মিল এন্ট্রি লক হয়ে যাবে।") : tr("Reopening unfreezes the month. A reason is required and recorded in the audit log.", "পুনরায় খুললে মাসটি আনলক হবে। এর জন্য কারণ উল্লেখ করা আবশ্যক।")}
        confirmLabel={confirm === "finalize" ? tr("Finalize", "চূড়ান্ত করুন") : tr("Reopen", "পুনরায় খুলুন")}
        loading={rateCall.isPending}
        onConfirm={() => { if (confirm === "reopen" && reason.trim().length < 3) return toast.error(tr("Enter a reason", "একটি কারণ লিখুন")); void doFinal(); }}
      />
      {confirm === "reopen" && (
        <div className="fixed inset-x-4 bottom-24 z-[60] mx-auto max-w-md rounded-2xl border border-border bg-surface p-3 shadow-xl">
          <Field label={tr("Reason for reopening", "পুনরায় খোলার কারণ")}><Input value={reason} onChange={(e) => setReason(e.target.value)} maxLength={300} autoFocus /></Field>
        </div>
      )}
    </>
  );
}
