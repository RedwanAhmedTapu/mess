"use client";

import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  Activity,
  ArrowRight,
  CalendarCheck,
  ChevronDown,
  ChevronUp,
  Landmark,
  MessageSquareText,
  RotateCcw,
  Settings,
  ShoppingBasket,
  UserCog,
  Utensils,
  Wallet,
} from "lucide-react";
import { api, errMsg } from "@/lib/client-api";
import { isStaffRole, useMe, useMembers } from "@/hooks/use-me";
import { useI18n } from "@/lib/i18n";
import {
  formatAuditEntry,
  type AuditCategory,
  type AuditEntry,
  type BadgeTone,
} from "@/lib/audit-format";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Card, CardBody } from "@/components/ui/card";
import { Select } from "@/components/ui/form";
import { Badge, Empty, ErrorState, PageHeader, PageSkeleton, Pager } from "@/components/ui/misc";

interface AuditListResponse {
  items: AuditEntry[];
  total: number;
  page: number;
  limit: number;
}

const ACTION_FILTERS = [
  { value: "", label: "All activities", labelBn: "সব কার্যক্রম" },
  { value: "meal", label: "All meal activities", labelBn: "সব মিল কার্যক্রম" },
  { value: "meal_points", label: "Meal points", labelBn: "মিল পয়েন্ট" },
  { value: "meal_rate", label: "Meal rates", labelBn: "মিল রেট" },
  { value: "ledger", label: "Payments & ledger", labelBn: "পেমেন্ট ও লেজার" },
  { value: "fund", label: "Mess fund", labelBn: "মেস ফান্ড" },
  { value: "expense", label: "Expenses", labelBn: "খরচ" },
  { value: "bazar", label: "Bazar", labelBn: "বাজার" },
  { value: "month", label: "Monthly reports", labelBn: "মাসিক রিপোর্ট" },
  { value: "settings", label: "Settings", labelBn: "সেটিংস" },
  { value: "member", label: "Members", labelBn: "সদস্য" },
  { value: "manager", label: "Manager changes", labelBn: "ম্যানেজার পরিবর্তন", rootOnly: true },
] as const;

const ROLE_META: Record<AuditEntry["actorRole"], { label: string; labelBn: string; tone: BadgeTone }> = {
  root: { label: "Root Admin", labelBn: "রুট অ্যাডমিন", tone: "orange" },
  manager: { label: "Manager", labelBn: "ম্যানেজার", tone: "blue" },
  member: { label: "Member", labelBn: "সদস্য", tone: "gray" },
};

const CATEGORY_ICON: Record<AuditCategory, { icon: typeof Activity; bg: string }> = {
  meal: { icon: Utensils, bg: "bg-orange-100 text-primary" },
  payment: { icon: Wallet, bg: "bg-green-100 text-green-700" },
  fund: { icon: Landmark, bg: "bg-blue-100 text-blue-700" },
  bazar: { icon: ShoppingBasket, bg: "bg-amber-100 text-amber-700" },
  month: { icon: CalendarCheck, bg: "bg-purple-100 text-purple-700" },
  member: { icon: UserCog, bg: "bg-indigo-100 text-indigo-700" },
  settings: { icon: Settings, bg: "bg-gray-100 text-gray-700" },
  other: { icon: Activity, bg: "bg-gray-100 text-gray-700" },
};

function dayBucketLabel(iso: string, tr: (en: string, bn: string) => string): string {
  const d = new Date(iso);
  const now = new Date();
  const key = (x: Date) => `${x.getFullYear()}-${x.getMonth()}-${x.getDate()}`;
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (key(d) === key(now)) return tr("Today", "আজ");
  if (key(d) === key(yesterday)) return tr("Yesterday", "গতকাল");
  return d.toLocaleDateString("en-GB", { weekday: "short", day: "2-digit", month: "short", year: "numeric" });
}

function fmtTime(iso: string): string {
  return new Date(iso).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", hour12: true });
}

