"use client";

import Link from "next/link";
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { api, errMsg } from "@/lib/client-api";
import { isStaffRole, useMe, useMembers } from "@/hooks/use-me";
import { Button } from "@/components/ui/button";
import { Card, CardBody } from "@/components/ui/card";
import { Input } from "@/components/ui/form";
import { Badge, Empty, ErrorState, PageHeader, PageSkeleton, Table, Td, Th } from "@/components/ui/misc";
import { ConfirmDialog } from "@/components/ui/dialog";
import { Money } from "@/components/shared/format";
import { useI18n } from "@/lib/i18n";

/* eslint-disable @typescript-eslint/no-explicit-any */
type Any = any;
const ROLE_TONE = { root: "red", manager: "orange", member: "gray" } as const;

export default function MembersPage() {
  const { t, tr } = useI18n();
  const me = useMe();
  const staff = isStaffRole(me.data?.user.role);
  const members = useMembers();
  const bal = useQuery({ queryKey: ["balances"], queryFn: () => api<Any>("/api/balances"), enabled: staff });
  const qc = useQueryClient();
  const [search, setSearch] = useState("");
  const [confirm, setConfirm] = useState<{ uid: string; name: string; to: "active" | "suspended" } | null>(null);
  const toggle = useMutation({
    mutationFn: (v: { uid: string; status: string }) => api(`/api/members/${v.uid}`, { method: "PATCH", body: { status: v.status } }),
    onSuccess: () => { toast.success("Member updated"); setConfirm(null); void qc.invalidateQueries({ queryKey: ["members"] }); },
    onError: (e) => toast.error(errMsg(e)),
  });
  if (members.isLoading) return <PageSkeleton />;
  if (members.isError || !members.data) return <ErrorState message={errMsg(members.error)} onRetry={() => members.refetch()} />;
  const rows = members.data.filter((m) => m.name.toLowerCase().includes(search.trim().toLowerCase()));
  const balOf = (uid: string) => (bal.data?.rows as Any[] | undefined)?.find((b) => b.uid === uid);
  return (
    <>
      <PageHeader title={t("members")} subtitle={`${members.data.length} ${tr("registered", "নিবন্ধিত")}`} actions={<Input className="w-56" placeholder={tr("Search…", "খুঁজুন…")} aria-label={tr("Search members", "সদস্য খুঁজুন")} value={search} onChange={(e) => setSearch(e.target.value)} />} />
      <Card>
        <CardBody>
          {rows.length === 0 ? <Empty title={tr("No members found", "কোনো সদস্য পাওয়া যায়নি")} /> : (
            <Table>
              <thead><tr><Th>{tr("Name", "নাম")}</Th>{staff && <Th>{tr("Email", "ইমেইল")}</Th>}{staff && <Th>{tr("Phone", "ফোন")}</Th>}<Th>{tr("Role", "ভূমিকা")}</Th><Th>{tr("Status", "অবস্থা")}</Th>{staff && <Th className="text-right">{t("balance")}</Th>}{staff && <Th />}</tr></thead>
              <tbody>
                {rows.map((m) => (
                  <tr key={m.uid}>
                    <Td className="font-medium">
                      <div className="flex flex-wrap items-center gap-1.5">
                        {staff ? (
                          <Link href={`/members/${m.uid}`} className="text-primary hover:underline">
                            {m.name}
                          </Link>
                        ) : m.uid === me.data?.user.uid ? (
                          <Link href="/profile" className="text-primary hover:underline">
                            {m.name}
                          </Link>
                        ) : (
                          <span>{m.name}</span>
                        )}
                        {m.customPoints && <Badge tone="blue">{tr("Custom points", "কাস্টম পয়েন্ট")}</Badge>}
                      </div>
                    </Td>
                    {staff && <Td className="text-xs">{m.email}</Td>}
                    {staff && <Td className="text-xs">{m.phone ?? "—"}</Td>}
                    <Td><Badge tone={ROLE_TONE[m.role]}>{m.role === "root" ? tr("Root Admin", "রুট অ্যাডমিন") : m.role === "manager" ? tr("Manager", "ম্যানেজার") : tr("Member", "সদস্য")}</Badge></Td>
                    <Td><Badge tone={m.status === "active" ? "green" : "red"}>{m.status === "active" ? tr("active", "সক্রিয়") : tr("suspended", "স্থগিত")}</Badge></Td>
                    {staff && <Td className="text-right">{balOf(m.uid) ? <Money poisha={balOf(m.uid).balancePoisha} signed /> : "—"}</Td>}
                    {staff && <Td>{m.role !== "root" && m.uid !== me.data?.user.uid && <Button size="sm" variant="outline" onClick={() => setConfirm({ uid: m.uid, name: m.name, to: m.status === "active" ? "suspended" : "active" })}>{m.status === "active" ? tr("Suspend", "স্থগিত করুন") : tr("Activate", "সক্রিয় করুন")}</Button>}</Td>}
                  </tr>
                ))}
              </tbody>
            </Table>
          )}
        </CardBody>
      </Card>
      <ConfirmDialog open={!!confirm} onOpenChange={(o) => !o && setConfirm(null)} danger={confirm?.to === "suspended"} title={confirm?.to === "suspended" ? tr(`Suspend ${confirm?.name ?? ""}?`, `${confirm?.name ?? ""}-কে স্থগিত করবেন?`) : tr(`Activate ${confirm?.name ?? ""}?`, `${confirm?.name ?? ""}-কে সক্রিয় করবেন?`)} description={confirm?.to === "suspended" ? tr("They will no longer be able to use the app or change meals.", "তিনি আর অ্যাপ ব্যবহার বা মিল পরিবর্তন করতে পারবেন না।") : tr("They will regain access.", "তিনি আবার প্রবেশাধিকার ফিরে পাবেন।")} confirmLabel={confirm?.to === "suspended" ? tr("Suspend", "স্থগিত করুন") : tr("Activate", "সক্রিয় করুন")} loading={toggle.isPending} onConfirm={() => confirm && toggle.mutate({ uid: confirm.uid, status: confirm.to })} />
    </>
  );
}
