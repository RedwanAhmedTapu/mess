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
import { useI18n } from "@/lib/i18n";

/* eslint-disable @typescript-eslint/no-explicit-any */
type Any = any;

export default function SettingsPage() {
  const { t, tr, setLang } = useI18n();
  const me = useMe();
  const staff = isStaffRole(me.data?.user.role);
  const root = me.data?.user.role === "root";
  const qc = useQueryClient();
  const settings = useQuery({ queryKey: ["settings"], queryFn: () => api<Any>("/api/settings") });
  const members = useMembers();
  const mgr = useQuery({ queryKey: ["manager"], queryFn: () => api<Any>("/api/manager"), enabled: staff });

  const [g, setG] = useState<Any>(null);
  const [pts, setPts] = useState({ breakfast: "", lunch: "", dinner: "" });
  const [guestPts, setGuestPts] = useState({ breakfast: "", lunch: "", dinner: "" });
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
      setGuestPts({
        breakfast: typeof s.guestPoints?.breakfast === "number" ? formatPoints(s.guestPoints.breakfast) : "",
        lunch: typeof s.guestPoints?.lunch === "number" ? formatPoints(s.guestPoints.lunch) : "",
        dinner: typeof s.guestPoints?.dinner === "number" ? formatPoints(s.guestPoints.dinner) : "",
      });
      setThreshold(String(s.lowBalanceThresholdPoisha / 100));
    }
  }, [settings.data]);
  useEffect(() => { if (me.data) setProfile({ name: me.data.user.name, phone: me.data.user.phone ?? "" }); }, [me.data]);

  const saveSettings = useMutation({
    mutationFn: (b: { language?: "en" | "bn"; [k: string]: unknown }) => api("/api/settings", { method: "PUT", body: b }),
    onSuccess: (_res, vars) => {
      if (vars.language === "en" || vars.language === "bn") setLang(vars.language);
      toast.success(tr("Settings saved", "সেটিংস সংরক্ষিত হয়েছে"));
      void qc.invalidateQueries();
    },
    onError: (e) => toast.error(errMsg(e)),
  });
  const saveProfile = useMutation({
    mutationFn: () => api(`/api/members/${me.data!.user.uid}`, { method: "PATCH", body: { name: profile.name.trim(), phone: profile.phone.trim() || undefined } }),
    onSuccess: () => { toast.success(tr("Profile updated", "প্রোফাইল আপডেট হয়েছে")); void qc.invalidateQueries({ queryKey: ["me"] }); void qc.invalidateQueries({ queryKey: ["members"] }); },
    onError: (e) => toast.error(errMsg(e)),
  });
  const appoint = useMutation({
    mutationFn: (uid: string | null) => api("/api/manager", { method: "POST", body: { uid, reason: mgrReason.trim() || undefined } }),
    onSuccess: () => { toast.success(tr("Manager updated", "ম্যানেজার আপডেট হয়েছে")); setMgrConfirm(false); setNewMgr(""); setMgrReason(""); void qc.invalidateQueries(); },
    onError: (e) => toast.error(errMsg(e)),
  });

  if (me.isLoading || settings.isLoading) return <PageSkeleton />;
  if (settings.isError || !g) return <ErrorState message={errMsg(settings.error)} onRetry={() => settings.refetch()} />;

  function saveMeal() {
    const p = { breakfast: parsePoints(pts.breakfast), lunch: parsePoints(pts.lunch), dinner: parsePoints(pts.dinner) };
    if (p.breakfast == null || p.lunch == null || p.dinner == null) return toast.error("Enter valid points (max 2 decimals)");
    const gp: Record<string, number> = {};
    for (const m of ["breakfast", "lunch", "dinner"] as const) {
      if (guestPts[m].trim() !== "") {
        const val = parsePoints(guestPts[m]);
        if (val == null) return toast.error(`Enter valid guest points for ${m}`);
        gp[m] = val;
      }
    }
    saveSettings.mutate({
      points: p,
      guestPoints: gp,
      defaultMeal: g.defaultMeal,
      cutoff: { ...g.cutoff, openDaysBefore: Number(g.cutoff.openDaysBefore) },
      nextMonthPlanningTime: g.nextMonthPlanningTime || "20:30",
      bazarBuyerCredit: !!g.bazarBuyerCredit,
    });
  }
  function saveThreshold() {
    const t = parseBdtToPoisha(threshold);
    if (t == null) return toast.error("Enter a valid amount");
    saveSettings.mutate({ lowBalanceThresholdPoisha: t, notifications: g.notifications });
  }
  const mgrName = mgr.data?.current?.name;

  return (
    <>
      <PageHeader title={t("settings")} />
      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader title={tr("My profile", "আমার প্রোফাইল")} />
          <CardBody className="space-y-3">
            <Field label={tr("Full name", "পূর্ণ নাম")}><Input value={profile.name} onChange={(e) => setProfile({ ...profile, name: e.target.value })} maxLength={80} /></Field>
            <Field label={tr("Phone", "ফোন")}><Input value={profile.phone} inputMode="tel" onChange={(e) => setProfile({ ...profile, phone: e.target.value })} maxLength={20} /></Field>
            <Field label={tr("Email", "ইমেইল")}><Input value={me.data?.user.email ?? ""} disabled /></Field>
            <Button loading={saveProfile.isPending} disabled={profile.name.trim().length < 2} onClick={() => saveProfile.mutate()}>{tr("Save profile", "প্রোফাইল সংরক্ষণ করুন")}</Button>
          </CardBody>
        </Card>

        {root && (
          <Card>
            <CardHeader title={tr("Manager", "ম্যানেজার")} action={mgrName ? <Badge tone="orange">{mgrName}</Badge> : <Badge>{tr("None", "কেউ নেই")}</Badge>} />
            <CardBody className="space-y-3">
              <p className="text-xs text-muted">{tr("Only the Root Admin can appoint, replace or remove the Manager. Exactly one Manager is active at a time.", "শুধুমাত্র রুট অ্যাডমিন ম্যানেজার নিয়োগ, পরিবর্তন বা অপসারণ করতে পারেন। একসাথে কেবল একজন ম্যানেজার থাকেন।")}</p>
              <Field label={tr("Appoint / replace with", "ম্যানেজার নিয়োগ / পরিবর্তন")}>
                <Select value={newMgr} onChange={(e) => setNewMgr(e.target.value)}>
                  <option value="">{tr("Select member…", "সদস্য নির্বাচন করুন…")}</option>
                  {members.data?.filter((m) => m.role !== "root" && m.status === "active" && m.uid !== mgr.data?.current?.uid).map((m) => <option key={m.uid} value={m.uid}>{m.name}</option>)}
                </Select>
              </Field>
              <div className="flex gap-2">
                <Button disabled={!newMgr} onClick={() => setMgrConfirm(true)}>{tr("Appoint", "নিয়োগ দিন")}</Button>
                {mgr.data?.current && <Button variant="danger" onClick={() => { setNewMgr(""); setMgrConfirm(true); }}>{tr("Remove Manager", "ম্যানেজার সরান")}</Button>}
              </div>
              {mgr.data?.history?.length > 0 && (
                <div>
                  <p className="mb-1 text-xs font-semibold uppercase text-muted">{tr("Manager history", "ম্যানেজারের ইতিহাস")}</p>
                  <ul className="space-y-1 text-xs">{(mgr.data.history as Any[]).map((h) => <li key={h._id}>{h.managerName ?? "—"}: {new Date(h.from).toLocaleDateString("en-GB")} → {h.to ? new Date(h.to).toLocaleDateString("en-GB") : tr("present", "বর্তমান")}{h.reason ? ` (${h.reason})` : ""}</li>)}</ul>
                </div>
              )}
            </CardBody>
          </Card>
        )}

        {staff && (
          <>
            <Card>
              <CardHeader title={tr("General", "সাধারণ সেটিংস")} />
              <CardBody className="space-y-3">
                <Field label={tr("Mess name", "মেসের নাম")}><Input value={g.messName} onChange={(e) => setG({ ...g, messName: e.target.value })} maxLength={80} /></Field>
                <Field label={tr("Logo URL (optional)", "লোগো লিংক (ঐচ্ছিক)")} hint={tr("Link to an image; file upload is not enabled.", "ছবির লিংক দিন; ফাইল আপলোড চালু নেই।")}><Input value={g.logoUrl ?? ""} onChange={(e) => setG({ ...g, logoUrl: e.target.value })} /></Field>
                <div className="grid grid-cols-2 gap-3">
                  <Field label={tr("Currency", "মুদ্রা")}><Input value={g.currency} onChange={(e) => setG({ ...g, currency: e.target.value })} maxLength={8} /></Field>
                  <Field label={tr("Timezone", "টাইমজোন")}><Input value={g.timezone} onChange={(e) => setG({ ...g, timezone: e.target.value })} /></Field>
                  <Field label={tr("Date format", "তারিখের ধরন")}><Input value={g.dateFormat} onChange={(e) => setG({ ...g, dateFormat: e.target.value })} /></Field>
                  <Field label={tr("Language", "ভাষা")}><Select value={g.language} onChange={(e) => setG({ ...g, language: e.target.value })}><option value="en">English</option><option value="bn">বাংলা</option></Select></Field>
                </div>
                <Field label={tr("Contact phone", "যোগাযোগের ফোন")}><Input value={g.contact?.phone ?? ""} onChange={(e) => setG({ ...g, contact: { ...g.contact, phone: e.target.value } })} /></Field>
                <Field label={tr("Contact email", "যোগাযোগের ইমেইল")}><Input value={g.contact?.email ?? ""} onChange={(e) => setG({ ...g, contact: { ...g.contact, email: e.target.value } })} /></Field>
                <Button loading={saveSettings.isPending} onClick={() => saveSettings.mutate({ messName: g.messName.trim(), logoUrl: g.logoUrl ?? "", currency: g.currency.trim(), timezone: g.timezone.trim(), dateFormat: g.dateFormat.trim(), language: g.language, contact: g.contact })}>{tr("Save general settings", "সাধারণ সেটিংস সংরক্ষণ")}</Button>
              </CardBody>
            </Card>

            <Card>
              <CardHeader title={tr("Meal settings", "মিল সেটিংস")} />
              <CardBody className="space-y-3">
                <div className="grid grid-cols-3 gap-2">
                  {(["breakfast", "lunch", "dinner"] as const).map((m) => <Field key={m} label={`${t(m)} ${t("points")}`}><Input inputMode="decimal" value={pts[m]} onChange={(e) => setPts({ ...pts, [m]: e.target.value })} /></Field>)}
                </div>
                <div className="grid grid-cols-3 gap-2">
                  {(["breakfast", "lunch", "dinner"] as const).map((m) => (
                    <Field key={`g-${m}`} label={tr(`Guest ${m} pts`, `গেস্ট ${t(m)} পয়েন্ট`)}>
                      <Input inputMode="decimal" placeholder={tr("Same as meal", "মিলের সমান")} value={guestPts[m]} onChange={(e) => setGuestPts({ ...guestPts, [m]: e.target.value })} />
                    </Field>
                  ))}
                </div>
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                  <Field label={tr("Opens (days before)", "শুরু (কত দিন আগে)")}><Input type="number" min={0} max={7} value={g.cutoff.openDaysBefore} onChange={(e) => setG({ ...g, cutoff: { ...g.cutoff, openDaysBefore: e.target.value } })} /></Field>
                  <Field label={tr("Opens at", "খোলার সময়")}><Input type="time" value={g.cutoff.openTime} onChange={(e) => setG({ ...g, cutoff: { ...g.cutoff, openTime: e.target.value } })} /></Field>
                  <Field label={tr("Closes at (meal day)", "বন্ধের সময় (মিলের দিন)")}><Input type="time" value={g.cutoff.closeTime} onChange={(e) => setG({ ...g, cutoff: { ...g.cutoff, closeTime: e.target.value } })} /></Field>
                  <Field label={tr("Next month opens (last day)", "পরবর্তী মাস খোলে (শেষ দিন)")}><Input type="time" value={g.nextMonthPlanningTime ?? "20:30"} onChange={(e) => setG({ ...g, nextMonthPlanningTime: e.target.value })} /></Field>
                </div>
                <div className="space-y-2">
                  <p className="text-xs font-medium">{tr("Default status for new members / unset days", "নতুন সদস্য বা সেট না করা দিনের ডিফল্ট অবস্থা")}</p>
                  {(["breakfast", "lunch", "dinner"] as const).map((m) => <div key={m} className="flex items-center justify-between text-sm"><span>{t(m)} {tr("ON by default", "ডিফল্ট চালু")}</span><Toggle label={`${t(m)} default`} checked={g.defaultMeal[m]} onChange={(v) => setG({ ...g, defaultMeal: { ...g.defaultMeal, [m]: v } })} /></div>)}
                </div>
                <div className="rounded-xl border border-border bg-background/70 p-3">
                  <div className="flex items-center justify-between gap-3">
                    <span className="text-sm font-medium">{tr("Credit buyer's balance on bazar approval", "বাজার অনুমোদনে ক্রেতার ব্যালেন্সে টাকা যোগ")}</span>
                    <Toggle label="Bazar buyer credit" checked={!!g.bazarBuyerCredit} onChange={(v) => setG({ ...g, bazarBuyerCredit: v })} />
                  </div>
                  <p className="mt-1 text-xs text-muted">
                    {tr(
                      "When ON: members spend from their own pocket and approving a bazar entry adds that amount to their personal balance (and voiding reverses it). When OFF: buyers use collected mess cash, so approving bazar only deducts from the Meal Pool.",
                      "চালু থাকলে: সদস্য নিজের টাকায় বাজার করেন এবং বাজার অনুমোদিত হলে ওই পরিমাণ টাকা তার ব্যালেন্সে যোগ হয় (ভয়েড করলে কমে)। বন্ধ থাকলে: মেস পুল থেকেই টাকা ধরা হয়, ব্যক্তিগত ব্যালেন্স পরিবর্তন হয় না।",
                    )}
                  </p>
                </div>
                <p className="text-xs text-muted">{tr("Monthly, daily, and member-specific points are configured from My Meals → Meal points.", "মাসিক, দৈনিক এবং সদস্যভিত্তিক পয়েন্ট 'আমার মিল → মিল পয়েন্ট' থেকে সেট করা যায়।")}</p>
                <Button loading={saveSettings.isPending} onClick={saveMeal}>{tr("Save meal settings", "মিল সেটিংস সংরক্ষণ")}</Button>
              </CardBody>
            </Card>

            <Card>
              <CardHeader title={t("notifications")} />
              <CardBody className="space-y-3">
                <Field label={tr("Low balance threshold (৳)", "লো ব্যালেন্স সীমা (৳)")} hint={tr(`Alert when balance is below ${formatBdt(parseBdtToPoisha(threshold) ?? 0)}. Negative balances always alert.`, `ব্যালেন্স ${formatBdt(parseBdtToPoisha(threshold) ?? 0)}-এর নিচে নামলে সতর্কতা যাবে। ঋণাত্মক ব্যালেন্সে সবসময় সতর্কতা যায়।`)}><Input inputMode="decimal" value={threshold} onChange={(e) => setThreshold(e.target.value)} /></Field>
                {([["email", tr("Email notifications (master switch)", "ইমেইল নোটিফিকেশন (মূল সুইচ)")], ["lowBalance", tr("Low / negative balance alerts", "লো / ঋণাত্মক ব্যালেন্স সতর্কতা")], ["payment", tr("Payment notifications", "পেমেন্ট নোটিফিকেশন")], ["bazar", tr("Bazar notifications", "বাজার নোটিফিকেশন")], ["mealOverride", tr("Meal override notifications", "মিল পরিবর্তনের নোটিফিকেশন")]] as const).map(([k, label]) => (
                  <div key={k} className="flex items-center justify-between text-sm"><span>{label}</span><Toggle label={label} checked={g.notifications[k]} onChange={(v) => setG({ ...g, notifications: { ...g.notifications, [k]: v } })} /></div>
                ))}
                <Button loading={saveSettings.isPending} onClick={saveThreshold}>{tr("Save notification settings", "নোটিফিকেশন সেটিংস সংরক্ষণ")}</Button>
              </CardBody>
            </Card>
          </>
        )}
      </div>

      <ConfirmDialog
        open={mgrConfirm}
        onOpenChange={setMgrConfirm}
        danger={!newMgr}
        title={newMgr ? tr(`Appoint ${members.data?.find((m) => m.uid === newMgr)?.name} as Manager?`, `${members.data?.find((m) => m.uid === newMgr)?.name}-কে ম্যানেজার করবেন?`) : tr("Remove the current Manager?", "বর্তমান ম্যানেজারকে সরাবেন?")}
        description={tr(`${mgrName ? `${mgrName} will lose Manager permissions immediately. ` : ""}This is recorded in the audit log.`, `${mgrName ? `${mgrName} সাথে সাথে ম্যানেজার ক্ষমতা হারাবেন। ` : ""}এটি অডিট লগে সংরক্ষিত হবে।`)}
        confirmLabel={newMgr ? tr("Appoint", "নিয়োগ দিন") : tr("Remove", "সরান")}
        loading={appoint.isPending}
        onConfirm={() => appoint.mutate(newMgr || null)}
      />
    </>
  );
}
