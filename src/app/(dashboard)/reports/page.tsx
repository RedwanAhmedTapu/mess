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
import { fmtDateTime } from "@/lib/utils";

/* eslint-disable @typescript-eslint/no-explicit-any */
type Any = any;

export default function ReportsPage() {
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
      <PageHeader title="Reports" actions={<><MonthPicker value={month} onChange={setMonth} /><Button variant="outline" onClick={exportXlsx} loading={exporting}><Download className="h-4 w-4" /> Meal sheet (Excel)</Button></>} />
      {rep.isLoading ? <PageSkeleton /> : rep.isError || !rep.data ? <ErrorState message={errMsg(rep.error)} onRetry={() => rep.refetch()} /> : (
        <>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <Stat label="Meal rate" value={rep.data.ratePoisha == null ? "Not set" : <Money poisha={rep.data.ratePoisha} />} hint={rep.data.finalized ? "Finalized" : "Provisional"} />
            <Stat label="Total points" value={<Pts h={rep.data.totalPointsH} />} />
            <Stat label="Meal charges" value={<Money poisha={rep.data.totalChargePoisha} />} />
            <Stat label="Deposits in month" value={<Money poisha={rep.data.depositsPoisha} />} />
            <Stat label="General expenses" value={<Money poisha={rep.data.expensesPoisha} />} />
            <Stat label="Approved bazar" value={<Money poisha={rep.data.bazarApprovedPoisha} />} hint={`${rep.data.bazarApprovedLists} lists`} />
            <Stat label="Fund (available)" value={<Money poisha={rep.data.fund.availablePoisha} signed />} />
            <Stat label="Fund net this month" value={<Money poisha={rep.data.fund.monthIncomePoisha - rep.data.fund.monthExpensePoisha} signed />} />
          </div>
          <Card className="mt-4">
            <CardHeader title="Member summary" />
            <CardBody>
              <Table>
                <thead><tr><Th>Member</Th><Th className="text-right">Points</Th><Th className="text-right">Charge</Th><Th className="text-right">Current balance</Th></tr></thead>
                <tbody>{(rep.data.members as Any[]).map((m) => <tr key={m.uid}><Td className="font-medium">{m.name} {m.level !== "ok" && <Badge tone={m.level === "negative" ? "red" : "yellow"}>{m.level}</Badge>}</Td><Td className="text-right"><Pts h={m.pointsH} /></Td><Td className="text-right"><Money poisha={m.chargePoisha} /></Td><Td className="text-right"><Money poisha={m.balancePoisha} signed /></Td></tr>)}</tbody>
              </Table>
            </CardBody>
          </Card>
          {rep.data.expensesByCategory.length > 0 && (
            <Card className="mt-4">
              <CardHeader title="Expenses by category" />
              <CardBody><ul className="divide-y divide-border">{(rep.data.expensesByCategory as Any[]).map((c) => <li key={c.category} className="flex justify-between py-2 text-sm"><span>{c.category}</span><Money poisha={c.totalPoisha} /></li>)}</ul></CardBody>
            </Card>
          )}
        </>
      )}

      <Card className="mt-4">
        <CardHeader title="Database storage" action={<Button size="sm" variant="outline" loading={refresh.isPending} onClick={() => refresh.mutate()}><RefreshCw className="h-3 w-3" /> Refresh</Button>} />
        <CardBody>
          {st.isLoading ? <PageSkeleton /> : st.isError || !s ? <ErrorState message={errMsg(st.error)} onRetry={() => st.refetch()} /> : (
            <>
              {warn && <p role="alert" className="mb-3 rounded-xl bg-amber-50 p-3 text-sm text-amber-800">Storage is at {s.usedPercent}% ({s.level === "warn95" ? "critical, 95%+" : s.level === "warn85" ? "high, 85%+" : "70%+"}). Consider archiving old data or upgrading the cluster.</p>}
              <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
                <Stat label="Database" value={s.dbName} />
                <Stat label="Used" value={formatBytes(s.usedBytes)} hint={s.usedPercent == null ? undefined : `${s.usedPercent}%`} />
                <Stat label="Plan limit (configured)" value={formatBytes(s.limitBytes)} />
                <Stat label="Remaining" value={formatBytes(s.remainingBytes)} />
              </div>
              {s.usedPercent != null && <div className="mt-3 h-2 overflow-hidden rounded-full bg-gray-200"><div className={`h-full ${s.level === "ok" ? "bg-success" : s.level === "warn70" ? "bg-warning" : "bg-danger"}`} style={{ width: `${Math.min(100, s.usedPercent)}%` }} /></div>}
              <p className="mt-2 text-xs text-muted">Last monitored {fmtDateTime(s.refreshedAt)}{s.cached ? " (cached; refreshes every 10 minutes)" : ""}.</p>
              <Table className="mt-3">
                <thead><tr><Th>Collection</Th><Th className="text-right">Documents</Th></tr></thead>
                <tbody>{(s.collections as Any[]).map((c) => <tr key={c.name}><Td>{c.name}</Td><Td className="text-right tabular-nums">{c.count ?? "Not available"}</Td></tr>)}</tbody>
              </Table>
            </>
          )}
        </CardBody>
      </Card>
      <Card className="mt-4">
        <CardHeader title="Email delivery" />
        <CardBody className="flex flex-wrap items-center justify-between gap-2 text-sm"><span className="text-muted">Failed notification emails are kept and can be retried.</span><Button variant="outline" loading={retry.isPending} onClick={() => retry.mutate()}>Retry failed emails</Button></CardBody>
      </Card>
    </>
  );
}
