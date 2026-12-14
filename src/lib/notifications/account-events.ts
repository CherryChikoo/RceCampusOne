/**
 * Account-change notifications (server side): a student's details edited by an HOD,
 * a password changed or reset, a staff role changed. They only name WHAT changed
 * (field names, never values or secrets). One row per person through
 * saveNotifications (dedupe keys), sent after the response; free tier: no email / SMS,
 * and at most a few dozen people per event.
 */
import { after } from "next/server";
import { randomUUID } from "crypto";
import { prisma } from "@/lib/db/prisma";
import { getDepartmentVariants } from "@/lib/constants";
import { pingUsersNow } from "@/lib/realtime/notify";
import { saveNotifications, type NoteInput } from "./send";

type Person = { id: string; userId: string };

function later(job: () => Promise<void>) {
  try {
    after(job);
  } catch {
    void job();
  }
}

async function send(notes: NoteInput[]) {
  if (!notes.length) return;
  await saveNotifications(notes, pingUsersNow);
}

async function activeAdmins(): Promise<Person[]> {
  return prisma.profile.findMany({ where: { role: "ADMIN", active: true }, select: { id: true, userId: true }, take: 50 });
}

/** The student's mentors and their department's HOD(s): the people concerned with them (active logins only) */
async function studentCircle(studentId: string): Promise<Person[]> {
  const s = await prisma.student.findUnique({
    where: { id: studentId },
    select: {
      department: true,
      faculty: { select: { profile: { select: { id: true, userId: true, active: true } } } },
      mentors: { select: { faculty: { select: { profile: { select: { id: true, userId: true, active: true } } } } } },
    },
  });
  if (!s) return [];
  const variants = getDepartmentVariants(s.department);
  const hods = variants.length
    ? await prisma.profile.findMany({
        where: { role: "FACULTY_ADMIN", active: true, faculty: { department: { in: variants } } },
        select: { id: true, userId: true },
        take: 10,
      })
    : [];
  const people = new Map<string, Person>();
  const add = (p: { id: string; userId: string; active?: boolean } | null | undefined) => {
    if (p && p.active !== false) people.set(p.id, { id: p.id, userId: p.userId });
  };
  add(s.faculty?.profile);
  for (const m of s.mentors) add(m.faculty.profile);
  for (const h of hods) add(h);
  return [...people.values()];
}

/** An HOD saved changes to a student: every Admin and the student's mentors are told what changed */
export function notifyStudentEditedByHod(args: {
  studentId: string;
  studentName: string;
  roll: string;
  hod: { profileId: string; name: string };
  fields: string[];
}) {
  if (!args.fields.length) return;
  later(async () => {
    try {
      const [admins, circle] = await Promise.all([activeAdmins(), studentCircle(args.studentId)]);
      const key = `stuedit:${args.studentId}:${randomUUID()}`;
      const body = `HOD ${args.hod.name} updated ${args.studentName} (${args.roll}): ${args.fields.join(", ")}`;
      const seen = new Set<string>([args.hod.profileId]);
      const notes: NoteInput[] = [];
      for (const [people, level] of [[admins, "IMPORTANT"], [circle, "INFO"]] as const) {
        for (const p of people) {
          if (seen.has(p.id)) continue;
          seen.add(p.id);
          notes.push({ profileId: p.id, userId: p.userId, kind: "system", level, title: "Student details changed", body, link: null, dedupeKey: key });
        }
      }
      await send(notes);
    } catch (err: any) {
      console.warn("[notify] student edit notification failed:", err?.message);
    }
  });
}

/**
 * A student's password changed (by themselves, or reset by Admin / HOD / Warden).
 * The student is told only that it changed; their mentors and HOD are told who and whose.
 */
