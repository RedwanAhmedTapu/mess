"use client";

import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { api, errMsg } from "@/lib/client-api";
import { isStaffRole, useMe, useMembers } from "@/hooks/use-me";
import { thisMonthLocal } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { Field, Input, Select, Textarea } from "@/components/ui/form";
import { Badge, Empty, ErrorState, PageHeader, PageSkeleton, Pager, Table, Td, Th } from "@/components/ui/misc";
import { ConfirmDialog, Modal } from "@/components/ui/dialog";
import { Money, MonthPicker, parseBdtToPoisha } from "@/components/shared/format";
import { UNITS, UNIT_LABELS } from "@/constants/bazar";
import { formatQty, itemTotal, parseQty } from "@/lib/domain/bazar";
import { useI18n } from "@/lib/i18n";

/* eslint-disable @typescript-eslint/no-explicit-any */
type Any = any;
type Tab = "mine" | "history" | "create" | "catalog";

const STATUS_TONE: Record<string, "green" | "yellow" | "red" | "blue" | "gray"> = { completed: "green", partial: "yellow", not_purchased: "red", extra: "blue", pending: "gray" };
const STATUS_LABEL: Record<string, { en: string; bn: string }> = {
  completed: { en: "Completed", bn: "সম্পন্ন" },
  partial: { en: "Partially completed", bn: "আংশিক সম্পন্ন" },
  not_purchased: { en: "Not purchased", bn: "কেনা হয়নি" },
  extra: { en: "Extra purchased", bn: "অতিরিক্ত কেনা" },
  pending: { en: "Pending", bn: "বাকি" },
};

export default function BazarPage() {
  const { t, tr } = useI18n();
  const me = useMe();
  const staff = isStaffRole(me.data?.user.role);
  const [tab, setTab] = useState<Tab>("mine");
  const tabs: [Tab, string][] = [["mine", tr("My assignments", "আমার দায়িত্ব")], ["history", tr("Bazar history", "বাজারের ইতিহাস")], ...(staff ? ([["create", tr("New list", "নতুন তালিকা")], ["catalog", tr("Item catalog", "পণ্য তালিকা")]] as [Tab, string][]) : [])];
  return (
    <>
      <PageHeader title={t("bazar")} subtitle={tr("Shopping lists, assignments, purchases and expenses.", "বাজারের তালিকা, দায়িত্ব, কেনাকাটা ও খরচ।")} />
      <div className="mb-3 flex gap-2 overflow-x-auto" role="tablist">
        {tabs.map(([k, l]) => (
          <button key={k} role="tab" aria-selected={tab === k} onClick={() => setTab(k)} className={`whitespace-nowrap rounded-full px-4 py-1.5 text-sm font-medium ${tab === k ? "bg-primary text-white" : "border border-border bg-surface"}`}>{l}</button>
        ))}
      </div>
      {tab === "mine" && <Mine />}
      {tab === "history" && <History staff={staff} />}
      {tab === "create" && staff && <CreateList onDone={() => setTab("history")} />}
      {tab === "catalog" && staff && <Catalog />}
    </>
  );
}

/* ------------------------------ my assignments + purchase entry ------------------------------ */

interface EntryState { qty: string; price: string; total: string; unavailable: boolean; notes: string }

