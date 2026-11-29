"use client";

import dynamic from "next/dynamic";
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, Calculator } from "lucide-react";
import { toast } from "sonner";
import { api, errMsg } from "@/lib/client-api";
import { isStaffRole, useMe } from "@/hooks/use-me";
import { thisMonthLocal } from "@/lib/utils";
import { useI18n } from "@/lib/i18n";
import { Button } from "@/components/ui/button";
import { Card, CardBody, CardHeader, Stat } from "@/components/ui/card";
import { Badge, Empty, ErrorState, PageHeader, PageSkeleton, Skeleton, Table, Td, Th } from "@/components/ui/misc";
import { Modal } from "@/components/ui/dialog";
import { Money, MonthPicker, Pts } from "@/components/shared/format";

const PoolChart = dynamic(() => import("@/components/charts/charts").then((m) => m.PoolChart), {
  ssr: false,
  loading: () => <Skeleton className="h-60" />,
});

interface PoolResponse {
  month: string;
  purged?: boolean;
  purgedAt?: string;
  carryOverPoisha: number;
  depositsPoisha: number;
  bazarPoisha: number;
  remainingPoisha: number;
  totalPointsH: number;
  suggestedRate: number | null;
  series: { month: string; depositsPoisha: number; bazarPoisha: number; remainingPoisha: number }[];
  deposits: { _id: string; paymentDate: string; memberUid: string; memberName: string; amountPoisha: number; method: string; reference?: string }[];
  approvedBazars: { _id: string; shoppingDate: string; totalPoisha: number; itemCount: number; assigneeNames: string[] }[];
  legacyBazarHistory: { _id: string; date: string; amountPoisha: number; description: string }[];
}

interface PreviewResponse {
  members: { uid: string; name: string; currentChargePoisha: number; newChargePoisha: number; deltaPoisha: number }[];
  currentTotalPoisha: number;
  newTotalPoisha: number;
}

