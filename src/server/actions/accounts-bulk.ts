"use server";

/**
 * Disable / enable many accounts at once (Admin, Director, Dean) — a group picked on a list
 * (ticked rows, or everyone matching the filters). Disabling needs a remark; it is saved with
 * who and when on each login, sign-in is blocked and every device is signed out — all with a
 * few database statements per 500 people (no per-person calls), so even a whole year is quick.
 * Admins get one summary notification.
 */
import { after } from "next/server";
import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/db/prisma";
import { requireRole, invalidateProfileCache } from "@/lib/auth/helpers";
import { notifyApprovers, pingUsersNow } from "@/lib/realtime/notify";
import { SIGN_OUT_TOPIC } from "@/lib/realtime/topics";
import { notifyAccountsBulkChanged } from "@/lib/notifications/account-events";

const MAX = 3000;
const CHUNK = 500;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Directors and Deans: faculty, HODs and students (never another Director, Dean or Admin) */
const LEADER_CAN = ["FACULTY", "FACULTY_ADMIN", "STUDENT"];

export async function setAccountsActive(profileIds: string[], active: boolean, reason?: string, groupLabel?: string) {
  const user = await requireRole("ADMIN", "DIRECTOR", "DEAN");
  const ids = Array.isArray(profileIds) ? [...new Set(profileIds.filter((x) => typeof x === "string" && x.length < 64))] : [];
  if (!ids.length) return { error: "Select at least one person." };
  if (ids.length > MAX) return { error: `At most ${MAX} people at a time.` };
  const on = active === true;
  const why = typeof reason === "string" ? reason.replace(/\s+/g, " ").trim() : "";
  if (why.length > 300) return { error: "The remark is too long (300 characters at most)." };
  if (!on && why.length < 2) return { error: "Enter the remark: why these accounts are being disabled." };
  const label = typeof groupLabel === "string" ? groupLabel.replace(/\s+/g, " ").trim().slice(0, 120) : "";

  try {
    const people = await prisma.profile.findMany({
      where: { id: { in: ids } },
      select: { id: true, userId: true, role: true, active: true, faculty: { select: { id: true } } },
    });
    const allowed = people.filter(
      (p) => p.userId !== user.userId && UUID.test(p.userId) && (user.role === "ADMIN" ? p.role !== "ADMIN" : LEADER_CAN.includes(p.role))
    );
    const targets = allowed.filter((p) => p.active !== on);
    const result = { success: true as const, changed: targets.length, already: allowed.length - targets.length, skipped: ids.length - allowed.length, failed: 0 };
    if (!targets.length) return result;

    // Each 500 is saved on its own: if one part fails, the parts already saved are still
    // finished properly below (caches, sign-out, Admin notice) and the rest is reported
    const saved: typeof targets = [];
    for (let i = 0; i < targets.length; i += CHUNK) {
      const part = targets.slice(i, i + CHUNK);
      try {
      const pids = part.map((p) => p.id);
      const uids = part.map((p) => p.userId);
      if (on) {
        await prisma.$transaction([
          prisma.profile.updateMany({ where: { id: { in: pids } }, data: { active: true } }),
          // Sign-in allowed again; the disable remark is removed
          prisma.$executeRaw`
            update auth.users
            set banned_until = null,
                raw_app_meta_data = coalesce(raw_app_meta_data, '{}'::jsonb) - 'disabled_reason' - 'disabled_by' - 'disabled_by_role' - 'disabled_at'
            where id = any(${uids}::uuid[])`,
        ]);
      } else {
        await prisma.$transaction([
          prisma.profile.updateMany({ where: { id: { in: pids } }, data: { active: false } }),
          // Sign-in blocked (the same ban the single switch sets), the remark kept, every device signed out
          prisma.$executeRaw`
            update auth.users
            set banned_until = now() + interval '100 years',
                raw_app_meta_data = coalesce(raw_app_meta_data, '{}'::jsonb) || jsonb_build_object(
                  'disabled_reason', ${why}::text,
                  'disabled_by', ${user.name}::text,
                  'disabled_by_role', ${user.role}::text,
                  'disabled_at', floor(extract(epoch from now()))::bigint,
                  'signed_out_at', floor(extract(epoch from now()))::bigint,
                  'signed_out_by', ${user.name}::text,
                  'signed_out_by_role', 'Account disabled'::text,
                  'signed_out_keep', null::text
                )
            where id = any(${uids}::uuid[])`,
          prisma.$executeRaw`delete from auth.sessions where user_id = any(${uids}::uuid[])`,
          prisma.$executeRaw`delete from auth.refresh_tokens where user_id = any(${uids}::text[])`,
        ]);
      }
        saved.push(...part);
      } catch (err) {
        console.error("[accounts-bulk] part failed:", (err as Error)?.message);
        break;
      }
    }
    if (!saved.length) return { error: "Could not change the accounts. Please try again." };
    const failed = targets.length - saved.length;

    for (const p of saved) invalidateProfileCache(p.userId);
    const userIds = saved.map((p) => p.userId);
    const facultyIds = saved.map((p) => p.faculty?.id).filter((x): x is string => !!x);
    after(async () => {
      try {
        // Open screens of the disabled people sign out at once
        if (!on) await pingUsersNow(userIds, [SIGN_OUT_TOPIC]);
        // Mentors switched off: their waiting student passes can now be decided by the HOD
        if (!on && facultyIds.length) {
          const waiting = await prisma.permission.findMany({
            where: { mentorId: { in: facultyIds }, mentorStatus: "WAITING", status: "PENDING" },
            select: { id: true },
            take: 500,
          });
          if (waiting.length) notifyApprovers(...waiting.map((w) => w.id));
        }
      } catch (err) {
        console.warn("[accounts-bulk] follow-up failed:", (err as Error)?.message);
      }
    });
    notifyAccountsBulkChanged({ count: saved.length, failed, disabled: !on, reason: why, label, by: { profileId: user.profileId, name: user.name } });
    for (const p of ["/admin/users", "/director/students", "/dean/students", "/director/faculty", "/dean/faculty"]) revalidatePath(p);
    return { ...result, changed: saved.length, failed };
  } catch (err) {
    console.error("[accounts-bulk] failed:", (err as Error)?.message);
    return { error: "Could not change the accounts. Please try again." };
  }
}
