/**
 * Live updates for the gate screens (server side).
 *
 * After a change, the server sends a tiny "this changed" ping — topic names
 * only, never any data — on a private Supabase Realtime broadcast channel.
 * Open Security / Admin / Supervisor screens that show that data reload it
 * (see src/lib/realtime/live.ts). No polling: screens only fetch when
 * something actually changed, which keeps Vercel and Supabase usage low.
 *
 * Topics:
 *   reg:<REGISTER_KEY>  a register's records (add, In/Out, edit, status…)
 *   gate                gate scans and pass approvals (faculty / outing books, log)
 *   visitors            visitors registered / checked out / edited
 *   attendance          staff attendance marks and remarks
 *
 * Pass holders (students / faculty) get their own private topic, user:<id>,
 * with "pass:<id>" when their pass is approved, rejected or scanned — their
 * open pass screen updates at once (notifyPassHolder). Approvers (HOD, Dean,
 * warden) get "requests" on theirs when a request for them arrives, is
 * cancelled or is decided (notifyApprovers) — their request list reloads.
 *
 * The channel is private: only the server (service key) can send, and only
 * signed-in gate staff can listen — see prisma/migrations/realtime_live_updates.sql.
 * Sending starts as soon as the change is saved (it never slows the save), and a
 * failed ping only means screens refresh on their next open / tab focus.
 */
import { PRINCIPAL_APPROVES } from "@/server/approvable-scope";
import { after } from "next/server";
import { prisma } from "@/lib/db/prisma";
import { raisedFor, raisedLine } from "@/lib/passes/raised-by";
import { overstaysFor } from "@/lib/passes/overstay";
import { originalTypeLabel, overstayTitle } from "@/lib/passes/overstay-rule";
import { getDepartmentVariants } from "@/lib/constants";
import { tripAround } from "@/lib/passes/faculty-trips";
import { facultyWindowText } from "@/lib/passes/faculty-window";
import { facultyRequestTypeLabel } from "@/lib/registers/definitions";
import { LIVE_CHANNEL, LIVE_EVENT, personalTopic } from "./topics";
import { isMentorUnavailable } from "@/lib/permissions/mentor";
import { departmentMemberWhere } from "@/lib/visits/department";
import { passLinkFor, requestsLinkFor, saveNotifications, settleNotifications, type NoteInput } from "@/lib/notifications/send";

type Message = { topic: string; topics: string[] };

async function sendMessages(messages: Message[]) {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key || !messages.length) return;
  try {
    const res = await fetch(`${url}/realtime/v1/api/broadcast`, {
      method: "POST",
      headers: { apikey: key, Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        messages: messages.map((m) => ({ topic: m.topic, event: LIVE_EVENT, payload: { topics: m.topics }, private: true })),
      }),
      signal: AbortSignal.timeout(5_000),
    });
    if (!res.ok) console.warn("[live] broadcast failed:", res.status);
  } catch (err: any) {
    console.warn("[live] broadcast failed:", err?.message);
  }
}

/**
 * Starts the job straight away and keeps the server running until it ends.
 * Every caller has already saved its change, so the ping can leave now: it no
 * longer waits for the rest of the response (the page re-render that follows a
 * save), and the person waiting — a pass approved, a QR scanned — sees it sooner.
 * Outside a request (scripts) the job simply runs.
 */
function later(job: () => Promise<void>) {
  const running = job().catch((err: any) => console.warn("[live] ping failed:", err?.message));
  try {
    after(() => running);
  } catch {
    // not in a request: nothing to keep alive
  }
}

/** Tell open gate screens that these topics changed (sent after the response). */
export function notifyLive(...topics: string[]) {
  const list = [...new Set(topics.filter(Boolean))];
  if (!list.length) return;
  later(() => sendMessages([{ topic: LIVE_CHANNEL, topics: list }]));
}

