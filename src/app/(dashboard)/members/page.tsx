"use client";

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

/* eslint-disable @typescript-eslint/no-explicit-any */
type Any = any;
const ROLE_TONE = { root: "red", manager: "orange", member: "gray" } as const;

export default function MembersPage() {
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
      <PageHeader title="Members" subtitle={`${members.data.length} registered`} actions={<Input className="w-56" placeholder="Search…" aria-label="Search members" value={search} onChange={(e) => setSearch(e.target.value)} />} />
      <Card>
        <CardBody>
          {rows.length === 0 ? <Empty title="No members found" /> : (
            <Table>
              <thead><tr><Th>Name</Th>{staff && <Th>Email</Th>}{staff && <Th>Phone</Th>}<Th>Role</Th><Th>Status</Th>{staff && <Th className="text-right">Balance</Th>}{staff && <Th />}</tr></thead>
              <tbody>
                {rows.map((m) => (
                  <tr key={m.uid}>
                    <Td className="font-medium">{m.name}</Td>
                    {staff && <Td className="text-xs">{m.email}</Td>}
                    {staff && <Td className="text-xs">{m.phone ?? "—"}</Td>}
                    <Td><Badge tone={ROLE_TONE[m.role]}>{m.role}</Badge></Td>
                    <Td><Badge tone={m.status === "active" ? "green" : "red"}>{m.status}</Badge></Td>
                    {staff && <Td className="text-right">{balOf(m.uid) ? <Money poisha={balOf(m.uid).balancePoisha} signed /> : "—"}</Td>}
                    {staff && <Td>{m.role !== "root" && m.uid !== me.data?.user.uid && <Button size="sm" variant="outline" onClick={() => setConfirm({ uid: m.uid, name: m.name, to: m.status === "active" ? "suspended" : "active" })}>{m.status === "active" ? "Suspend" : "Activate"}</Button>}</Td>}
                  </tr>
                ))}
              </tbody>
            </Table>
          )}
        </CardBody>
      </Card>
      <ConfirmDialog open={!!confirm} onOpenChange={(o) => !o && setConfirm(null)} danger={confirm?.to === "suspended"} title={`${confirm?.to === "suspended" ? "Suspend" : "Activate"} ${confirm?.name ?? ""}?`} description={confirm?.to === "suspended" ? "They will no longer be able to use the app or change meals." : "They will regain access."} confirmLabel={confirm?.to === "suspended" ? "Suspend" : "Activate"} loading={toggle.isPending} onConfirm={() => confirm && toggle.mutate({ uid: confirm.uid, status: confirm.to })} />
    </>
  );
}