function Mine() {
  const { tr } = useI18n();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["assignments"], queryFn: () => api<Any[]>("/api/bazar/assignments") });
  const [active, setActive] = useState<Any | null>(null);
  const [entries, setEntries] = useState<Record<string, EntryState>>({});
  const [extras, setExtras] = useState<{ name: string; unit: string; qty: string; total: string }[]>([]);

  const submit = useMutation({
    mutationFn: (b: unknown) => api<Any>("/api/bazar/purchases", { method: "POST", body: b }),
    onSuccess: (r) => {
      toast.success(r.listComplete ? "Submitted — waiting for Manager approval" : "Purchase submitted");
      setActive(null);
      void qc.invalidateQueries({ queryKey: ["assignments"] });
      void qc.invalidateQueries({ queryKey: ["bazar-lists"] });
      void qc.invalidateQueries({ queryKey: ["dashboard"] });
    },
    onError: (e) => toast.error(errMsg(e)),
  });

  function open(a: Any) {
    setActive(a);
    setExtras([]);
    setEntries(Object.fromEntries(a.items.map((i: Any) => [i.itemId, { qty: String(i.requiredQtyMilli / 1000), price: "", total: "", unavailable: false, notes: "" }])));
  }

  function send() {
    const out: Any[] = [];
    for (const i of active.items) {
      const e = entries[i.itemId];
      if (e.unavailable) { out.push({ itemId: i.itemId, purchasedQtyMilli: 0, unavailable: true, notes: e.notes || undefined }); continue; }
      const qty = parseQty(e.qty || "0");
      if (qty == null) return toast.error(`Invalid quantity for ${i.name} (max 3 decimals)`);
      const row: Any = { itemId: i.itemId, purchasedQtyMilli: qty, notes: e.notes || undefined };
      if (qty > 0) {
        if (e.price.trim()) { const p = parseBdtToPoisha(e.price); if (p == null) return toast.error(`Invalid unit price for ${i.name}`); row.unitPricePoisha = p; }
        else if (e.total.trim()) { const t = parseBdtToPoisha(e.total); if (t == null) return toast.error(`Invalid total for ${i.name}`); row.totalPoisha = t; }
        else return toast.error(`Enter a unit price or total for ${i.name}`);
      }
      out.push(row);
    }
    for (const x of extras) {
      if (!x.name.trim()) continue;
      const qty = parseQty(x.qty || "0");
      const t = parseBdtToPoisha(x.total || "0");
      if (qty == null || t == null) return toast.error(`Invalid values for extra item ${x.name}`);
      out.push({ extraName: x.name.trim(), unit: x.unit, purchasedQtyMilli: qty, totalPoisha: t });
    }
    submit.mutate({ assignmentId: active.assignmentId, entries: out });
  }

  const grand = useMemo(() => {
    if (!active) return 0;
    let s = 0;
    for (const i of active.items) {
      const e = entries[i.itemId];
      if (!e || e.unavailable) continue;
      const qty = parseQty(e.qty || "0") ?? 0;
      const p = e.price.trim() ? parseBdtToPoisha(e.price) : null;
      const t = e.total.trim() ? parseBdtToPoisha(e.total) : null;
      s += p != null ? itemTotal(qty, p) : t ?? 0;
    }
    for (const x of extras) s += parseBdtToPoisha(x.total || "0") ?? 0;
    return s;
  }, [active, entries, extras]);

  if (q.isLoading) return <PageSkeleton />;
  if (q.isError) return <ErrorState message={errMsg(q.error)} onRetry={() => q.refetch()} />;
  if (!q.data?.length) return <Card><Empty title={tr("No assignments", "কোনো বাজার দায়িত্ব নেই")} hint={tr("When the Manager assigns you a shopping task it appears here.", "ম্যানেজার বাজারের দায়িত্ব দিলে এখানে দেখা যাবে।")} /></Card>;

  return (
    <>
      <div className="grid gap-3 md:grid-cols-2">
        {q.data.map((a) => (
          <Card key={a.assignmentId}>
            <CardHeader title={a.shoppingDate} action={<Badge tone={a.status === "pending" ? "orange" : "green"}>{a.status === "pending" ? tr("pending", "বাকি") : tr("submitted", "জমা হয়েছে")}</Badge>} />
            <CardBody>
              {a.instructions && <p className="mb-2 rounded-xl bg-primary-soft p-2 text-xs">{a.instructions}</p>}
              <ul className="space-y-1 text-sm">{a.items.map((i: Any) => <li key={i.itemId} className="flex justify-between"><span>{i.name}</span><span className="text-muted">{formatQty(i.requiredQtyMilli)} {i.unit}</span></li>)}</ul>
              {a.status === "pending" && a.listStatus !== "approved" && <Button className="mt-3 w-full" onClick={() => open(a)}>{tr("Enter purchase", "ক্রয় হিসাব লিখুন")}</Button>}
            </CardBody>
          </Card>
        ))}
      </div>

      <Modal open={!!active} onOpenChange={(o) => !o && setActive(null)} title={`${tr("Purchase entry", "ক্রয় এন্ট্রি")} — ${active?.shoppingDate ?? ""}`} description={tr("Required quantities stay unchanged. Submission is final.", "নির্ধারিত পরিমাণ অপরিবর্তিত থাকবে। জমা দেওয়ার পর পরিবর্তন করা যাবে না।")}>
        {active && (
          <div className="space-y-3">
            {active.items.map((i: Any) => {
              const e = entries[i.itemId];
              if (!e) return null;
              const got = parseQty(e.qty || "0") ?? 0;
              const diff = got - i.requiredQtyMilli;
              return (
                <div key={i.itemId} className="rounded-xl border border-border p-3">
                  <div className="flex items-center justify-between text-sm font-semibold">
                    <span>{i.name}</span>
                    <span className="text-xs font-normal text-muted">{tr("Required", "প্রয়োজন")} {formatQty(i.requiredQtyMilli)} {i.unit}</span>
                  </div>
                  <label className="mt-1 flex items-center gap-2 text-xs"><input type="checkbox" checked={e.unavailable} onChange={(ev) => setEntries((s) => ({ ...s, [i.itemId]: { ...e, unavailable: ev.target.checked } }))} /> {tr("Unavailable / not bought", "পাওয়া যায়নি / কেনা হয়নি")}</label>
                  {!e.unavailable && (
                    <>
                      <div className="mt-2 grid grid-cols-3 gap-2">
                        <Field label={`${tr("Bought", "কেনা")} (${i.unit})`}><Input inputMode="decimal" value={e.qty} onChange={(ev) => setEntries((s) => ({ ...s, [i.itemId]: { ...e, qty: ev.target.value } }))} /></Field>
                        <Field label={`${tr("Price", "দর")} / ${i.unit} (৳)`}><Input inputMode="decimal" value={e.price} onChange={(ev) => setEntries((s) => ({ ...s, [i.itemId]: { ...e, price: ev.target.value, total: "" } }))} /></Field>
                        <Field label={tr("or Total (৳)", "অথবা মোট (৳)")}><Input inputMode="decimal" value={e.total} disabled={!!e.price.trim()} onChange={(ev) => setEntries((s) => ({ ...s, [i.itemId]: { ...e, total: ev.target.value } }))} /></Field>
                      </div>
                      <p className={`mt-1 text-xs ${diff < 0 ? "text-danger" : diff > 0 ? "text-blue-600" : "text-success"}`}>{diff === 0 ? tr("Matches required quantity", "সঠিক পরিমাণ") : diff < 0 ? `${formatQty(-diff)} ${i.unit} ${tr("short", "কম")}` : `${formatQty(diff)} ${i.unit} ${tr("extra", "বেশি")}`}</p>
                    </>
                  )}
                  <Input className="mt-2" placeholder={tr("Notes (optional)", "নোট (ঐচ্ছিক)")} value={e.notes} maxLength={200} onChange={(ev) => setEntries((s) => ({ ...s, [i.itemId]: { ...e, notes: ev.target.value } }))} />
                </div>
              );
            })}
            <div>
              <div className="mb-1 flex items-center justify-between"><span className="text-sm font-semibold">{tr("Additional items", "অতিরিক্ত পণ্য")}</span><Button size="sm" variant="outline" onClick={() => setExtras((x) => [...x, { name: "", unit: "piece", qty: "", total: "" }])}><Plus className="h-3 w-3" /> {tr("Add", "যোগ করুন")}</Button></div>
              {extras.map((x, idx) => (
                <div key={idx} className="mb-2 grid grid-cols-[1fr_5rem_4.5rem_5rem_auto] gap-1">
                  <Input placeholder={tr("Name", "নাম")} aria-label="Extra item name" value={x.name} onChange={(e) => setExtras((s) => s.map((y, j) => j === idx ? { ...y, name: e.target.value } : y))} />
                  <Select aria-label="Unit" value={x.unit} onChange={(e) => setExtras((s) => s.map((y, j) => j === idx ? { ...y, unit: e.target.value } : y))}>{UNITS.map((u) => <option key={u}>{u}</option>)}</Select>
                  <Input placeholder={tr("Qty", "পরিমাণ")} aria-label="Qty" inputMode="decimal" value={x.qty} onChange={(e) => setExtras((s) => s.map((y, j) => j === idx ? { ...y, qty: e.target.value } : y))} />
                  <Input placeholder={tr("৳ total", "৳ মোট")} aria-label="Total" inputMode="decimal" value={x.total} onChange={(e) => setExtras((s) => s.map((y, j) => j === idx ? { ...y, total: e.target.value } : y))} />
                  <Button size="icon" variant="ghost" aria-label="Remove" onClick={() => setExtras((s) => s.filter((_, j) => j !== idx))}><Trash2 className="h-4 w-4" /></Button>
                </div>
              ))}
            </div>
            <p className="text-sm">{tr("Total cost:", "মোট খরচ:")} <strong><Money poisha={grand} /></strong></p>
            <p className="text-xs text-muted">{tr("Receipt upload is not enabled; note any receipt number in the item notes.", "রসিদ আপলোড চালু নেই; চাইলে পণ্যের নোটে রসিদ নম্বর লিখুন।")}</p>
            <Button className="w-full" loading={submit.isPending} onClick={send}><Check className="h-4 w-4" /> {tr("Submit purchase", "ক্রয় জমা দিন")}</Button>
          </div>
        )}
      </Modal>
    </>
  );
}