/** Ping one private topic (e.g. a user's own user:<id> topic) with these topic names. */
export function notifyTopic(topic: string, ...topics: string[]) {
  const list = [...new Set(topics.filter(Boolean))];
  if (!topic || !list.length) return;
  later(() => sendMessages([{ topic, topics: list }]));
}

/** Pings these people's own private topics with these topic names */
async function pingUsers(userIds: string[], topics: string[]) {
  await sendMessages([...new Set(userIds)].map((u) => ({ topic: personalTopic(u), topics })));
}

/** Same ping, for callers outside a request (the timed-alerts tick) */
export async function pingUsersNow(userIds: string[], topics: string[]) {
  await pingUsers(userIds, topics);
}

/** Short date for messages: "28 Nov" */
const shortDate = (d: Date | null | undefined) =>
  d ? new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", timeZone: "Asia/Kolkata" }).format(d) : "";

/**
 * Tell the pass holder (student or faculty member) that their pass changed —
 * approved, rejected, scanned at the gate… — on their own private topic, so an
 * open pass screen updates at once without checking every few seconds. The
 * change is also kept as a notification (bell / alert): approved and rejected
 * are Important, gate scans are Info.
 */
export function notifyPassHolder(...permissionIds: string[]) {
  const ids = [...new Set(permissionIds.filter(Boolean))];
  if (!ids.length) return;
  later(async () => {
    try {
      const rows = await prisma.permission.findMany({
        where: { id: { in: ids } },
        select: {
          id: true,
          status: true,
          type: true,
          exitDate: true,
          rejectionReason: true,
          mentorStatus: true,
          student: { select: { profile: { select: { id: true, userId: true, role: true } } } },
          faculty: { select: { profile: { select: { id: true, userId: true, role: true } } } },
        },
      });
      const messages = rows.flatMap((r) => {
        const userId = r.student?.profile.userId ?? r.faculty?.profile.userId;
        return userId ? [{ topic: personalTopic(userId), topics: [`pass:${r.id}`] }] : [];
      });
      await sendMessages(messages);

      const notes: NoteInput[] = [];
      for (const r of rows) {
        const who = r.student?.profile ?? r.faculty?.profile;
        if (!who) continue;
        const link = passLinkFor(who.role);
        const day = shortDate(r.exitDate);
        const base = { profileId: who.id, userId: who.userId, link, dedupeKey: `pass:${r.id}:${r.status}` };
        if (r.status === "PENDING") {
          // The mentor said yes (parents informed): it is now with the HOD
          if (r.mentorStatus === "APPROVED") {
            notes.push({ ...base, dedupeKey: `pass:${r.id}:MENTOR`, kind: "pass", level: "INFO", title: "Mentor approved — waiting for HOD", body: null });
          }
        } else if (r.status === "APPROVED") {
          notes.push({ ...base, kind: "pass", level: "IMPORTANT", title: "Pass approved", body: day ? `For ${day} · show your QR at the gate` : "Show your QR at the gate" });
        } else if (r.status === "REJECTED") {
          notes.push({ ...base, kind: "pass", level: "IMPORTANT", title: "Pass rejected", body: r.rejectionReason || null });
        } else if (r.status === "EXITED") {
          notes.push({ ...base, kind: "scan", level: "INFO", title: "Exit recorded at the gate", body: null });
        } else if (r.status === "COMPLETED") {
          notes.push({ ...base, kind: "scan", level: "INFO", title: r.type === "ENTRY" ? "Entry recorded" : "Back on campus", body: null });
        }
      }
      await saveNotifications(notes, pingUsers);
    } catch (err: any) {
      console.warn("[live] pass ping failed:", err?.message);
    }
  });
}

type Approver = { userId: string; profileId: string; role: string };

