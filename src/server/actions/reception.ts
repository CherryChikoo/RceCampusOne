"use server";

/**
 * Reception: visitors still inside with a meeting pass, and the visitors Reception attended.
 * When the faculty member is busy or away, Reception records what happened (outcome + note)
 * and only then sees the 4-digit exit code to give the visitor. The host is told (bell + live).
 * Free tier: one indexed query per list; the notification is sent after the response.
 */
import { after } from "next/server";
import { prisma } from "@/lib/db/prisma";
import { requireRole } from "@/lib/auth/helpers";
import { istDayRangeFromParam } from "@/lib/time/ist";
import { RECEPTION_OUTCOMES, notifyHost, type ReceptionOutcome } from "@/lib/visits/passes";
import { saveNotifications } from "@/lib/notifications/send";
import { notifyDepartmentVisits, notifyLive, pingUsersNow } from "@/lib/realtime/notify";
import { ensureVisitDepartment } from "@/lib/visits/department";
import { everyWord, phoneWords } from "@/lib/search/words";

const FAIL = { error: "Could not load. Please try again." };
const iso = (d: Date | null | undefined) => (d ? d.toISOString() : null);

export type ReceptionVisit = {
  id: string;
  book: "VISITORS" | "ADMISSION";
  visitorName: string;
  visitorPhone: string | null;
  purpose: string | null;
  hostName: string;
  hostPhone: string | null;
  hostDepartment: string | null;
  /** Department request: the visitor did not know whom to meet (the host name reads "CSE department" until one of them meets the visitor) */
  deptRequest: string | null;
  inAt: string;
  /** The host pressed "Meeting completed" */
  met: boolean;
  exitedAt: string | null;
  /** Visitor left the campus */
  left: boolean;
  /** Passes made Nov 30 – Dec 13 have no code: they leave without one */
  hasCode: boolean;
  attended: { outcome: ReceptionOutcome; note: string | null; byName: string | null; at: string } | null;
  /** Only once Reception attended the visitor */
  code: string | null;
};

const SELECT = {
  id: true,
  register: true,
  visitorName: true,
  visitorPhone: true,
  purpose: true,
  hostName: true,
  department: true,
  code: true,
  status: true,
  createdAt: true,
  exitedAt: true,
  receptionOutcome: true,
  receptionNote: true,
  receptionByName: true,
  receptionAt: true,
  host: { select: { phone: true, faculty: { select: { department: true } } } },
} as const;

type Row = {
  id: string;
  register: string;
  visitorName: string;
  visitorPhone: string | null;
  purpose: string | null;
  hostName: string;
  department: string | null;
  code: string;
  status: string;
  createdAt: Date;
  exitedAt: Date | null;
  receptionOutcome: string | null;
  receptionNote: string | null;
  receptionByName: string | null;
  receptionAt: Date | null;
  host: { phone: string | null; faculty: { department: string | null } | null } | null;
};

function toVisit(r: Row): ReceptionVisit {
  const attended =
    r.receptionAt && r.receptionOutcome
      ? { outcome: r.receptionOutcome as ReceptionOutcome, note: r.receptionNote, byName: r.receptionByName, at: r.receptionAt.toISOString() }
      : null;
  const left = r.status === "EXITED";
  return {
    id: r.id,
    book: r.register === "VISITORS" ? "VISITORS" : "ADMISSION",
    visitorName: r.visitorName,
    visitorPhone: r.visitorPhone,
    purpose: r.purpose,
    hostName: r.hostName,
    hostPhone: r.host?.phone ?? null,
    hostDepartment: r.host?.faculty?.department ?? null,
    deptRequest: r.department,
    inAt: r.createdAt.toISOString(),
    met: r.status === "MET",
    exitedAt: iso(r.exitedAt),
    left,
    hasCode: !!r.code,
    attended,
    // The code is only useful (and only shown) while the visitor is still inside
    code: attended && !left && r.code ? r.code : null,
  };
}

/** Visitors still inside who came to meet someone (newest first) */
export async function getReceptionInside(query?: string) {
  await requireRole("RECEPTION", "ADMIN");
  try {
    const q = typeof query === "string" ? query.trim().slice(0, 60) : "";
    await ensureVisitDepartment();
    const rows = await prisma.visitPass.findMany({
      where: {
        status: { not: "EXITED" },
        // Older than 3 days: forgotten records, not people waiting at Reception
        createdAt: { gte: new Date(Date.now() - 3 * 24 * 60 * 60 * 1000) },
        ...everyWord(q, (w) => [
          { visitorName: { contains: w, mode: "insensitive" as const } },
          ...phoneWords(w).map((v) => ({ visitorPhone: { contains: v } })),
          { hostName: { contains: w, mode: "insensitive" as const } },
          { purpose: { contains: w, mode: "insensitive" as const } },
        ]),
      },
      orderBy: { createdAt: "desc" },
      take: 200,
      select: SELECT,
    });
    return { success: true as const, rows: rows.map(toVisit) };
  } catch {
    return FAIL;
  }
}

