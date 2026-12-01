import { col, withTx } from "@/lib/mongodb";
import { ApiError } from "@/lib/api";
import { env } from "@/lib/env";
import { audit, type Actor } from "@/services/audit";
import { getSettings } from "@/services/settings";
import { notify, flushEmails } from "@/services/notifications";
import { deriveRole } from "@/lib/auth";
import type { ManagerHistoryDoc, MemberDailyPointDoc, MemberPointProfileDoc, SettingsDoc, UserDoc } from "@/models/types";

export async function upsertUser(input: { uid: string; email: string; name: string; photoURL?: string; phone?: string }) {
  const c = await col<UserDoc>("users");
  const now = new Date();
  await c.updateOne(
    { uid: input.uid },
    {
      $setOnInsert: { uid: input.uid, createdAt: now, status: "active", name: input.name || input.email.split("@")[0], phone: input.phone },
      $set: { email: input.email, lastLoginAt: now, updatedAt: now, ...(input.photoURL ? { photoURL: input.photoURL } : {}) },
    },
    { upsert: true },
  );
}

export async function listMembers(full: boolean) {
  const c = await col<UserDoc>("users");
  const settings = await getSettings();
  const [docs, profiles, daily] = await Promise.all([
    c.find({}).sort({ name: 1 }).limit(500).toArray(),
    (await col<MemberPointProfileDoc>("member_point_profiles")).find({}, { projection: { memberUid: 1 } }).toArray(),
    (await col<MemberDailyPointDoc>("member_daily_points")).find({}, { projection: { memberUid: 1 } }).limit(500).toArray(),
  ]);
  const customUids = new Set([...profiles.map((p) => p.memberUid), ...daily.map((d) => d.memberUid)]);
  return docs.map((u) => ({
    uid: u.uid,
    name: u.name,
    photoURL: u.photoURL,
    status: u.status,
    role: deriveRole(u.uid, u.email, settings.managerUid),
    customPoints: customUids.has(u.uid),
    ...(full ? { email: u.email, phone: u.phone, createdAt: u.createdAt, lastLoginAt: u.lastLoginAt } : {}),
  }));
}

export async function getMemberProfile(uid: string, full: boolean) {
  const c = await col<UserDoc>("users");
  const settings = await getSettings();
  const u = await c.findOne({ uid });
  if (!u) throw new ApiError(404, "NOT_FOUND", "Member not found");
  const [profile, dailyCount] = await Promise.all([
    (await col<MemberPointProfileDoc>("member_point_profiles")).findOne({ memberUid: uid }),
    (await col<MemberDailyPointDoc>("member_daily_points")).countDocuments({ memberUid: uid }),
  ]);
  return {
    uid: u.uid,
    name: u.name,
    photoURL: u.photoURL,
    status: u.status,
    role: deriveRole(u.uid, u.email, settings.managerUid),
    customPoints: (profile && Object.keys(profile.points).length > 0) || dailyCount > 0,
    pointProfile: profile?.points ?? null,
    createdAt: u.createdAt,
    ...(full ? { email: u.email, phone: u.phone, lastLoginAt: u.lastLoginAt } : {}),
  };
}

export async function updateMember(
  actor: Actor,
  uid: string,
  patch: { name?: string; phone?: string; status?: "active" | "suspended" },
) {
  const c = await col<UserDoc>("users");
  const before = await c.findOne({ uid });
  if (!before) throw new ApiError(404, "NOT_FOUND", "Member not found");
  if (patch.status && uid === env().ROOT_ADMIN_UID) throw new ApiError(403, "FORBIDDEN", "The Root Admin cannot be suspended");
  if (patch.status && actor.role === "manager" && before.uid === actor.uid)
    throw new ApiError(400, "INVALID", "You cannot change your own status");
  await c.updateOne({ uid }, { $set: { ...patch, updatedAt: new Date() } });
  await audit(actor, {
    action: patch.status ? `member.${patch.status}` : "member.profile_update",
    targetType: "user",
    targetId: uid,
    subjectUid: uid,
    before: { name: before.name, phone: before.phone, status: before.status },
    after: patch,
  });
}

export async function getManagerInfo() {
  const settings = await getSettings();
  const users = await col<UserDoc>("users");
  const history = await (await col<ManagerHistoryDoc>("manager_history")).find({}).sort({ from: -1 }).limit(50).toArray();
  const current = settings.managerUid ? await users.findOne({ uid: settings.managerUid }) : null;
  return {
    current: current ? { uid: current.uid, name: current.name, email: current.email } : null,
    history,
  };
}

/** Atomic manager replacement: settings + history + audit in one transaction. Root only (enforced by route). */
export async function appointManager(actor: Actor, newUid: string | null, reason?: string) {
  const root = env().ROOT_ADMIN_UID;
  if (newUid === root) throw new ApiError(400, "INVALID", "The Root Admin already has full access; choose another member");
  const target = newUid ? await (await col<UserDoc>("users")).findOne({ uid: newUid }) : null;
  if (newUid && !target) throw new ApiError(404, "NOT_FOUND", "Member not found");
  if (target && target.status !== "active") throw new ApiError(400, "INVALID", "Member must be active");

  const result = await withTx(async (session, db) => {
    const settings = db.collection<SettingsDoc>("mess_settings");
    const hist = db.collection<ManagerHistoryDoc>("manager_history");
    const cur = await settings.findOne({ _id: "main" }, { session });
    const prev = cur?.managerUid ?? null;
    if (prev === newUid) throw new ApiError(400, "NO_CHANGE", "That member is already the Manager");
    const now = new Date();
    await settings.updateOne({ _id: "main" }, { $set: { managerUid: newUid, updatedAt: now } }, { upsert: true, session });
    await hist.updateMany({ to: null }, { $set: { to: now } }, { session });
    if (newUid) {
      await hist.insertOne(
        { managerUid: newUid, managerName: target?.name, appointedBy: actor.uid, from: now, to: null, reason } as ManagerHistoryDoc,
        { session },
      );
    }
    await audit(
      actor,
      { action: newUid ? "manager.appoint" : "manager.remove", targetType: "manager", targetId: newUid ?? prev ?? undefined, subjectUid: newUid ?? undefined, before: { managerUid: prev }, after: { managerUid: newUid }, reason },
      session,
    );
    if (newUid)
      await notify({ userUid: newUid, type: "manager_changed", title: "You are now the Manager", body: "The Root Admin appointed you as the mess Manager.", link: "/dashboard" }, session);
    if (prev && prev !== newUid)
      await notify({ userUid: prev, type: "manager_changed", title: "Manager role ended", body: "You are no longer the mess Manager.", link: "/dashboard" }, session);
    return { prev };
  });
  await flushEmails();
  return result;
}