/**
 * Tell the approvers of these requests that their request list changed (new
 * request, cancelled, or decided by the other approver), on their own private
 * topic — their open screens reload just the requests, without polling.
 * Who: the routed approver (warden / HOD / faculty), plus for faculty passes the
 * Dean and the HODs of that faculty member's department, and for student passes
 * routed to an HOD every HOD of that student's department (all of them see and
 * can decide those requests).
 * A request still waiting is also a "New pass request" notification for each of
 * them; once decided or cancelled, those notifications are marked done for all.
 */
const profileSel = { id: true, userId: true, role: true } as const;

export function notifyApprovers(...permissionIds: string[]) {
  const ids = [...new Set(permissionIds.filter(Boolean))];
  if (!ids.length) return;
  later(async () => {
    try {
      const rows = await prisma.permission.findMany({
        where: { id: { in: ids } },
        select: {
          id: true,
          status: true,
          purpose: true,
          approverType: true,
          approverId: true,
          mentorStatus: true,
          mentorId: true,
          mentor: { select: { profile: { select: { ...profileSel, active: true } } } },
          faculty: { select: { department: true, profile: { select: { id: true, name: true } } } },
          student: { select: { department: true, studentRoll: true, profile: { select: { name: true } } } },
          type: true,
          expectedExit: true,
        },
      });

      const pings = new Set<string>();
      const notes: NoteInput[] = [];
      const settled: string[] = [];
      // Passes raised by someone else: the approver sees who raised it
      const raised = await raisedFor(rows.filter((r) => r.status === "PENDING").map((r) => r.id));
      for (const r of rows) {
        const facultyDepts = r.faculty?.department ? [r.faculty.department] : [];
        // HODs see their whole department: faculty passes, and student passes routed to an HOD
        const studentDepts = r.approverType === "FACULTY_ADMIN" && r.student?.department ? [r.student.department] : [];
        // A pass sent to the Principal concerns only the Principal (not the Dean or the HODs)
        const hodDepts = r.approverType === "DIRECTOR" ? [] : [...new Set([...facultyDepts, ...studentDepts].flatMap((d) => [d, ...getDepartmentVariants(d)]))];
        const [warden, approver, deansAndHods] = await Promise.all([
          r.approverType === "WARDEN" && r.approverId
            ? prisma.warden.findUnique({ where: { id: r.approverId }, select: { profile: { select: profileSel } } })
            : null,
          // approverId is a profile id (HOD / Dean) or a faculty id, depending on the route
          r.approverType !== "WARDEN" && r.approverId
            ? prisma.profile.findFirst({ where: { OR: [{ id: r.approverId }, { faculty: { id: r.approverId } }] }, select: { ...profileSel, faculty: { select: { maxApprovals: true } } } })
            : null,
          hodDepts.length
            ? prisma.profile.findMany({
                where: {
                  active: true,
                  OR: [
                    ...(facultyDepts.length ? [{ role: "DEAN" as const, faculty: { maxApprovals: { gt: 0 } } }] : []),
                    { role: "FACULTY_ADMIN" as const, faculty: { department: { in: hodDepts } } },
                  ],
                },
                select: profileSel,
              })
            : [],
        ]);
        const people = new Map<string, Approver>();
        for (const p of [warden?.profile, approver, ...deansAndHods]) {
          // A Dean who does not approve faculty passes is never alerted (maxApprovals 0)
          const f = p && "faculty" in p ? (p as { faculty: { maxApprovals: number } | null }).faculty : undefined;
          if (p && p.role === "DEAN" && f !== undefined && !(f && f.maxApprovals > 0)) continue;
          // A Director who is not the approving Principal is never alerted
          if (p && p.role === "DIRECTOR" && f !== undefined && !(f && f.maxApprovals === PRINCIPAL_APPROVES)) continue;
          if (p) people.set(p.userId, { userId: p.userId, profileId: p.id, role: p.role });
        }
        // Never told about their own pass (an HOD asking for leave)
        const own = r.faculty?.profile.id;
        for (const [u, p] of people) if (p.profileId === own) people.delete(u);

        const mentor = r.mentor?.profile ?? null;
        // A mentor who cannot act (login off, wrong role) does not hold the pass: it goes to the HOD
        const waiting = r.status === "PENDING" && r.mentorStatus === "WAITING" && !!mentor && !isMentorUnavailable({ mentorId: r.mentorId, mentor: { profile: { active: mentor.active, role: mentor.role } } });
        if (waiting && mentor) {
          // With the mentor first: only they hear about it (the HOD is told once the mentor approves)
          for (const u of [...people.keys()]) people.delete(u);
          pings.add(mentor.userId);
          const name = r.student?.profile.name ?? "A student";
          const who = r.student?.studentRoll ? `${name} (${r.student.studentRoll})` : name;
          notes.push({
            profileId: mentor.id,
            userId: mentor.userId,
            kind: "request",
            level: "IMPORTANT",
            title: "New pass request — needs your approval",
            body: r.purpose ? `${who} · ${r.purpose}` : who,
            link: requestsLinkFor(mentor.role),
            dedupeKey: `mreq:${r.id}`,
          });
          continue;
        }
        // The mentor's list also changes when they decide, or the student cancels
        if (mentor) pings.add(mentor.userId);
        for (const u of people.keys()) pings.add(u);

        const key = `req:${r.id}`;
        if (r.mentorStatus) settled.push(`mreq:${r.id}`);
        if (r.status === "PENDING") {
          const name = r.student?.profile.name ?? r.faculty?.profile.name ?? "Someone";
          const who = r.student?.studentRoll ? `${name} (${r.student.studentRoll})` : name;
          for (const p of people.values()) {
            notes.push({
              profileId: p.profileId,
              userId: p.userId,
              kind: "request",
              level: "IMPORTANT",
              title: raised.has(r.id) ? "New pass request — raised by staff" : "New pass request",
              body: [who, r.purpose, raised.has(r.id) ? raisedLine(raised.get(r.id)!) : ""].filter(Boolean).join(" · "),
              link: requestsLinkFor(p.role),
              dedupeKey: key,
            });
          }
        } else {
          settled.push(key);
        }
      }
      await sendMessages([...pings].map((u) => ({ topic: personalTopic(u), topics: ["requests"] })));
      await settleNotifications(settled);
      await saveNotifications(notes, pingUsers);
    } catch (err: any) {
      console.warn("[live] approver ping failed:", err?.message);
    }
  });
}

