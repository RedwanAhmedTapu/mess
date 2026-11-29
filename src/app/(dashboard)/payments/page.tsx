"use client";

import { useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowDownLeft, Info, Plus, Receipt, RotateCcw, SlidersHorizontal, Undo2 } from "lucide-react";
import { toast } from "sonner";
import { api, errMsg } from "@/lib/client-api";
import { isStaffRole, useMe, useMembers } from "@/hooks/use-me";
import { cn, newRequestId } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Card, CardBody, CardHeader, Stat } from "@/components/ui/card";
import { Field, Input, Select, Textarea } from "@/components/ui/form";
import { Badge, Empty, ErrorState, PageHeader, PageSkeleton, Pager, Table, Td, Th } from "@/components/ui/misc";
import { Modal } from "@/components/ui/dialog";
import { Money, MonthPicker, parseBdtToPoisha } from "@/components/shared/format";
import { useI18n } from "@/lib/i18n";

/* eslint-disable @typescript-eslint/no-explicit-any */
type Any = any;
const METHODS = ["cash", "bkash", "nagad", "bank", "other"] as const;
const today = () => new Date().toLocaleDateString("en-CA");

type EntryType = "deposit" | "refund" | "due" | "adjustment";

const ENTRY_TYPES: {
  value: EntryType;
  label: string;
  labelBn: string;
  sub: string;
  subBn: string;
  effect: string;
  effectBn: string;
  tone: "green" | "red" | "blue";
  when: string;
  whenBn: string;
  example: string;
  exampleBn: string;
  icon: typeof ArrowDownLeft;
}[] = [
  {
    value: "deposit",
    label: "Deposit",
    labelBn: "জমা (Deposit)",
    sub: "Payment received",
    subBn: "টাকা জমা নেওয়া",
    effect: "+ Balance",
    effectBn: "+ ব্যালেন্স",
    tone: "green",
    when: "Use when a member pays money into the mess (Cash, bKash, Nagad, or Bank). Sends a payment receipt notification.",
    whenBn: "মেম্বার যখন মেসে টাকা জমা দেন (Cash, bKash, Nagad বা Bank)। এটি সেভ করলে মেম্বারের কাছে নোটিফিকেশন/ইমেইল যায়।",
    example: "Example: Member deposits ৳2,000 for monthly meal expenses.",
    exampleBn: "উদাহরণ: মেম্বার মাসের খাবারের জন্য ২,০০০ টাকা জমা দিল।",
    icon: ArrowDownLeft,
  },
  {
    value: "refund",
    label: "Refund to member",
    labelBn: "রিফান্ড (ক্রেডিট)",
    sub: "Credit back to account",
    subBn: "অ্যাকাউন্টে ফেরত যোগ",
    effect: "+ Balance",
    effectBn: "+ ব্যালেন্স",
    tone: "green",
    when: "Use when crediting money back to a member's mess balance (e.g. reversing an overcharge or reimbursing a mess purchase).",
    whenBn: "মেম্বারের অ্যাকাউন্টে টাকা ফেরত যোগ করতে (যেমন অতিরিক্ত চার্জ ফেরত দেওয়া বা মেসের খরচের টাকা ব্যালেন্সে যোগ করা)।",
    example: "Note: Increases balance (+). For cash-out when a member leaves, use Adjustment → Debit.",
    exampleBn: "নোট: এটি ব্যালেন্স বাড়ায় (+)। মেম্বার চলে যাওয়ার সময় নগদ টাকা ফেরত দিয়ে ব্যালেন্স কমাতে Adjustment → Debit ব্যবহার করুন।",
    icon: RotateCcw,
  },
  {
    value: "due",
    label: "Other due / charge",
    labelBn: "অন্যান্য পাওনা / চার্জ",
    sub: "Extra bill or fee",
    subBn: "মিল ছাড়া বাড়তি বিল",
    effect: "− Balance",
    effectBn: "− ব্যালেন্স",
    tone: "red",
    when: "Use when adding a non-meal charge or bill to a member's account.",
    whenBn: "মিল খরচ ছাড়াও মেম্বারের ওপর অন্য কোনো বিল বা চার্জ বসাতে হলে এটি ব্যবহার করুন।",
    example: "Example: Maid bill, Wi-Fi/utility share, guest meal charge, or fine.",
    exampleBn: "উদাহরণ: বুয়া বিল, গ্যাস/ওয়াইফাই বিল, গেস্ট মিল বা জরিমানা।",
    icon: Receipt,
  },
  {
    value: "adjustment",
    label: "Adjustment",
    labelBn: "সমন্বয় (Adjustment)",
    sub: "Manual balance fix",
    subBn: "হিসাব সমন্বয়",
    effect: "± Credit / Debit",
    effectBn: "± ক্রেডিট / ডেবিট",
    tone: "blue",
    when: "Use for special balance corrections, carrying forward an opening balance, or settling cash-out.",
    whenBn: "আগের মাসের ব্যালেন্স যোগ, মেম্বার চলে গেলে নগদ ফেরত (Cash-out), বা বিশেষ হিসাব সমন্বয় করতে এটি ব্যবহার করুন।",
    example: "Choose Credit (+) to add balance, or Debit (−) to deduct balance.",
    exampleBn: "ব্যালেন্স বাড়াতে Credit (+) আর কমাতে Debit (−) নির্বাচন করুন।",
    icon: SlidersHorizontal,
  },
];

