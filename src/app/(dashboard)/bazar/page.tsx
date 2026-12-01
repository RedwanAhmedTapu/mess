"use client";

import { useMemo, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, Check, ChevronDown, ChevronRight, Edit3, Plus, Trash2, X } from "lucide-react";
import { toast } from "sonner";
import { api, errMsg } from "@/lib/client-api";
import { isStaffRole, useMe, useMembers } from "@/hooks/use-me";
import { cn, newRequestId, thisMonthLocal } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Card, CardBody, CardHeader, Stat } from "@/components/ui/card";
import { Field, Input, Select, Textarea } from "@/components/ui/form";
import { Badge, Empty, ErrorState, PageHeader, PageSkeleton, Pager, Table, Td, Th } from "@/components/ui/misc";
import { ConfirmDialog, Modal } from "@/components/ui/dialog";
import { Money, MonthPicker, parseBdtToPoisha } from "@/components/shared/format";
import { UNITS, UNIT_LABELS } from "@/constants/bazar";
import { calcItemizedSum, formatQty, parseQty } from "@/lib/domain/bazar";
import { useI18n } from "@/lib/i18n";

/* eslint-disable @typescript-eslint/no-explicit-any */
type Any = any;
type Tab = "entries" | "pending" | "catalog";

interface ItemDraft {
  name: string;
  categorySlug: string;
  unit: string;
  qty: string;
  unitPrice: string;
  total: string;
}

const STATUS_TONE: Record<string, "green" | "yellow" | "red" | "gray"> = {
  approved: "green",
  pending: "yellow",
  rejected: "red",
  voided: "gray",
};

export default function BazarPage() {
  const { t, tr } = useI18n();
  const me = useMe();
  const staff = isStaffRole(me.data?.user.role);
  const [tab, setTab] = useState<Tab>("entries");

  const tabs: [Tab, string][] = [
    ["entries", tr("Bazar entries", "বাজার এন্ট্রি")],
    ...(staff
      ? ([
          ["pending", tr("Pending approvals", "অনুমোদনের অপেক্ষায়")],
          ["catalog", tr("Item catalog", "পণ্য তালিকা")],
        ] as [Tab, string][])
      : []),
  ];

  return (
    <>
      <PageHeader
        title={t("bazar")}
        subtitle={tr(
          "Buyers add bazar totals with optional itemized breakdown; Manager approves entries into the Meal Pool.",
          "ক্রেতারা বাজারের মোট খরচ (এবং ঐচ্ছিক পণ্যের তালিকা) যোগ করবেন; ম্যানেজার অনুমোদন করলে তা মিল পুল থেকে কাটা হবে।",
        )}
      />
      <div className="mb-3 flex gap-2 overflow-x-auto" role="tablist">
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

      {tab === "entries" && <EntriesView staff={staff} defaultStatus="" />}
      {tab === "pending" && staff && <EntriesView staff={staff} defaultStatus="pending" pendingMode />}
      {tab === "catalog" && staff && <Catalog />}
    </>
  );
}

/* ------------------------------ bazar entries view ------------------------------ */