/** A visitor registered at the gate to meet this person: an Urgent notification for them */
/**
 * A faculty member's emergency pass (no approval: the QR was made at once). Their HOD, the Dean
 * and the Principal each get the full details as an Important alert, and their Passes lists refresh.
 */
export function notifyEmergencyPass(permissionId: string, profileIds: (string | null | undefined)[]) {
  const ids = [...new Set(profileIds.filter((x): x is string => !!x))];
  if (!permissionId || !ids.length) return;
  later(async () => {
    try {
      const [pass, people] = await Promise.all([
        prisma.permission.findUnique({
          where: { id: permissionId },
          select: {
            type: true, requestType: true, purpose: true, expectedExit: true, expectedReturn: true, exitDate: true,
            faculty: { select: { department: true, employeeId: true, profile: { select: { id: true, name: true } } } },
          },
        }),
        prisma.profile.findMany({ where: { id: { in: ids }, active: true }, select: profileSel }),
      ]);
      if (!pass?.faculty) return;
      const own = pass.faculty.profile.id;
      const time = (d: Date | null) => (d ? new Intl.DateTimeFormat("en-IN", { hour: "numeric", minute: "2-digit", hour12: true, timeZone: "Asia/Kolkata" }).format(d) : "");
      const kind = pass.type === "ENTRY" ? "Coming in late" : "Going out";
      const when = [shortDate(pass.exitDate), pass.expectedExit ? time(pass.expectedExit) : "", pass.expectedReturn && pass.type !== "ENTRY" ? `back by ${time(pass.expectedReturn)}` : ""].filter(Boolean).join(" · ");
      const who = [pass.faculty.profile.name, pass.faculty.employeeId, pass.faculty.department].filter(Boolean).join(" · ");
      const notes: NoteInput[] = people
        .filter((p) => p.id !== own)
        .map((p) => ({
          profileId: p.id,
          userId: p.userId,
          kind: "request",
          level: "IMPORTANT",
          title: "Emergency pass — no approval needed",
          body: [who, `${kind} · ${when}`, pass.purpose ? `Reason: ${pass.purpose}` : ""].filter(Boolean).join(" · "),
          link: requestsLinkFor(p.role),
          dedupeKey: `emg:${permissionId}:${p.id}`,
        }));
      await sendMessages(people.map((p) => ({ topic: personalTopic(p.userId), topics: ["requests"] })));
      await saveNotifications(notes, pingUsers);
    } catch (err: any) {
      console.warn("[live] emergency pass alert failed:", err?.message);
    }
  });
}

