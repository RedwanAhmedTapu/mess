"use client";

import { useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { api, errMsg } from "@/lib/client-api";
import { isStaffRole, useMe } from "@/hooks/use-me";
import { newRequestId } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Card, CardBody, CardHeader, Stat } from "@/components/ui/card";
import { Field, Input, Select, Textarea } from "@/components/ui/form";
import { Badge, Empty, ErrorState, PageHeader, PageSkeleton, Pager, Table, Td, Th } from "@/components/ui/misc";
import { Modal } from "@/components/ui/dialog";
import { Money, MonthPicker, parseBdtToPoisha } from "@/components/shared/format";
import { EXPENSE_CATEGORIES } from "@/constants/bazar";

/* eslint-disable @typescript-eslint/no-explicit-any */
type Any = any;

export default function ExpensesPage() {
  const me = useMe();
  const staff = isStaffRole(me.data?.user.role);
  const qc = useQueryClient();
  const [month, setMonth] = useState(new Date().toISOString().slice(0, 7));
  const [category, setCategory] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [page, setPage] = useState(1);
  const [open, setOpen] = useState(false);
  const [voidId, setVoidId] = useState<string | null>(null);
  const [voidReason, setVoidReason] = useState("");
  const reqId = useRef(newRequestId());
  const [f, setF] = useState({ title: "", category: "Electricity", amount: "", date: new Date().toLocaleDateString("en-CA"), description: "", paidBy: "", paymentSource: "Mess fund", notes: "" });

  const qs = new URLSearchParams({ page: String(page), limit: "20" });
  if (from || to) { if (from) qs.set("from", from); if (to) qs.set("to", to); } else qs.set("month", month);
  if (category) qs.set("category", category);
  const q = useQuery({ queryKey: ["expenses", qs.toString()], queryFn: () => api<Any>(`/api/expenses?${qs}`) });

  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ["expenses"] });
    void qc.invalidateQueries({ queryKey: ["fund"] });
    void qc.invalidateQueries({ queryKey: ["fund-tx"] });
    void qc.invalidateQueries({ queryKey: ["dashboard"] });
  };
  const save = useMutation({
    mutationFn: (b: unknown) => api<Any>("/api/expenses", { method: "POST", body: b }),
    onSuccess: (r) => {
      toast.success(r.duplicate ? "Already recorded" : "Expense saved and posted to the fund");
      setOpen(false);
      reqId.current = newRequestId();
      setF((s) => ({ ...s, title: "", amount: "", description: "", notes: "" }));
      refresh();
    },
    onError: (e) => toast.error(errMsg(e)),
  });
  const del = useMutation({
    mutationFn: (v: { id: string; reason: string }) => api("/api/expenses", { method: "DELETE", body: v }),
    onSuccess: () => { toast.success("Expense voided"); setVoidId(null); setVoidReason(""); refresh(); },
    onError: (e) => toast.error(errMsg(e)),
  });

  function submit() {
    const p = parseBdtToPoisha(f.amount);
    if (!f.title.trim()) return toast.error("Enter a title");
    if (p == null || p <= 0) return toast.error("Enter a valid amount");
    save.mutate({ title: f.title.trim(), category: f.category, amountPoisha: p, date: f.date, description: f.description || undefined, paidBy: f.paidBy || undefined, paymentSource: f.paymentSource || undefined, notes: f.notes || undefined, clientRequestId: reqId.current });
  }

  return (
    <>
      <PageHeader
        title="Expenses"
        subtitle="General mess expenses (rent, utilities…). Each expense posts once to the fund ledger."
        actions={<>
          <MonthPicker value={month} onChange={(m) => { setMonth(m); setFrom(""); setTo(""); setPage(1); }} />
          {staff && <Button onClick={() => setOpen(true)}><Plus className="h-4 w-4" /> Add expense</Button>}
        </>}
      />
      <div className="mb-3 grid gap-2 sm:grid-cols-3">
        <Select aria-label="Category" value={category} onChange={(e) => { setCategory(e.target.value); setPage(1); }}>
          <option value="">All categories</option>
          {EXPENSE_CATEGORIES.map((c) => <option key={c}>{c}</option>)}
        </Select>
        <Input type="date" aria-label="From" value={from} onChange={(e) => { setFrom(e.target.value); setPage(1); }} />
        <Input type="date" aria-label="To" value={to} onChange={(e) => { setTo(e.target.value); setPage(1); }} />
      </div>
      {q.isLoading ? <PageSkeleton /> : q.isError || !q.data ? <ErrorState message={errMsg(q.error)} onRetry={() => q.refetch()} /> : (
        <>
          <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
            <Stat label="Total in view" value={<Money poisha={q.data.totalPoisha} />} />
            {(q.data.byCategory as Any[]).slice(0, 3).map((c) => <Stat key={c.category} label={c.category} value={<Money poisha={c.totalPoisha} />} />)}
          </div>
          <Card>
            <CardHeader title="Expense list" />
            <CardBody>
              {q.data.items.length === 0 ? <Empty title="No expenses found" /> : (
                <>
                  <Table>
                    <thead><tr><Th>Date</Th><Th>Title</Th><Th>Category</Th><Th>Paid by</Th><Th>Source</Th><Th className="text-right">Amount</Th>{staff && <Th />}</tr></thead>
                    <tbody>
                      {(q.data.items as Any[]).map((e) => (
                        <tr key={e._id} className={e.voided ? "opacity-50" : ""}>
                          <Td>{e.date}</Td>
                          <Td className="font-medium">{e.title}{e.voided && <Badge tone="red" className="ml-2">voided</Badge>}</Td>
                          <Td>{e.category}</Td>
                          <Td>{e.paidBy ?? "—"}</Td>
                          <Td>{e.paymentSource ?? "—"}</Td>
                          <Td className="text-right font-semibold"><Money poisha={e.amountPoisha} /></Td>
                          {staff && <Td>{!e.voided && <Button size="sm" variant="ghost" aria-label="Void expense" onClick={() => setVoidId(e._id)}><Trash2 className="h-4 w-4" /></Button>}</Td>}
                        </tr>
                      ))}
                    </tbody>
                  </Table>
                  <Pager page={page} total={q.data.total} limit={20} onPage={setPage} />
                </>
              )}
            </CardBody>
          </Card>
        </>
      )}

      <Modal open={open} onOpenChange={setOpen} title="Add expense">
        <div className="space-y-3">
          <Field label="Title"><Input value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} maxLength={120} /></Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Category"><Select value={f.category} onChange={(e) => setF({ ...f, category: e.target.value })}>{EXPENSE_CATEGORIES.map((c) => <option key={c}>{c}</option>)}</Select></Field>
            <Field label="Amount (৳)"><Input inputMode="decimal" value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} /></Field>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Date"><Input type="date" value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} /></Field>
            <Field label="Paid by"><Input value={f.paidBy} onChange={(e) => setF({ ...f, paidBy: e.target.value })} maxLength={80} /></Field>
          </div>
          <Field label="Payment source"><Input value={f.paymentSource} onChange={(e) => setF({ ...f, paymentSource: e.target.value })} maxLength={80} /></Field>
          <Field label="Description"><Textarea value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} maxLength={300} /></Field>
          <Field label="Notes"><Input value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} maxLength={300} /></Field>
          <Button className="w-full" loading={save.isPending} onClick={submit}>Save expense</Button>
        </div>
      </Modal>
      <Modal open={!!voidId} onOpenChange={(o) => !o && setVoidId(null)} title="Void this expense?" description="The record is kept; a reversing entry returns the amount to the fund.">
        <div className="space-y-3">
          <Field label="Reason"><Input value={voidReason} onChange={(e) => setVoidReason(e.target.value)} maxLength={300} /></Field>
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => setVoidId(null)}>Cancel</Button>
            <Button variant="danger" loading={del.isPending} onClick={() => voidReason.trim().length < 3 ? toast.error("Enter a reason") : del.mutate({ id: voidId!, reason: voidReason.trim() })}>Void</Button>
          </div>
        </div>
      </Modal>
    </>
  );
}