function EntriesView({ staff, defaultStatus, pendingMode = false }: { staff: boolean; defaultStatus: string; pendingMode?: boolean }) {
  const { tr } = useI18n();
  const me = useMe();
  const members = useMembers();
  const qc = useQueryClient();
  const catalog = useQuery({ queryKey: ["bazar-items-suggest"], queryFn: () => api<Any[]>("/api/bazar/items") });

  const [month, setMonth] = useState(pendingMode ? "" : thisMonthLocal());
  const [buyerUid, setBuyerUid] = useState("");
  const [status, setStatus] = useState(defaultStatus);
  const [q, setQ] = useState("");
  const [sort, setSort] = useState<"date_desc" | "date_asc" | "amount_desc" | "amount_asc">("date_desc");
  const [page, setPage] = useState(1);
  const [expandedIds, setExpandedIds] = useState<Set<string>>(() => new Set());

  // Add / Edit modal
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<Any | null>(null);
  const reqIdRef = useRef(newRequestId());
  const [formDate, setFormDate] = useState(() => new Date().toLocaleDateString("en-CA"));
  const [formTotal, setFormTotal] = useState("");
  const [formNote, setFormNote] = useState("");
  const [formBuyer, setFormBuyer] = useState("");
  const [formApproveNow, setFormApproveNow] = useState(false);
  const [showItems, setShowItems] = useState(false);
  const [formItems, setFormItems] = useState<ItemDraft[]>([]);

  // Reason modals for Reject / Void / Delete confirm
  const [reasonModal, setReasonModal] = useState<{ mode: "reject" | "void"; entry: Any } | null>(null);
  const [reasonText, setReasonText] = useState("");
  const [deleteTarget, setDeleteTarget] = useState<Any | null>(null);

  const qs = new URLSearchParams({ page: String(page), limit: "20", sort });
  if (month) qs.set("month", month);
  if (buyerUid) qs.set("buyerUid", buyerUid);
  if (status) qs.set("status", status);
  if (q.trim()) qs.set("q", q.trim());

  const list = useQuery({
    queryKey: ["bazar-entries", qs.toString()],
    queryFn: () => api<Any>(`/api/bazar/entries?${qs}`),
  });

  const invalidateAll = () => {
    void qc.invalidateQueries({ queryKey: ["bazar-entries"] });
    void qc.invalidateQueries({ queryKey: ["pool"] });
    void qc.invalidateQueries({ queryKey: ["dashboard"] });
    void qc.invalidateQueries({ queryKey: ["balances"] });
    void qc.invalidateQueries({ queryKey: ["statements"] });
  };

  const createMut = useMutation({
    mutationFn: (b: unknown) => api<Any>("/api/bazar/entries", { method: "POST", body: b }),
    onSuccess: (r) => {
      toast.success(
        r.duplicate
          ? tr("Already recorded", "ইতিমধ্যেই সংরক্ষিত হয়েছে")
          : r.status === "approved"
            ? tr("Bazar recorded & approved", "বাজার সংরক্ষিত ও অনুমোদিত হয়েছে")
            : tr("Bazar submitted for approval", "বাজার অনুমোদনের জন্য জমা দেওয়া হয়েছে"),
      );
      setModalOpen(false);
      reqIdRef.current = newRequestId();
      invalidateAll();
    },
    onError: (e) => toast.error(errMsg(e)),
  });

  const actionMut = useMutation({
    mutationFn: ({ id, body }: { id: string; body: unknown }) => api(`/api/bazar/entries/${id}`, { method: "PATCH", body }),
    onSuccess: () => {
      toast.success(tr("Updated", "আপডেট সম্পন্ন"));
      setModalOpen(false);
      setReasonModal(null);
      setReasonText("");
      invalidateAll();
    },
    onError: (e) => toast.error(errMsg(e)),
  });

  const deleteMut = useMutation({
    mutationFn: (id: string) => api(`/api/bazar/entries/${id}`, { method: "DELETE" }),
    onSuccess: () => {
      toast.success(tr("Entry deleted", "এন্ট্রি মুছে ফেলা হয়েছে"));
      setDeleteTarget(null);
      invalidateAll();
    },
    onError: (e) => toast.error(errMsg(e)),
  });

  function openNewModal() {
    setEditing(null);
    reqIdRef.current = newRequestId();
    setFormDate(new Date().toLocaleDateString("en-CA"));
    setFormTotal("");
    setFormNote("");
    setFormBuyer(me.data?.user.uid ?? "");
    setFormApproveNow(false);
    setShowItems(false);
    setFormItems([]);
    setModalOpen(true);
  }

  function openEditModal(entry: Any) {
    setEditing(entry);
    setFormDate(entry.date);
    setFormTotal(String(entry.totalPoisha / 100));
    setFormNote(entry.note ?? "");
    setFormBuyer(entry.buyerUid);
    setFormApproveNow(false);
    const items: ItemDraft[] = (entry.items ?? []).map((it: Any) => ({
      name: it.name,
      categorySlug: it.categorySlug ?? "",
      unit: it.unit ?? "kg",
      qty: typeof it.qtyMilli === "number" ? String(it.qtyMilli / 1000) : "",
      unitPrice: typeof it.unitPricePoisha === "number" ? String(it.unitPricePoisha / 100) : "",
      total: typeof it.totalPoisha === "number" ? String(it.totalPoisha / 100) : "",
    }));
    setShowItems(items.length > 0);
    setFormItems(items);
    setModalOpen(true);
  }

  const parsedItems = useMemo(() => {
    const out: Any[] = [];
    for (const r of formItems) {
      if (!r.name.trim()) continue;
      const item: Any = { name: r.name.trim() };
      if (r.categorySlug) item.categorySlug = r.categorySlug;
      if (r.unit.trim()) item.unit = r.unit.trim();
      const qty = r.qty.trim() ? parseQty(r.qty) : null;
      if (qty != null) item.qtyMilli = qty;
      const up = r.unitPrice.trim() ? parseBdtToPoisha(r.unitPrice) : null;
      if (up != null) item.unitPricePoisha = up;
      const tot = r.total.trim() ? parseBdtToPoisha(r.total) : null;
      if (tot != null) item.totalPoisha = tot;
      out.push(item);
    }
    return out;
  }, [formItems]);

  const itemizedCheck = useMemo(() => {
    const totalPoisha = parseBdtToPoisha(formTotal) ?? 0;
    const { sumPoisha, pricedCount } = calcItemizedSum(parsedItems);
    return { totalPoisha, sumPoisha, pricedCount, mismatch: totalPoisha > 0 && pricedCount > 0 && sumPoisha !== totalPoisha };
  }, [formTotal, parsedItems]);

  function submitModal() {
    const totalPoisha = parseBdtToPoisha(formTotal);
    if (totalPoisha == null || totalPoisha <= 0) {
      return toast.error(tr("Enter a valid total amount (৳)", "সঠিক মোট টাকা লিখুন (৳)"));
    }
    for (const r of formItems) {
      if (!r.name.trim()) continue;
      if (r.qty.trim() && parseQty(r.qty) == null) return toast.error(`Invalid quantity for ${r.name}`);
      if (r.unitPrice.trim() && parseBdtToPoisha(r.unitPrice) == null) return toast.error(`Invalid unit price for ${r.name}`);
      if (r.total.trim() && parseBdtToPoisha(r.total) == null) return toast.error(`Invalid total for ${r.name}`);
    }

    if (editing) {
      actionMut.mutate({
        id: editing._id,
        body: {
          action: "edit",
          date: formDate,
          totalPoisha,
          note: formNote.trim() || null,
          items: parsedItems.length ? parsedItems : null,
        },
      });
    } else {
      createMut.mutate({
        buyerUid: staff && formBuyer ? formBuyer : undefined,
        date: formDate,
        totalPoisha,
        note: formNote.trim() || undefined,
        items: parsedItems.length ? parsedItems : undefined,
        approveNow: staff ? formApproveNow : undefined,
        clientRequestId: reqIdRef.current,
      });
    }
  }

  const summary = list.data?.summary;

  return (
    <div className="space-y-4">
      {!pendingMode && summary && (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <Stat label={tr("Approved total", "অনুমোদিত মোট")} value={<Money poisha={summary.approvedTotalPoisha} />} hint={`${summary.approvedCount} ${tr("entries", "টি")}`} tone="success" />
          <Stat label={tr("Pending total", "অপেক্ষমাণ মোট")} value={<Money poisha={summary.pendingTotalPoisha} />} hint={`${summary.pendingCount} ${tr("entries", "টি")}`} />
          <Stat label={tr("Rejected", "বাতিল")} value={summary.rejectedCount} />
          <Stat label={tr("Voided", "ভয়েড")} value={summary.voidedCount} />
        </div>
      )}

      <Card>
        <CardHeader
          title={pendingMode ? tr("Pending bazar approvals", "অনুমোদনের অপেক্ষায় বাজার") : tr("Bazar entries", "বাজার এন্ট্রি")}
          action={
            <Button onClick={openNewModal}>
              <Plus className="h-4 w-4" /> {tr("Add bazar entry", "বাজার যোগ করুন")}
            </Button>
          }
        />
        <CardBody>
          <div className="mb-3 grid gap-2 sm:grid-cols-5">
            {!pendingMode ? (
              <MonthPicker
                value={month || thisMonthLocal()}
                onChange={(m) => {
                  setMonth(m);
                  setPage(1);
                }}
              />
            ) : (
              <Select aria-label="Month filter" value={month} onChange={(e) => { setMonth(e.target.value); setPage(1); }}>
                <option value="">{tr("All months", "সব মাস")}</option>
                <option value={thisMonthLocal()}>{tr("Current month", "চলতি মাস")}</option>
              </Select>
            )}
            <Select aria-label={tr("Buyer", "ক্রেতা")} value={buyerUid} onChange={(e) => { setBuyerUid(e.target.value); setPage(1); }}>
              <option value="">{tr("All buyers", "সব ক্রেতা")}</option>
              {members.data?.map((m) => (
                <option key={m.uid} value={m.uid}>
                  {m.name}
                </option>
              ))}
            </Select>
            {!pendingMode && (
              <Select aria-label={tr("Status", "অবস্থা")} value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }}>
                <option value="">{tr("All statuses", "সব অবস্থা")}</option>
                <option value="pending">{tr("Pending", "অপেক্ষমাণ")}</option>
                <option value="approved">{tr("Approved", "অনুমোদিত")}</option>
                <option value="rejected">{tr("Rejected", "বাতিল")}</option>
                <option value="voided">{tr("Voided", "ভয়েড")}</option>
              </Select>
            )}
            <Input placeholder={tr("Search item or note…", "পণ্য বা নোট খুঁজুন…")} value={q} onChange={(e) => { setQ(e.target.value); setPage(1); }} />
            <Select aria-label={tr("Sort", "সাজান")} value={sort} onChange={(e) => setSort(e.target.value as typeof sort)}>
              <option value="date_desc">{tr("Newest first", "নতুন আগে")}</option>
              <option value="date_asc">{tr("Oldest first", "পুরনো আগে")}</option>
              <option value="amount_desc">{tr("Highest amount", "বেশি টাকা আগে")}</option>
              <option value="amount_asc">{tr("Lowest amount", "কম টাকা আগে")}</option>
            </Select>
          </div>

          {list.isLoading ? (
            <PageSkeleton />
          ) : list.isError ? (
            <ErrorState message={errMsg(list.error)} onRetry={() => list.refetch()} />
          ) : !list.data?.items.length ? (
            <Empty title={tr("No bazar entries found", "কোনো বাজার এন্ট্রি পাওয়া যায়নি")} hint={tr("Click 'Add bazar entry' to record shopping.", "'বাজার যোগ করুন' বাটনে ক্লিক করে নতুন বাজার লিখুন।")} />
          ) : (
            <>
              <div className="space-y-2.5">
                {(list.data.items as Any[]).map((entry) => {
                  const isOwner = entry.buyerUid === me.data?.user.uid;
                  const expanded = expandedIds.has(entry._id);
                  const hasItems = (entry.items?.length ?? 0) > 0;
                  return (
                    <div key={entry._id} className={cn("rounded-xl border border-border p-3", entry.status === "voided" && "opacity-65")}>
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-2">
                          {hasItems && (
                            <button
                              type="button"
                              aria-label={expanded ? "Collapse items" : "Expand items"}
                              onClick={() =>
                                setExpandedIds((prev) => {
                                  const next = new Set(prev);
                                  if (next.has(entry._id)) next.delete(entry._id);
                                  else next.add(entry._id);
                                  return next;
                                })
                              }
                              className="rounded p-1 hover:bg-gray-100"
                            >
                              {expanded ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
                            </button>
                          )}
                          <span className="font-semibold text-sm">{entry.date}</span>
                          <span className="text-sm text-muted">· {entry.buyerName}</span>
                          <Badge tone={STATUS_TONE[entry.status] ?? "gray"}>{entry.status}</Badge>
                          {hasItems && (
                            <Badge tone="gray">
                              {entry.items.length} {tr("items", "পণ্য")}
                            </Badge>
                          )}
                          {entry.itemizedMismatch && (
                            <Badge tone="yellow">
                              {tr("Itemized", "তালিকা")} <Money poisha={entry.itemizedSumPoisha} /> {tr("of", "/")} <Money poisha={entry.totalPoisha} />
                            </Badge>
                          )}
                        </div>

                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-base font-bold tabular-nums">
                            <Money poisha={entry.totalPoisha} />
                          </span>

                          {isOwner && (entry.status === "pending" || entry.status === "rejected") && (
                            <Button size="sm" variant="outline" onClick={() => openEditModal(entry)}>
                              <Edit3 className="h-3.5 w-3.5" /> {entry.status === "rejected" ? tr("Fix & resubmit", "ঠিক করে জমা") : tr("Edit", "এডিট")}
                            </Button>
                          )}
                          {isOwner && entry.status === "pending" && (
                            <Button size="sm" variant="ghost" aria-label={tr("Delete", "মুছুন")} onClick={() => setDeleteTarget(entry)}>
                              <Trash2 className="h-4 w-4 text-danger" />
                            </Button>
                          )}

                          {staff && entry.status === "pending" && (
                            <>
                              <Button size="sm" onClick={() => actionMut.mutate({ id: entry._id, body: { action: "approve" } })} loading={actionMut.isPending}>
                                <Check className="h-3.5 w-3.5" /> {tr("Approve", "অনুমোদন")}
                              </Button>
                              <Button size="sm" variant="outline" onClick={() => { setReasonModal({ mode: "reject", entry }); setReasonText(""); }}>
                                <X className="h-3.5 w-3.5" /> {tr("Reject", "বাতিল")}
                              </Button>
                            </>
                          )}
                          {staff && entry.status === "approved" && (
                            <Button size="sm" variant="outline" onClick={() => { setReasonModal({ mode: "void", entry }); setReasonText(""); }}>
                              {tr("Void", "ভয়েড")}
                            </Button>
                          )}
                        </div>
                      </div>

                      {entry.note && <p className="mt-1.5 text-xs text-muted">{entry.note}</p>}
                      {entry.status === "rejected" && entry.rejectionReason && (
                        <p className="mt-1 text-xs text-danger">
                          {tr("Rejected:", "বাতিলের কারণ:")} {entry.rejectionReason}
                        </p>
                      )}
                      {entry.status === "voided" && entry.voidReason && (
                        <p className="mt-1 text-xs text-danger">
                          {tr("Voided:", "ভয়েডের কারণ:")} {entry.voidReason}
                        </p>
                      )}

                      {expanded && hasItems && (
                        <div className="mt-2.5 overflow-x-auto rounded-lg bg-background/70 p-2">
                          <table className="w-full text-xs">
                            <thead>
                              <tr className="text-left text-muted">
                                <th className="py-1 pr-2">{tr("Item", "পণ্য")}</th>
                                <th className="py-1 pr-2">{tr("Qty", "পরিমাণ")}</th>
                                <th className="py-1 pr-2 text-right">{tr("Unit price", "দর")}</th>
                                <th className="py-1 text-right">{tr("Total", "মোট")}</th>
                              </tr>
                            </thead>
                            <tbody>
                              {entry.items.map((it: Any, idx: number) => (
                                <tr key={idx} className="border-t border-border/50">
                                  <td className="py-1 pr-2 font-medium">{it.name}</td>
                                  <td className="py-1 pr-2">{typeof it.qtyMilli === "number" ? `${formatQty(it.qtyMilli)} ${it.unit ?? ""}` : "—"}</td>
                                  <td className="py-1 pr-2 text-right">{typeof it.unitPricePoisha === "number" ? <Money poisha={it.unitPricePoisha} /> : "—"}</td>
                                  <td className="py-1 text-right">{typeof it.totalPoisha === "number" ? <Money poisha={it.totalPoisha} /> : "—"}</td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
              <Pager page={page} total={list.data.total} limit={20} onPage={setPage} />
            </>
          )}
        </CardBody>
      </Card>

      {/* Add / Edit Bazar Entry Modal */}
      <Modal
        open={modalOpen}
        onOpenChange={setModalOpen}
        title={editing ? tr("Edit bazar entry", "বাজার এন্ট্রি এডিট") : tr("Add bazar entry", "নতুন বাজার এন্ট্রি")}
        description={tr("Total amount and date are required. Approved entries deduct from the Meal Pool.", "মোট টাকা ও তারিখ আবশ্যক। অনুমোদিত হলে টাকা মিল পুল থেকে কাটা হবে।")}
      >
        <div className="space-y-3">
          {staff && !editing && (
            <Field label={tr("Buyer (member)", "ক্রেতা (সদস্য)")}>
              <Select value={formBuyer} onChange={(e) => setFormBuyer(e.target.value)}>
                {members.data?.filter((m) => m.status === "active").map((m) => (
                  <option key={m.uid} value={m.uid}>
                    {m.name}
                  </option>
                ))}
              </Select>
            </Field>
          )}
          <div className="grid grid-cols-2 gap-3">
            <Field label={tr("Shopping date", "বাজারের তারিখ")}>
              <Input type="date" value={formDate} onChange={(e) => setFormDate(e.target.value)} />
            </Field>
            <Field label={tr("Total spent (৳)", "মোট খরচ (৳)")}>
              <Input inputMode="decimal" placeholder="1250" value={formTotal} onChange={(e) => setFormTotal(e.target.value)} />
            </Field>
          </div>
          <Field label={tr("Note (optional)", "নোট (ঐচ্ছিক)")}>
            <Textarea value={formNote} onChange={(e) => setFormNote(e.target.value)} maxLength={500} placeholder={tr("Market summary or bill note…", "বাজারের বিবরণ…")} />
          </Field>

          {staff && !editing && (
            <label className="flex items-center gap-2 text-xs font-medium">
              <input type="checkbox" checked={formApproveNow} onChange={(e) => setFormApproveNow(e.target.checked)} />
              {tr("Approve immediately (deducts from Meal Pool right away)", "সাথে সাথে অনুমোদন করুন (মিল পুল থেকে সরাসরি কাটা হবে)")}
            </label>
          )}

          {/* Collapsible optional items */}
          <div className="rounded-xl border border-border p-3">
            <button
              type="button"
              onClick={() => setShowItems((s) => !s)}
              className="flex w-full items-center justify-between text-xs font-semibold text-primary"
            >
              <span>{tr(`Add items (optional) — ${formItems.length}`, `পণ্যের তালিকা যোগ করুন (ঐচ্ছিক) — ${formItems.length}`)}</span>
              {showItems ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
            </button>
            {showItems && (
              <div className="mt-3 space-y-2">
                {catalog.data && catalog.data.length > 0 && (
                  <Select
                    aria-label="Quick add from catalog"
                    value=""
                    onChange={(e) => {
                      const it = catalog.data?.find((x) => x._id === e.target.value);
                      if (it) {
                        setFormItems((prev) => [
                          ...prev,
                          { name: it.name, categorySlug: it.categorySlug, unit: it.defaultUnit, qty: "", unitPrice: "", total: "" },
                        ]);
                      }
                    }}
                  >
                    <option value="">{tr("+ Pick from item catalog…", "+ ক্যাটালগ থেকে পণ্য যোগ করুন…")}</option>
                    {catalog.data.map((it) => (
                      <option key={it._id} value={it._id}>
                        {it.name} ({it.defaultUnit})
                      </option>
                    ))}
                  </Select>
                )}

                {formItems.map((it, idx) => (
                  <div key={idx} className="grid grid-cols-2 gap-1.5 rounded-lg border border-border p-2 sm:grid-cols-[1fr_4.5rem_4.5rem_5rem_5rem_2rem]">
                    <Input
                      placeholder={tr("Item name", "পণ্যের নাম")}
                      value={it.name}
                      onChange={(e) => setFormItems((s) => s.map((x, i) => (i === idx ? { ...x, name: e.target.value } : x)))}
                    />
                    <Input
                      placeholder={tr("Qty", "পরিমাণ")}
                      inputMode="decimal"
                      value={it.qty}
                      onChange={(e) => setFormItems((s) => s.map((x, i) => (i === idx ? { ...x, qty: e.target.value } : x)))}
                    />
                    <Select value={it.unit} onChange={(e) => setFormItems((s) => s.map((x, i) => (i === idx ? { ...x, unit: e.target.value } : x)))}>
                      {UNITS.map((u) => (
                        <option key={u} value={u}>
                          {u}
                        </option>
                      ))}
                    </Select>
                    <Input
                      placeholder={tr("Rate", "দর")}
                      inputMode="decimal"
                      value={it.unitPrice}
                      onChange={(e) => setFormItems((s) => s.map((x, i) => (i === idx ? { ...x, unitPrice: e.target.value } : x)))}
                    />
                    <Input
                      placeholder={tr("Total", "মোট")}
                      inputMode="decimal"
                      value={it.total}
                      onChange={(e) => setFormItems((s) => s.map((x, i) => (i === idx ? { ...x, total: e.target.value } : x)))}
                    />
                    <Button size="sm" variant="ghost" aria-label="Remove item" onClick={() => setFormItems((s) => s.filter((_, i) => i !== idx))}>
                      <Trash2 className="h-3.5 w-3.5 text-danger" />
                    </Button>
                  </div>
                ))}

                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => setFormItems((s) => [...s, { name: "", categorySlug: "", unit: "kg", qty: "", unitPrice: "", total: "" }])}
                >
                  <Plus className="h-3.5 w-3.5" /> {tr("Add custom item row", "নিজে পণ্য লিখুন")}
                </Button>

                {itemizedCheck.pricedCount > 0 && (
                  <div
                    className={`flex items-center gap-2 rounded-lg p-2 text-xs ${
                      itemizedCheck.mismatch ? "border border-amber-200 bg-amber-50 text-amber-900" : "border border-green-200 bg-green-50 text-green-800"
                    }`}
                  >
                    {itemizedCheck.mismatch && <AlertTriangle className="h-3.5 w-3.5 shrink-0" />}
                    <span>
                      {tr("Itemized", "তালিকাভুক্ত")} <Money poisha={itemizedCheck.sumPoisha} /> {tr("of", "/")} <Money poisha={itemizedCheck.totalPoisha} />
                      {itemizedCheck.mismatch && ` — ${tr("mismatch allowed, but review before submitting", "মিল না থাকলেও সংরক্ষণ করা যাবে")}`}
                    </span>
                  </div>
                )}
              </div>
            )}
          </div>

          <Button className="w-full" loading={createMut.isPending || actionMut.isPending} onClick={submitModal}>
            {editing ? tr("Save changes", "পরিবর্তন সংরক্ষণ") : tr("Submit bazar entry", "বাজার এন্ট্রি জমা দিন")}
          </Button>
        </div>
      </Modal>

      {/* Reject / Void reason modal */}
      <Modal
        open={!!reasonModal}
        onOpenChange={(o) => !o && setReasonModal(null)}
        title={reasonModal?.mode === "void" ? tr("Void approved bazar?", "অনুমোদিত বাজার ভয়েড করবেন?") : tr("Reject bazar entry?", "বাজার এন্ট্রি বাতিল করবেন?")}
        description={tr("A clear reason is required and recorded in the audit log.", "কারণ উল্লেখ করা আবশ্যক যা অডিট লগে সংরক্ষিত হবে।")}
      >
        <div className="space-y-3">
          <Field label={tr("Reason", "কারণ")}>
            <Textarea value={reasonText} onChange={(e) => setReasonText(e.target.value)} maxLength={300} />
          </Field>
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => setReasonModal(null)}>
              {tr("Cancel", "বাতিল")}
            </Button>
            <Button
              variant="danger"
              loading={actionMut.isPending}
              disabled={reasonText.trim().length < 3}
              onClick={() =>
                reasonModal &&
                actionMut.mutate({
                  id: reasonModal.entry._id,
                  body: { action: reasonModal.mode, reason: reasonText.trim() },
                })
              }
            >
              {reasonModal?.mode === "void" ? tr("Void entry", "ভয়েড করুন") : tr("Reject entry", "বাতিল করুন")}
            </Button>
          </div>
        </div>
      </Modal>

      <ConfirmDialog
        open={!!deleteTarget}
        onOpenChange={(o) => !o && setDeleteTarget(null)}
        danger
        title={tr("Delete pending bazar entry?", "অপেক্ষমাণ বাজার এন্ট্রি মুছবেন?")}
        description={tr("Only pending entries can be deleted.", "শুধুমাত্র অপেক্ষমাণ এন্ট্রিই মুছে ফেলা যায়।")}
        confirmLabel={tr("Delete", "মুছুন")}
        loading={deleteMut.isPending}
        onConfirm={() => deleteTarget && deleteMut.mutate(deleteTarget._id)}
      />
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
  const done = () => {
    void qc.invalidateQueries({ queryKey: ["bazar-items-all"] });
    void qc.invalidateQueries({ queryKey: ["bazar-items-suggest"] });
    void qc.invalidateQueries({ queryKey: ["bazar-cats"] });
  };
  const add = useMutation({
    mutationFn: () => api("/api/bazar/items", { method: "POST", body: { ...f, nameBn: f.nameBn || undefined } }),
    onSuccess: () => {
      toast.success("Item added");
      setF({ ...f, name: "", nameBn: "" });
      done();
    },
    onError: (e) => toast.error(errMsg(e)),
  });
  const patch = useMutation({
    mutationFn: (v: { id: string; body: unknown }) => api(`/api/bazar/items/${v.id}`, { method: "PATCH", body: v.body }),
    onSuccess: done,
    onError: (e) => toast.error(errMsg(e)),
  });
  const remove = useMutation({
    mutationFn: (id: string) => api<Any>(`/api/bazar/items/${id}`, { method: "DELETE" }),
    onSuccess: () => {
      toast.success("Removed");
      setDel(null);
      done();
    },
    onError: (e) => toast.error(errMsg(e)),
  });
  const addCat = useMutation({
    mutationFn: () => api("/api/bazar/categories", { method: "POST", body: { name: newCat.trim() } }),
    onSuccess: () => {
      toast.success("Category created");
      setNewCat("");
      done();
    },
    onError: (e) => toast.error(errMsg(e)),
  });

  return (
    <div className="grid gap-4 lg:grid-cols-3">
      <div className="space-y-4">
        <Card>
          <CardHeader title={tr("Add item", "নতুন পণ্য যোগ")} />
          <CardBody className="space-y-3">
            <Field label={tr("Name", "নাম (ইংরেজি)")}>
              <Input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} maxLength={60} />
            </Field>
            <Field label={tr("Bangla name (optional)", "বাংলা নাম (ঐচ্ছিক)")}>
              <Input value={f.nameBn} onChange={(e) => setF({ ...f, nameBn: e.target.value })} maxLength={60} />
            </Field>
            <Field label={tr("Category", "ধরন")}>
              <Select value={f.categorySlug} onChange={(e) => setF({ ...f, categorySlug: e.target.value })}>
                {cats.data?.map((c) => (
                  <option key={c.slug} value={c.slug}>
                    {c.name}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label={tr("Default unit", "ডিফল্ট একক")}>
              <Select value={f.defaultUnit} onChange={(e) => setF({ ...f, defaultUnit: e.target.value })}>
                {UNITS.map((u) => (
                  <option key={u} value={u}>
                    {UNIT_LABELS[u] ?? u}
                  </option>
                ))}
              </Select>
            </Field>
            <Button className="w-full" loading={add.isPending} disabled={!f.name.trim()} onClick={() => add.mutate()}>
              {tr("Add item", "পণ্য যোগ করুন")}
            </Button>
          </CardBody>
        </Card>
        <Card>
          <CardHeader title={tr("Custom category", "নতুন ধরন")} />
          <CardBody className="flex gap-2">
            <Input aria-label="Category name" value={newCat} onChange={(e) => setNewCat(e.target.value)} maxLength={40} />
            <Button loading={addCat.isPending} disabled={newCat.trim().length < 2} onClick={() => addCat.mutate()}>
              {tr("Add", "যোগ")}
            </Button>
          </CardBody>
        </Card>
      </div>
      <Card className="lg:col-span-2">
        <CardHeader
          title={tr("Catalog", "পণ্য ক্যাটালগ")}
          action={
            <Select aria-label="Filter category" value={category} onChange={(e) => setCategory(e.target.value)} className="w-44">
              <option value="">{tr("All", "সব")}</option>
              {cats.data?.map((c) => (
                <option key={c.slug} value={c.slug}>
                  {c.name}
                </option>
              ))}
            </Select>
          }
        />
        <CardBody>
          {items.isLoading ? (
            <PageSkeleton />
          ) : (
            <Table>
              <thead>
                <tr>
                  <Th>{tr("Item", "পণ্য")}</Th>
                  <Th>{tr("Category", "ধরন")}</Th>
                  <Th>{tr("Default unit", "ডিফল্ট একক")}</Th>
                  <Th>{tr("Active", "সক্রিয়")}</Th>
                  <Th />
                </tr>
              </thead>
              <tbody>
                {(items.data ?? []).map((i) => (
                  <tr key={i._id}>
                    <Td>{i.name}</Td>
                    <Td className="text-xs">{cats.data?.find((c) => c.slug === i.categorySlug)?.name ?? i.categorySlug}</Td>
                    <Td>
                      <Select aria-label={`Unit for ${i.name}`} className="w-28" value={i.defaultUnit} onChange={(e) => patch.mutate({ id: i._id, body: { defaultUnit: e.target.value } })}>
                        {UNITS.map((u) => (
                          <option key={u}>{u}</option>
                        ))}
                      </Select>
                    </Td>
                    <Td>
                      <input type="checkbox" aria-label={`Active ${i.name}`} checked={i.active} onChange={(e) => patch.mutate({ id: i._id, body: { active: e.target.checked } })} />
                    </Td>
                    <Td>
                      <Button size="sm" variant="ghost" aria-label={`Delete ${i.name}`} onClick={() => setDel(i)}>
                        <Trash2 className="h-4 w-4" />
                      </Button>
                    </Td>
                  </tr>
                ))}
              </tbody>
            </Table>
          )}
        </CardBody>
      </Card>
      <ConfirmDialog
        open={!!del}
        onOpenChange={(o) => !o && setDel(null)}
        danger
        title={tr(`Delete ${del?.name ?? ""}?`, `${del?.name ?? ""} মুছবেন?`)}
        description={tr(
          "Unused items are deleted. Items referenced in bazar entries are archived so history stays intact.",
          "অব্যবহৃত পণ্য মুছে ফেলা হয়। আগের বাজার এন্ট্রিতে ব্যবহৃত পণ্য ইতিহাস ঠিক রাখতে আর্কাইভ করা হয়।",
        )}
        confirmLabel={tr("Delete", "মুছুন")}
        loading={remove.isPending}
        onConfirm={() => remove.mutate(del._id)}
      />
    </div>
  );
}