/**
 * A pass raised for a student by someone else (Passes → Raise a pass): the student hears who raised it
 * (approved: show the QR or the roll number at the gate; waiting: who decides next), and the student's
 * other mentors get an Info note. Replaces the usual "Pass approved" note for this pass (same key).
 */
export function notifyRaisedFor(permissionId: string, raiserLabel: string, raiserProfileId: string) {
  if (!permissionId) return;
  later(async () => {
    try {
      const pass = await prisma.permission.findUnique({
        where: { id: permissionId },
        select: {
          id: true, status: true, exitDate: true, purpose: true, approverType: true,
          student: {
            select: {
              studentRoll: true,
              profile: { select: { id: true, userId: true, name: true, role: true } },
              mentors: { select: { faculty: { select: { profile: { select: { ...profileSel, active: true } } } } } },
            },
          },
          faculty: { select: { profile: { select: { id: true, userId: true, role: true } } } },
        },
      });
      if (!pass) return;
      // A faculty member's pass (raised by their HOD, the Dean or the Principal): always approved at once
      const fp = !pass.student ? pass.faculty?.profile : null;
      if (fp) {
        await sendMessages([{ topic: personalTopic(fp.userId), topics: [`pass:${pass.id}`] }]);
        const fday = shortDate(pass.exitDate);
        await saveNotifications(
          [
            {
              profileId: fp.id,
              userId: fp.userId,
              link: passLinkFor(fp.role),
              kind: "pass",
              level: "IMPORTANT",
              title: `Pass approved — raised for you by ${raiserLabel}`,
              body: [fday ? `For ${fday}` : "", "show your QR (or your employee ID) at the gate"].filter(Boolean).join(" · "),
              dedupeKey: `pass:${pass.id}:APPROVED`,
            },
          ],
          pingUsers
        );
        return;
      }
      const s = pass.student;
      if (!s) return;
      await sendMessages([{ topic: personalTopic(s.profile.userId), topics: [`pass:${pass.id}`] }]);
      const day = shortDate(pass.exitDate);
      const approved = pass.status === "APPROVED";
      const notes: NoteInput[] = [
        {
          profileId: s.profile.id,
          userId: s.profile.userId,
          link: passLinkFor(s.profile.role),
          kind: "pass",
          level: "IMPORTANT",
          title: approved ? `Pass approved — raised for you by ${raiserLabel}` : `A pass was raised for you by ${raiserLabel}`,
          body: approved
            ? [day ? `For ${day}` : "", "show your QR (or your roll number) at the gate"].filter(Boolean).join(" · ")
            : pass.approverType === "WARDEN" ? "Waiting for the Warden" : "Waiting for the HOD",
          dedupeKey: approved ? `pass:${pass.id}:APPROVED` : `raised:${pass.id}`,
        },
      ];
      for (const m of s.mentors) {
        const p = m.faculty.profile;
        if (!p.active || p.id === raiserProfileId) continue;
        notes.push({
          profileId: p.id,
          userId: p.userId,
          link: requestsLinkFor(p.role),
          kind: "request",
          level: "INFO",
          title: `Pass raised for your mentee by ${raiserLabel}`,
          body: [`${s.profile.name} (${s.studentRoll})`, pass.purpose].filter(Boolean).join(" · "),
          dedupeKey: `raised:${pass.id}:${p.id}`,
        });
      }
      await saveNotifications(notes, pingUsers);
    } catch (err: any) {
      console.warn("[live] raised pass alert failed:", err?.message);
    }
  });
}