/* ------------------------------ history / approval ------------------------------ */

function History({ staff }: { staff: boolean }) {
  const { tr } = useI18n();
  const qc = useQueryClient();
  const members = useMembers();
  const cats = useQuery({ queryKey: ["bazar-cats"], queryFn: () => api<Any[]>("/api/bazar/categories") });
  const [month, setMonth] = useState(thisMonthLocal());
  const [memberUid, setMemberUid] = useState("");
  const [category, setCategory] = useState("");
  const [status, setStatus] = useState("");
  const [search, setSearch] = useState("");
  const [sort, setSort] = useState("date_desc");
  const [page, setPage] = useState(1);
  const [approve, setApprove] = useState<string | null>(null);
  const qs = new URLSearchParams({ month, page: String(page), limit: "10", sort });
  if (memberUid) qs.set("memberUid", memberUid);
  if (category) qs.set("category", category);
  if (status) qs.set("status", status);
  if (search.trim()) qs.set("q", search.trim());
  const q = useQuery({ queryKey: ["bazar-lists", qs.toString()], queryFn: () => api<Any>(`/api/bazar/lists?${qs}`) });
  const act = useMutation({
    mutationFn: (b: unknown) => api("/api/bazar/lists", { method: "PATCH", body: b }),
    onSuccess: () => { toast.success("Done"); setApprove(null); void qc.invalidateQueries(); },
    onError: (e) => toast.error(errMsg(e)),
  });
  return (
    <>
      <div className="mb-3 grid gap-2 sm:grid-cols-3 lg:grid-cols-6">
        <MonthPicker value={month} onChange={(m) => { setMonth(m); setPage(1); }} />
        <Select aria-label={tr("Member", "সদস্য")} value={memberUid} onChange={(e) => { setMemberUid(e.target.value); setPage(1); }}><option value="">{tr("All members", "সব সদস্য")}</option>{members.data?.map((m) => <option key={m.uid} value={m.uid}>{m.name}</option>)}</Select>
        <Select aria-label={tr("Category", "ধরন")} value={category} onChange={(e) => { setCategory(e.target.value); setPage(1); }}><option value="">{tr("All categories", "সব ধরন")}</option>{cats.data?.map((c) => <option key={c.slug} value={c.slug}>{c.name}</option>)}</Select>
        <Select aria-label={tr("Status", "অবস্থা")} value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }}><option value="">{tr("Any status", "সব অবস্থা")}</option>{["published", "submitted", "approved", ...(staff ? ["draft"] : [])].map((s) => <option key={s} value={s}>{s}</option>)}</Select>
        <Input placeholder={tr("Search item…", "পণ্য খুঁজুন…")} aria-label={tr("Search", "খুঁজুন")} value={search} onChange={(e) => { setSearch(e.target.value); setPage(1); }} />
        <Select aria-label={tr("Sort", "সাজান")} value={sort} onChange={(e) => setSort(e.target.value)}><option value="date_desc">{tr("Newest first", "নতুন আগে")}</option><option value="date_asc">{tr("Oldest first", "পুরনো আগে")}</option></Select>
      </div>
      {q.isLoading ? <PageSkeleton /> : q.isError ? <ErrorState message={errMsg(q.error)} onRetry={() => q.refetch()} /> : !q.data.items.length ? <Card><Empty title={tr("No bazar records", "কোনো বাজারের তথ্য নেই")} hint={tr("Try a different month or filter.", "অন্য মাস বা ফিল্টার চেষ্টা করুন।")} /></Card> : (
        <div className="space-y-3">
          {(q.data.items as Any[]).map((l) => (
            <Card key={l._id}>
              <CardHeader title={`${tr("Shopping", "বাজার")} ${l.shoppingDate}`} action={<Badge tone={l.status === "approved" ? "green" : l.status === "submitted" ? "yellow" : l.status === "draft" ? "gray" : "orange"}>{l.status}</Badge>} />
              <CardBody>
                <p className="mb-2 text-xs text-muted">{tr("Assigned:", "দায়িত্বপ্রাপ্ত:")} {l.assignees.map((a: Any) => `${a.memberName} (${a.status})`).join(", ") || "—"}</p>
                <Table>
                  <thead><tr><Th>{tr("Item", "পণ্য")}</Th><Th className="text-right">{tr("Required", "প্রয়োজন")}</Th><Th className="text-right">{tr("Purchased", "কেনা")}</Th><Th className="text-right">{tr("Difference", "পার্থক্য")}</Th><Th>{tr("Status", "অবস্থা")}</Th></tr></thead>
                  <tbody>
                    {(l.comparison as Any[]).map((c) => (
                      <tr key={c.itemId}>
                        <Td>{c.name}{c.extra && <Badge tone="blue" className="ml-1">{tr("extra", "অতিরিক্ত")}</Badge>}</Td>
                        <Td className="text-right">{c.extra ? "—" : `${formatQty(c.requiredQtyMilli)} ${c.unit}`}</Td>
                        <Td className="text-right">{c.status === "pending" ? "—" : `${formatQty(c.purchasedQtyMilli)} ${c.unit}`}</Td>
                        <Td className={`text-right ${c.differenceMilli < 0 && c.status !== "pending" ? "text-danger" : ""}`}>{c.status === "pending" ? "—" : `${c.differenceMilli > 0 ? "+" : ""}${formatQty(c.differenceMilli)}`}</Td>
                        <Td><Badge tone={STATUS_TONE[c.status]}>{tr(STATUS_LABEL[c.status]?.en ?? c.status, STATUS_LABEL[c.status]?.bn ?? c.status)}</Badge></Td>
                      </tr>
                    ))}
                  </tbody>
                </Table>
                {l.purchases.length > 0 && (
                  <details className="mt-3 text-sm">
                    <summary className="cursor-pointer font-medium text-primary">{tr("Prices & notes", "দাম ও নোট")}</summary>
                    <Table className="mt-2">
                      <thead><tr><Th>{tr("Item", "পণ্য")}</Th><Th>{tr("Buyer", "ক্রেতা")}</Th><Th className="text-right">{tr("Unit price", "একক দাম")}</Th><Th className="text-right">{tr("Total", "মোট")}</Th><Th>{tr("Notes", "নোট")}</Th></tr></thead>
                      <tbody>{(l.purchases as Any[]).map((p) => <tr key={p._id}><Td>{p.name}</Td><Td className="text-xs">{l.assignees.find((a: Any) => a.memberUid === p.buyerUid)?.memberName ?? "—"}</Td><Td className="text-right">{p.unitPricePoisha == null ? "—" : <Money poisha={p.unitPricePoisha} />}</Td><Td className="text-right"><Money poisha={p.totalPoisha} /></Td><Td>{p.notes ?? "—"}</Td></tr>)}</tbody>
                    </Table>
                  </details>
                )}
                <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
                  <p className="text-sm">{tr("Total expense:", "মোট খরচ:")} <strong>{l.totalPoisha == null ? "—" : <Money poisha={l.totalPoisha} />}</strong></p>
                  {staff && l.status === "draft" && <Button size="sm" loading={act.isPending} onClick={() => act.mutate({ id: l._id, action: "publish" })}>{tr("Publish", "প্রকাশ করুন")}</Button>}
                  {staff && l.status === "submitted" && <Button size="sm" onClick={() => setApprove(l._id)}>{tr("Review & approve", "যাচাই ও অনুমোদন")}</Button>}
                </div>
              </CardBody>
            </Card>
          ))}
          <Pager page={page} total={q.data.total} limit={10} onPage={setPage} />
        </div>
      )}
      <ConfirmDialog open={!!approve} onOpenChange={(o) => !o && setApprove(null)} title={tr("Approve this bazar?", "এই বাজার অনুমোদন করবেন?")} description={tr("The total is deducted once from the Meal Pool. This cannot be undone.", "মোট খরচ একবার মিল পুল থেকে কাটা হবে। এটি আর বাতিল করা যাবে না।")} confirmLabel={tr("Approve", "অনুমোদন")} loading={act.isPending} onConfirm={() => act.mutate({ id: approve, action: "approve" })} />
    </>
  );
}

