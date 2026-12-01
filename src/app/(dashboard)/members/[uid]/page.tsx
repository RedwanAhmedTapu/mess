"use client";

import { use } from "react";
import { isStaffRole, useMe } from "@/hooks/use-me";
import { Empty, PageSkeleton } from "@/components/ui/misc";
import { MemberProfileView } from "@/components/profile/member-profile-view";
import { useI18n } from "@/lib/i18n";

export default function MemberDetailPage({ params }: { params: Promise<{ uid: string }> }) {
  const { uid } = use(params);
  const me = useMe();
  const { tr } = useI18n();

  if (me.isLoading) return <PageSkeleton />;
  const isOwn = me.data?.user.uid === uid;
  const staff = isStaffRole(me.data?.user.role);

  if (!staff && !isOwn) {
    return (
      <Empty
        title={tr("Access restricted", "প্রবেশাধিকার সংরক্ষিত")}
        hint={tr("Only Manager or Root Admin can inspect other members' profiles.", "শুধুমাত্র ম্যানেজার বা রুট অ্যাডমিন অন্য সদস্যদের প্রোফাইল দেখতে পারেন।")}
      />
    );
  }

  return <MemberProfileView uid={uid} isOwn={isOwn} />;
}
