"use client";

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { api, errMsg } from "@/lib/client-api";
import { thisMonthLocal } from "@/lib/utils";
import { useI18n } from "@/lib/i18n";
import { Card, CardBody, CardHeader, Stat } from "@/components/ui/card";
import { Badge, Empty, ErrorState, PageHeader, PageSkeleton, Table, Td, Th } from "@/components/ui/misc";
import { Money, MonthPicker, Pts } from "@/components/shared/format";

/* eslint-disable @typescript-eslint/no-explicit-any */
type Any = any;

export function MemberProfileView({ uid, isOwn }: { uid: string; isOwn: boolean }) {
  const { t, tr } = useI18n();
  const [month, setMonth] = useState(thisMonthLocal());
  const [tab, setTab] = useState<"payments" | "statement" | "meals" | "bazar">("payments");

  const profileQ = useQuery({
    queryKey: ["member-profile", uid],
    queryFn: () => api<Any>(`/api/members/${uid}`),
    enabled: !!uid,
  });

  const paymentsQ = useQuery({
    queryKey: ["profile-payments", uid, month],
    queryFn: () => api<Any>(`/api/payments?memberUid=${uid}&month=${month}&limit=100`),
    enabled: !!uid && tab === "payments",
  });

  const statementQ = useQuery({
    queryKey: ["profile-statement", uid, month],
    queryFn: () => api<Any>(`/api/statements?memberUid=${uid}&month=${month}`),
    enabled: !!uid && tab === "statement",
  });

  const mealsQ = useQuery({
    queryKey: ["profile-meals", uid, month],
    queryFn: () => api<Any>(`/api/meals?memberUid=${uid}&month=${month}`),
    enabled: !!uid && tab === "meals",
  });

  const bazarQ = useQuery({
    queryKey: ["profile-bazar", uid, month],
    queryFn: () => api<Any>(`/api/bazar/entries?buyerUid=${uid}&month=${month}&limit=100`),
    enabled: !!uid && tab === "bazar",
  });

  if (profileQ.isLoading) return <PageSkeleton />;
  if (profileQ.isError || !profileQ.data) return <ErrorState message={errMsg(profileQ.error)} onRetry={() => profileQ.refetch()} />;

  const p = profileQ.data;
  const stRow = statementQ.data?.rows?.[0];

  const tabs = [
    ["payments", tr("Payments", "পেমেন্ট")],
    ["statement", tr("Monthly statement", "মাসিক বিবরণী")],
    ["meals", tr("Meals summary", "মিলের সারসংক্ষেপ")],
    ["bazar", tr("Bazar entries", "বাজার এন্ট্রি")],
  ] as const;

  return (
    <>
      <PageHeader
        title={isOwn ? tr("My Profile", "আমার প্রোফাইল") : p.name}
        subtitle={`${p.email ?? ""}${p.phone ? ` · ${p.phone}` : ""}`}
        actions={<MonthPicker value={month} onChange={setMonth} />}
      />

      <div className="mb-3 flex flex-wrap items-center gap-2">
        <Badge tone={p.role === "root" ? "red" : p.role === "manager" ? "orange" : "gray"}>{p.role}</Badge>
        <Badge tone={p.status === "active" ? "green" : "red"}>{p.status}</Badge>
        {p.customPoints && <Badge tone="blue">{tr("Custom meal points", "কাস্টম মিল পয়েন্ট")}</Badge>}
      </div>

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

      {tab === "payments" && (
        <Card>
          <CardHeader title={tr(`Deposits — ${month}`, `জমা — ${month}`)} />
          <CardBody className="space-y-4">
            {paymentsQ.isLoading ? (
              <PageSkeleton />
            ) : paymentsQ.isError || !paymentsQ.data ? (
              <ErrorState message={errMsg(paymentsQ.error)} onRetry={() => paymentsQ.refetch()} />
            ) : (
              <>
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                  <Stat label={tr("Total deposited this month", "এই মাসে মোট জমা")} value={<Money poisha={paymentsQ.data.totalDepositedPoisha} />} tone="success" />
                  <Stat label={tr("Entries", "জমার সংখ্যা")} value={paymentsQ.data.items.filter((i: Any) => !i.reversed).length} />
                </div>
                {paymentsQ.data.items.length === 0 ? (
                  <Empty title={tr("No deposits in this month", "এই মাসে কোনো জমা নেই")} />
                ) : (
                  <Table>
                    <thead>
                      <tr>
                        <Th>{tr("Date", "তারিখ")}</Th>
                        <Th>{tr("Method", "মাধ্যম")}</Th>
                        <Th>{tr("Reference", "রেফারেন্স")}</Th>
                        <Th className="text-right">{tr("Amount", "পরিমাণ")}</Th>
                      </tr>
                    </thead>
                    <tbody>
                      {(paymentsQ.data.items as Any[]).map((r) => (
                        <tr key={r._id} className={r.reversed ? "opacity-55" : ""}>
                          <Td>{r.paymentDate}</Td>
                          <Td className="uppercase">{r.method}</Td>
                          <Td>
                            {r.reference ?? "—"}
                            {r.reversed && <Badge tone="red" className="ml-2">{tr("reversed", "বাতিল")}</Badge>}
                          </Td>
                          <Td className="text-right font-semibold">
                            <Money poisha={r.amountPoisha} />
                          </Td>
                        </tr>
                      ))}
                    </tbody>
                  </Table>
                )}
              </>
            )}
          </CardBody>
        </Card>
      )}

      {tab === "statement" && (
        <Card>
          <CardHeader
            title={tr(`Monthly statement — ${month}`, `মাসিক বিবরণী — ${month}`)}
            action={stRow && <Badge tone={stRow.finalized ? "green" : "yellow"}>{stRow.finalized ? tr("Final", "চূড়ান্ত") : tr("Provisional", "অস্থায়ী")}</Badge>}
          />
          <CardBody>
            {statementQ.isLoading ? (
              <PageSkeleton />
            ) : statementQ.isError || !stRow ? (
              <ErrorState message={errMsg(statementQ.error)} onRetry={() => statementQ.refetch()} />
            ) : (
              <div className="space-y-4">
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                  <Stat label={tr("Opening balance", "প্রারম্ভিক ব্যালেন্স")} value={<Money poisha={stRow.openingBalancePoisha} signed />} />
                  <Stat label={tr("Total PLUS (+)", "মোট যোগ (+)")} value={<Money poisha={stRow.plus.totalPoisha} />} tone="success" />
                  <Stat label={tr("Total MINUS (−)", "মোট বিয়োগ (−)")} value={<Money poisha={stRow.minus.totalPoisha} />} tone="danger" />
                  <Stat label={tr("Closing balance", "সমাপনী ব্যালেন্স")} value={<Money poisha={stRow.closingBalancePoisha} signed />} tone={stRow.closingBalancePoisha < 0 ? "danger" : "success"} />
                </div>

                <div className="grid gap-4 md:grid-cols-2">
                  <div className="rounded-xl border border-green-200 bg-green-50/40 p-4 text-sm">
                    <h3 className="mb-2 font-semibold text-green-800">{tr("PLUS (+ Credits)", "যোগ (+ ক্রেডিট)")}</h3>
                    <dl className="space-y-1.5">
                      <div className="flex justify-between"><dt>{tr("Deposits", "জমা")}</dt><dd className="font-medium"><Money poisha={stRow.plus.depositsPoisha} /></dd></div>
                      <div className="flex justify-between"><dt>{tr("Refunds", "রিফান্ড")}</dt><dd className="font-medium"><Money poisha={stRow.plus.refundsPoisha} /></dd></div>
                      <div className="flex justify-between"><dt>{tr("Bazar buyer credit", "বাজার ক্রেডিট")}</dt><dd className="font-medium"><Money poisha={stRow.plus.bazarCreditPoisha} /></dd></div>
                      <div className="flex justify-between"><dt>{tr("Positive adjustments", "অন্যান্য যোগ সমন্বয়")}</dt><dd className="font-medium"><Money poisha={stRow.plus.positiveAdjustmentsPoisha} /></dd></div>
                      <div className="flex justify-between border-t border-green-200 pt-1.5 font-bold"><dt>{tr("Total PLUS", "মোট যোগ")}</dt><dd><Money poisha={stRow.plus.totalPoisha} /></dd></div>
                    </dl>
                  </div>
                  <div className="rounded-xl border border-red-200 bg-red-50/40 p-4 text-sm">
                    <h3 className="mb-2 font-semibold text-red-800">{tr("MINUS (− Charges & Debits)", "বিয়োগ (− খরচ ও ডেবিট)")}</h3>
                    <dl className="space-y-1.5">
                      <div className="flex justify-between"><dt>{tr("Meal charge (incl. guests)", "মিল চার্জ (গেস্টসহ)")}</dt><dd className="font-medium"><Money poisha={stRow.minus.mealChargePoisha} /></dd></div>
                      <div className="flex justify-between"><dt>{tr("Other dues", "অন্যান্য বকেয়া")}</dt><dd className="font-medium"><Money poisha={stRow.minus.duesPoisha} /></dd></div>
                      <div className="flex justify-between"><dt>{tr("Negative adjustments", "অন্যান্য বিয়োগ সমন্বয়")}</dt><dd className="font-medium"><Money poisha={stRow.minus.negativeAdjustmentsPoisha + stRow.minus.bazarCreditReversalPoisha} /></dd></div>
                      <div className="flex justify-between border-t border-red-200 pt-1.5 font-bold"><dt>{tr("Total MINUS", "মোট বিয়োগ")}</dt><dd><Money poisha={stRow.minus.totalPoisha} /></dd></div>
                    </dl>
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between rounded-xl border border-border bg-primary-soft/50 p-3 text-sm font-semibold">
                  <span>{tr("Month net (PLUS − MINUS)", "মাসের নিট পরিবর্তন")}</span>
                  <Money poisha={stRow.monthNetPoisha} signed />
                </div>
              </div>
            )}
          </CardBody>
        </Card>
      )}

      {tab === "meals" && (
        <Card>
          <CardHeader title={tr(`Meals summary — ${month}`, `মিলের সারসংক্ষেপ — ${month}`)} />
          <CardBody>
            {mealsQ.isLoading ? (
              <PageSkeleton />
            ) : mealsQ.isError || !mealsQ.data ? (
              <ErrorState message={errMsg(mealsQ.error)} onRetry={() => mealsQ.refetch()} />
            ) : (
              <div className="space-y-4">
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                  <Stat label={t("points")} value={<Pts h={mealsQ.data.totalPointsH} />} hint={(mealsQ.data.guestPointsH ?? 0) > 0 ? `${tr("Guests:", "গেস্ট:")} ${mealsQ.data.guestPointsH / 100}` : undefined} />
                  <Stat label={t("charges")} value={<Money poisha={mealsQ.data.chargePoisha} />} />
                  <Stat label={t("breakfast")} value={mealsQ.data.mealTotals.breakfast} hint={(mealsQ.data.guestTotals?.breakfast ?? 0) > 0 ? `+${mealsQ.data.guestTotals.breakfast}G` : undefined} />
                  <Stat label={`${t("lunch")} / ${t("dinner")}`} value={`${mealsQ.data.mealTotals.lunch} / ${mealsQ.data.mealTotals.dinner}`} />
                </div>
                {mealsQ.data.days.length > 0 && (
                  <Table>
                    <thead>
                      <tr>
                        <Th>{tr("Date", "তারিখ")}</Th>
                        <Th>{t("breakfast")}</Th>
                        <Th>{t("lunch")}</Th>
                        <Th>{t("dinner")}</Th>
                        <Th className="text-right">{t("points")}</Th>
                      </tr>
                    </thead>
                    <tbody>
                      {(mealsQ.data.days as Any[]).map((d) => (
                        <tr key={d.date}>
                          <Td>{d.date}</Td>
                          <Td>{d.flags.breakfast ? tr("ON", "চালু") : tr("OFF", "বন্ধ")}{d.guestCounts?.breakfast ? ` +${d.guestCounts.breakfast}G` : ""}</Td>
                          <Td>{d.flags.lunch ? tr("ON", "চালু") : tr("OFF", "বন্ধ")}{d.guestCounts?.lunch ? ` +${d.guestCounts.lunch}G` : ""}</Td>
                          <Td>{d.flags.dinner ? tr("ON", "চালু") : tr("OFF", "বন্ধ")}{d.guestCounts?.dinner ? ` +${d.guestCounts.dinner}G` : ""}</Td>
                          <Td className="text-right"><Pts h={d.pointsH} /></Td>
                        </tr>
                      ))}
                    </tbody>
                  </Table>
                )}
              </div>
            )}
          </CardBody>
        </Card>
      )}

      {tab === "bazar" && (
        <Card>
          <CardHeader title={tr(`Bazar entries — ${month}`, `বাজার এন্ট্রি — ${month}`)} />
          <CardBody>
            {bazarQ.isLoading ? (
              <PageSkeleton />
            ) : bazarQ.isError || !bazarQ.data ? (
              <ErrorState message={errMsg(bazarQ.error)} onRetry={() => bazarQ.refetch()} />
            ) : !bazarQ.data.items?.length ? (
              <Empty title={tr("No bazar entries in this month", "এই মাসে কোনো বাজার এন্ট্রি নেই")} />
            ) : (
              <Table>
                <thead>
                  <tr>
                    <Th>{tr("Date", "তারিখ")}</Th>
                    <Th>{tr("Status", "অবস্থা")}</Th>
                    <Th>{tr("Note", "নোট")}</Th>
                    <Th className="text-right">{tr("Total", "মোট")}</Th>
                  </tr>
                </thead>
                <tbody>
                  {(bazarQ.data.items as Any[]).map((b) => (
                    <tr key={b._id}>
                      <Td>{b.date}</Td>
                      <Td>
                        <Badge tone={b.status === "approved" ? "green" : b.status === "pending" ? "yellow" : "red"}>{b.status}</Badge>
                      </Td>
                      <Td>{b.note ?? (b.items?.length ? `${b.items.length} items` : "—")}</Td>
                      <Td className="text-right font-semibold">
                        <Money poisha={b.totalPoisha} />
                      </Td>
                    </tr>
                  ))}
                </tbody>
              </Table>
            )}
          </CardBody>
        </Card>
      )}
    </>
  );
}
