"use client";

import Link from "next/link";
import dynamic from "next/dynamic";
import { useQuery } from "@tanstack/react-query";
import { AlertTriangle, ShoppingBasket, Users, Wallet } from "lucide-react";
import { api, errMsg } from "@/lib/client-api";
import { Card, CardBody, CardHeader, Stat } from "@/components/ui/card";
import { Badge, Empty, ErrorState, PageHeader, PageSkeleton, Skeleton } from "@/components/ui/misc";
import { Money, Pts } from "@/components/shared/format";
import { formatBytes } from "@/lib/bytes";
import { useMe } from "@/hooks/use-me";
import { useI18n } from "@/lib/i18n";
import { fmtDateTime } from "@/lib/utils";

const ChartFallback = () => <Skeleton className="h-56" />;
const MealTrendChart = dynamic(() => import("@/components/charts/charts").then((m) => m.MealTrendChart), { ssr: false, loading: ChartFallback });
const ExpenseChart = dynamic(() => import("@/components/charts/charts").then((m) => m.ExpenseChart), { ssr: false, loading: ChartFallback });
const BalanceChart = dynamic(() => import("@/components/charts/charts").then((m) => m.BalanceChart), { ssr: false, loading: ChartFallback });

/* eslint-disable @typescript-eslint/no-explicit-any */
type D = any;

function Activity({ items }: { items: D[] }) {
  if (!items?.length) return <Empty title="No activity yet" />;
  return (
    <ul className="divide-y divide-border">
      {items.map((a) => (
        <li key={a._id} className="py-2 text-sm">
          <span className="font-medium">{a.actorName}</span> <span className="text-muted">{String(a.action).replace(/[._]/g, " ")}</span>
          <p className="text-xs text-muted">{fmtDateTime(a.createdAt)}</p>
        </li>
      ))}
    </ul>
  );
}

function MemberDashboard({ d, name }: { d: D; name: string }) {
  const { t } = useI18n();
  const bal = d.balance;
  const neg = bal && bal.balancePoisha < 0;
  const low = bal && bal.level !== "ok";
  return (
    <>
      <PageHeader title={`Hello, ${name.split(" ")[0]}`} subtitle={`Month ${d.month}`} />
      {low && (
        <div role="alert" className={`mb-4 flex items-start gap-2 rounded-2xl border p-3 text-sm ${neg ? "border-red-200 bg-red-50 text-red-800" : "border-amber-200 bg-amber-50 text-amber-800"}`}>
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
          <span>
            {neg ? "Your balance is negative." : "Your balance is below the alert threshold."} Current balance: <Money poisha={bal.balancePoisha} />. Please deposit to the Manager.
          </span>
        </div>
      )}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label={t("balance")} value={bal ? <Money poisha={bal.balancePoisha} signed /> : "—"} tone={neg ? "danger" : "success"} hint={neg ? "Outstanding dues" : "Available credit"} icon={<Wallet className="h-4 w-4" />} />
        <Stat label={t("deposit")} value={<Money poisha={bal?.depositsPoisha ?? 0} />} />
        <Stat label={t("charges")} value={<Money poisha={bal?.chargesPoisha ?? 0} />} />
        <Stat label={t("rate")} value={d.ratePoisha == null ? "Not set" : <Money poisha={d.ratePoisha} />} hint="per point" />
      </div>
      <div className="mt-4 grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader title="This month's meals" />
          <CardBody>
            <p className="text-3xl font-bold text-primary">
              <Pts h={d.pointsH} /> <span className="text-sm font-medium text-muted">points so far</span>
            </p>
            <div className="mt-3 grid grid-cols-3 gap-2 text-center text-sm">
              {(["breakfast", "lunch", "dinner"] as const).map((m) => (
                <div key={m} className="rounded-xl bg-primary-soft p-2">
                  <p className="text-lg font-bold">{d.mealTotals[m]}</p>
                  <p className="text-xs text-muted">{t(m)}</p>
                </div>
              ))}
            </div>
            <Link href="/meals" className="mt-3 inline-block text-sm font-medium text-primary hover:underline">
              Manage my meals →
            </Link>
          </CardBody>
        </Card>
        <Card>
          <CardHeader title="Pending bazar assignments" action={<Link href="/bazar" className="text-xs font-medium text-primary">Open</Link>} />
          <CardBody>
            {d.pendingAssignments.length === 0 ? (
              <Empty title="Nothing assigned" hint="You have no pending shopping tasks." />
            ) : (
              <ul className="space-y-2">
                {d.pendingAssignments.map((a: D) => (
                  <li key={a.assignmentId} className="flex items-center justify-between rounded-xl border border-border p-3 text-sm">
                    <span>{a.shoppingDate}</span>
                    <Badge tone="orange">{a.items.length} items</Badge>
                  </li>
                ))}
              </ul>
            )}
          </CardBody>
        </Card>
        <Card>
          <CardHeader title="Recent payments" />
          <CardBody>
            {d.recentPayments.length === 0 ? (
              <Empty title="No payments yet" />
            ) : (
              <ul className="divide-y divide-border">
                {d.recentPayments.map((p: D) => (
                  <li key={p._id} className="flex items-center justify-between py-2 text-sm">
                    <span>
                      {p.paymentDate} <span className="text-xs uppercase text-muted">{p.method}</span>
                      {p.reversed && <Badge tone="red" className="ml-2">reversed</Badge>}
                    </span>
                    <Money poisha={p.amountPoisha} />
                  </li>
                ))}
              </ul>
            )}
          </CardBody>
        </Card>
        <Card>
          <CardHeader title="Recent meal activity" />
          <CardBody>
            <Activity items={d.recentActivity} />
          </CardBody>
        </Card>
      </div>
    </>
  );
}

