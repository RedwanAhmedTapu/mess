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
import { useI18n } from "@/lib/i18n";

const ExpenseChart = dynamic(() => import("@/components/charts/charts").then((m) => m.ExpenseChart), { ssr: false, loading: () => <Skeleton className="h-56" /> });
/* eslint-disable @typescript-eslint/no-explicit-any */
type Any = any;

export default function FundPage() {
  const { tr } = useI18n();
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
        title={tr("Mess fund (non-bazar)", "মেস ফান্ড (বাজার বাদে)")}
        subtitle={tr("Non-bazar shared fund for contributions, general income, and mess expenses (utilities, rent, repairs). Member meal deposits and bazar live in the Meal Pool.", "অবদান, সাধারণ আয় ও মেসের অন্যান্য খরচের (ভাড়া, ইউটিলিটি, মেরামত) ফান্ড। সদস্যদের মিল জমা ও বাজার খরচ মিল পুলে আলাদাভাবে হিসাব হয়।")}
        actions={
          <>
            <MonthPicker value={month || new Date().toISOString().slice(0, 7)} onChange={(m) => { setMonth(m); setPage(1); }} />
            {month && <Button variant="ghost" onClick={() => { setMonth(""); setPage(1); }}>{tr("All time", "সর্বমোট")}</Button>}
            {staff && <Button onClick={() => setOpen(true)}><Plus className="h-4 w-4" /> {tr("Add transaction", "লেনদেন যোগ করুন")}</Button>}
          </>
        }
      />
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label={tr("Available fund", "উপলব্ধ ফান্ড")} value={<Money poisha={s.availablePoisha} signed />} tone={s.availablePoisha < 0 ? "danger" : "success"} hint={tr("Opening + income − expenses", "প্রারম্ভিক + আয় − খরচ")} />
        <Stat label={tr("Opening balance", "প্রারম্ভিক ব্যালেন্স")} value={<Money poisha={s.openingPoisha} />} />
        <Stat label={tr("Total contributions", "মোট অবদান")} value={<Money poisha={s.totalContributionsPoisha} />} />
        <Stat label={tr("Total expenses", "মোট খরচ")} value={<Money poisha={s.totalExpensesPoisha} />} />
        {month && <Stat label={`${tr("Income", "আয়")} ${month}`} value={<Money poisha={s.monthIncomePoisha} />} />}
        {month && <Stat label={`${tr("Expense", "খরচ")} ${month}`} value={<Money poisha={s.monthExpensePoisha} />} />}
      </div>
      <div className="mt-4 grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader title={tr("Month-wise income & expense", "মাসভিত্তিক আয় ও খরচ")} />
          <CardBody>{s.series.length ? <ExpenseChart data={s.series} /> : <Empty title={tr("No transactions yet", "এখনো কোনো লেনদেন নেই")} />}</CardBody>
        </Card>
        <Card>
          <CardHeader title={tr("Category-wise expense", "খাতভিত্তিক খরচ")} />
          <CardBody>
            {s.byCategory.length === 0 ? <Empty title={tr("No expenses", "কোনো খরচ নেই")} /> : (
              <ul className="divide-y divide-border">
                {s.byCategory.map((c: Any) => <li key={c.category} className="flex justify-between py-2 text-sm"><span>{c.category}</span><Money poisha={c.totalPoisha} /></li>)}
              </ul>
            )}
          </CardBody>
        </Card>
      </div>
      <Card className="mt-4">
        <CardHeader title={tr("Fund ledger", "ফান্ড খতিয়ান")} />
        <CardBody>
          {tx.isLoading ? <PageSkeleton /> : !tx.data?.items.length ? <Empty title={tr("No transactions", "কোনো লেনদেন নেই")} /> : (
            <>
              <Table>
                <thead><tr><Th>{tr("Date", "তারিখ")}</Th><Th>{tr("Type", "ধরন")}</Th><Th>{tr("Category", "খাত")}</Th><Th>{tr("Description", "বিবরণ")}</Th><Th>{tr("By", "দ্বারা")}</Th><Th className="text-right">{tr("Amount", "পরিমাণ")}</Th></tr></thead>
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

      <Modal open={open} onOpenChange={setOpen} title={tr("Add fund transaction", "ফান্ড লেনদেন যোগ করুন")}>
        <div className="space-y-3">
          <Field label={tr("Type", "ধরন")}>
            <Select value={f.type} onChange={(e) => setF({ ...f, type: e.target.value })}>
              <option value="opening">{tr("Opening balance", "প্রারম্ভিক ব্যালেন্স")}</option>
              <option value="contribution">{tr("Fund contribution", "ফান্ডে জমা")}</option>
              <option value="income">{tr("General income", "সাধারণ আয়")}</option>
              <option value="expense">{tr("Expense", "খরচ")}</option>
              <option value="refund">{tr("Refund (money out)", "রিফান্ড (টাকা প্রদান)")}</option>
              <option value="adjustment">{tr("Adjustment", "সমন্বয়")}</option>
            </Select>
          </Field>
          {f.type === "adjustment" && <Field label={tr("Direction", "দিক")}><Select value={f.direction} onChange={(e) => setF({ ...f, direction: e.target.value })}><option value="in">{tr("Money in", "টাকা প্রবেশ")}</option><option value="out">{tr("Money out", "টাকা প্রস্থান")}</option></Select></Field>}
          <div className="grid grid-cols-2 gap-3">
            <Field label={tr("Amount (৳)", "পরিমাণ (৳)")}><Input inputMode="decimal" value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} /></Field>
            <Field label={tr("Date", "তারিখ")}><Input type="date" value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} /></Field>
          </div>
          <Field label={tr("Category", "খাত")}><Input list="fund-cats" value={f.category} onChange={(e) => setF({ ...f, category: e.target.value })} maxLength={60} /><datalist id="fund-cats">{EXPENSE_CATEGORIES.map((c) => <option key={c} value={c} />)}</datalist></Field>
          <Field label={tr("Description", "বিবরণ")}><Input value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} maxLength={300} /></Field>
          <Field label={tr("Attachment reference (optional)", "রসিদ রেফারেন্স (ঐচ্ছিক)")} hint={tr("Link or note for a receipt; file upload is not enabled.", "রসিদের লিংক বা নোট দিন; ফাইল আপলোড চালু নেই।")}><Input value={f.attachmentRef} onChange={(e) => setF({ ...f, attachmentRef: e.target.value })} maxLength={300} /></Field>
          <Button className="w-full" loading={save.isPending} onClick={submit}>{tr("Save transaction", "লেনদেন সংরক্ষণ")}</Button>
        </div>
      </Modal>
    </>
  );
}