/**
 * A faculty 1-Hour Permission ran over (a second hour, or a Half-Day CL) — or the HOD undid that.
 * The faculty member is told why; on a change, also whoever approved it and their department's HODs.
 */
export function notifyOverstay(permissionId: string) {
  if (!permissionId) return;
  later(async () => {
    try {
      const [pass, ov] = await Promise.all([
        prisma.permission.findUnique({
          where: { id: permissionId },
          select: {
            id: true, approverId: true, hodApproverId: true, deanApproverId: true,
            faculty: { select: { department: true, profile: { select: { id: true, userId: true, role: true, name: true } } } },
          },
        }),
        overstaysFor([permissionId]),
      ]);
      const o = ov.get(permissionId);
      const fp = pass?.faculty?.profile;
      if (!pass || !o || !fp) return;
      await sendMessages([{ topic: personalTopic(fp.userId), topics: [`pass:${pass.id}`] }]);
      if (o.undone) {
        await saveNotifications(
          [{ profileId: fp.id, userId: fp.userId, link: passLinkFor(fp.role), kind: "pass", level: "INFO", title: `Back to a ${originalTypeLabel(o.originalType)}`, body: [o.undone.by && `By ${o.undone.by}`, o.undone.reason].filter(Boolean).join(" · ") || null, dedupeKey: `overstay:${pass.id}:undone` }],
          pingUsers
        );
        return;
      }
      const title = overstayTitle(o);
      const notes: NoteInput[] = [
        { profileId: fp.id, userId: fp.userId, link: passLinkFor(fp.role), kind: "pass", level: "IMPORTANT", title: `Your ${originalTypeLabel(o.originalType)}: ${title.toLowerCase()}`, body: o.reason, dedupeKey: `overstay:${pass.id}` },
      ];
      const ids = [pass.approverId, pass.hodApproverId, pass.deanApproverId].filter((x): x is string => !!x);
      const dept = pass.faculty?.department;
      const people = await prisma.profile.findMany({
        where: {
          active: true,
          id: { not: fp.id },
          OR: [
            ...(ids.length ? [{ id: { in: ids } }, { faculty: { id: { in: ids } } }] : []),
            ...(dept ? [{ role: "FACULTY_ADMIN" as const, faculty: { department: { in: [dept, ...getDepartmentVariants(dept)] } } }] : []),
          ],
        },
        select: profileSel,
      });
      for (const p of people) {
        notes.push({ profileId: p.id, userId: p.userId, link: requestsLinkFor(p.role), kind: "request", level: "INFO", title: `${fp.name}: ${title.toLowerCase()}`, body: o.reason, dedupeKey: `overstay:${pass.id}:${p.id}` });
      }
      await saveNotifications(notes, pingUsers);
    } catch (err: any) {
      console.warn("[live] over-time alert failed:", err?.message);
    }
  });
}

/**
 * A faculty pass just approved that joins another of theirs by time: tell them both go through the
 * gate on ONE scan (e.g. "1-Hour Permission 10:00–11:00 + Half-Day CL 11:00–4:50").
 */
