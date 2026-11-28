"use client";

import { useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus, Undo2 } from "lucide-react";
import { toast } from "sonner";
import { api, errMsg } from "@/lib/client-api";
import { isStaffRole, useMe, useMembers } from "@/hooks/use-me";
import { newRequestId } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Card, CardBody, CardHeader, Stat } from "@/components/ui/card";
import { Field, Input, Select, Textarea } from "@/components/ui/form";
import { Badge, Empty, ErrorState, PageHeader, PageSkeleton, Pager, Table, Td, Th } from "@/components/ui/misc";
import { Modal } from "@/components/ui/dialog";
import { Money, MonthPicker, parseBdtToPoisha } from "@/components/shared/format";

/* eslint-disable @typescript-eslint/no-explicit-any */
type Any = any;
const METHODS = ["cash", "bkash", "nagad", "bank", "other"] as const;
const today = () => new Date().toLocaleDateString("en-CA");

export default function PaymentsPage() {
  const me = useMe();
  const staff = isStaffRole(me.data?.user.role);
  const members = useMembers();
  const qc = useQueryClient();
  const [page, setPage] = useState(1);
  const [month, setMonth] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [memberFilter, setMemberFilter] = useState("");
  const [open, setOpen] = useState(false);
  const [reverseId, setReverseId] = useState<string | null>(null);
  const [reverseReason, setReverseReason] = useState("");
  // one request id per form-open => double-submits are idempotent on the server
  const reqId = useRef(newRequestId());
  const [f, setF] = useState({ type: "deposit", memberUid: "", amount: "", date: today(), method: "cash", reference: "", notes: "", direction: "credit" });

  const qs = new URLSearchParams({ page: String(page), limit: "20" });
  if (month) qs.set("month", month);
  if (from) qs.set("from", from);
  if (to) qs.set("to", to);
  if (memberFilter) qs.set("memberUid", memberFilter);

  const list = useQuery({ queryKey: ["payments", qs.toString()], queryFn: () => api<Any>(`/api/payments?${qs}`) });
  const bal = useQuery({ queryKey: ["balances"], queryFn: () => api<Any>("/api/balances") });

  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ["payments"] });
    void qc.invalidateQueries({ queryKey: ["balances"] });
    void qc.invalidateQueries({ queryKey: ["dashboard"] });
  };

  const save = useMutation({
    mutationFn: (b: unknown) => api<Any>("/api/payments", { method: "POST", body: b }),
    onSuccess: (r) => {
      toast.success(r.duplicate ? "Already recorded" : "Saved");
      setOpen(false);
      reqId.current = newRequestId();
      setF((s) => ({ ...s, amount: "", reference: "", notes: "" }));
      refresh();
    },
    onError: (e) => toast.error(errMsg(e)),
  });
  const reverse = useMutation({
    mutationFn: (v: { id: string; reason: string }) => api(`/api/payments/${v.id}`, { method: "POST", body: { reason: v.reason } }),
    onSuccess: () => {
      toast.success("Entry reversed");
      setReverseId(null);
      setReverseReason("");
      refresh();
    },
    onError: (e) => toast.error(errMsg(e)),
  });

  function submit() {
    const p = parseBdtToPoisha(f.amount);
    if (!f.memberUid) return toast.error("Select a member");
    if (p == null || p <= 0) return toast.error("Enter a valid amount (up to 2 decimals)");
    save.mutate({
      type: f.type,
      memberUid: f.memberUid,
      amountPoisha: p,
      paymentDate: f.date,
      method: f.type === "deposit" ? f.method : undefined,
      reference: f.reference || undefined,
      notes: f.notes || undefined,
      direction: f.type === "adjustment" ? f.direction : undefined,
      clientRequestId: reqId.current,
    });
  }

  if (me.isLoading) return <PageSkeleton />;
  const mine = bal.data?.rows?.[0];
  const rows: Any[] = list.data?.items ?? [];

  return (
    <>
      <PageHeader
        title="Payments & balances"
        actions={staff ? <Button onClick={() => setOpen(true)}><Plus className="h-4 w-4" /> Add entry</Button> : undefined}
      />

      {!staff && mine && (
        <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-5">
          <Stat label="Total deposited" value={<Money poisha={mine.depositsPoisha} />} />
          <Stat label="Meal charges" value={<Money poisha={mine.chargesPoisha} />} />
          <Stat label="Other dues" value={<Money poisha={mine.duesPoisha} />} />
          <Stat label="Refunds" value={<Money poisha={mine.refundsPoisha} />} />
          <Stat label="Balance" value={<Money poisha={mine.balancePoisha} signed />} tone={mine.balancePoisha < 0 ? "danger" : "success"} hint={mine.balancePoisha < 0 ? "Outstanding dues" : "Available credit"} />
        </div>
      )}

      {staff && (
        <Card className="mb-4">
          <CardHeader title="Member balances" />
          <CardBody>
            {bal.isLoading ? <PageSkeleton /> : bal.isError ? <ErrorState message={errMsg(bal.error)} onRetry={() => bal.refetch()} /> : (
              <Table>
                <thead><tr><Th>Member</Th><Th className="text-right">Deposits</Th><Th className="text-right">Charges</Th><Th className="text-right">Dues</Th><Th className="text-right">Refunds</Th><Th className="text-right">Balance</Th></tr></thead>
                <tbody>
                  {(bal.data?.rows as Any[]).map((r) => (
                    <tr key={r.uid}>
                      <Td className="font-medium">{r.name} {r.level !== "ok" && <Badge tone={r.level === "negative" ? "red" : "yellow"}>{r.level}</Badge>}</Td>
                      <Td className="text-right"><Money poisha={r.depositsPoisha} /></Td>
                      <Td className="text-right"><Money poisha={r.chargesPoisha} /></Td>
                      <Td className="text-right"><Money poisha={r.duesPoisha} /></Td>
                      <Td className="text-right"><Money poisha={r.refundsPoisha} /></Td>
                      <Td className="text-right font-semibold"><Money poisha={r.balancePoisha} signed /></Td>
                    </tr>
                  ))}
                </tbody>
              </Table>
            )}
          </CardBody>
        </Card>
      )}

      <Card>
        <CardHeader title="Deposit history" />
        <CardBody>
          <div className="mb-3 grid gap-2 sm:grid-cols-4">
            <MonthPicker value={month || new Date().toISOString().slice(0, 7)} onChange={(m) => { setMonth(m); setPage(1); }} />
            <Input type="date" aria-label="From" value={from} onChange={(e) => { setFrom(e.target.value); setPage(1); }} />
            <Input type="date" aria-label="To" value={to} onChange={(e) => { setTo(e.target.value); setPage(1); }} />
            {staff ? (
              <Select aria-label="Member" value={memberFilter} onChange={(e) => { setMemberFilter(e.target.value); setPage(1); }}>
                <option value="">All members</option>
                {members.data?.map((m) => <option key={m.uid} value={m.uid}>{m.name}</option>)}
              </Select>
            ) : <Button variant="outline" onClick={() => { setMonth(""); setFrom(""); setTo(""); setPage(1); }}>Clear filters</Button>}
          </div>
          {list.isLoading ? <PageSkeleton /> : list.isError ? <ErrorState message={errMsg(list.error)} onRetry={() => list.refetch()} /> : rows.length === 0 ? <Empty title="No payments found" hint="Try different filters." /> : (
            <>
              <p className="mb-2 text-sm text-muted">Total deposited in view: <strong className="text-foreground"><Money poisha={list.data.totalDepositedPoisha} /></strong></p>
              <Table>
                <thead><tr><Th>Date</Th>{staff && <Th>Member</Th>}<Th>Method</Th><Th>Reference</Th><Th className="text-right">Amount</Th>{staff && <Th />}</tr></thead>
                <tbody>
                  {rows.map((r) => (
                    <tr key={r._id} className={r.reversed ? "opacity-60" : ""}>
                      <Td>{r.paymentDate}</Td>
                      {staff && <Td>{r.memberName}</Td>}
                      <Td className="uppercase">{r.method}</Td>
                      <Td>{r.reference ?? "—"}{r.reversed && <Badge tone="red" className="ml-2">reversed</Badge>}</Td>
                      <Td className="text-right font-semibold"><Money poisha={r.amountPoisha} /></Td>
                      {staff && <Td>{!r.reversed && <Button size="sm" variant="ghost" aria-label="Reverse payment" onClick={() => setReverseId(r._id)}><Undo2 className="h-4 w-4" /></Button>}</Td>}
                    </tr>
                  ))}
                </tbody>
              </Table>
              <Pager page={page} total={list.data.total} limit={20} onPage={setPage} />
            </>
          )}
          {(list.data?.other?.length ?? 0) > 0 && (
            <>
              <h3 className="mb-2 mt-5 text-sm font-semibold">Refunds, dues & adjustments</h3>
              <Table>
                <thead><tr><Th>Date</Th>{staff && <Th>Member</Th>}<Th>Type</Th><Th>Note</Th><Th className="text-right">Effect on balance</Th>{staff && <Th />}</tr></thead>
                <tbody>
                  {(list.data.other as Any[]).map((o) => (
                    <tr key={o._id}>
                      <Td>{o.date}</Td>
                      {staff && <Td>{o.memberName}</Td>}
                      <Td className="capitalize">{o.bucket}{o.kind === "reversal" && <Badge tone="red" className="ml-2">reversal</Badge>}</Td>
                      <Td>{o.note ?? "—"}</Td>
                      <Td className="text-right"><Money poisha={o.effectPoisha} signed /></Td>
                      {staff && <Td>{o.kind === "entry" && <Button size="sm" variant="ghost" aria-label="Reverse entry" onClick={() => setReverseId(o._id)}><Undo2 className="h-4 w-4" /></Button>}</Td>}
                    </tr>
                  ))}
                </tbody>
              </Table>
            </>
          )}
        </CardBody>
      </Card>

      <Modal open={open} onOpenChange={setOpen} title="Add ledger entry" description="Deposits are recorded per member. Submitting twice never creates a duplicate.">
        <div className="space-y-3">
          <Field label="Type">
            <Select value={f.type} onChange={(e) => setF({ ...f, type: e.target.value })}>
              <option value="deposit">Deposit (payment received)</option>
              <option value="refund">Refund to member</option>
              <option value="due">Other due / charge</option>
              <option value="adjustment">Adjustment</option>
            </Select>
          </Field>
          <Field label="Member">
            <Select value={f.memberUid} onChange={(e) => setF({ ...f, memberUid: e.target.value })}>
              <option value="">Select member…</option>
              {members.data?.filter((m) => m.status === "active").map((m) => <option key={m.uid} value={m.uid}>{m.name}</option>)}
            </Select>
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Amount (৳)"><Input inputMode="decimal" value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} placeholder="1000" /></Field>
            <Field label="Date"><Input type="date" value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} /></Field>
          </div>
          {f.type === "deposit" && (
            <div className="grid grid-cols-2 gap-3">
              <Field label="Method"><Select value={f.method} onChange={(e) => setF({ ...f, method: e.target.value })}>{METHODS.map((m) => <option key={m} value={m}>{m}</option>)}</Select></Field>
              <Field label="Transaction ref (optional)"><Input value={f.reference} onChange={(e) => setF({ ...f, reference: e.target.value })} maxLength={80} /></Field>
            </div>
          )}
          {f.type === "adjustment" && (
            <Field label="Direction"><Select value={f.direction} onChange={(e) => setF({ ...f, direction: e.target.value })}><option value="credit">Credit (increase balance)</option><option value="debit">Debit (decrease balance)</option></Select></Field>
          )}
          <Field label="Notes"><Textarea value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} maxLength={300} /></Field>
          <Button className="w-full" loading={save.isPending} onClick={submit}>Save</Button>
        </div>
      </Modal>

      <Modal open={!!reverseId} onOpenChange={(o) => !o && setReverseId(null)} title="Reverse this entry?" description="The original stays in history; a reversing entry is added and audited.">
        <div className="space-y-3">
          <Field label="Reason"><Input value={reverseReason} onChange={(e) => setReverseReason(e.target.value)} maxLength={300} /></Field>
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => setReverseId(null)}>Cancel</Button>
            <Button variant="danger" loading={reverse.isPending} onClick={() => reverseReason.trim().length < 3 ? toast.error("Enter a reason") : reverse.mutate({ id: reverseId!, reason: reverseReason.trim() })}>Reverse</Button>
          </div>
        </div>
      </Modal>
    </>
  );
}