/* ------------------------------ create list ------------------------------ */

function CreateList({ onDone }: { onDone: () => void }) {
  const { lang, tr } = useI18n();
  const qc = useQueryClient();
  const members = useMembers();
  const cats = useQuery({ queryKey: ["bazar-cats"], queryFn: () => api<Any[]>("/api/bazar/categories") });
  const [category, setCategory] = useState("");
  const [q, setQ] = useState("");
  const items = useQuery({ queryKey: ["bazar-items", category, q], queryFn: () => api<Any[]>(`/api/bazar/items?${new URLSearchParams({ ...(category ? { category } : {}), ...(q.trim() ? { q: q.trim() } : {}) })}`) });
  const [date, setDate] = useState(new Date().toLocaleDateString("en-CA"));
  const [sel, setSel] = useState<Record<string, { name: string; unit: string; qty: string; assignee: string }>>({});
  const [instructions, setInstructions] = useState("");
  const [bulkAssignee, setBulkAssignee] = useState("");

  const create = useMutation({
    mutationFn: (b: unknown) => api("/api/bazar/lists", { method: "POST", body: b }),
    onSuccess: () => { toast.success("Bazar list saved"); setSel({}); void qc.invalidateQueries(); onDone(); },
    onError: (e) => toast.error(errMsg(e)),
  });

  const ids = Object.keys(sel);
  function go(publish: boolean) {
    if (ids.length === 0) return toast.error("Select at least one item");
    const itemsOut: Any[] = [];
    const byMember = new Map<string, string[]>();
    for (const id of ids) {
      const s = sel[id];
      const qty = parseQty(s.qty);
      if (qty == null || qty <= 0) return toast.error(`Enter a valid quantity for ${s.name}`);
      itemsOut.push({ itemId: id, requiredQtyMilli: qty, unit: s.unit });
      if (s.assignee) byMember.set(s.assignee, [...(byMember.get(s.assignee) ?? []), id]);
      else if (publish) return toast.error(`Assign ${s.name} to a member before publishing`);
    }
    create.mutate({ shoppingDate: date, items: itemsOut, assignments: [...byMember].map(([memberUid, itemIds]) => ({ memberUid, itemIds })), instructions: instructions || undefined, publish });
  }

  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <Card>
        <CardHeader title={tr("1. Pick items", "১. পণ্য বাছাই করুন")} />
        <CardBody>
          <div className="mb-3 grid grid-cols-2 gap-2">
            <Select aria-label={tr("Category", "ধরন")} value={category} onChange={(e) => setCategory(e.target.value)}><option value="">{tr("All categories", "সব ধরন")}</option>{cats.data?.map((c) => <option key={c.slug} value={c.slug}>{c.name}</option>)}</Select>
            <Input placeholder={tr("Search…", "খুঁজুন…")} aria-label={tr("Search items", "পণ্য খুঁজুন")} value={q} onChange={(e) => setQ(e.target.value)} />
          </div>
          {items.isLoading ? <PageSkeleton /> : !items.data?.length ? <Empty title={tr("No items", "কোনো পণ্য নেই")} /> : (
            <ul className="max-h-[28rem] divide-y divide-border overflow-y-auto">
              {items.data.map((it) => {
                const on = !!sel[it._id];
                const displayName = lang === "bn" && it.nameBn ? it.nameBn : it.name;
                return (
                  <li key={it._id}>
                    <label className="flex cursor-pointer items-center gap-3 py-2 text-sm">
                      <input type="checkbox" checked={on} onChange={(e) => setSel((s) => { const n = { ...s }; if (e.target.checked) n[it._id] = { name: displayName, unit: it.defaultUnit, qty: "", assignee: bulkAssignee }; else delete n[it._id]; return n; })} />
                      <span className="flex-1">{displayName} {lang === "en" && it.nameBn && <span className="text-xs text-muted">{it.nameBn}</span>}{lang === "bn" && it.nameBn && <span className="text-xs text-muted">({it.name})</span>}</span>
                      <span className="text-xs text-muted">{UNIT_LABELS[it.defaultUnit] ?? it.defaultUnit}</span>
                    </label>
                  </li>
                );
              })}
            </ul>
          )}
        </CardBody>
      </Card>
      <Card>
        <CardHeader title={`${tr("2. Quantities & assignment", "২. পরিমাণ ও দায়িত্ব")} (${ids.length})`} />
        <CardBody className="space-y-3">
          <div className="grid grid-cols-2 gap-2">
            <Field label={tr("Shopping date", "বাজারের তারিখ")}><Input type="date" value={date} onChange={(e) => setDate(e.target.value)} /></Field>
            <Field label={tr("Assign all selected to", "সবগুলো নির্ধারণ করুন")}>
              <Select value={bulkAssignee} onChange={(e) => { setBulkAssignee(e.target.value); setSel((s) => Object.fromEntries(Object.entries(s).map(([k, v]) => [k, { ...v, assignee: e.target.value }]))); }}>
                <option value="">{tr("— choose —", "— নির্বাচন করুন —")}</option>{members.data?.filter((m) => m.status === "active").map((m) => <option key={m.uid} value={m.uid}>{m.name}</option>)}
              </Select>
            </Field>
          </div>
          {ids.length === 0 ? <Empty title={tr("Nothing selected", "কিছুই নির্বাচিত নয়")} hint={tr("Tick items on the left.", "বাম পাশ থেকে পণ্য নির্বাচন করুন।")} /> : (
            <ul className="space-y-2">
              {ids.map((id) => (
                <li key={id} className="grid grid-cols-[1fr_5rem_5rem] gap-2 sm:grid-cols-[1fr_5rem_6rem_9rem]">
                  <span className="self-center text-sm font-medium">{sel[id].name}</span>
                  <Input aria-label={`Quantity ${sel[id].name}`} placeholder={tr("Qty", "পরিমাণ")} inputMode="decimal" value={sel[id].qty} onChange={(e) => setSel((s) => ({ ...s, [id]: { ...s[id], qty: e.target.value } }))} />
                  <Select aria-label="Unit" value={sel[id].unit} onChange={(e) => setSel((s) => ({ ...s, [id]: { ...s[id], unit: e.target.value } }))}>{UNITS.map((u) => <option key={u}>{u}</option>)}</Select>
                  <Select aria-label={`Assignee ${sel[id].name}`} className="col-span-3 sm:col-span-1" value={sel[id].assignee} onChange={(e) => setSel((s) => ({ ...s, [id]: { ...s[id], assignee: e.target.value } }))}>
                    <option value="">{tr("Unassigned", "অনির্ধারিত")}</option>{members.data?.filter((m) => m.status === "active").map((m) => <option key={m.uid} value={m.uid}>{m.name}</option>)}
                  </Select>
                </li>
              ))}
            </ul>
          )}
          <Field label={tr("Instructions", "নির্দেশনা")}><Textarea value={instructions} onChange={(e) => setInstructions(e.target.value)} maxLength={500} /></Field>
          <div className="flex gap-2">
            <Button className="flex-1" loading={create.isPending} onClick={() => go(true)}>{tr("Publish & notify", "প্রকাশ ও নোটিফাই করুন")}</Button>
            <Button variant="outline" disabled={create.isPending} onClick={() => go(false)}>{tr("Save draft", "খসড়া সংরক্ষণ")}</Button>
          </div>
        </CardBody>
      </Card>
    </div>
  );
}

