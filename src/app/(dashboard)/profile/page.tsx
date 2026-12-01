"use client";

import { useMe } from "@/hooks/use-me";
import { PageSkeleton } from "@/components/ui/misc";
import { MemberProfileView } from "@/components/profile/member-profile-view";

export default function ProfilePage() {
  const me = useMe();
  if (me.isLoading || !me.data?.user.uid) return <PageSkeleton />;
  return <MemberProfileView uid={me.data.user.uid} isOwn />;
}