function ActivityRow({ entry, resolveMember }: { entry: AuditEntry; resolveMember: (uid?: string | null) => string | undefined }) {
  const { lang, tr } = useI18n();
  const [expanded, setExpanded] = useState(false);
  const info = useMemo(() => formatAuditEntry(entry, resolveMember, lang), [entry, resolveMember, lang]);
  const IconMeta = CATEGORY_ICON[info.category];
  const Icon = IconMeta.icon;
  const role = ROLE_META[entry.actorRole] ?? ROLE_META.member;
  const hasDetails = info.changes.length > 0 || (info.memberSnapshots?.length ?? 0) > 0;
  const hasBothSides = info.changes.some((c) => c.before !== undefined && c.after !== undefined);

  return (
    <div className="rounded-2xl border border-border bg-surface p-3.5 shadow-card transition-colors hover:border-gray-300 sm:p-4">
      <div className="flex items-start gap-3">
        <div className={cn("mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl", IconMeta.bg)} aria-hidden>
          <Icon className="h-4 w-4" />
        </div>

        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="text-sm font-semibold text-foreground">{info.title}</h3>
                {info.targetLabel && <Badge tone={info.tone}>{info.targetLabel}</Badge>}
              </div>
              <div className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-muted">
                <span>
                  {tr("by", "সম্পাদক:")} <strong className="font-medium text-foreground">{entry.actorName}</strong>
                </span>
                <Badge tone={role.tone}>{tr(role.label, role.labelBn)}</Badge>
                <span aria-hidden>•</span>
                <time dateTime={entry.createdAt} title={new Date(entry.createdAt).toLocaleString()}>
                  {fmtTime(entry.createdAt)}
                </time>
              </div>
            </div>

            {hasDetails && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="shrink-0 text-xs text-primary hover:bg-primary-soft"
                onClick={() => setExpanded((v) => !v)}
                aria-expanded={expanded}
              >
                {expanded ? tr("Hide changes", "পরিবর্তন লুকান") : tr("View changes", "পরিবর্তন দেখুন")}
                {expanded ? <ChevronUp className="h-3.5 w-3.5" aria-hidden /> : <ChevronDown className="h-3.5 w-3.5" aria-hidden />}
              </Button>
            )}
          </div>

          {info.highlights.length > 0 && (
            <div className="mt-2.5 flex flex-wrap gap-1.5">
              {info.highlights.map((h, idx) => (
                <Badge key={idx} tone={h.tone ?? "gray"} className="gap-1 py-1 font-medium">
                  {h.label && <span className="opacity-75">{h.label}:</span>}
                  <span>{h.value}</span>
                </Badge>
              ))}
            </div>
          )}

          {entry.reason && (
            <div className="mt-2.5 flex items-start gap-2 rounded-xl bg-gray-50 px-3 py-2 text-xs text-foreground">
              <MessageSquareText className="mt-0.5 h-3.5 w-3.5 shrink-0 text-muted" aria-hidden />
              <p className="min-w-0 break-words">
                <span className="font-medium text-muted">{tr("Note:", "নোট:")} </span>
                {entry.reason}
              </p>
            </div>
          )}

          {expanded && hasDetails && (
            <div className="mt-3 space-y-3 rounded-xl border border-border bg-background/70 p-3">
              {info.changes.length > 0 && (
                <div className="divide-y divide-border/70">
                  {info.changes.map((c, idx) => (
                    <div key={idx} className="flex flex-col gap-1 py-2 first:pt-0 last:pb-0 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
                      <span className="text-xs font-medium text-muted">{c.label}</span>
                      {hasBothSides && c.before !== undefined && c.after !== undefined ? (
                        <div className="flex flex-wrap items-center gap-1.5 text-xs">
                          <span className={cn("rounded-md px-2 py-0.5", c.changed ? "bg-red-50 text-red-700 line-through" : "bg-gray-100 text-gray-700")}>
                            {c.before}
                          </span>
                          {c.changed && (
                            <>
                              <ArrowRight className="h-3 w-3 text-muted" aria-hidden />
                              <span className="rounded-md bg-green-50 px-2 py-0.5 font-semibold text-green-700">{c.after}</span>
                            </>
                          )}
                        </div>
                      ) : (
                        <span className="text-xs font-semibold text-foreground">{c.after ?? c.before ?? "—"}</span>
                      )}
                    </div>
                  ))}
                </div>
              )}

              {info.memberSnapshots && info.memberSnapshots.length > 0 && (
                <div>
                  <p className="mb-1.5 text-xs font-semibold text-muted">{tr("Snapshot before reopen", "পুনরায় খোলার আগের হিসাব")}</p>
                  <div className="overflow-x-auto rounded-lg border border-border bg-surface">
                    <table className="w-full text-left text-xs">
                      <thead>
                        <tr className="bg-gray-50 text-muted">
                          <th className="px-2.5 py-1.5 font-semibold">{tr("Member", "সদস্য")}</th>
                          <th className="px-2.5 py-1.5 font-semibold">{tr("Points", "পয়েন্ট")}</th>
                          <th className="px-2.5 py-1.5 font-semibold">{tr("Charge", "চার্জ")}</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-border">
                        {info.memberSnapshots.map((m) => (
                          <tr key={m.uid}>
                            <td className="px-2.5 py-1.5 font-medium">{m.name}</td>
                            <td className="px-2.5 py-1.5 tabular-nums text-muted">{m.points}</td>
                            <td className="px-2.5 py-1.5 tabular-nums font-medium">{m.charge}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

export default function HistoryPage() {
  const { tr } = useI18n();
  const me = useMe();
  const staff = isStaffRole(me.data?.user.role);
  const members = useMembers();
  const [page, setPage] = useState(1);
  const [action, setAction] = useState("");
  const [memberUid, setMemberUid] = useState("");

  const memberMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const m of members.data ?? []) map.set(m.uid, m.name);
    return map;
  }, [members.data]);

  const resolveMember = useMemo(
    () => (uid?: string | null) => (uid ? memberMap.get(uid) : undefined),
    [memberMap],
  );

  const qs = new URLSearchParams({ page: String(page), limit: "25" });
  if (action) qs.set("action", action);
  if (memberUid && staff) qs.set("memberUid", memberUid);

  const q = useQuery({
    queryKey: ["audit", qs.toString()],
    queryFn: () => api<AuditListResponse>(`/api/audit-logs?${qs}`),
  });

  const grouped = useMemo(() => {
    const groups: { label: string; items: AuditEntry[] }[] = [];
    for (const item of q.data?.items ?? []) {
      const label = dayBucketLabel(item.createdAt, tr);
      const last = groups[groups.length - 1];
      if (last && last.label === label) last.items.push(item);
      else groups.push({ label, items: [item] });
    }
    return groups;
  }, [q.data?.items, tr]);

  const hasFilters = Boolean(action || (memberUid && staff));
  const total = q.data?.total ?? 0;
  const start = total === 0 ? 0 : (page - 1) * 25 + 1;
  const end = Math.min(page * 25, total);

  return (
    <>
      <PageHeader
        title={tr("Activity history", "কার্যকলাপের ইতিহাস")}
        subtitle={staff ? tr("Clear timeline of all mess actions and changes.", "মেসের সব কার্যক্রম ও পরিবর্তনের সহজ টাইমলাইন।") : tr("Timeline of activities involving your account.", "আপনার অ্যাকাউন্ট সম্পর্কিত কার্যক্রমের টাইমলাইন।")}
        actions={
          <>
            <Select
              aria-label={tr("Activity type", "কার্যক্রমের ধরন")}
              value={action}
              onChange={(e) => {
                setAction(e.target.value);
                setPage(1);
              }}
            >
              {ACTION_FILTERS.filter((f) => !("rootOnly" in f && f.rootOnly) || me.data?.user.role === "root").map((f) => (
                <option key={f.value} value={f.value}>
                  {tr(f.label, f.labelBn)}
                </option>
              ))}
            </Select>
            {staff && (
              <Select
                aria-label={tr("Member", "সদস্য")}
                value={memberUid}
                onChange={(e) => {
                  setMemberUid(e.target.value);
                  setPage(1);
                }}
              >
                <option value="">{tr("All members", "সব সদস্য")}</option>
                {members.data?.map((m) => (
                  <option key={m.uid} value={m.uid}>
                    {m.name}
                  </option>
                ))}
              </Select>
            )}
            {hasFilters && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => {
                  setAction("");
                  setMemberUid("");
                  setPage(1);
                }}
              >
                <RotateCcw className="h-3.5 w-3.5" aria-hidden />
                {tr("Reset", "রিসেট")}
              </Button>
            )}
          </>
        }
      />

      {q.isLoading ? (
        <PageSkeleton />
      ) : q.isError || !q.data ? (
        <Card>
          <CardBody>
            <ErrorState message={errMsg(q.error)} onRetry={() => q.refetch()} />
          </CardBody>
        </Card>
      ) : q.data.items.length === 0 ? (
        <Card>
          <CardBody>
            <Empty
              title={tr("No activity found", "কোনো কার্যক্রম পাওয়া যায়নি")}
              hint={hasFilters ? tr("Try clearing or changing your filters.", "ফিল্টার পরিবর্তন বা রিসেট করে দেখুন।") : tr("Actions performed in the mess will appear here.", "মেসে করা সব কার্যক্রম এখানে দেখাবে।")}
              action={
                hasFilters ? (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => {
                      setAction("");
                      setMemberUid("");
                      setPage(1);
                    }}
                  >
                    {tr("Clear filters", "ফিল্টার মুছুন")}
                  </Button>
                ) : undefined
              }
            />
          </CardBody>
        </Card>
      ) : (
        <div className="space-y-5">
          <div className="flex items-center justify-between text-xs text-muted">
            <span>
              {tr("Showing", "দেখানো হচ্ছে")} <strong className="text-foreground">{start}–{end}</strong> {tr("of", "/")} <strong className="text-foreground">{total}</strong> {tr("activities", "টি কার্যক্রম")}
            </span>
          </div>

          {grouped.map((g) => (
            <section key={g.label} className="space-y-2.5">
              <div className="flex items-center gap-3">
                <h2 className="text-xs font-semibold uppercase tracking-wide text-muted">{g.label}</h2>
                <span className="h-px flex-1 bg-border" />
              </div>
              <div className="space-y-2.5">
                {g.items.map((item) => (
                  <ActivityRow key={item._id} entry={item} resolveMember={resolveMember} />
                ))}
              </div>
            </section>
          ))}

          <Card>
            <CardBody className="py-2 sm:py-3">
              <Pager page={page} total={q.data.total} limit={25} onPage={setPage} />
            </CardBody>
          </Card>
        </div>
      )}
    </>
  );
}