export default function PaymentsPage() {
  const { tr } = useI18n();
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
  const [hoveredType, setHoveredType] = useState<EntryType | null>(null);
  const [reverseId, setReverseId] = useState<string | null>(null);
  const [reverseReason, setReverseReason] = useState("");
  // one request id per form-open => double-submits are idempotent on the server
  const reqId = useRef(newRequestId());
  const [f, setF] = useState<{
    type: EntryType;
    memberUid: string;
    amount: string;
    date: string;
    method: string;
    reference: string;
    notes: string;
    direction: "credit" | "debit";
  }>({ type: "deposit", memberUid: "", amount: "", date: today(), method: "cash", reference: "", notes: "", direction: "credit" });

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
      toast.success(r.duplicate ? tr("Already recorded", "ইতিমধ্যেই সংরক্ষিত আছে") : tr("Saved", "সংরক্ষিত হয়েছে"));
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
      toast.success(tr("Entry reversed", "এন্ট্রি বাতিল করা হয়েছে"));
      setReverseId(null);
      setReverseReason("");
      refresh();
    },
    onError: (e) => toast.error(errMsg(e)),
  });

  function submit() {
    const p = parseBdtToPoisha(f.amount);
    if (!f.memberUid) return toast.error(tr("Select a member", "একজন সদস্য নির্বাচন করুন"));
    if (p == null || p <= 0) return toast.error(tr("Enter a valid amount (up to 2 decimals)", "সঠিক পরিমাণ লিখুন (সর্বোচ্চ ২ দশমিক)"));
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
        title={tr("Payments & balances", "পেমেন্ট ও ব্যালেন্স")}
        actions={staff ? <Button onClick={() => setOpen(true)}><Plus className="h-4 w-4" /> {tr("Add entry", "এন্ট্রি যোগ করুন")}</Button> : undefined}
      />

      {!staff && mine && (
        <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-5">
          <Stat label={tr("Total deposited", "মোট জমা")} value={<Money poisha={mine.depositsPoisha} />} />
          <Stat label={tr("Meal charges", "মিল চার্জ")} value={<Money poisha={mine.chargesPoisha} />} />
          <Stat label={tr("Other dues", "অন্যান্য বকেয়া")} value={<Money poisha={mine.duesPoisha} />} />
          <Stat label={tr("Refunds", "রিফান্ড")} value={<Money poisha={mine.refundsPoisha} />} />
          <Stat label={tr("Balance", "ব্যালেন্স")} value={<Money poisha={mine.balancePoisha} signed />} tone={mine.balancePoisha < 0 ? "danger" : "success"} hint={mine.balancePoisha < 0 ? tr("Outstanding dues", "বকেয়া আছে") : tr("Available credit", "উপলব্ধ ব্যালেন্স")} />
        </div>
      )}

      {staff && (
        <Card className="mb-4">
          <CardHeader title={tr("Member balances", "সদস্যদের ব্যালেন্স")} />
          <CardBody>
            {bal.isLoading ? <PageSkeleton /> : bal.isError ? <ErrorState message={errMsg(bal.error)} onRetry={() => bal.refetch()} /> : (
              <Table>
                <thead><tr><Th>{tr("Member", "সদস্য")}</Th><Th className="text-right">{tr("Deposits", "জমা")}</Th><Th className="text-right">{tr("Charges", "চার্জ")}</Th><Th className="text-right">{tr("Dues", "বকেয়া")}</Th><Th className="text-right">{tr("Refunds", "রিফান্ড")}</Th><Th className="text-right">{tr("Balance", "ব্যালেন্স")}</Th></tr></thead>
                <tbody>
                  {(bal.data?.rows as Any[]).map((r) => (
                    <tr key={r.uid}>
                      <Td className="font-medium">{r.name} {r.level !== "ok" && <Badge tone={r.level === "negative" ? "red" : "yellow"}>{r.level === "negative" ? tr("negative", "ঋণাত্মক") : tr("low", "কম")}</Badge>}</Td>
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
        <CardHeader title={tr("Deposit history", "জমার ইতিহাস")} />
        <CardBody>
          <div className="mb-3 grid gap-2 sm:grid-cols-4">
            <MonthPicker value={month || new Date().toISOString().slice(0, 7)} onChange={(m) => { setMonth(m); setPage(1); }} />
            <Input type="date" aria-label={tr("From", "শুরু")} value={from} onChange={(e) => { setFrom(e.target.value); setPage(1); }} />
            <Input type="date" aria-label={tr("To", "শেষ")} value={to} onChange={(e) => { setTo(e.target.value); setPage(1); }} />
            {staff ? (
              <Select aria-label={tr("Member", "সদস্য")} value={memberFilter} onChange={(e) => { setMemberFilter(e.target.value); setPage(1); }}>
                <option value="">{tr("All members", "সব সদস্য")}</option>
                {members.data?.map((m) => <option key={m.uid} value={m.uid}>{m.name}</option>)}
              </Select>
            ) : <Button variant="outline" onClick={() => { setMonth(""); setFrom(""); setTo(""); setPage(1); }}>{tr("Clear filters", "ফিল্টার মুছুন")}</Button>}
          </div>
          {list.isLoading ? <PageSkeleton /> : list.isError ? <ErrorState message={errMsg(list.error)} onRetry={() => list.refetch()} /> : rows.length === 0 ? <Empty title={tr("No payments found", "কোনো পেমেন্ট পাওয়া যায়নি")} hint={tr("Try different filters.", "অন্য ফিল্টার দিয়ে চেষ্টা করুন।")} /> : (
            <>
              <p className="mb-2 text-sm text-muted">{tr("Total deposited in view:", "এই তালিকায় মোট জমা:")} <strong className="text-foreground"><Money poisha={list.data.totalDepositedPoisha} /></strong></p>
              <Table>
                <thead><tr><Th>{tr("Date", "তারিখ")}</Th>{staff && <Th>{tr("Member", "সদস্য")}</Th>}<Th>{tr("Method", "মাধ্যম")}</Th><Th>{tr("Reference", "রেফারেন্স")}</Th><Th className="text-right">{tr("Amount", "পরিমাণ")}</Th>{staff && <Th />}</tr></thead>
                <tbody>
                  {rows.map((r) => (
                    <tr key={r._id} className={r.reversed ? "opacity-60" : ""}>
                      <Td>{r.paymentDate}</Td>
                      {staff && <Td>{r.memberName}</Td>}
                      <Td className="uppercase">{r.method}</Td>
                      <Td>{r.reference ?? "—"}{r.reversed && <Badge tone="red" className="ml-2">{tr("reversed", "বাতিল")}</Badge>}</Td>
                      <Td className="text-right font-semibold"><Money poisha={r.amountPoisha} /></Td>
                      {staff && <Td>{!r.reversed && <Button size="sm" variant="ghost" aria-label={tr("Reverse payment", "পেমেন্ট বাতিল করুন")} onClick={() => setReverseId(r._id)}><Undo2 className="h-4 w-4" /></Button>}</Td>}
                    </tr>
                  ))}
                </tbody>
              </Table>
              <Pager page={page} total={list.data.total} limit={20} onPage={setPage} />
            </>
          )}
          {(list.data?.other?.length ?? 0) > 0 && (
            <>
              <h3 className="mb-2 mt-5 text-sm font-semibold">{tr("Refunds, dues & adjustments", "রিফান্ড, বকেয়া ও সমন্বয়")}</h3>
              <Table>
                <thead><tr><Th>{tr("Date", "তারিখ")}</Th>{staff && <Th>{tr("Member", "সদস্য")}</Th>}<Th>{tr("Type", "ধরন")}</Th><Th>{tr("Note", "নোট")}</Th><Th className="text-right">{tr("Effect on balance", "ব্যালেন্সে প্রভাব")}</Th>{staff && <Th />}</tr></thead>
                <tbody>
                  {(list.data.other as Any[]).map((o) => (
                    <tr key={o._id}>
                      <Td>{o.date}</Td>
                      {staff && <Td>{o.memberName}</Td>}
                      <Td className="capitalize">{o.bucket}{o.kind === "reversal" && <Badge tone="red" className="ml-2">{tr("reversal", "বাতিল")}</Badge>}</Td>
                      <Td>{o.note ?? "—"}</Td>
                      <Td className="text-right"><Money poisha={o.effectPoisha} signed /></Td>
                      {staff && <Td>{o.kind === "entry" && <Button size="sm" variant="ghost" aria-label={tr("Reverse entry", "এন্ট্রি বাতিল করুন")} onClick={() => setReverseId(o._id)}><Undo2 className="h-4 w-4" /></Button>}</Td>}
                    </tr>
                  ))}
                </tbody>
              </Table>
            </>
          )}
        </CardBody>
      </Card>

      <Modal open={open} onOpenChange={(o) => { setOpen(o); if (!o) setHoveredType(null); }} title={tr("Add ledger entry", "নতুন লেজার এন্ট্রি")} description={tr("Hover any entry type to see when to use it. Submitting twice never creates a duplicate.", "কখন কোনটি ব্যবহার করবেন দেখতে অপশনের ওপর মাউস রাখুন।")}>
        <div className="space-y-3">
          <div>
            <span className="mb-1.5 block text-xs font-medium text-foreground">{tr("Entry type", "এন্ট্রির ধরন")}</span>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2" role="radiogroup" aria-label={tr("Entry type", "এন্ট্রির ধরন")}>
              {ENTRY_TYPES.map((t) => {
                const Icon = t.icon;
                const active = f.type === t.value;
                const previewed = hoveredType === t.value;
                return (
                  <button
                    key={t.value}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    onClick={() => setF({ ...f, type: t.value })}
                    onMouseEnter={() => setHoveredType(t.value)}
                    onMouseLeave={() => setHoveredType(null)}
                    onFocus={() => setHoveredType(t.value)}
                    onBlur={() => setHoveredType(null)}
                    className={cn(
                      "flex items-start gap-2.5 rounded-xl border p-2.5 text-left transition-all",
                      active
                        ? "border-primary bg-primary-soft/60 ring-1 ring-primary"
                        : previewed
                          ? "border-primary/50 bg-gray-50"
                          : "border-border bg-surface hover:border-gray-300 hover:bg-gray-50/70",
                    )}
                  >
                    <span
                      className={cn(
                        "mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg",
                        active ? "bg-primary text-white" : "bg-gray-100 text-muted",
                      )}
                      aria-hidden
                    >
                      <Icon className="h-3.5 w-3.5" />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="flex items-center justify-between gap-1.5">
                        <span className="truncate text-xs font-semibold text-foreground">{tr(t.label, t.labelBn)}</span>
                        <Badge tone={t.tone} className="shrink-0 text-[10px]">{tr(t.effect, t.effectBn)}</Badge>
                      </span>
                      <span className="mt-0.5 block truncate text-[11px] text-muted">{tr(t.sub, t.subBn)}</span>
                    </span>
                  </button>
                );
              })}
            </div>

            {(() => {
              const info = ENTRY_TYPES.find((t) => t.value === (hoveredType ?? f.type)) ?? ENTRY_TYPES[0];
              const isHovering = hoveredType !== null && hoveredType !== f.type;
              return (
                <div className="mt-2 rounded-xl border border-border bg-background/80 p-2.5 text-xs transition-colors">
                  <div className="flex items-center gap-1.5 font-semibold text-foreground">
                    <Info className="h-3.5 w-3.5 shrink-0 text-primary" aria-hidden />
                    <span>
                      {isHovering ? `${tr("Preview", "প্রিভিউ")}: ${tr(info.label, info.labelBn)}` : `${tr("Selected", "নির্বাচিত")}: ${tr(info.label, info.labelBn)}`}
                    </span>
                    <Badge tone={info.tone} className="ml-auto text-[10px]">{tr(info.effect, info.effectBn)}</Badge>
                  </div>
                  <p className="mt-1 leading-relaxed text-foreground/90">{tr(info.when, info.whenBn)}</p>
                  <p className="mt-1 text-[11px] text-muted">{tr(info.example, info.exampleBn)}</p>
                </div>
              );
            })()}
          </div>

          <Field label={tr("Member", "সদস্য")}>
            <Select value={f.memberUid} onChange={(e) => setF({ ...f, memberUid: e.target.value })}>
              <option value="">{tr("Select member…", "সদস্য নির্বাচন করুন…")}</option>
              {members.data?.filter((m) => m.status === "active").map((m) => <option key={m.uid} value={m.uid}>{m.name}</option>)}
            </Select>
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label={tr("Amount (৳)", "পরিমাণ (৳)")}><Input inputMode="decimal" value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} placeholder="1000" /></Field>
            <Field label={tr("Date", "তারিখ")}><Input type="date" value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} /></Field>
          </div>
          {f.type === "deposit" && (
            <div className="grid grid-cols-2 gap-3">
              <Field label={tr("Method", "মাধ্যম")}><Select value={f.method} onChange={(e) => setF({ ...f, method: e.target.value })}>{METHODS.map((m) => <option key={m} value={m}>{m}</option>)}</Select></Field>
              <Field label={tr("Transaction ref (optional)", "রেফারেন্স (ঐচ্ছিক)")}><Input value={f.reference} onChange={(e) => setF({ ...f, reference: e.target.value })} maxLength={80} /></Field>
            </div>
          )}
          {f.type === "adjustment" && (
            <div>
              <span className="mb-1 block text-xs font-medium text-foreground">{tr("Direction", "দিক")}</span>
              <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label={tr("Adjustment direction", "সমন্বয়ের দিক")}>
                <button
                  type="button"
                  role="radio"
                  aria-checked={f.direction === "credit"}
                  onClick={() => setF({ ...f, direction: "credit" })}
                  className={cn(
                    "rounded-xl border px-3 py-2 text-xs font-semibold transition-colors",
                    f.direction === "credit"
                      ? "border-success bg-green-50 text-green-700"
                      : "border-border bg-surface text-muted hover:bg-gray-50",
                  )}
                >
                  {tr("+ Credit (increase balance)", "+ ক্রেডিট (ব্যালেন্স বাড়বে)")}
                </button>
                <button
                  type="button"
                  role="radio"
                  aria-checked={f.direction === "debit"}
                  onClick={() => setF({ ...f, direction: "debit" })}
                  className={cn(
                    "rounded-xl border px-3 py-2 text-xs font-semibold transition-colors",
                    f.direction === "debit"
                      ? "border-danger bg-red-50 text-red-700"
                      : "border-border bg-surface text-muted hover:bg-gray-50",
                  )}
                >
                  {tr("− Debit (decrease balance)", "− ডেবিট (ব্যালেন্স কমবে)")}
                </button>
              </div>
            </div>
          )}
          <Field label={tr("Notes", "নোট")}><Textarea value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} maxLength={300} placeholder={tr("Optional note or reason…", "ঐচ্ছিক নোট বা কারণ…")} /></Field>
          <Button className="w-full" loading={save.isPending} onClick={submit}>{tr("Save", "সংরক্ষণ করুন")}</Button>
        </div>
      </Modal>

      <Modal open={!!reverseId} onOpenChange={(o) => !o && setReverseId(null)} title={tr("Reverse this entry?", "এই এন্ট্রি বাতিল করবেন?")} description={tr("The original stays in history; a reversing entry is added and audited.", "মূল এন্ট্রি ইতিহাসে থাকবে; একটি বিপরীত এন্ট্রি যোগ হবে।")}>
        <div className="space-y-3">
          <Field label={tr("Reason", "কারণ")}><Input value={reverseReason} onChange={(e) => setReverseReason(e.target.value)} maxLength={300} /></Field>
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => setReverseId(null)}>{tr("Cancel", "বাতিল")}</Button>
            <Button variant="danger" loading={reverse.isPending} onClick={() => reverseReason.trim().length < 3 ? toast.error(tr("Enter a reason", "একটি কারণ লিখুন")) : reverse.mutate({ id: reverseId!, reason: reverseReason.trim() })}>{tr("Reverse", "বাতিল করুন")}</Button>
          </div>
        </div>
      </Modal>
    </>
  );
}