function StaffDashboard({ d }: { d: D }) {
  const { t } = useI18n();
  return (
    <>
      <PageHeader title={d.role === "root" ? "Root Admin dashboard" : "Manager dashboard"} subtitle={`Month ${d.month}`} />
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 lg:grid-cols-4">
        <Stat label="Total members" value={d.totalMembers} icon={<Users className="h-4 w-4" />} />
        <Stat label="Active members" value={d.activeMembers} />
        <Stat label={`Today ${t("breakfast")}`} value={d.today.breakfast} />
        <Stat label={`Today ${t("lunch")}`} value={d.today.lunch} />
        <Stat label={`Today ${t("dinner")}`} value={d.today.dinner} />
        <Stat label="Today's points" value={<Pts h={d.today.pointsH} />} />
        <Stat label="Current meal rate" value={d.ratePoisha == null ? "Not set" : <Money poisha={d.ratePoisha} />} />
        <Stat label="Pending assignments" value={d.pendingAssignments} icon={<ShoppingBasket className="h-4 w-4" />} />
        <Stat label="Member deposits" value={<Money poisha={d.totalDepositsPoisha} />} />
        <Stat label="Meal charges" value={<Money poisha={d.totalChargesPoisha} />} />
        <Stat label="Outstanding dues" value={<Money poisha={d.outstandingDuesPoisha} />} tone={d.outstandingDuesPoisha > 0 ? "danger" : "default"} />
        <Stat label="Mess fund" value={<Money poisha={d.fundAvailablePoisha} signed />} tone={d.fundAvailablePoisha < 0 ? "danger" : "success"} />
        <Stat label="Today's bazar" value={<Money poisha={d.todayBazarPoisha} />} />
      </div>

      <div className="mt-4 grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader title="Meal points — last 14 days" />
          <CardBody>{d.mealTrend.length ? <MealTrendChart data={d.mealTrend} /> : <Empty title="No data" />}</CardBody>
        </Card>
        <Card>
          <CardHeader title="Fund income vs expense" />
          <CardBody>{d.expenseSeries.length ? <ExpenseChart data={d.expenseSeries} /> : <Empty title="No fund transactions yet" hint="Add an opening balance in Mess Fund." />}</CardBody>
        </Card>
        <Card>
          <CardHeader title="Member balances" />
          <CardBody>{d.memberBalances.length ? <BalanceChart data={d.memberBalances} /> : <Empty title="No members" />}</CardBody>
        </Card>
        <Card>
          <CardHeader title="Today's bazar" action={<Link href="/bazar" className="text-xs font-medium text-primary">Open</Link>} />
          <CardBody>
            {d.todaysBazar.length === 0 ? (
              <Empty title="No shopping today" />
            ) : (
              <ul className="space-y-2">
                {d.todaysBazar.map((l: D) => (
                  <li key={l._id} className="flex items-center justify-between rounded-xl border border-border p-3 text-sm">
                    <span>{l.items} items</span>
                    <Badge tone={l.status === "approved" ? "green" : "orange"}>{l.status}</Badge>
                  </li>
                ))}
              </ul>
            )}
            {d.upcomingBazar.length > 0 && (
              <>
                <p className="mb-1 mt-4 text-xs font-semibold uppercase text-muted">Upcoming</p>
                <ul className="space-y-1 text-sm">
                  {d.upcomingBazar.map((l: D) => (
                    <li key={l._id}>
                      {l.shoppingDate} — {l.assignees.join(", ")}
                    </li>
                  ))}
                </ul>
              </>
            )}
          </CardBody>
        </Card>
        <Card>
          <CardHeader title="Recent payments" />
          <CardBody>
            {d.recentPayments.length === 0 ? (
              <Empty title="No payments yet" />
            ) : (
              <ul className="divide-y divide-border">
                {d.recentPayments.map((p: D) => (
                  <li key={p._id} className="flex items-center justify-between py-2 text-sm">
                    <span>
                      {p.memberName ?? "Member"} <span className="text-xs text-muted">{p.paymentDate}</span>
                    </span>
                    <Money poisha={p.amountPoisha} />
                  </li>
                ))}
              </ul>
            )}
          </CardBody>
        </Card>
        <Card>
          <CardHeader title="Recent expenses" />
          <CardBody>
            {d.recentExpenses.length === 0 ? (
              <Empty title="No expenses yet" />
            ) : (
              <ul className="divide-y divide-border">
                {d.recentExpenses.map((e: D) => (
                  <li key={e._id} className="flex items-center justify-between py-2 text-sm">
                    <span>
                      {e.title} <span className="text-xs text-muted">{e.date}</span>
                    </span>
                    <Money poisha={e.amountPoisha} />
                  </li>
                ))}
              </ul>
            )}
          </CardBody>
        </Card>
        <Card className="lg:col-span-2">
          <CardHeader title="Recent activity" />
          <CardBody>
            <Activity items={d.recentActivity} />
          </CardBody>
        </Card>

        {d.role === "root" && (
          <>
            <Card>
              <CardHeader title="Current Manager" action={<Link href="/settings" className="text-xs font-medium text-primary">Change</Link>} />
              <CardBody>
                {d.manager?.current ? (
                  <p className="text-sm">
                    <strong>{d.manager.current.name}</strong> <span className="text-muted">{d.manager.current.email}</span>
                  </p>
                ) : (
                  <Empty title="No Manager appointed" hint="Appoint a Manager from Settings." />
                )}
                {d.manager?.history?.length > 0 && (
                  <ul className="mt-3 space-y-1 text-xs text-muted">
                    {d.manager.history.slice(0, 5).map((h: D) => (
                      <li key={h._id}>
                        {h.managerName ?? "—"}: {new Date(h.from).toLocaleDateString("en-GB")} → {h.to ? new Date(h.to).toLocaleDateString("en-GB") : "now"}
                      </li>
                    ))}
                  </ul>
                )}
              </CardBody>
            </Card>
            <Card>
              <CardHeader title="Database storage" action={<Link href="/reports" className="text-xs font-medium text-primary">Details</Link>} />
              <CardBody>
                {d.storage ? (
                  d.storage.usedPercent == null ? (
                    <p className="text-sm text-muted">Not available</p>
                  ) : (
                    <>
                      <p className="text-2xl font-bold">{d.storage.usedPercent}%</p>
                      <div className="mt-2 h-2 overflow-hidden rounded-full bg-gray-200">
                        <div className={`h-full ${d.storage.level === "ok" ? "bg-success" : d.storage.level === "warn70" ? "bg-warning" : "bg-danger"}`} style={{ width: `${Math.min(100, d.storage.usedPercent)}%` }} />
                      </div>
                      <p className="mt-1 text-xs text-muted">
                        {formatBytes(d.storage.usedBytes)} of {formatBytes(d.storage.limitBytes)}
                      </p>
                    </>
                  )
                ) : (
                  <p className="text-sm text-muted">Not available</p>
                )}
              </CardBody>
            </Card>
            <Card className="lg:col-span-2">
              <CardHeader title="Recent administrative actions" />
              <CardBody>
                <Activity items={d.adminActions} />
              </CardBody>
            </Card>
          </>
        )}
      </div>
    </>
  );
}

export default function DashboardPage() {
  const me = useMe();
  const q = useQuery({ queryKey: ["dashboard"], queryFn: () => api<D>("/api/dashboard"), staleTime: 30_000 });
  if (q.isLoading || me.isLoading) return <PageSkeleton />;
  if (q.isError || !q.data) return <ErrorState message={errMsg(q.error)} onRetry={() => q.refetch()} />;
  return q.data.kind === "member" ? <MemberDashboard d={q.data} name={me.data?.user.name ?? ""} /> : <StaffDashboard d={q.data} />;
}
