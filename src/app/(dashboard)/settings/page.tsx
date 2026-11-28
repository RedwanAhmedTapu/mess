"use client";

import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { api, errMsg } from "@/lib/client-api";
import { isStaffRole, useMe, useMembers } from "@/hooks/use-me";
import { Button } from "@/components/ui/button";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { Field, Input, Select } from "@/components/ui/form";
import { Badge, ErrorState, PageHeader, PageSkeleton, Toggle } from "@/components/ui/misc";
import { ConfirmDialog } from "@/components/ui/dialog";
import { formatBdt, parseBdtToPoisha } from "@/lib/domain/money";
import { formatPoints, parsePoints } from "@/lib/domain/points";

/* eslint-disable @typescript-eslint/no-explicit-any */
type Any = any;

export default function SettingsPage() {
  const me = useMe();
  const staff = isStaffRole(me.data?.user.role);
  const root = me.data?.user.role === "root";
  const qc = useQueryClient();
  const settings = useQuery({ queryKey: ["settings"], queryFn: () => api<Any>("/api/settings") });
  const members = useMembers();
  const mgr = useQuery({ queryKey: ["manager"], queryFn: () => api<Any>("/api/manager"), enabled: staff });

  const [g, setG] = useState<Any>(null);
  const [pts, setPts] = useState({ breakfast: "", lunch: "", dinner: "" });
  const [threshold, setThreshold] = useState("");
  const [profile, setProfile] = useState({ name: "", phone: "" });
  const [newMgr, setNewMgr] = useState("");
  const [mgrConfirm, setMgrConfirm] = useState(false);
  const [mgrReason, setMgrReason] = useState("");

  useEffect(() => {
    if (settings.data) {
      const s = settings.data;
      setG(s);
      setPts({ breakfast: formatPoints(s.points.breakfast), lunch: formatPoints(s.points.lunch), dinner: formatPoints(s.points.dinner) });
      setThreshold(String(s.lowBalanceThresholdPoisha / 100));
    }
  }, [settings.data]);
  useEffect(() => { if (me.data) setProfile({ name: me.data.user.name, phone: me.data.user.phone ?? "" }); }, [me.data]);

  const saveSettings = useMutation({
    mutationFn: (b: unknown) => api("/api/settings", { method: "PUT", body: b }),
    onSuccess: () => { toast.success("Settings saved"); void qc.invalidateQueries(); },
    onError: (e) => toast.error(errMsg(e)),
  });
  const saveProfile = useMutation({
    mutationFn: () => api(`/api/members/${me.data!.user.uid}`, { method: "PATCH", body: { name: profile.name.trim(), phone: profile.phone.trim() || undefined } }),
    onSuccess: () => { toast.success("Profile updated"); void qc.invalidateQueries({ queryKey: ["me"] }); void qc.invalidateQueries({ queryKey: ["members"] }); },
    onError: (e) => toast.error(errMsg(e)),
  });
  const appoint = useMutation({
    mutationFn: (uid: string | null) => api("/api/manager", { method: "POST", body: { uid, reason: mgrReason.trim() || undefined } }),
    onSuccess: () => { toast.success("Manager updated"); setMgrConfirm(false); setNewMgr(""); setMgrReason(""); void qc.invalidateQueries(); },
    onError: (e) => toast.error(errMsg(e)),
  });

  if (me.isLoading || settings.isLoading) return <PageSkeleton />;
  if (settings.isError || !g) return <ErrorState message={errMsg(settings.error)} onRetry={() => settings.refetch()} />;

  function saveMeal() {
    const p = { breakfast: parsePoints(pts.breakfast), lunch: parsePoints(pts.lunch), dinner: parsePoints(pts.dinner) };
    if (p.breakfast == null || p.lunch == null || p.dinner == null) return toast.error("Enter valid points (max 2 decimals)");
    saveSettings.mutate({ points: p, defaultMeal: g.defaultMeal, cutoff: { ...g.cutoff, openDaysBefore: Number(g.cutoff.openDaysBefore) } });
  }
  function saveThreshold() {
    const t = parseBdtToPoisha(threshold);
    if (t == null) return toast.error("Enter a valid amount");
    saveSettings.mutate({ lowBalanceThresholdPoisha: t, notifications: g.notifications });
  }
  const mgrName = mgr.data?.current?.name;

  return (
    <>
      <PageHeader title="Settings" />
      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader title="My profile" />
          <CardBody className="space-y-3">
            <Field label="Full name"><Input value={profile.name} onChange={(e) => setProfile({ ...profile, name: e.target.value })} maxLength={80} /></Field>
            <Field label="Phone"><Input value={profile.phone} inputMode="tel" onChange={(e) => setProfile({ ...profile, phone: e.target.value })} maxLength={20} /></Field>
            <Field label="Email"><Input value={me.data?.user.email ?? ""} disabled /></Field>
            <Button loading={saveProfile.isPending} disabled={profile.name.trim().length < 2} onClick={() => saveProfile.mutate()}>Save profile</Button>
          </CardBody>
        </Card>

        {root && (
          <Card>
            <CardHeader title="Manager" action={mgrName ? <Badge tone="orange">{mgrName}</Badge> : <Badge>None</Badge>} />
            <CardBody className="space-y-3">
              <p className="text-xs text-muted">Only the Root Admin can appoint, replace or remove the Manager. Exactly one Manager is active at a time.</p>
              <Field label="Appoint / replace with">
                <Select value={newMgr} onChange={(e) => setNewMgr(e.target.value)}>
                  <option value="">Select member…</option>
                  {members.data?.filter((m) => m.role !== "root" && m.status === "active" && m.uid !== mgr.data?.current?.uid).map((m) => <option key={m.uid} value={m.uid}>{m.name}</option>)}
                </Select>
              </Field>
              <div className="flex gap-2">
                <Button disabled={!newMgr} onClick={() => setMgrConfirm(true)}>Appoint</Button>
                {mgr.data?.current && <Button variant="danger" onClick={() => { setNewMgr(""); setMgrConfirm(true); }}>Remove Manager</Button>}
              </div>
              {mgr.data?.history?.length > 0 && (
                <div>
                  <p className="mb-1 text-xs font-semibold uppercase text-muted">Manager history</p>
                  <ul className="space-y-1 text-xs">{(mgr.data.history as Any[]).map((h) => <li key={h._id}>{h.managerName ?? "—"}: {new Date(h.from).toLocaleDateString("en-GB")} → {h.to ? new Date(h.to).toLocaleDateString("en-GB") : "present"}{h.reason ? ` (${h.reason})` : ""}</li>)}</ul>
                </div>
              )}
            </CardBody>
          </Card>
        )}

        {staff && (
          <>
            <Card>
              <CardHeader title="General" />
              <CardBody className="space-y-3">
                <Field label="Mess name"><Input value={g.messName} onChange={(e) => setG({ ...g, messName: e.target.value })} maxLength={80} /></Field>
                <Field label="Logo URL (optional)" hint="Link to an image; file upload is not enabled."><Input value={g.logoUrl ?? ""} onChange={(e) => setG({ ...g, logoUrl: e.target.value })} /></Field>
                <div className="grid grid-cols-2 gap-3">
                  <Field label="Currency"><Input value={g.currency} onChange={(e) => setG({ ...g, currency: e.target.value })} maxLength={8} /></Field>
                  <Field label="Timezone"><Input value={g.timezone} onChange={(e) => setG({ ...g, timezone: e.target.value })} /></Field>
                  <Field label="Date format"><Input value={g.dateFormat} onChange={(e) => setG({ ...g, dateFormat: e.target.value })} /></Field>
                  <Field label="Language"><Select value={g.language} onChange={(e) => setG({ ...g, language: e.target.value })}><option value="en">English</option><option value="bn">বাংলা</option></Select></Field>
                </div>
                <Field label="Contact phone"><Input value={g.contact?.phone ?? ""} onChange={(e) => setG({ ...g, contact: { ...g.contact, phone: e.target.value } })} /></Field>
                <Field label="Contact email"><Input value={g.contact?.email ?? ""} onChange={(e) => setG({ ...g, contact: { ...g.contact, email: e.target.value } })} /></Field>
                <Button loading={saveSettings.isPending} onClick={() => saveSettings.mutate({ messName: g.messName.trim(), logoUrl: g.logoUrl ?? "", currency: g.currency.trim(), timezone: g.timezone.trim(), dateFormat: g.dateFormat.trim(), language: g.language, contact: g.contact })}>Save general settings</Button>
              </CardBody>
            </Card>

            <Card>
              <CardHeader title="Meal settings" />
              <CardBody className="space-y-3">
                <div className="grid grid-cols-3 gap-2">
                  {(["breakfast", "lunch", "dinner"] as const).map((m) => <Field key={m} label={`${m} points`}><Input inputMode="decimal" value={pts[m]} onChange={(e) => setPts({ ...pts, [m]: e.target.value })} /></Field>)}
                </div>
                <div className="grid grid-cols-3 gap-2">
                  <Field label="Opens (days before)"><Input type="number" min={0} max={7} value={g.cutoff.openDaysBefore} onChange={(e) => setG({ ...g, cutoff: { ...g.cutoff, openDaysBefore: e.target.value } })} /></Field>
                  <Field label="Opens at"><Input type="time" value={g.cutoff.openTime} onChange={(e) => setG({ ...g, cutoff: { ...g.cutoff, openTime: e.target.value } })} /></Field>
                  <Field label="Closes at (meal day)"><Input type="time" value={g.cutoff.closeTime} onChange={(e) => setG({ ...g, cutoff: { ...g.cutoff, closeTime: e.target.value } })} /></Field>
                </div>
                <div className="space-y-2">
                  <p className="text-xs font-medium">Default status for new members / unset days</p>
                  {(["breakfast", "lunch", "dinner"] as const).map((m) => <div key={m} className="flex items-center justify-between text-sm capitalize"><span>{m} ON by default</span><Toggle label={`${m} default`} checked={g.defaultMeal[m]} onChange={(v) => setG({ ...g, defaultMeal: { ...g.defaultMeal, [m]: v } })} /></div>)}
                </div>
                <p className="text-xs text-muted">Monthly and date-specific points are configured from My Meals → Meal points.</p>
                <Button loading={saveSettings.isPending} onClick={saveMeal}>Save meal settings</Button>
              </CardBody>
            </Card>

            <Card>
              <CardHeader title="Notifications" />
              <CardBody className="space-y-3">
                <Field label="Low balance threshold (৳)" hint={`Alert when balance is below ${formatBdt(parseBdtToPoisha(threshold) ?? 0)}. Negative balances always alert.`}><Input inputMode="decimal" value={threshold} onChange={(e) => setThreshold(e.target.value)} /></Field>
                {([["email", "Email notifications (master switch)"], ["lowBalance", "Low / negative balance alerts"], ["payment", "Payment notifications"], ["bazar", "Bazar notifications"], ["mealOverride", "Meal override notifications"]] as const).map(([k, label]) => (
                  <div key={k} className="flex items-center justify-between text-sm"><span>{label}</span><Toggle label={label} checked={g.notifications[k]} onChange={(v) => setG({ ...g, notifications: { ...g.notifications, [k]: v } })} /></div>
                ))}
                <Button loading={saveSettings.isPending} onClick={saveThreshold}>Save notification settings</Button>
              </CardBody>
            </Card>
          </>
        )}
      </div>

      <ConfirmDialog
        open={mgrConfirm}
        onOpenChange={setMgrConfirm}
        danger={!newMgr}
        title={newMgr ? `Appoint ${members.data?.find((m) => m.uid === newMgr)?.name} as Manager?` : "Remove the current Manager?"}
        description={`${mgrName ? `${mgrName} will lose Manager permissions immediately. ` : ""}This is recorded in the audit log.`}
        confirmLabel={newMgr ? "Appoint" : "Remove"}
        loading={appoint.isPending}
        onConfirm={() => appoint.mutate(newMgr || null)}
      />
    </>
  );
}
