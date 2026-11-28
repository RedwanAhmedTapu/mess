"use client";

import dynamic from "next/dynamic";
import { useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus } from "lucide-react";
import { toast } from "sonner";
import { api, errMsg } from "@/lib/client-api";
import { isStaffRole, useMe } from "@/hooks/use-me";
import { newRequestId } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Card, CardBody, CardHeader, Stat } from "@/components/ui/card";
import { Field, Input, Select } from "@/components/ui/form";
import { Badge, Empty, ErrorState, PageHeader, PageSkeleton, Pager, Skeleton, Table, Td, Th } from "@/components/ui/misc";
import { Modal } from "@/components/ui/dialog";
import { Money, MonthPicker, parseBdtToPoisha } from "@/components/shared/format";
import { EXPENSE_CATEGORIES } from "@/constants/bazar";

const ExpenseChart = dynamic(() => import("@/components/charts/charts").then((m) => m.ExpenseChart), { ssr: false, loading: () => <Skeleton className="h-56" /> });
/* eslint-disable @typescript-eslint/no-explicit-any */
type Any = any;

export default function FundPage() {
  const me = useMe();
  const staff = isStaffRole(me.data?.user.role);
  const qc = useQueryClient();
  const [month, setMonth] = useState("");
  const [page, setPage] = useState(1);
  const [open, setOpen] = useState(false);
  const reqId = useRef(newRequestId());
  const [f, setF] = useState({ type: "contribution", direction: "in", amount: "", date: new Date().toLocaleDateString("en-CA"), category: "General", description: "", attachmentRef: "" });

  const sum = useQuery({ queryKey: ["fund", month], queryFn: () => api<Any>(`/api/fund${month ? `?month=${month}` : ""}`) });
  const tx = useQuery({ queryKey: ["fund-tx", month, page], queryFn: () => api<Any>(`/api/fund/transactions?page=${page}&limit=20${month ? `&month=${month}` : ""}`) });

  const save = useMutation({
    mutationFn: (b: unknown) => api<Any>("/api/fund/transactions", { method: "POST", body: b }),
    onSuccess: (r) => {
      toast.success(r.duplicate ? "Already recorded" : "Transaction saved");
      setOpen(false);
      reqId.current = newRequestId();
      setF((s) => ({ ...s, amount: "", description: "", attachmentRef: "" }));
      void qc.invalidateQueries({ queryKey: ["fund"] });
      void qc.invalidateQueries({ queryKey: ["fund-tx"] });
      void qc.invalidateQueries({ queryKey: ["dashboard"] });
    },
    onError: (e) => toast.error(errMsg(e)),
  });

  function submit() {
    const p = parseBdtToPoisha(f.amount);
    if (p == null || p <= 0) return toast.error("Enter a valid amount");
    if (f.description.trim().length < 1) return toast.error("Enter a description");
    save.mutate({ type: f.type, direction: f.type === "adjustment" ? f.direction : undefined, amountPoisha: p, date: f.date, category: f.category.trim() || "General", description: f.description.trim(), attachmentRef: f.attachmentRef || undefined, clientRequestId: reqId.current });
  }

  if (sum.isLoading) return <PageSkeleton />;
  if (sum.isError || !sum.data) return <ErrorState message={errMsg(sum.error)} onRetry={() => sum.refetch()} />;
  const s = sum.data;

  return (
    <>
      <PageHeader
        title="Mess fund"
        subtitle="Shared fund — separate from individual member balances."
        actions={
          <>
            <MonthPicker value={month || new Date().toISOString().slice(0, 7)} onChange={(m) => { setMonth(m); setPage(1); }} />
            {month && <Button variant="ghost" onClick={() => { setMonth(""); setPage(1); }}>All time</Button>}
            {staff && <Button onClick={() => setOpen(true)}><Plus className="h-4 w-4" /> Add transaction</Button>}
          </>
        }
      />
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="Available fund" value={<Money poisha={s.availablePoisha} signed />} tone={s.availablePoisha < 0 ? "danger" : "success"} hint="Opening + income − expenses" />
        <Stat label="Opening balance" value={<Money poisha={s.openingPoisha} />} />
        <Stat label="Total contributions" value={<Money poisha={s.totalContributionsPoisha} />} />
        <Stat label="Total expenses" value={<Money poisha={s.totalExpensesPoisha} />} />
        {month && <Stat label={`Income ${month}`} value={<Money poisha={s.monthIncomePoisha} />} />}
        {month && <Stat label={`Expense ${month}`} value={<Money poisha={s.monthExpensePoisha} />} />}
      </div>
      <div className="mt-4 grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader title="Month-wise income & expense" />
          <CardBody>{s.series.length ? <ExpenseChart data={s.series} /> : <Empty title="No transactions yet" />}</CardBody>
        </Card>
        <Card>
          <CardHeader title="Category-wise expense" />
          <CardBody>
            {s.byCategory.length === 0 ? <Empty title="No expenses" /> : (
              <ul className="divide-y divide-border">
                {s.byCategory.map((c: Any) => <li key={c.category} className="flex justify-between py-2 text-sm"><span>{c.category}</span><Money poisha={c.totalPoisha} /></li>)}
              </ul>
            )}
          </CardBody>
        </Card>
      </div>
      <Card className="mt-4">
        <CardHeader title="Fund ledger" />
        <CardBody>
          {tx.isLoading ? <PageSkeleton /> : !tx.data?.items.length ? <Empty title="No transactions" /> : (
            <>
              <Table>
                <thead><tr><Th>Date</Th><Th>Type</Th><Th>Category</Th><Th>Description</Th><Th>By</Th><Th className="text-right">Amount</Th></tr></thead>
                <tbody>
                  {(tx.data.items as Any[]).map((t) => (
                    <tr key={t._id}>
                      <Td>{t.date}</Td>
                      <Td><Badge tone={t.direction === "in" ? "green" : "orange"}>{t.type}</Badge></Td>
                      <Td>{t.category}</Td>
                      <Td>{t.description}</Td>
                      <Td className="text-muted">{t.createdByName}</Td>
                      <Td className={`text-right font-semibold ${t.direction === "in" ? "text-success" : ""}`}>{t.direction === "in" ? "+" : "−"}<Money poisha={t.amountPoisha} /></Td>
                    </tr>
                  ))}
                </tbody>
              </Table>
              <Pager page={page} total={tx.data.total} limit={20} onPage={setPage} />
            </>
          )}
        </CardBody>
      </Card>

      <Modal open={open} onOpenChange={setOpen} title="Add fund transaction">
        <div className="space-y-3">
          <Field label="Type">
            <Select value={f.type} onChange={(e) => setF({ ...f, type: e.target.value })}>
              <option value="opening">Opening balance</option>
              <option value="contribution">Fund contribution</option>
              <option value="income">General income</option>
              <option value="expense">Expense</option>
              <option value="refund">Refund (money out)</option>
              <option value="adjustment">Adjustment</option>
            </Select>
          </Field>
          {f.type === "adjustment" && <Field label="Direction"><Select value={f.direction} onChange={(e) => setF({ ...f, direction: e.target.value })}><option value="in">Money in</option><option value="out">Money out</option></Select></Field>}
          <div className="grid grid-cols-2 gap-3">
            <Field label="Amount (৳)"><Input inputMode="decimal" value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} /></Field>
            <Field label="Date"><Input type="date" value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} /></Field>
          </div>
          <Field label="Category"><Input list="fund-cats" value={f.category} onChange={(e) => setF({ ...f, category: e.target.value })} maxLength={60} /><datalist id="fund-cats">{EXPENSE_CATEGORIES.map((c) => <option key={c} value={c} />)}</datalist></Field>
          <Field label="Description"><Input value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} maxLength={300} /></Field>
          <Field label="Attachment reference (optional)" hint="Link or note for a receipt; file upload is not enabled."><Input value={f.attachmentRef} onChange={(e) => setF({ ...f, attachmentRef: e.target.value })} maxLength={300} /></Field>
          <Button className="w-full" loading={save.isPending} onClick={submit}>Save transaction</Button>
        </div>
      </Modal>
    </>
  );
}