/* ------------------------------ catalog management ------------------------------ */

function Catalog() {
  const { tr } = useI18n();
  const qc = useQueryClient();
  const cats = useQuery({ queryKey: ["bazar-cats"], queryFn: () => api<Any[]>("/api/bazar/categories") });
  const [category, setCategory] = useState("");
  const items = useQuery({ queryKey: ["bazar-items-all", category], queryFn: () => api<Any[]>(`/api/bazar/items?all=1${category ? `&category=${category}` : ""}`) });
  const [f, setF] = useState({ name: "", nameBn: "", categorySlug: "vegetables", defaultUnit: "kg" });
  const [newCat, setNewCat] = useState("");
  const [del, setDel] = useState<Any | null>(null);
  const done = () => { void qc.invalidateQueries({ queryKey: ["bazar-items-all"] }); void qc.invalidateQueries({ queryKey: ["bazar-items"] }); void qc.invalidateQueries({ queryKey: ["bazar-cats"] }); };
  const add = useMutation({ mutationFn: () => api("/api/bazar/items", { method: "POST", body: { ...f, nameBn: f.nameBn || undefined } }), onSuccess: () => { toast.success("Item added"); setF({ ...f, name: "", nameBn: "" }); done(); }, onError: (e) => toast.error(errMsg(e)) });
  const patch = useMutation({ mutationFn: (v: { id: string; body: unknown }) => api(`/api/bazar/items/${v.id}`, { method: "PATCH", body: v.body }), onSuccess: done, onError: (e) => toast.error(errMsg(e)) });
  const remove = useMutation({ mutationFn: (id: string) => api<Any>(`/api/bazar/items/${id}`, { method: "DELETE" }), onSuccess: () => { toast.success("Removed"); setDel(null); done(); }, onError: (e) => toast.error(errMsg(e)) });
  const addCat = useMutation({ mutationFn: () => api("/api/bazar/categories", { method: "POST", body: { name: newCat.trim() } }), onSuccess: () => { toast.success("Category created"); setNewCat(""); done(); }, onError: (e) => toast.error(errMsg(e)) });

  return (
    <div className="grid gap-4 lg:grid-cols-3">
      <div className="space-y-4">
        <Card>
          <CardHeader title={tr("Add item", "নতুন পণ্য যোগ")} />
          <CardBody className="space-y-3">
            <Field label={tr("Name", "নাম (ইংরেজি)")}><Input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} maxLength={60} /></Field>
            <Field label={tr("Bangla name (optional)", "বাংলা নাম (ঐচ্ছিক)")}><Input value={f.nameBn} onChange={(e) => setF({ ...f, nameBn: e.target.value })} maxLength={60} /></Field>
            <Field label={tr("Category", "ধরন")}><Select value={f.categorySlug} onChange={(e) => setF({ ...f, categorySlug: e.target.value })}>{cats.data?.map((c) => <option key={c.slug} value={c.slug}>{c.name}</option>)}</Select></Field>
            <Field label={tr("Default unit", "ডিফল্ট একক")}><Select value={f.defaultUnit} onChange={(e) => setF({ ...f, defaultUnit: e.target.value })}>{UNITS.map((u) => <option key={u} value={u}>{UNIT_LABELS[u] ?? u}</option>)}</Select></Field>
            <Button className="w-full" loading={add.isPending} disabled={!f.name.trim()} onClick={() => add.mutate()}>{tr("Add item", "পণ্য যোগ করুন")}</Button>
          </CardBody>
        </Card>
        <Card>
          <CardHeader title={tr("Custom category", "নতুন ধরন")} />
          <CardBody className="flex gap-2"><Input aria-label="Category name" value={newCat} onChange={(e) => setNewCat(e.target.value)} maxLength={40} /><Button loading={addCat.isPending} disabled={newCat.trim().length < 2} onClick={() => addCat.mutate()}>{tr("Add", "যোগ")}</Button></CardBody>
        </Card>
      </div>
      <Card className="lg:col-span-2">
        <CardHeader title={tr("Catalog", "পণ্য ক্যাটালগ")} action={<Select aria-label="Filter category" value={category} onChange={(e) => setCategory(e.target.value)} className="w-44"><option value="">{tr("All", "সব")}</option>{cats.data?.map((c) => <option key={c.slug} value={c.slug}>{c.name}</option>)}</Select>} />
        <CardBody>
          {items.isLoading ? <PageSkeleton /> : (
            <Table>
              <thead><tr><Th>{tr("Item", "পণ্য")}</Th><Th>{tr("Category", "ধরন")}</Th><Th>{tr("Default unit", "ডিফল্ট একক")}</Th><Th>{tr("Active", "সক্রিয়")}</Th><Th /></tr></thead>
              <tbody>
                {(items.data ?? []).map((i) => (
                  <tr key={i._id}>
                    <Td>{i.name}</Td>
                    <Td className="text-xs">{cats.data?.find((c) => c.slug === i.categorySlug)?.name ?? i.categorySlug}</Td>
                    <Td><Select aria-label={`Unit for ${i.name}`} className="w-28" value={i.defaultUnit} onChange={(e) => patch.mutate({ id: i._id, body: { defaultUnit: e.target.value } })}>{UNITS.map((u) => <option key={u}>{u}</option>)}</Select></Td>
                    <Td><input type="checkbox" aria-label={`Active ${i.name}`} checked={i.active} onChange={(e) => patch.mutate({ id: i._id, body: { active: e.target.checked } })} /></Td>
                    <Td><Button size="sm" variant="ghost" aria-label={`Delete ${i.name}`} onClick={() => setDel(i)}><Trash2 className="h-4 w-4" /></Button></Td>
                  </tr>
                ))}
              </tbody>
            </Table>
          )}
        </CardBody>
      </Card>
      <ConfirmDialog open={!!del} onOpenChange={(o) => !o && setDel(null)} danger title={tr(`Delete ${del?.name ?? ""}?`, `${del?.name ?? ""} মুছবেন?`)} description={tr("Unused items are deleted. Items already used in past lists are archived so history stays intact.", "অব্যবহৃত পণ্য মুছে ফেলা হয়। আগের তালিকায় ব্যবহৃত পণ্য ইতিহাস ঠিক রাখতে আর্কাইভ করা হয়।")} confirmLabel={tr("Delete", "মুছুন")} loading={remove.isPending} onConfirm={() => remove.mutate(del._id)} />
    </div>
  );
}