export function notifyStudentPasswordChanged(args: {
  profileId: string;
  by: { profileId: string; name: string; role: string } | null;
}) {
  later(async () => {
    try {
      const st = await prisma.student.findUnique({
        where: { profileId: args.profileId },
        select: { id: true, studentRoll: true, profile: { select: { id: true, userId: true, name: true } } },
      });
      if (!st) return;
      const key = `pwd:${args.profileId}:${randomUUID()}`;
      const notes: NoteInput[] = [
        { profileId: st.profile.id, userId: st.profile.userId, kind: "system", level: "IMPORTANT", title: "Your password was changed", body: null, link: null, dedupeKey: key },
      ];
      const roleName = args.by?.role === "ADMIN" ? "the Administrator" : args.by?.role === "WARDEN" ? "the Warden" : args.by?.role === "FACULTY_ADMIN" ? "the HOD" : "staff";
      const body = args.by
        ? `Password of ${st.profile.name} (${st.studentRoll}) was reset by ${args.by.name}, ${roleName}`
        : `${st.profile.name} (${st.studentRoll}) changed their password`;
      for (const p of await studentCircle(st.id)) {
        if (p.id === st.profile.id || p.id === args.by?.profileId) continue;
        notes.push({ profileId: p.id, userId: p.userId, kind: "system", level: "INFO", title: "Student password changed", body, link: null, dedupeKey: key });
      }
      await send(notes);
    } catch (err: any) {
      console.warn("[notify] password notification failed:", err?.message);
    }
  });
}

/** An Admin changed a staff member's role: the person and every other Admin are told */
export function notifyRoleChanged(args: {
  target: { id: string; userId: string; name: string };
  from: string;
  to: string;
  by: { profileId: string; name: string };
}) {
  later(async () => {
    try {
      const admins = await activeAdmins();
      const key = `rolechg:${args.target.id}:${randomUUID()}`;
      const notes: NoteInput[] = [
        {
          profileId: args.target.id,
          userId: args.target.userId,
          kind: "system",
          level: "URGENT",
          title: `Your role is now ${args.to}`,
          body: `Changed from ${args.from} by ${args.by.name}. Sign in again to use the new screens.`,
          link: null,
          dedupeKey: key,
        },
      ];
      for (const a of admins) {
        if (a.id === args.by.profileId || a.id === args.target.id) continue;
        notes.push({
          profileId: a.id,
          userId: a.userId,
          kind: "system",
          level: "IMPORTANT",
          title: "Role changed",
          body: `${args.by.name} changed ${args.target.name} from ${args.from} to ${args.to}`,
          link: null,
          dedupeKey: key,
        });
      }
      await send(notes);
    } catch (err: any) {
      console.warn("[notify] role change notification failed:", err?.message);
    }
  });
}

/** A faculty member / HOD / Dean / Director changed their own department in Settings: every Admin is told */
export function notifyOwnDepartmentChanged(args: { person: { id: string; name: string; role: string }; from: string; to: string }) {
  later(async () => {
    try {
      const admins = await activeAdmins();
      const key = `deptchg:${args.person.id}:${randomUUID()}`;
      await send(
        admins
          .filter((a) => a.id !== args.person.id)
          .map((a) => ({
            profileId: a.id,
            userId: a.userId,
            kind: "system" as const,
            level: "IMPORTANT" as const,
            title: "Department changed",
            body: `${args.person.name} changed their own department from ${args.from || "none"} to ${args.to}`,
            link: null,
            dedupeKey: key,
          }))
      );
    } catch (err: any) {
      console.error("[notifyOwnDepartmentChanged] failed:", err?.message);
    }
  });
}

/**
 * Someone changed their own details (Settings, student's parents card): the Admins are told WHICH
 * details changed (never values or passwords). Nobody else (no Director, Dean or HOD).
 */
export function notifyOwnDetailsChanged(args: { person: { id: string; name: string; role: string }; fields: string[] }) {
  if (!args.fields.length) return;
  later(async () => {
    try {
      const people = new Map<string, Person>();
      const add = (list: Person[]) => list.forEach((p) => p.id !== args.person.id && people.set(p.id, p));
      // Only the Admins are told (the same for students, faculty, HODs, Deans and everyone else)
      let who = args.person.name;
      if (args.person.role === "STUDENT") {
        const st = await prisma.student.findUnique({ where: { profileId: args.person.id }, select: { studentRoll: true } });
        if (st?.studentRoll) who = `${args.person.name} (${st.studentRoll})`;
      }
      add(await activeAdmins());
      const key = `selfchg:${args.person.id}:${randomUUID()}`;
      const body = `${who} changed their ${args.fields.join(", ")}`;
      await send(
        [...people.values()].map((p) => ({
          profileId: p.id,
          userId: p.userId,
          kind: "system" as const,
          level: "INFO" as const,
          title: "Details changed",
          body,
          link: null,
          dedupeKey: key,
        }))
      );
    } catch (err: any) {
      console.warn("[notify] own-details notification failed:", err?.message);
    }
  });
}

