"use client";

import { useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Download, RefreshCw } from "lucide-react";
import { toast } from "sonner";
import { api, errMsg } from "@/lib/client-api";
import { thisMonthLocal } from "@/lib/utils";
import { formatBytes } from "@/lib/bytes";
import { Button } from "@/components/ui/button";
import { Card, CardBody, CardHeader, Stat } from "@/components/ui/card";
import { Badge, ErrorState, PageHeader, PageSkeleton, Table, Td, Th } from "@/components/ui/misc";
import { Money, MonthPicker, Pts } from "@/components/shared/format";
import { useI18n } from "@/lib/i18n";
import { useMe } from "@/hooks/use-me";
import { DataCleanup } from "@/components/reports/data-cleanup";
import { fmtDateTime } from "@/lib/utils";

/* eslint-disable @typescript-eslint/no-explicit-any */
type Any = any;

export default function ReportsPage() {
  const { t, tr } = useI18n();
  const me = useMe();
  const [month, setMonth] = useState(thisMonthLocal());
  const rep = useQuery({ queryKey: ["report", month], queryFn: () => api<Any>(`/api/reports/monthly?month=${month}`) });
  const st = useQuery({ queryKey: ["storage"], queryFn: () => api<Any>("/api/system/storage") });
  const refresh = useMutation({ mutationFn: () => api<Any>("/api/system/storage?refresh=1"), onSuccess: () => { toast.success("Storage statistics refreshed"); void st.refetch(); }, onError: (e) => toast.error(errMsg(e)) });
  const retry = useMutation({ mutationFn: () => api<Any>("/api/notifications/retry", { method: "POST", body: {} }), onSuccess: (r) => toast.success(`${r.sent} sent, ${r.failed} failed`), onError: (e) => toast.error(errMsg(e)) });
  const [exporting, setExporting] = useState(false);

  async function exportXlsx() {
    setExporting(true);
    try {
      const res = await fetch(`/api/reports/meal-sheet?month=${month}`);
      if (!res.ok) throw new Error((await res.json().catch(() => null))?.message ?? "Export failed");
      const blob = await res.blob();
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = /filename="([^"]+)"/.exec(res.headers.get("Content-Disposition") ?? "")?.[1] ?? "meal-sheet.xlsx";
      a.click();
      URL.revokeObjectURL(a.href);
    } catch (e) { toast.error(errMsg(e)); } finally { setExporting(false); }
  }

  const s = st.data;
  const warn = s && s.level !== "ok" && s.level !== "unknown";
  return (
    <>
      <PageHeader title={t("reports")} actions={<><MonthPicker value={month} onChange={setMonth} /><Button variant="outline" onClick={exportXlsx} loading={exporting}><Download className="h-4 w-4" /> {tr("Meal sheet (Excel)", "মিল শিট (এক্সেল)")}</Button></>} />
      {rep.isLoading ? <PageSkeleton /> : rep.isError || !rep.data ? <ErrorState message={errMsg(rep.error)} onRetry={() => rep.refetch()} /> : (
        <>
          {rep.data.purged && (
            <div className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
              <span>
                <strong>{tr("Archived (details deleted)", "আর্কাইভ করা হয়েছে (বিস্তারিত তথ্য মোছা হয়েছে)")}</strong> —{" "}
                {tr(
                  "Monthly totals and member charges are preserved; per-category expense history of purged months is no longer available.",
                  "মাসিক মোট হিসাব ও সদস্যদের চার্জ সংরক্ষিত আছে; খাতভিত্তিক বিস্তারিত খরচ আর উপলব্ধ নয়।",
                )}
              </span>
              <Badge tone="yellow">{tr("Purged", "আর্কাইভ")}</Badge>
            </div>
          )}
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <Stat label={t("rate")} value={rep.data.ratePoisha == null ? tr("Not set", "সেট হয়নি") : <Money poisha={rep.data.ratePoisha} />} hint={rep.data.finalized ? tr("Finalized", "চূড়ান্ত") : tr("Provisional", "অস্থায়ী")} />
            <Stat label={tr("Total points", "মোট পয়েন্ট")} value={<Pts h={rep.data.totalPointsH} />} />
            <Stat label={t("charges")} value={<Money poisha={rep.data.totalChargePoisha} />} />
            <Stat label={tr("Deposits in month", "মাসে জমা")} value={<Money poisha={rep.data.depositsPoisha} />} />
            <Stat label={tr("General expenses", "সাধারণ খরচ")} value={<Money poisha={rep.data.expensesPoisha} />} />
            <Stat label={tr("Approved bazar", "অনুমোদিত বাজার")} value={<Money poisha={rep.data.bazarApprovedPoisha} />} hint={`${rep.data.bazarApprovedLists} ${tr("lists", "তালিকা")}`} />
            <Stat label={tr("Pool carry-over", "পুলের পূর্বের জের")} value={<Money poisha={rep.data.pool?.carryOverPoisha ?? 0} signed />} />
            <Stat label={tr("Meal pool remaining", "মিল পুলে অবশিষ্ট")} value={<Money poisha={rep.data.pool?.remainingPoisha ?? 0} signed />} tone={(rep.data.pool?.remainingPoisha ?? 0) < 0 ? "danger" : "success"} />
            <Stat label={tr("Suggested rate", "প্রস্তাবিত রেট")} value={rep.data.pool?.suggestedRate == null ? tr("Not set", "উপলব্ধ নয়") : <Money poisha={rep.data.pool.suggestedRate} />} />
            <Stat label={tr("Fund (non-bazar, available)", "ফান্ড (বাজার বাদে, উপলব্ধ)")} value={<Money poisha={rep.data.fund.availablePoisha} signed />} />
            <Stat label={tr("Fund net (non-bazar)", "এই মাসের নিট ফান্ড (বাজার বাদে)")} value={<Money poisha={rep.data.fund.monthIncomePoisha - rep.data.fund.monthExpensePoisha} signed />} />
          </div>
          <Card className="mt-4">
            <CardHeader title={tr("Member summary", "সদস্যদের সারসংক্ষেপ")} />
            <CardBody>
              <Table>
                <thead><tr><Th>{tr("Member", "সদস্য")}</Th><Th className="text-right">{t("points")}</Th><Th className="text-right">{tr("Charge", "চার্জ")}</Th><Th className="text-right">{tr("Current balance", "বর্তমান ব্যালেন্স")}</Th></tr></thead>
                <tbody>{(rep.data.members as Any[]).map((m) => <tr key={m.uid}><Td className="font-medium">{m.name} {m.level !== "ok" && <Badge tone={m.level === "negative" ? "red" : "yellow"}>{m.level === "negative" ? tr("negative", "ঋণাত্মক") : tr("low", "কম")}</Badge>}</Td><Td className="text-right"><Pts h={m.pointsH} /></Td><Td className="text-right"><Money poisha={m.chargePoisha} /></Td><Td className="text-right"><Money poisha={m.balancePoisha} signed /></Td></tr>)}</tbody>
              </Table>
            </CardBody>
          </Card>
          {rep.data.expensesByCategory.length > 0 && (
            <Card className="mt-4">
              <CardHeader title={tr("Expenses by category", "খাতভিত্তিক খরচ")} />
              <CardBody><ul className="divide-y divide-border">{(rep.data.expensesByCategory as Any[]).map((c) => <li key={c.category} className="flex justify-between py-2 text-sm"><span>{c.category}</span><Money poisha={c.totalPoisha} /></li>)}</ul></CardBody>
            </Card>
          )}
        </>
      )}

      <Card className="mt-4">
        <CardHeader title={tr("Database storage", "ডেটাবেস স্টোরেজ")} action={<Button size="sm" variant="outline" loading={refresh.isPending} onClick={() => refresh.mutate()}><RefreshCw className="h-3 w-3" /> {tr("Refresh", "রিফ্রেশ")}</Button>} />
        <CardBody>
          {st.isLoading ? <PageSkeleton /> : st.isError || !s ? <ErrorState message={errMsg(st.error)} onRetry={() => st.refetch()} /> : (
            <>
              {warn && <p role="alert" className="mb-3 rounded-xl bg-amber-50 p-3 text-sm text-amber-800">{tr(`Storage is at ${s.usedPercent}% (${s.level === "warn95" ? "critical, 95%+" : s.level === "warn85" ? "high, 85%+" : "70%+"}). Consider archiving old data or upgrading the cluster.`, `স্টোরেজ ${s.usedPercent}% পূর্ণ হয়েছে। পুরনো ডেটা সংরক্ষণ বা প্ল্যান আপগ্রেড করার কথা ভাবুন।`)}</p>}
              <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
                <Stat label={tr("Database", "ডেটাবেস")} value={s.dbName} />
                <Stat label={tr("Used", "ব্যবহৃত")} value={formatBytes(s.usedBytes)} hint={s.usedPercent == null ? undefined : `${s.usedPercent}%`} />
                <Stat label={tr("Plan limit (configured)", "নির্ধারিত সীমা")} value={formatBytes(s.limitBytes)} />
                <Stat label={tr("Remaining", "অবশিষ্ট")} value={formatBytes(s.remainingBytes)} />
              </div>
              {s.usedPercent != null && <div className="mt-3 h-2 overflow-hidden rounded-full bg-gray-200"><div className={`h-full ${s.level === "ok" ? "bg-success" : s.level === "warn70" ? "bg-warning" : "bg-danger"}`} style={{ width: `${Math.min(100, s.usedPercent)}%` }} /></div>}
              <p className="mt-2 text-xs text-muted">{tr("Last monitored", "সর্বশেষ পরীক্ষা")} {fmtDateTime(s.refreshedAt)}{s.cached ? tr(" (cached; refreshes every 10 minutes)", " (ক্যাশকৃত; প্রতি ১০ মিনিটে আপডেট হয়)") : ""}.</p>
              <Table className="mt-3">
                <thead><tr><Th>{tr("Collection", "কালেকশন")}</Th><Th className="text-right">{tr("Documents", "ডকুমেন্ট")}</Th></tr></thead>
                <tbody>{(s.collections as Any[]).map((c) => <tr key={c.name}><Td>{c.name}</Td><Td className="text-right tabular-nums">{c.count ?? tr("Not available", "উপলব্ধ নয়")}</Td></tr>)}</tbody>
              </Table>
            </>
          )}
        </CardBody>
      </Card>
      <Card className="mt-4">
        <CardHeader title={tr("Email delivery", "ইমেইল ডেলিভারি")} />
        <CardBody className="flex flex-wrap items-center justify-between gap-2 text-sm"><span className="text-muted">{tr("Failed notification emails are kept and can be retried.", "ব্যর্থ হওয়া ইমেইলগুলো সংরক্ষিত থাকে এবং পুনরায় পাঠানো যায়।")}</span><Button variant="outline" loading={retry.isPending} onClick={() => retry.mutate()}>{tr("Retry failed emails", "ব্যর্থ ইমেইল আবার পাঠান")}</Button></CardBody>
      </Card>
      {me.data?.user.role === "root" && (
        <DataCleanup storage={s} onPurgeComplete={() => refresh.mutate()} />
      )}
    </>
  );
}