export function notifyTripJoin(permissionId: string) {
  if (!permissionId) return;
  later(async () => {
    try {
      const p = await prisma.permission.findUnique({ where: { id: permissionId }, select: { id: true, facultyId: true, studentId: true, type: true, status: true, exitDate: true, faculty: { select: { profile: { select: { id: true, userId: true, role: true } } } } } });
      const fp = p?.faculty?.profile;
      if (!p || !fp || !p.facultyId || p.studentId || p.type === "ENTRY" || (p.status !== "APPROVED" && p.status !== "EXITED")) return;
      const day = p.exitDate.getTime();
      const others = await prisma.permission.findMany({
        where: {
          facultyId: p.facultyId,
          studentId: null,
          id: { not: p.id },
          type: { not: "ENTRY" },
          status: { in: ["APPROVED", "EXITED"] },
          exitDate: { gte: new Date(day - 86_400_000), lte: new Date(day + 86_400_000) },
        },
        select: { id: true, requestType: true, type: true, exitDate: true, endDate: true, expectedExit: true, expectedReturn: true },
        take: 20,
      });
      if (!others.length) return;
      const self = await prisma.permission.findUnique({ where: { id: p.id }, select: { id: true, requestType: true, type: true, exitDate: true, endDate: true, expectedExit: true, expectedReturn: true } });
      if (!self) return;
      const trip = tripAround([self, ...others], self.id);
      if (trip.length < 2) return;
      const body = trip.map((x) => [facultyRequestTypeLabel(x.requestType) || "Pass", facultyWindowText(x)].filter(Boolean).join(" ")).join(" + ");
      await saveNotifications(
        [{ profileId: fp.id, userId: fp.userId, link: passLinkFor(fp.role), kind: "pass", level: "INFO", title: `Passes joined: one gate scan for ${trip.length}`, body, dedupeKey: `trip:${trip.map((x) => x.id).sort().join(",")}` }],
        pingUsers
      );
    } catch (err: any) {
      console.warn("[live] trip alert failed:", err?.message);
    }
  });
}

/**
 * A faculty leave day changed by the faculty member (came to college / came to work, and what the
 * gate scan made of it): the holder, the pass's approvers and the department HODs are told.
 */
export function notifyLeaveDay(permissionId: string, title: string, body: string | null) {
  if (!permissionId) return;
  later(async () => {
    try {
      const pass = await prisma.permission.findUnique({
        where: { id: permissionId },
        select: { id: true, approverId: true, hodApproverId: true, deanApproverId: true, faculty: { select: { department: true, profile: { select: { id: true, userId: true, role: true, name: true } } } } },
      });
      const fp = pass?.faculty?.profile;
      if (!pass || !fp) return;
      await sendMessages([{ topic: personalTopic(fp.userId), topics: [`pass:${pass.id}`] }]);
      const key = `leave-day:${pass.id}:${title}`;
      const notes: NoteInput[] = [{ profileId: fp.id, userId: fp.userId, link: passLinkFor(fp.role), kind: "pass", level: "INFO", title, body, dedupeKey: key }];
      const ids = [pass.approverId, pass.hodApproverId, pass.deanApproverId].filter((x): x is string => !!x);
      const dept = pass.faculty?.department;
      const people = await prisma.profile.findMany({
        where: {
          active: true,
          id: { not: fp.id },
          OR: [
            ...(ids.length ? [{ id: { in: ids } }, { faculty: { id: { in: ids } } }] : []),
            ...(dept ? [{ role: "FACULTY_ADMIN" as const, faculty: { department: { in: [dept, ...getDepartmentVariants(dept)] } } }] : []),
          ],
        },
        select: profileSel,
      });
      for (const p of people) notes.push({ profileId: p.id, userId: p.userId, link: requestsLinkFor(p.role), kind: "request", level: "INFO", title: `${fp.name}: ${title.charAt(0).toLowerCase()}${title.slice(1)}`, body, dedupeKey: `${key}:${p.id}` });
      await saveNotifications(notes, pingUsers);
    } catch (err: any) {
      console.warn("[live] leave-day alert failed:", err?.message);
    }
  });
}