/**
 * An account was disabled / enabled again, with the reason given: every Admin is told, and for a
 * faculty member the HOD(s) of their department too (never the person who did it).
 */
export function notifyAccountStatusChanged(args: {
  target: { id: string; name: string; role: string; department?: string | null };
  disabled: boolean;
  reason: string;
  by: { profileId: string; name: string };
}) {
  later(async () => {
    try {
      const people = new Map<string, Person>();
      for (const a of await activeAdmins()) people.set(a.id, a);
      const variants = args.target.role === "FACULTY" ? getDepartmentVariants(args.target.department) : [];
      if (variants.length) {
        const hods = await prisma.profile.findMany({
          where: { role: "FACULTY_ADMIN", active: true, faculty: { department: { in: variants } } },
          select: { id: true, userId: true },
          take: 10,
        });
        for (const h of hods) people.set(h.id, h);
      }
      people.delete(args.by.profileId);
      people.delete(args.target.id);
      const key = `acctstatus:${args.target.id}:${randomUUID()}`;
      const body = `${args.by.name} ${args.disabled ? "disabled" : "enabled"} ${args.target.name}${args.reason ? `: ${args.reason}` : ""}`;
      await send(
        [...people.values()].map((p) => ({
          profileId: p.id,
          userId: p.userId,
          kind: "system" as const,
          level: "IMPORTANT" as const,
          title: args.disabled ? "Account disabled" : "Account enabled",
          body,
          link: null,
          dedupeKey: key,
        }))
      );
    } catch (err: any) {
      console.warn("[notify] account status notification failed:", err?.message);
    }
  });
}

/** A faculty member moved department: the HOD(s) of the department they left and of the one they joined are told */
export function notifyDepartmentHods(args: { person: { id: string; name: string }; from: string; to: string }) {
  later(async () => {
    try {
      const variants = [...getDepartmentVariants(args.from), ...getDepartmentVariants(args.to)];
      if (!variants.length) return;
      const hods = await prisma.profile.findMany({
        where: { role: "FACULTY_ADMIN", active: true, id: { not: args.person.id }, faculty: { department: { in: variants } } },
        select: { id: true, userId: true },
        take: 20,
      });
      const key = `deptmove:${args.person.id}:${randomUUID()}`;
      await send(
        hods.map((h) => ({
          profileId: h.id,
          userId: h.userId,
          kind: "system" as const,
          level: "INFO" as const,
          title: "Faculty department changed",
          body: `${args.person.name} moved from ${args.from || "no department"} to ${args.to}`,
          link: null,
          dedupeKey: key,
        }))
      );
    } catch (err: any) {
      console.warn("[notify] department move notification failed:", err?.message);
    }
  });
}

/** A group of accounts was disabled / enabled at once: every Admin gets ONE summary (never the person who did it) */
export function notifyAccountsBulkChanged(args: { count: number; failed?: number; disabled: boolean; reason: string; label: string; by: { profileId: string; name: string } }) {
  later(async () => {
    try {
      const admins = (await activeAdmins()).filter((a) => a.id !== args.by.profileId);
      const key = `acctbulk:${randomUUID()}`;
      const what = `${args.count} ${args.count === 1 ? "account" : "accounts"}${args.label ? ` (${args.label})` : ""}`;
      await send(
        admins.map((a) => ({
          profileId: a.id,
          userId: a.userId,
          kind: "system" as const,
          level: "IMPORTANT" as const,
          title: args.disabled ? "Accounts disabled" : "Accounts enabled",
          body: `${args.by.name} ${args.disabled ? "disabled" : "enabled"} ${what}${args.reason ? `: ${args.reason}` : ""}${args.failed ? ` · ${args.failed} could not be changed (try again)` : ""}`,
          link: null,
          dedupeKey: key,
        }))
      );
    } catch (err: any) {
      console.warn("[notify] bulk account notification failed:", err?.message);
    }
  });
}
