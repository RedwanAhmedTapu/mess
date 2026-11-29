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
  const { tr } = useI18n();
  if (!items?.length) return <Empty title={tr("No activity yet", "এখনো কোনো কার্যকলাপ নেই")} />;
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
  const { t, tr } = useI18n();
  const bal = d.balance;
  const neg = bal && bal.balancePoisha < 0;
  const low = bal && bal.level !== "ok";
  return (
    <>
      <PageHeader title={tr(`Hello, ${name.split(" ")[0]}`, `স্বাগতম, ${name.split(" ")[0]}`)} subtitle={tr(`Month ${d.month}`, `মাস ${d.month}`)} />
      {low && (
        <div role="alert" className={`mb-4 flex items-start gap-2 rounded-2xl border p-3 text-sm ${neg ? "border-red-200 bg-red-50 text-red-800" : "border-amber-200 bg-amber-50 text-amber-800"}`}>
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
          <span>
            {neg ? tr("Your balance is negative.", "আপনার ব্যালেন্স ঋণাত্মক হয়েছে।") : tr("Your balance is below the alert threshold.", "আপনার ব্যালেন্স সতর্কতা সীমার নিচে।")} {tr("Current balance:", "বর্তমান ব্যালেন্স:")} <Money poisha={bal.balancePoisha} />. {tr("Please deposit to the Manager.", "অনুগ্রহ করে ম্যানেজারের কাছে টাকা জমা দিন।")}
          </span>
        </div>
      )}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label={t("balance")} value={bal ? <Money poisha={bal.balancePoisha} signed /> : "—"} tone={neg ? "danger" : "success"} hint={neg ? tr("Outstanding dues", "বকেয়া আছে") : tr("Available credit", "উপলব্ধ ব্যালেন্স")} icon={<Wallet className="h-4 w-4" />} />
        <Stat label={t("deposit")} value={<Money poisha={bal?.depositsPoisha ?? 0} />} />
        <Stat label={t("charges")} value={<Money poisha={bal?.chargesPoisha ?? 0} />} />
        <Stat label={t("rate")} value={d.ratePoisha == null ? tr("Not set", "সেট করা হয়নি") : <Money poisha={d.ratePoisha} />} hint={tr("per point", "প্রতি পয়েন্ট")} />
      </div>
      <div className="mt-4 grid gap-4 lg:grid-cols-2">
        {d.pool && (
          <Card className="lg:col-span-2">
            <CardHeader
              title={t("pool")}
              action={<Link href="/pool" className="text-xs font-medium text-primary">{tr("Open", "খুলুন")}</Link>}
            />
            <CardBody className="space-y-3">
              {d.pool.remainingPoisha < 0 && (
                <div role="alert" className="flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 p-2.5 text-xs text-red-800">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
                  <span>{tr("Pool is negative: bazar exceeded collected deposits", "পুল ঋণাত্মক: অনুমোদিত বাজার খরচ সংগৃহীত জমার চেয়ে বেশি হয়েছে")}</span>
                </div>
              )}
              <div className="grid grid-cols-3 gap-3 text-sm">
                <div className="rounded-xl border border-border p-3">
                  <p className="text-xs text-muted">{tr("Collected this month", "এই মাসে সংগ্রহ")}</p>
                  <p className="mt-1 font-bold"><Money poisha={d.pool.depositsPoisha} /></p>
                </div>
                <div className="rounded-xl border border-border p-3">
                  <p className="text-xs text-muted">{tr("Bazar spent", "বাজার খরচ")}</p>
                  <p className="mt-1 font-bold"><Money poisha={d.pool.bazarPoisha} /></p>
                </div>
                <div className="rounded-xl border border-border p-3">
                  <p className="text-xs text-muted">{tr("Meal pool remaining", "মিল পুলে অবশিষ্ট")}</p>
                  <p className={`mt-1 font-bold ${d.pool.remainingPoisha < 0 ? "text-danger" : "text-success"}`}>
                    <Money poisha={d.pool.remainingPoisha} signed />
                  </p>
                </div>
              </div>
            </CardBody>
          </Card>
        )}
        <Card>
          <CardHeader title={tr("This month's meals", "এই মাসের মিল")} />
          <CardBody>
            <p className="text-3xl font-bold text-primary">
              <Pts h={d.pointsH} /> <span className="text-sm font-medium text-muted">{tr("points so far", "পয়েন্ট এ পর্যন্ত")}</span>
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
              {tr("Manage my meals →", "আমার মিল পরিচালনা করুন →")}
            </Link>
          </CardBody>
        </Card>
        <Card>
          <CardHeader title={tr("Pending bazar assignments", "বাকি বাজার দায়িত্ব")} action={<Link href="/bazar" className="text-xs font-medium text-primary">{tr("Open", "খুলুন")}</Link>} />
          <CardBody>
            {d.pendingAssignments.length === 0 ? (
              <Empty title={tr("Nothing assigned", "কোনো দায়িত্ব নেই")} hint={tr("You have no pending shopping tasks.", "আপনার কোনো বাকি বাজার নেই।")} />
            ) : (
              <ul className="space-y-2">
                {d.pendingAssignments.map((a: D) => (
                  <li key={a.assignmentId} className="flex items-center justify-between rounded-xl border border-border p-3 text-sm">
                    <span>{a.shoppingDate}</span>
                    <Badge tone="orange">{a.items.length} {tr("items", "আইটেম")}</Badge>
                  </li>
                ))}
              </ul>
            )}
          </CardBody>
        </Card>
        <Card>
          <CardHeader title={tr("Recent payments", "সাম্প্রতিক পেমেন্ট")} />
          <CardBody>
            {d.recentPayments.length === 0 ? (
              <Empty title={tr("No payments yet", "এখনো কোনো পেমেন্ট নেই")} />
            ) : (
              <ul className="divide-y divide-border">
                {d.recentPayments.map((p: D) => (
                  <li key={p._id} className="flex items-center justify-between py-2 text-sm">
                    <span>
                      {p.paymentDate} <span className="text-xs uppercase text-muted">{p.method}</span>
                      {p.reversed && <Badge tone="red" className="ml-2">{tr("reversed", "বাতিল")}</Badge>}
                    </span>
                    <Money poisha={p.amountPoisha} />
                  </li>
                ))}
              </ul>
            )}
          </CardBody>
        </Card>
        <Card>
          <CardHeader title={tr("Recent meal activity", "সাম্প্রতিক মিল কার্যকলাপ")} />
          <CardBody>
            <Activity items={d.recentActivity} />
          </CardBody>
        </Card>
      </div>
    </>
  );
}

