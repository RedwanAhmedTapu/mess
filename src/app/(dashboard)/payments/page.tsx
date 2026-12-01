"use client";

import Link from "next/link";
import { useMemo, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowDownLeft, Download, Info, Plus, Receipt, RotateCcw, SlidersHorizontal, Undo2 } from "lucide-react";
import { toast } from "sonner";
import { api, errMsg } from "@/lib/client-api";
import { isStaffRole, useMe, useMembers } from "@/hooks/use-me";
import { cn, newRequestId, thisMonthLocal } from "@/lib/utils";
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
    example: "Example: Maid bill, Wi-Fi/utility share, or fine.",
    exampleBn: "উদাহরণ: বুয়া বিল, গ্যাস/ওয়াইফাই বিল বা জরিমানা।",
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

  const [tab, setTab] = useState<"entries" | "summary" | "statement">("entries");
  const [page, setPage] = useState(1);
  const [month, setMonth] = useState(thisMonthLocal());
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [memberFilter, setMemberFilter] = useState("");
  const [open, setOpen] = useState(false);
  const [hoveredType, setHoveredType] = useState<EntryType | null>(null);
  const [reverseId, setReverseId] = useState<string | null>(null);
  const [reverseReason, setReverseReason] = useState("");

  // Matrix & statement state
  const [matrixMonth, setMatrixMonth] = useState(thisMonthLocal());
  const [cellDetail, setCellDetail] = useState<{ uid: string; name: string; month: string } | null>(null);
  const [stmtMonth, setStmtMonth] = useState(thisMonthLocal());
  const [stmtSearch, setStmtSearch] = useState("");
  const [stmtSort, setStmtSort] = useState<"name" | "closing" | "charge">("name");
  const [exporting, setExporting] = useState(false);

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
  if (month && !from && !to) qs.set("month", month);
  if (from) qs.set("from", from);
  if (to) qs.set("to", to);
  if (memberFilter) qs.set("memberUid", memberFilter);

  const list = useQuery({ queryKey: ["payments", qs.toString()], queryFn: () => api<Any>(`/api/payments?${qs}`), enabled: tab === "entries" });
  const bal = useQuery({ queryKey: ["balances"], queryFn: () => api<Any>("/api/balances"), enabled: tab === "entries" });
  const matrixQ = useQuery({ queryKey: ["payments-summary", matrixMonth], queryFn: () => api<Any>(`/api/payments/summary?month=${matrixMonth}`), enabled: staff && tab === "summary" });
  const cellQ = useQuery({
    queryKey: ["payments-cell", cellDetail?.uid, cellDetail?.month],
    queryFn: () => api<Any>(`/api/payments?memberUid=${cellDetail!.uid}&month=${cellDetail!.month}&limit=100`),
    enabled: !!cellDetail,
  });
  const stmtQ = useQuery({
    queryKey: ["statements", stmtMonth],
    queryFn: () => api<Any>(`/api/statements?month=${stmtMonth}`),
    enabled: tab === "statement",
  });

  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ["payments"] });
    void qc.invalidateQueries({ queryKey: ["payments-summary"] });
    void qc.invalidateQueries({ queryKey: ["balances"] });
    void qc.invalidateQueries({ queryKey: ["statements"] });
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

  async function exportStatement() {
    setExporting(true);
    try {
      const res = await fetch(`/api/reports/statement?month=${stmtMonth}`);
      if (!res.ok) throw new Error((await res.json().catch(() => null))?.message ?? "Export failed");
      const blob = await res.blob();
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = /filename="([^"]+)"/.exec(res.headers.get("Content-Disposition") ?? "")?.[1] ?? "statement.xlsx";
      a.click();
      URL.revokeObjectURL(a.href);
    } catch (e) {
      toast.error(errMsg(e));
    } finally {
      setExporting(false);
    }
  }

  const stmtRows = useMemo(() => {
    let rows: Any[] = stmtQ.data?.rows ?? [];
    if (stmtSearch.trim()) rows = rows.filter((r) => r.name.toLowerCase().includes(stmtSearch.trim().toLowerCase()));
    return [...rows].sort((a, b) =>
      stmtSort === "name" ? a.name.localeCompare(b.name) : stmtSort === "closing" ? b.closingBalancePoisha - a.closingBalancePoisha : b.minus.mealChargePoisha - a.minus.mealChargePoisha,
    );
  }, [stmtQ.data?.rows, stmtSearch, stmtSort]);

  if (me.isLoading) return <PageSkeleton />;
  const mine = bal.data?.rows?.[0];
  const rows: Any[] = list.data?.items ?? [];

  const tabs: [typeof tab, string][] = [
    ["entries", tr("Deposits & ledger", "জমা ও লেজার")],
    ...(staff ? ([["summary", tr("Monthly summary", "মাসিক সারসংক্ষেপ")]] as [typeof tab, string][]) : []),
    ["statement", tr("Monthly statement", "মাসিক বিবরণী (+/−)")],
  ];

  return (
    <>
      <PageHeader
        title={tr("Payments & balances", "পেমেন্ট ও ব্যালেন্স")}
        actions={staff ? <Button onClick={() => setOpen(true)}><Plus className="h-4 w-4" /> {tr("Add entry", "এন্ট্রি যোগ করুন")}</Button> : undefined}
      />

      <div className="mb-4 flex gap-2 overflow-x-auto" role="tablist">
        {tabs.map(([k, l]) => (
          <button
            key={k}
            role="tab"
            aria-selected={tab === k}
            onClick={() => setTab(k)}
            className={`whitespace-nowrap rounded-full px-4 py-1.5 text-sm font-medium ${tab === k ? "bg-primary text-white" : "border border-border bg-surface"}`}
          >
            {l}
          </button>
        ))}
      </div>

      {tab === "entries" && (
        <>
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
                          <Td className="font-medium">
                            <Link href={`/members/${r.uid}`} className="text-primary hover:underline">{r.name}</Link>{" "}
                            {r.level !== "ok" && <Badge tone={r.level === "negative" ? "red" : "yellow"}>{r.level === "negative" ? tr("negative", "ঋণাত্মক") : tr("low", "কম")}</Badge>}
                          </Td>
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
              <div className="mb-3 grid gap-2 sm:grid-cols-5">
                <MonthPicker value={month || thisMonthLocal()} onChange={(m) => { setMonth(m); setFrom(""); setTo(""); setPage(1); }} />
                <Input type="date" aria-label={tr("From", "শুরু")} value={from} onChange={(e) => { setFrom(e.target.value); setPage(1); }} />
                <Input type="date" aria-label={tr("To", "শেষ")} value={to} onChange={(e) => { setTo(e.target.value); setPage(1); }} />
                {staff && (
                  <Select aria-label={tr("Member", "সদস্য")} value={memberFilter} onChange={(e) => { setMemberFilter(e.target.value); setPage(1); }}>
                    <option value="">{tr("All members", "সব সদস্য")}</option>
                    {members.data?.map((m) => <option key={m.uid} value={m.uid}>{m.name}</option>)}
                  </Select>
                )}
                <Button variant="outline" onClick={() => { setMonth(""); setFrom(""); setTo(""); setMemberFilter(""); setPage(1); }}>
                  {tr("All time", "সব সময়")}
                </Button>
              </div>
              {list.isLoading ? <PageSkeleton /> : list.isError ? <ErrorState message={errMsg(list.error)} onRetry={() => list.refetch()} /> : rows.length === 0 ? <Empty title={tr("No payments found", "কোনো পেমেন্ট পাওয়া যায়নি")} hint={tr("Try different filters.", "অন্য ফিল্টার দিয়ে চেষ্টা করুন।")} /> : (
                <>
                  <p className="mb-2 text-sm text-muted">
                    {month && !from && !to ? tr("Total deposited this month:", "এই মাসে মোট জমা:") : tr("Total deposited in view:", "এই তালিকায় মোট জমা:")}{" "}
                    <strong className="text-foreground"><Money poisha={list.data.totalDepositedPoisha} /></strong>
                  </p>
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
        </>
      )}

      {/* Staff Monthly Summary (12-month matrix) */}
      {tab === "summary" && staff && (
        <Card>
          <CardHeader
            title={tr("Deposits by member & month (last 12 months)", "সদস্য ও মাস অনুযায়ী জমা (শেষ ১২ মাস)")}
            action={<MonthPicker value={matrixMonth} onChange={setMatrixMonth} />}
          />
          <CardBody>
            {matrixQ.isLoading ? (
              <PageSkeleton />
            ) : matrixQ.isError || !matrixQ.data ? (
              <ErrorState message={errMsg(matrixQ.error)} onRetry={() => matrixQ.refetch()} />
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[900px] border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-border bg-gray-50">
                      <th className="sticky left-0 z-10 bg-gray-50 px-3 py-2 text-left font-semibold">{tr("Member", "সদস্য")}</th>
                      {(matrixQ.data.months as string[]).map((m) => (
                        <th key={m} className="px-2 py-2 text-right font-semibold">{m}</th>
                      ))}
                      <th className="px-3 py-2 text-right font-semibold">{tr("12M Total", "মোট")}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {(matrixQ.data.rows as Any[]).map((r) => (
                      <tr key={r.uid}>
                        <td className="sticky left-0 z-10 bg-surface px-3 py-2 font-medium">
                          <Link href={`/members/${r.uid}`} className="text-primary hover:underline">{r.name}</Link>
                        </td>
                        {(matrixQ.data.months as string[]).map((m) => {
                          const cell = r.byMonth[m];
                          return (
                            <td key={m} className="px-2 py-2 text-right tabular-nums">
                              {cell?.totalPoisha > 0 ? (
                                <button
                                  type="button"
                                  onClick={() => setCellDetail({ uid: r.uid, name: r.name, month: m })}
                                  className="rounded px-1.5 py-0.5 font-medium text-primary hover:bg-primary-soft"
                                >
                                  <Money poisha={cell.totalPoisha} />
                                </button>
                              ) : (
                                <span className="text-muted">—</span>
                              )}
                            </td>
                          );
                        })}
                        <td className="px-3 py-2 text-right font-bold tabular-nums">
                          <Money poisha={r.totalPoisha} />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot>
                    <tr className="border-t-2 border-border bg-primary-soft/50 font-bold">
                      <td className="sticky left-0 z-10 bg-primary-soft/90 px-3 py-2">{tr("Total", "মোট")}</td>
                      {(matrixQ.data.months as string[]).map((m) => (
                        <td key={m} className="px-2 py-2 text-right tabular-nums">
                          <Money poisha={matrixQ.data.columnTotals[m] ?? 0} />
                        </td>
                      ))}
                      <td className="px-3 py-2 text-right tabular-nums">
                        <Money poisha={matrixQ.data.grandTotalPoisha} />
                      </td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            )}
          </CardBody>
        </Card>
      )}

      {/* Monthly Statement (Plus/Minus) */}
      {tab === "statement" && (
        <Card>
          <CardHeader
            title={tr(`Monthly statement — ${stmtMonth}`, `মাসিক বিবরণী — ${stmtMonth}`)}
            action={
              <div className="flex flex-wrap items-center gap-2">
                {stmtQ.data && (
                  <Badge tone={stmtQ.data.finalized ? "green" : "yellow"}>
                    {stmtQ.data.finalized ? tr("Final", "চূড়ান্ত") : tr("Provisional", "অস্থায়ী")}
                  </Badge>
                )}
                <MonthPicker value={stmtMonth} onChange={setStmtMonth} />
                {staff && (
                  <Button variant="outline" loading={exporting} onClick={exportStatement}>
                    <Download className="h-4 w-4" /> {tr("Excel", "এক্সেল")}
                  </Button>
                )}
              </div>
            }
          />
          <CardBody className="space-y-4">
            {stmtQ.isLoading ? (
              <PageSkeleton />
            ) : stmtQ.isError || !stmtQ.data ? (
              <ErrorState message={errMsg(stmtQ.error)} onRetry={() => stmtQ.refetch()} />
            ) : !staff && stmtRows[0] ? (
              <div className="space-y-4">
                {(() => {
                  const r = stmtRows[0];
                  return (
                    <>
                      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                        <Stat label={tr("Opening", "প্রারম্ভিক")} value={<Money poisha={r.openingBalancePoisha} signed />} />
                        <Stat label={tr("Total PLUS (+)", "মোট যোগ (+)")} value={<Money poisha={r.plus.totalPoisha} />} tone="success" />
                        <Stat label={tr("Total MINUS (−)", "মোট বিয়োগ (−)")} value={<Money poisha={r.minus.totalPoisha} />} tone="danger" />
                        <Stat label={tr("Closing", "সমাপনী")} value={<Money poisha={r.closingBalancePoisha} signed />} tone={r.closingBalancePoisha < 0 ? "danger" : "success"} />
                      </div>
                      <Table>
                        <tbody>
                          <tr><Td className="font-medium">{tr("+ Deposits", "+ জমা")}</Td><Td className="text-right text-success"><Money poisha={r.plus.depositsPoisha} /></Td></tr>
                          <tr><Td className="font-medium">{tr("+ Refunds", "+ রিফান্ড")}</Td><Td className="text-right text-success"><Money poisha={r.plus.refundsPoisha} /></Td></tr>
                          <tr><Td className="font-medium">{tr("+ Bazar credit", "+ বাজার ক্রেডিট")}</Td><Td className="text-right text-success"><Money poisha={r.plus.bazarCreditPoisha} /></Td></tr>
                          <tr><Td className="font-medium">{tr("+ Positive adjustments", "+ যোগ সমন্বয়")}</Td><Td className="text-right text-success"><Money poisha={r.plus.positiveAdjustmentsPoisha} /></Td></tr>
                          <tr><Td className="font-medium">{tr("− Meal charge (incl. guests)", "− মিল চার্জ (গেস্টসহ)")}</Td><Td className="text-right text-danger"><Money poisha={r.minus.mealChargePoisha} /></Td></tr>
                          <tr><Td className="font-medium">{tr("− Other dues", "− অন্যান্য বকেয়া")}</Td><Td className="text-right text-danger"><Money poisha={r.minus.duesPoisha} /></Td></tr>
                          <tr><Td className="font-medium">{tr("− Negative adjustments", "− বিয়োগ সমন্বয়")}</Td><Td className="text-right text-danger"><Money poisha={r.minus.negativeAdjustmentsPoisha + r.minus.bazarCreditReversalPoisha} /></Td></tr>
                          <tr className="bg-primary-soft/50 font-bold"><Td>{tr("Month Net", "মাসের নিট")}</Td><Td className="text-right"><Money poisha={r.monthNetPoisha} signed /></Td></tr>
                        </tbody>
                      </Table>
                    </>
                  );
                })()}
              </div>
            ) : (
              <>
                <div className="flex flex-wrap gap-2">
                  <Input className="w-56" placeholder={tr("Search member…", "সদস্য খুঁজুন…")} value={stmtSearch} onChange={(e) => setStmtSearch(e.target.value)} />
                  <Select className="w-44" value={stmtSort} onChange={(e) => setStmtSort(e.target.value as typeof stmtSort)}>
                    <option value="name">{tr("Sort: Name", "সাজান: নাম")}</option>
                    <option value="closing">{tr("Sort: Closing balance", "সাজান: সমাপনী")}</option>
                    <option value="charge">{tr("Sort: Meal charge", "সাজান: মিল চার্জ")}</option>
                  </Select>
                </div>
                <div className="overflow-x-auto">
                  <Table>
                    <thead>
                      <tr>
                        <Th>{tr("Member", "সদস্য")}</Th>
                        <Th className="text-right">{tr("Opening", "প্রারম্ভিক")}</Th>
                        <Th className="text-right">{tr("+ Deposits", "+ জমা")}</Th>
                        <Th className="text-right">{tr("+ Other", "+ অন্যান্য")}</Th>
                        <Th className="text-right">{tr("− Meals", "− মিল")}</Th>
                        <Th className="text-right">{tr("− Dues/Adj", "− বকেয়া")}</Th>
                        <Th className="text-right">{tr("Net", "নিট")}</Th>
                        <Th className="text-right">{tr("Closing", "সমাপনী")}</Th>
                      </tr>
                    </thead>
                    <tbody>
                      {stmtRows.map((r) => (
                        <tr key={r.uid}>
                          <Td className="font-medium">
                            <Link href={`/members/${r.uid}`} className="text-primary hover:underline">{r.name}</Link>
                          </Td>
                          <Td className="text-right"><Money poisha={r.openingBalancePoisha} signed /></Td>
                          <Td className="text-right text-success"><Money poisha={r.plus.depositsPoisha} /></Td>
                          <Td className="text-right text-success"><Money poisha={r.plus.refundsPoisha + r.plus.bazarCreditPoisha + r.plus.positiveAdjustmentsPoisha} /></Td>
                          <Td className="text-right text-danger"><Money poisha={r.minus.mealChargePoisha} /></Td>
                          <Td className="text-right text-danger"><Money poisha={r.minus.duesPoisha + r.minus.negativeAdjustmentsPoisha + r.minus.bazarCreditReversalPoisha} /></Td>
                          <Td className="text-right"><Money poisha={r.monthNetPoisha} signed /></Td>
                          <Td className="text-right font-bold"><Money poisha={r.closingBalancePoisha} signed /></Td>
                        </tr>
                      ))}
                    </tbody>
                  </Table>
                </div>
              </>
            )}
          </CardBody>
        </Card>
      )}

      {/* Matrix cell deposit entries modal */}
      <Modal
        open={!!cellDetail}
        onOpenChange={(o) => !o && setCellDetail(null)}
        title={cellDetail ? `${cellDetail.name} — ${cellDetail.month}` : ""}
        description={tr("Deposits recorded in this month.", "এই মাসে রেকর্ড করা জমা।")}
      >
        {cellQ.isLoading ? (
          <PageSkeleton />
        ) : !cellQ.data?.items?.length ? (
          <Empty title={tr("No entries", "কোনো এন্ট্রি নেই")} />
        ) : (
          <Table>
            <thead><tr><Th>{tr("Date", "তারিখ")}</Th><Th>{tr("Method", "মাধ্যম")}</Th><Th>{tr("Ref", "রেফ")}</Th><Th className="text-right">{tr("Amount", "পরিমাণ")}</Th></tr></thead>
            <tbody>
              {(cellQ.data.items as Any[]).map((i) => (
                <tr key={i._id}>
                  <Td>{i.paymentDate}</Td>
                  <Td className="uppercase">{i.method}</Td>
                  <Td>{i.reference ?? "—"}</Td>
                  <Td className="text-right font-semibold"><Money poisha={i.amountPoisha} /></Td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
      </Modal>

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
                    <span className={cn("mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg", active ? "bg-primary text-white" : "bg-gray-100 text-muted")} aria-hidden>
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
                    <span>{isHovering ? `${tr("Preview", "প্রিভিউ")}: ${tr(info.label, info.labelBn)}` : `${tr("Selected", "নির্বাচিত")}: ${tr(info.label, info.labelBn)}`}</span>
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
                <button type="button" role="radio" aria-checked={f.direction === "credit"} onClick={() => setF({ ...f, direction: "credit" })} className={cn("rounded-xl border px-3 py-2 text-xs font-semibold transition-colors", f.direction === "credit" ? "border-success bg-green-50 text-green-700" : "border-border bg-surface text-muted hover:bg-gray-50")}>
                  {tr("+ Credit (increase balance)", "+ ক্রেডিট (ব্যালেন্স বাড়বে)")}
                </button>
                <button type="button" role="radio" aria-checked={f.direction === "debit"} onClick={() => setF({ ...f, direction: "debit" })} className={cn("rounded-xl border px-3 py-2 text-xs font-semibold transition-colors", f.direction === "debit" ? "border-danger bg-red-50 text-red-700" : "border-border bg-surface text-muted hover:bg-gray-50")}>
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