/** Visitors Reception attended on a day (IST, default today), newest first */
export async function getReceptionAttended(date?: string) {
  await requireRole("RECEPTION", "ADMIN");
  try {
    const { start, end, dateStr } = istDayRangeFromParam(typeof date === "string" ? date : null);
    await ensureVisitDepartment();
    const rows = await prisma.visitPass.findMany({
      where: { receptionAt: { gte: start, lt: end } },
      orderBy: { receptionAt: "desc" },
      take: 300,
      select: SELECT,
    });
    return { success: true as const, date: dateStr, rows: rows.map(toVisit) };
  } catch {
    return FAIL;
  }
}

const OUTCOME_TEXT: Record<ReceptionOutcome, string> = {
  MET_OTHER_STAFF: "Met another staff member",
  FACULTY_BUSY: "Faculty busy – message left",
  FACULTY_AWAY: "Faculty not in college",
  NOT_MET: "Didn't meet anyone – closed by Reception",
  OTHER: "Other",
};

/**
 * Reception attends a visitor: saves what happened and returns the exit code.
 * Attending again updates the outcome / note (the code stays the same).
 */
export async function receptionAttend(passId: string, outcome: string, note?: string) {
  const user = await requireRole("RECEPTION", "ADMIN");
  if (typeof passId !== "string" || !passId) return { error: "Visitor not found." };
  if (!(RECEPTION_OUTCOMES as readonly string[]).includes(outcome)) return { error: "Choose what happened." };
  const text = typeof note === "string" ? note.trim().replace(/\s+/g, " ").slice(0, 300) : "";
  if ((outcome === "OTHER" || outcome === "FACULTY_BUSY" || outcome === "NOT_MET") && text.length < 3) {
    return { error: outcome === "FACULTY_BUSY" ? "Write the message for the faculty." : outcome === "NOT_MET" ? "Write a remark for closing." : "Write what happened." };
  }
  try {
    await ensureVisitDepartment();
    const pass = await prisma.visitPass.findUnique({
      where: { id: passId },
      select: { id: true, code: true, status: true, register: true, visitorName: true, hostProfileId: true, department: true, receptionAt: true },
    });
    if (!pass) return { error: "Visitor not found." };
    if (pass.status === "EXITED") return { error: "This visitor has already left." };
    if (!pass.code) return { error: "This visitor's pass has no exit code. Security can let them out without one." };
    const at = new Date();
    await prisma.visitPass.update({
      where: { id: pass.id },
      data: {
        receptionOutcome: outcome,
        receptionNote: text || null,
        receptionByName: user.name,
        receptionAt: at,
        // Met nobody: the visit is closed (it leaves the faculty / department lists); they leave with the exit code
        ...(outcome === "NOT_MET" && pass.status === "INSIDE" ? { status: "MET", metAt: at } : {}),
      },
      select: { id: true },
    });

    const label = OUTCOME_TEXT[outcome as ReceptionOutcome];
    const first = !pass.receptionAt;
    after(async () => {
      notifyLive("reception", pass.register === "VISITORS" ? "visitors" : `reg:${pass.register}`);
      await notifyHost(pass.hostProfileId);
      // A department request nobody has met yet: its department's open lists reload (no one person to tell)
      if (!pass.hostProfileId) notifyDepartmentVisits(pass.department);
      try {
        const host = pass.hostProfileId ? await prisma.profile.findUnique({ where: { id: pass.hostProfileId }, select: { id: true, userId: true } }) : null;
        if (!host) return;
        await saveNotifications(
          [
            {
              profileId: host.id,
              userId: host.userId,
              kind: "visitor",
              level: "IMPORTANT",
              title: "Reception attended your visitor",
              body: `${pass.visitorName.trim() || "A visitor"}: ${label}${text ? ` — ${text}` : ""}`,
              link: "/my-visitors",
              // A later change of the outcome is a new note; the same save twice is not
              dedupeKey: `reception:${pass.id}:${first ? "1" : at.getTime()}`,
            },
          ],
          pingUsersNow
        );
      } catch (err: any) {
        console.warn("[reception] host notification failed:", err?.message);
      }
    });
    return { success: true as const, code: pass.code, at: at.toISOString() };
  } catch {
    return { error: "Could not save. Please try again." };
  }
}