export default function PoolPage() {
  const { t, tr } = useI18n();
  const me = useMe();
  const staff = isStaffRole(me.data?.user.role);
  const qc = useQueryClient();
  const [month, setMonth] = useState(thisMonthLocal());
  const [previewOpen, setPreviewOpen] = useState(false);
  const [preview, setPreview] = useState<PreviewResponse | null>(null);
  const [previewRate, setPreviewRate] = useState<number | null>(null);

  const q = useQuery({
    queryKey: ["pool", month],
    queryFn: () => api<PoolResponse>(`/api/pool?month=${month}`),
  });

  const rateCall = useMutation({
    mutationFn: (b: unknown) => api<PreviewResponse | undefined>("/api/meal-rates", { method: "POST", body: b }),
    onError: (e) => toast.error(errMsg(e)),
  });

  async function handlePreviewSuggested(ratePoisha: number) {
    const res = await rateCall.mutateAsync({ action: "preview", month, ratePoisha });
    if (res) {
      setPreview(res);
      setPreviewRate(ratePoisha);
      setPreviewOpen(true);
    }
  }

  async function handleApplySuggested() {
    if (previewRate == null) return;
    await rateCall.mutateAsync({ action: "set", month, ratePoisha: previewRate });
    toast.success(tr("Monthly meal rate updated", "মাসিক মিল রেট আপডেট হয়েছে"));
    setPreviewOpen(false);
    setPreview(null);
    setPreviewRate(null);
    void qc.invalidateQueries();
  }

  const d = q.data;

  return (
    <>
      <PageHeader
        title={t("pool")}
        subtitle={tr("Member meal deposits minus approved bazar costs (carries over monthly, separate from Mess Fund).", "সদস্যদের মিল জমা থেকে অনুমোদিত বাজার খরচ বাদ দিয়ে হিসাব (প্রতি মাসে ব্যালেন্স পরবর্তী মাসে যোগ হয়, মেস ফান্ড থেকে আলাদা)।")}
        actions={<MonthPicker value={month} onChange={setMonth} />}
      />

      {q.isLoading ? (
        <PageSkeleton />
      ) : q.isError || !d ? (
        <ErrorState message={errMsg(q.error)} onRetry={() => q.refetch()} />
      ) : (
        <div className="space-y-4">
          {d.purged && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
              <span>
                <strong>{tr("Archived (details deleted)", "আর্কাইভ (বিস্তারিত মোছা হয়েছে)")}</strong> —{" "}
                {tr("Detailed deposit and bazar lists for this month were purged; closing totals and carry-over are preserved.", "এই মাসের বিস্তারিত জমা ও বাজার তালিকা মোছা হয়েছে; মোট হিসাব ও জের সংরক্ষিত আছে।")}
              </span>
              <Badge tone="yellow">{tr("Archived", "আর্কাইভ")}</Badge>
            </div>
          )}
          {d.remainingPoisha < 0 && (
            <div role="alert" className="flex items-start gap-2 rounded-2xl border border-red-200 bg-red-50 p-3 text-sm text-red-800">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
              <span>{tr("Pool is negative: bazar exceeded collected deposits", "পুল ঋণাত্মক: অনুমোদিত বাজার খরচ সংগৃহীত জমার চেয়ে বেশি হয়েছে")}</span>
            </div>
          )}

          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <Stat label={tr("Carry-over", "পূর্বের জের")} value={<Money poisha={d.carryOverPoisha} signed />} tone={d.carryOverPoisha < 0 ? "danger" : "default"} hint={tr("From previous months", "আগের মাসগুলোর জের")} />
            <Stat label={tr("Collected this month", "এই মাসে সংগ্রহ")} value={<Money poisha={d.depositsPoisha} />} hint={`${d.deposits.length} ${tr("deposits", "টি জমা")}`} />
            <Stat label={tr("Bazar spent", "বাজার খরচ")} value={<Money poisha={d.bazarPoisha} />} hint={`${d.approvedBazars.length} ${tr("approved lists", "টি অনুমোদিত বাজার")}`} />
            <Stat label={tr("Meal pool remaining", "মিল পুলে অবশিষ্ট")} value={<Money poisha={d.remainingPoisha} signed />} tone={d.remainingPoisha < 0 ? "danger" : "success"} hint={tr("Carry-over + collected − bazar", "জের + সংগ্রহ − বাজার")} />
          </div>

          <Card>
            <CardHeader
              title={tr("Suggested final rate", "প্রস্তাবিত চূড়ান্ত রেট")}
              action={
                staff && d.suggestedRate != null && !d.purged && (
                  <Button
                    size="sm"
                    loading={rateCall.isPending && !previewOpen}
                    onClick={() => void handlePreviewSuggested(d.suggestedRate!)}
                  >
                    <Calculator className="h-4 w-4" aria-hidden />
                    {tr("Use suggested rate", "প্রস্তাবিত রেট ব্যবহার করুন")}
                  </Button>
                )
              }
            />
            <CardBody className="space-y-2">
              <div className="flex flex-wrap items-baseline gap-4">
                <p className="text-2xl font-bold text-primary tabular-nums">
                  {d.suggestedRate == null ? tr("Not available", "উপলব্ধ নয়") : <Money poisha={d.suggestedRate} />}
                </p>
                <span className="text-xs text-muted">
                  {tr("Total points:", "মোট পয়েন্ট:")} <strong className="text-foreground"><Pts h={d.totalPointsH} /></strong>
                </span>
              </div>
              <p className="text-xs text-muted">
                {tr(
                  "Final rate = total bazar / total points; setting the monthly rate to this makes member balances match the pool.",
                  "চূড়ান্ত রেট = মোট বাজার / মোট পয়েন্ট; মাসিক রেট হিসেবে এটি সেট করলে সদস্যদের ব্যালেন্স মিল পুলের সাথে মিলে যাবে।",
                )}
              </p>
            </CardBody>
          </Card>

          <Card>
            <CardHeader title={tr("Meal pool — last 12 months", "মিল পুল — শেষ ১২ মাস")} />
            <CardBody>
              {d.series.some((s) => s.depositsPoisha > 0 || s.bazarPoisha > 0 || s.remainingPoisha !== 0) ? (
                <PoolChart data={d.series} />
              ) : (
                <Empty title={tr("No pool activity yet", "এখনো মিল পুলে কোনো লেনদেন নেই")} />
              )}
            </CardBody>
          </Card>

          <div className="grid gap-4 lg:grid-cols-2">
            <Card>
              <CardHeader title={tr("Deposits this month", "এই মাসের জমা")} />
              <CardBody>
                {d.deposits.length === 0 ? (
                  <Empty title={tr("No deposits this month", "এই মাসে কোনো জমা নেই")} />
                ) : (
                  <Table className="min-w-0">
                    <thead>
                      <tr>
                        <Th>{tr("Date", "তারিখ")}</Th>
                        <Th>{tr("Member", "সদস্য")}</Th>
                        <Th>{tr("Method", "মাধ্যম")}</Th>
                        <Th className="text-right">{tr("Amount", "পরিমাণ")}</Th>
                      </tr>
                    </thead>
                    <tbody>
                      {d.deposits.map((p) => (
                        <tr key={p._id}>
                          <Td>{p.paymentDate}</Td>
                          <Td className="font-medium">{p.memberName}</Td>
                          <Td className="uppercase text-xs text-muted">{p.method}</Td>
                          <Td className="text-right font-semibold"><Money poisha={p.amountPoisha} /></Td>
                        </tr>
                      ))}
                    </tbody>
                  </Table>
                )}
              </CardBody>
            </Card>

            <Card>
              <CardHeader title={tr("Approved bazar lists", "অনুমোদিত বাজার তালিকা")} />
              <CardBody>
                {d.approvedBazars.length === 0 ? (
                  <Empty title={tr("No approved bazar this month", "এই মাসে কোনো অনুমোদিত বাজার নেই")} />
                ) : (
                  <Table className="min-w-0">
                    <thead>
                      <tr>
                        <Th>{tr("Date", "তারিখ")}</Th>
                        <Th>{tr("Buyers", "ক্রেতা")}</Th>
                        <Th className="text-right">{tr("Items", "পণ্য")}</Th>
                        <Th className="text-right">{tr("Total", "মোট")}</Th>
                      </tr>
                    </thead>
                    <tbody>
                      {d.approvedBazars.map((b) => (
                        <tr key={b._id}>
                          <Td>{b.shoppingDate}</Td>
                          <Td className="text-xs text-muted">{b.assigneeNames.join(", ") || "—"}</Td>
                          <Td className="text-right tabular-nums">{b.itemCount}</Td>
                          <Td className="text-right font-semibold"><Money poisha={b.totalPoisha} /></Td>
                        </tr>
                      ))}
                    </tbody>
                  </Table>
                )}
              </CardBody>
            </Card>
          </div>

          {d.legacyBazarHistory.length > 0 && (
            <Card>
              <CardHeader
                title={tr("Legacy Mess Fund bazar history", "পুরনো মেস ফান্ডের বাজার ইতিহাস")}
                action={<Badge tone="gray">{tr("Historical", "পুরনো রেকর্ড")}</Badge>}
              />
              <CardBody>
                <p className="mb-2 text-xs text-muted">
                  {tr(
                    "These bazar entries were recorded in the Mess Fund prior to the Meal Pool split and are excluded from the non-bazar Mess Fund.",
                    "মিল পুল আলাদা করার আগে এই বাজার এন্ট্রিগুলো মেস ফান্ডে ছিল এবং বর্তমানে মেস ফান্ডের হিসাব থেকে বাদ রাখা হয়েছে।",
                  )}
                </p>
                <Table className="min-w-0">
                  <thead>
                    <tr>
                      <Th>{tr("Date", "তারিখ")}</Th>
                      <Th>{tr("Description", "বিবরণ")}</Th>
                      <Th className="text-right">{tr("Amount", "পরিমাণ")}</Th>
                    </tr>
                  </thead>
                  <tbody>
                    {d.legacyBazarHistory.map((r) => (
                      <tr key={r._id}>
                        <Td>{r.date}</Td>
                        <Td>{r.description}</Td>
                        <Td className="text-right font-semibold"><Money poisha={r.amountPoisha} /></Td>
                      </tr>
                    ))}
                  </tbody>
                </Table>
              </CardBody>
            </Card>
          )}
        </div>
      )}

      <Modal
        open={previewOpen}
        onOpenChange={(o) => {
          setPreviewOpen(o);
          if (!o) {
            setPreview(null);
            setPreviewRate(null);
          }
        }}
        title={tr(`Apply suggested rate — ${month}`, `প্রস্তাবিত রেট প্রয়োগ — ${month}`)}
        description={tr(
          "Preview how setting this monthly rate updates each member's charges before confirming.",
          "নিশ্চিত করার আগে এই রেট সেট করলে প্রতিটি সদস্যের চার্জ কীভাবে পরিবর্তন হবে তা দেখে নিন।",
        )}
      >
        {preview && (
          <div className="space-y-3">
            <p className="text-sm">
              {tr("Suggested rate:", "প্রস্তাবিত রেট:")}{" "}
              <strong className="text-primary">{previewRate != null ? <Money poisha={previewRate} /> : "—"}</strong>
            </p>
            <div className="max-h-60 overflow-y-auto rounded-xl border border-border text-sm">
              {preview.members.map((m) => (
                <div key={m.uid} className="flex justify-between border-b border-border px-3 py-1.5 last:border-0">
                  <span>{m.name}</span>
                  <span className="tabular-nums">
                    <Money poisha={m.currentChargePoisha} /> → <Money poisha={m.newChargePoisha} />
                  </span>
                </div>
              ))}
              <div className="flex justify-between bg-primary-soft px-3 py-2 font-semibold">
                <span>{t("total")}</span>
                <span>
                  <Money poisha={preview.currentTotalPoisha} /> → <Money poisha={preview.newTotalPoisha} />
                </span>
              </div>
            </div>
            <div className="flex justify-end gap-2">
              <Button variant="outline" onClick={() => setPreviewOpen(false)}>
                {t("cancel")}
              </Button>
              <Button loading={rateCall.isPending} onClick={() => void handleApplySuggested()}>
                {tr("Confirm & apply rate", "নিশ্চিত ও প্রয়োগ করুন")}
              </Button>
            </div>
          </div>
        )}
      </Modal>
    </>
  );
}