function StaffDashboard({ d }: { d: D }) {
  const { t, tr } = useI18n();
  return (
    <>
      <PageHeader title={d.role === "root" ? tr("Root Admin dashboard", "রুট অ্যাডমিন ড্যাশবোর্ড") : tr("Manager dashboard", "ম্যানেজার ড্যাশবোর্ড")} subtitle={tr(`Month ${d.month}`, `মাস ${d.month}`)} />
      {d.pool && d.pool.remainingPoisha < 0 && (
        <div role="alert" className="mb-4 flex items-start gap-2 rounded-2xl border border-red-200 bg-red-50 p-3 text-sm text-red-800">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
          <span>{tr("Pool is negative: bazar exceeded collected deposits", "পুল ঋণাত্মক: অনুমোদিত বাজার খরচ সংগৃহীত জমার চেয়ে বেশি হয়েছে")}</span>
        </div>
      )}
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 lg:grid-cols-4">
        <Stat label={tr("Total members", "মোট সদস্য")} value={d.totalMembers} icon={<Users className="h-4 w-4" />} />
        <Stat label={tr("Active members", "সক্রিয় সদস্য")} value={d.activeMembers} />
        <Stat label={`${tr("Today", "আজকের")} ${t("breakfast")}`} value={d.today.breakfast} />
        <Stat label={`${tr("Today", "আজকের")} ${t("lunch")}`} value={d.today.lunch} />
        <Stat label={`${tr("Today", "আজকের")} ${t("dinner")}`} value={d.today.dinner} />
        <Stat label={tr("Today's points", "আজকের পয়েন্ট")} value={<Pts h={d.today.pointsH} />} />
        <Stat label={tr("Current meal rate", "বর্তমান মিল রেট")} value={d.ratePoisha == null ? tr("Not set", "সেট করা হয়নি") : <Money poisha={d.ratePoisha} />} />
        <Stat label={tr("Pending assignments", "বাকি বাজার")} value={d.pendingAssignments} icon={<ShoppingBasket className="h-4 w-4" />} />
        <Stat label={tr("Collected this month", "এই মাসে সংগ্রহ")} value={<Money poisha={d.pool?.depositsPoisha ?? 0} />} />
        <Stat label={tr("Bazar spent", "বাজার খরচ")} value={<Money poisha={d.pool?.bazarPoisha ?? 0} />} />
        <Stat label={tr("Meal pool remaining", "মিল পুলে অবশিষ্ট")} value={<Money poisha={d.pool?.remainingPoisha ?? 0} signed />} tone={(d.pool?.remainingPoisha ?? 0) < 0 ? "danger" : "success"} />
        <Stat label={tr("Mess fund (non-bazar)", "মেস ফান্ড (বাজার বাদে)")} value={<Money poisha={d.fundAvailablePoisha} signed />} tone={d.fundAvailablePoisha < 0 ? "danger" : "success"} />
        <Stat label={tr("Member deposits", "সদস্যদের জমা")} value={<Money poisha={d.totalDepositsPoisha} />} />
        <Stat label={t("charges")} value={<Money poisha={d.totalChargesPoisha} />} />
        <Stat label={tr("Outstanding dues", "মোট বকেয়া")} value={<Money poisha={d.outstandingDuesPoisha} />} tone={d.outstandingDuesPoisha > 0 ? "danger" : "default"} />
        <Stat label={tr("Today's bazar", "আজকের বাজার")} value={<Money poisha={d.todayBazarPoisha} />} />
      </div>

      <div className="mt-4 grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader title={tr("Meal points — last 14 days", "মিল পয়েন্ট — শেষ ১৪ দিন")} />
          <CardBody>{d.mealTrend.length ? <MealTrendChart data={d.mealTrend} /> : <Empty title={tr("No data", "কোনো তথ্য নেই")} />}</CardBody>
        </Card>
        <Card>
          <CardHeader title={tr("Fund income vs expense", "ফান্ড আয় বনাম খরচ")} />
          <CardBody>{d.expenseSeries.length ? <ExpenseChart data={d.expenseSeries} /> : <Empty title={tr("No fund transactions yet", "এখনো কোনো ফান্ড লেনদেন নেই")} hint={tr("Add an opening balance in Mess Fund.", "মেস ফান্ডে একটি প্রারম্ভিক ব্যালেন্স যোগ করুন।")} />}</CardBody>
        </Card>
        <Card>
          <CardHeader title={tr("Member balances", "সদস্যদের ব্যালেন্স")} />
          <CardBody>{d.memberBalances.length ? <BalanceChart data={d.memberBalances} /> : <Empty title={tr("No members", "কোনো সদস্য নেই")} />}</CardBody>
        </Card>
        <Card>
          <CardHeader title={tr("Today's bazar", "আজকের বাজার")} action={<Link href="/bazar" className="text-xs font-medium text-primary">{tr("Open", "খুলুন")}</Link>} />
          <CardBody>
            {d.todaysBazar.length === 0 ? (
              <Empty title={tr("No shopping today", "আজ কোনো বাজার নেই")} />
            ) : (
              <ul className="space-y-2">
                {d.todaysBazar.map((l: D) => (
                  <li key={l._id} className="flex items-center justify-between rounded-xl border border-border p-3 text-sm">
                    <span>{l.items} {tr("items", "আইটেম")}</span>
                    <Badge tone={l.status === "approved" ? "green" : "orange"}>{l.status}</Badge>
                  </li>
                ))}
              </ul>
            )}
            {d.upcomingBazar.length > 0 && (
              <>
                <p className="mb-1 mt-4 text-xs font-semibold uppercase text-muted">{tr("Upcoming", "আসন্ন")}</p>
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
          <CardHeader title={tr("Recent payments", "সাম্প্রতিক পেমেন্ট")} />
          <CardBody>
            {d.recentPayments.length === 0 ? (
              <Empty title={tr("No payments yet", "এখনো কোনো পেমেন্ট নেই")} />
            ) : (
              <ul className="divide-y divide-border">
                {d.recentPayments.map((p: D) => (
                  <li key={p._id} className="flex items-center justify-between py-2 text-sm">
                    <span>
                      {p.memberName ?? tr("Member", "সদস্য")} <span className="text-xs text-muted">{p.paymentDate}</span>
                    </span>
                    <Money poisha={p.amountPoisha} />
                  </li>
                ))}
              </ul>
            )}
          </CardBody>
        </Card>
        <Card>
          <CardHeader title={tr("Recent expenses", "সাম্প্রতিক খরচ")} />
          <CardBody>
            {d.recentExpenses.length === 0 ? (
              <Empty title={tr("No expenses yet", "এখনো কোনো খরচ নেই")} />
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
          <CardHeader title={tr("Recent activity", "সাম্প্রতিক কার্যকলাপ")} />
          <CardBody>
            <Activity items={d.recentActivity} />
          </CardBody>
        </Card>

        {d.role === "root" && (
          <>
            <Card>
              <CardHeader title={tr("Current Manager", "বর্তমান ম্যানেজার")} action={<Link href="/settings" className="text-xs font-medium text-primary">{tr("Change", "পরিবর্তন")}</Link>} />
              <CardBody>
                {d.manager?.current ? (
                  <p className="text-sm">
                    <strong>{d.manager.current.name}</strong> <span className="text-muted">{d.manager.current.email}</span>
                  </p>
                ) : (
                  <Empty title={tr("No Manager appointed", "কোনো ম্যানেজার নিয়োগ দেওয়া হয়নি")} hint={tr("Appoint a Manager from Settings.", "সেটিংস থেকে ম্যানেজার নিয়োগ দিন।")} />
                )}
                {d.manager?.history?.length > 0 && (
                  <ul className="mt-3 space-y-1 text-xs text-muted">
                    {d.manager.history.slice(0, 5).map((h: D) => (
                      <li key={h._id}>
                        {h.managerName ?? "—"}: {new Date(h.from).toLocaleDateString("en-GB")} → {h.to ? new Date(h.to).toLocaleDateString("en-GB") : tr("now", "বর্তমান")}
                      </li>
                    ))}
                  </ul>
                )}
              </CardBody>
            </Card>
            <Card>
              <CardHeader title={tr("Database storage", "ডেটাবেস স্টোরেজ")} action={<Link href="/reports" className="text-xs font-medium text-primary">{tr("Details", "বিস্তারিত")}</Link>} />
              <CardBody>
                {d.storage ? (
                  d.storage.usedPercent == null ? (
                    <p className="text-sm text-muted">{tr("Not available", "উপলব্ধ নয়")}</p>
                  ) : (
                    <>
                      <p className="text-2xl font-bold">{d.storage.usedPercent}%</p>
                      <div className="mt-2 h-2 overflow-hidden rounded-full bg-gray-200">
                        <div className={`h-full ${d.storage.level === "ok" ? "bg-success" : d.storage.level === "warn70" ? "bg-warning" : "bg-danger"}`} style={{ width: `${Math.min(100, d.storage.usedPercent)}%` }} />
                      </div>
                      <p className="mt-1 text-xs text-muted">
                        {formatBytes(d.storage.usedBytes)} / {formatBytes(d.storage.limitBytes)}
                      </p>
                    </>
                  )
                ) : (
                  <p className="text-sm text-muted">{tr("Not available", "উপলব্ধ নয়")}</p>
                )}
              </CardBody>
            </Card>
            <Card className="lg:col-span-2">
              <CardHeader title={tr("Recent administrative actions", "সাম্প্রতিক প্রশাসনিক কার্যক্রম")} />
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