export function notifyVisitorForHost(hostProfileId: string | null | undefined, visitorName: string, visitKey: string) {
  if (!hostProfileId) return;
  later(async () => {
    try {
      const host = await prisma.profile.findUnique({ where: { id: hostProfileId }, select: { id: true, userId: true } });
      if (!host) return;
      await saveNotifications(
        [
          {
            profileId: host.id,
            userId: host.userId,
            kind: "visitor",
            level: "URGENT",
            title: "Visitor at the gate",
            body: `${visitorName.trim() || "A visitor"} came to meet you`,
            link: "/my-visitors",
            dedupeKey: `visit:${visitKey}`,
          },
        ],
        pingUsers
      );
    } catch (err: any) {
      console.warn("[notify] visitor notification failed:", err?.message);
    }
  });
}

/**
 * A visitor who does not know whom to meet came for a whole department: everyone in it who can be met
 * gets the same Urgent notification as a named host (one batched save), and their open "My visitors" reloads.
 * Reception hears about it through the "visitors" live ping the caller already sends.
 */
export function notifyVisitorForDepartment(department: string, visitorName: string, visitKey: string) {
  later(async () => {
    try {
      const people = await prisma.profile.findMany({ where: departmentMemberWhere(department), select: { id: true, userId: true }, take: 500 });
      if (!people.length) return;
      await saveNotifications(
        people.map((p) => ({
          profileId: p.id,
          userId: p.userId,
          kind: "visitor" as const,
          level: "URGENT" as const,
          title: "Visitor at the gate",
          body: `${visitorName.trim() || "A visitor"} came to meet someone in ${department}`,
          link: "/my-visitors",
          dedupeKey: `visit:${visitKey}`,
        })),
        pingUsers
      );
      await pingUsers(people.map((p) => p.userId), ["visits"]);
    } catch (err: any) {
      console.warn("[notify] department visitor notification failed:", err?.message);
    }
  });
}

/** A department visit changed (claimed, left): the department's open "My visitors" lists reload */
export function notifyDepartmentVisits(department: string | null | undefined) {
  if (!department) return;
  later(async () => {
    try {
      const people = await prisma.profile.findMany({ where: departmentMemberWhere(department), select: { userId: true }, take: 500 });
      await pingUsers(people.map((p) => p.userId), ["visits"]);
    } catch (err: any) {
      console.warn("[live] department ping failed:", err?.message);
    }
  });
}

/** A VIP guest was added: every on-roll guard gets an Important notification (opens the VIP register) */
export function notifyGuardsVipGuest(g: { id: string; guestName: string; hostName: string; visitAt: Date }) {
  later(async () => {
    try {
      const guards = await prisma.profile.findMany({ where: { role: "SECURITY", active: true }, select: { id: true, userId: true } });
      if (!guards.length) return;
      const when = new Intl.DateTimeFormat("en-IN", { hour: "numeric", minute: "2-digit", hour12: true, timeZone: "Asia/Kolkata" }).format(g.visitAt);
      const day = shortDate(g.visitAt);
      const today = shortDate(new Date());
      const future = g.visitAt.getTime() > Date.now();
      await saveNotifications(
        guards.map((p) => ({
          profileId: p.id,
          userId: p.userId,
          kind: "visitor" as const,
          level: "IMPORTANT" as const,
          title: future ? "VIP guest expected" : "VIP guest inside",
          // No English words in the body (names and time only), so it reads the same in Telugu
          body: `${g.guestName} → ${g.hostName} · ${day === today ? when : `${day}, ${when}`}`,
          link: "/security/vip",
          dedupeKey: `vip:${g.id}`,
        })),
        pingUsers
      );
    } catch (err: any) {
      console.warn("[notify] VIP notification failed:", err?.message);
    }
  });
}
