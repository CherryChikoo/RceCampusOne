/**
 * Imports the college's people from an import plan (JSON built from the college
 * Excel by the converter): courses, gates, and one login + portal account per person.
 *
 * Usage:
 *   npx tsx scripts/import-college.ts --data=plan.json                 # trial run (default): checks only, changes nothing
 *   IMPORT_STUDENT_PASSWORD=… IMPORT_STAFF_PASSWORD=… \
 *   npx tsx scripts/import-college.ts --data=plan.json --execute       # creates the accounts
 *   … --execute --update-students                                      # also refresh students already imported
 *                                                                      #   (hostel / section / parents: no login change)
 *
 * Safe to run again: anyone already in the portal (same email) is skipped (or,
 * with --update-students, a student's details are refreshed). Passwords are never
 * stored in code or files: they come from the two environment variables.
 * Accounts marked mustChange get user_metadata.must_change_password = true, so the
 * person sets their own password at first sign-in.
 */
import { PrismaClient } from "@prisma/client";
import { createClient } from "@supabase/supabase-js";
import { readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

try {
  (process as any).loadEnvFile?.(".env");
} catch {
  // variables may already be set
}

type Person = {
  role: "STUDENT" | "FACULTY" | "FACULTY_ADMIN" | "DEAN" | "DIRECTOR" | "WARDEN" | "SECURITY" | "ADMIN" | "SECURITY_SUPERVISOR" | "ESTATE_MANAGER" | "CIVIL_ENGINEER" | "CIVIL_SUPERVISOR";
  name: string;
  email: string;
  phone: string | null;
  employeeId?: string | null;
  department?: string | null;
  designation?: string | null;
  /** Faculty-type only: overrides the role default (a Dean with 0 cannot approve passes) */
  maxApprovals?: number;
  hostelBlock?: string | null;
  gate?: string;
  isHead?: boolean;
  password: "student" | "staff";
  mustChange: boolean;
  student?: {
    roll: string; course: string | null; department: string | null; year: number | null; semester: number | null; section: string | null;
    fatherName: string | null; fatherPhone: string | null; motherName: string | null; motherPhone: string | null;
    guardianName: string | null; guardianRelation: string | null; guardianPhone: string | null; homeAddress: string | null;
    studentType?: "DAY_SCHOLAR" | "HOSTELLER"; hostelType?: "BOYS" | "LADIES" | null; wardenEmployeeId?: string | null;
    hostelBlock?: string | null; roomNumber?: string | null;
  };
};
type Plan = { courses: { code: string; name: string; years: number }[]; gates: { name: string }[]; people: Person[] };

const args = process.argv.slice(2);
const arg = (k: string) => args.find((a) => a.startsWith(`--${k}=`))?.split("=").slice(1).join("=");
const EXECUTE = args.includes("--execute");
const UPDATE_STUDENTS = args.includes("--update-students");
const DATA = arg("data");
const CONCURRENCY = Number(arg("concurrency") ?? 6);
if (!DATA) throw new Error("--data=<plan.json> is required");

const plan: Plan = JSON.parse(readFileSync(DATA, "utf8"));
// Sign-in emails are always stored in small letters (Supabase keeps logins that way too)
plan.people.forEach((p) => (p.email = String(p.email ?? "").trim().toLowerCase()));
const prisma = new PrismaClient();
const FACULTY_ROLES = new Set(["FACULTY", "FACULTY_ADMIN", "DEAN", "DIRECTOR"]);
const MAX_APPROVALS: Record<string, number> = { FACULTY: 5, FACULTY_ADMIN: 50, DEAN: 999, DIRECTOR: 999 };

function admin() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error("NEXT_PUBLIC_SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY missing in .env");
  return createClient(url, key, { auth: { autoRefreshToken: false, persistSession: false } });
}

/** Every existing Supabase login, by email */
async function authUsersByEmail(sb: ReturnType<typeof admin>) {
  const map = new Map<string, string>();
  for (let page = 1; ; page++) {
    const { data, error } = await sb.auth.admin.listUsers({ page, perPage: 1000 });
    if (error) throw new Error("Could not list logins: " + error.message);
    data.users.forEach((u) => u.email && map.set(u.email.toLowerCase(), u.id));
    if (data.users.length < 1000) break;
  }
  return map;
}

/** The portal records for a person (created together with the profile) */
function roleRecord(p: Person, ctx: { gateIds: Map<string, string>; wardenIds: Map<string, string> }) {
  if (p.role === "STUDENT" && p.student) {
    const s = p.student;
    const hosteller = s.studentType === "HOSTELLER";
    return {
      student: {
        create: {
          studentRoll: s.roll,
          course: s.course,
          department: s.department,
          year: s.year,
          semester: s.semester,
          section: s.section,
          studentType: hosteller ? ("HOSTELLER" as const) : ("DAY_SCHOLAR" as const),
          hostelType: hosteller ? s.hostelType ?? null : null,
          wardenId: hosteller && s.wardenEmployeeId ? ctx.wardenIds.get(s.wardenEmployeeId) ?? null : null,
          hostelBlock: hosteller ? s.hostelBlock ?? null : null,
          roomNumber: hosteller ? s.roomNumber ?? null : null,
          fatherName: s.fatherName, fatherPhone: s.fatherPhone,
          motherName: s.motherName, motherPhone: s.motherPhone,
          guardianName: s.guardianName, guardianRelation: s.guardianRelation, guardianPhone: s.guardianPhone,
          homeAddress: s.homeAddress,
        },
      },
    };
  }
  if (FACULTY_ROLES.has(p.role))
    return {
      faculty: {
        create: {
          employeeId: p.employeeId ?? null,
          department: p.department ?? null,
          designation: p.designation ?? null,
          maxApprovals: p.maxApprovals ?? MAX_APPROVALS[p.role] ?? 5,
        },
      },
    };
  if (p.role === "WARDEN") return { warden: { create: { employeeId: p.employeeId ?? null, hostelBlock: p.hostelBlock ?? null } } };
  if (p.role === "SECURITY")
    return { securityStaff: { create: { employeeId: p.employeeId ?? null, gateId: p.gate ? ctx.gateIds.get(p.gate) ?? null : null, isHead: !!p.isHead } } };
  return {};
}

async function pool<T>(items: T[], n: number, fn: (x: T, i: number) => Promise<void>) {
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(n, items.length) }, async () => {
      while (next < items.length) {
        const i = next++;
        await fn(items[i], i);
      }
    })
  );
}

async function main() {
  const people = plan.people;
  const byRole: Record<string, number> = {};
  people.forEach((p) => (byRole[p.role] = (byRole[p.role] ?? 0) + 1));
  console.log(`${EXECUTE ? "IMPORT" : "TRIAL RUN (no changes)"} — ${people.length} people`, byRole);

  // What is already in the portal
  const [profiles, students, faculty, wardens, security] = await Promise.all([
    prisma.profile.findMany({ select: { email: true } }),
    prisma.student.findMany({ select: { studentRoll: true } }),
    prisma.faculty.findMany({ select: { employeeId: true } }),
    prisma.warden.findMany({ select: { employeeId: true } }),
    prisma.securityStaff.findMany({ select: { employeeId: true } }),
  ]);
  const emails = new Set(profiles.map((p) => p.email.toLowerCase()));
  const rolls = new Set(students.map((s) => s.studentRoll.toUpperCase()));
  const empIds = new Set([...faculty, ...wardens, ...security].map((x) => x.employeeId).filter(Boolean) as string[]);

  const existing = people.filter((p) => emails.has(p.email));
  const rollClash = people.filter((p) => p.student && !emails.has(p.email) && rolls.has(p.student.roll));
  const empClash = people.filter((p) => p.employeeId && !emails.has(p.email) && empIds.has(p.employeeId));
  console.log(`Already in the portal (same email): ${existing.length}${UPDATE_STUDENTS ? " — students among them are refreshed" : " — skipped"}`);
  if (rollClash.length) console.log(`Roll number already used by another account: ${rollClash.length}`, rollClash.slice(0, 10).map((p) => p.student!.roll));
  if (empClash.length) console.log(`Employee ID already used by another account: ${empClash.length}`, empClash.slice(0, 10).map((p) => p.employeeId));
  console.log("Courses:", plan.courses.map((c) => `${c.code} (${c.years} yrs)`).join(", "), "| Gates:", plan.gates.map((g) => g.name).join(", "));

  if (!EXECUTE) {
    console.log("\nTrial run only. Nothing was changed.");
    return;
  }

  const pw = { student: process.env.IMPORT_STUDENT_PASSWORD, staff: process.env.IMPORT_STAFF_PASSWORD };
  if (!pw.student || !pw.staff) throw new Error("Set IMPORT_STUDENT_PASSWORD and IMPORT_STAFF_PASSWORD for --execute");
  if (rollClash.length || empClash.length) throw new Error("Fix the roll / employee ID clashes above first (remove the old test accounts).");

  // Courses and gates
  for (const c of plan.courses) await prisma.course.upsert({ where: { code: c.code }, update: { name: c.name, years: c.years }, create: c });
  const gateIds = new Map<string, string>();
  for (const g of plan.gates) {
    const row = await prisma.gate.upsert({ where: { name: g.name }, update: {}, create: { name: g.name } });
    gateIds.set(g.name, row.id);
  }

  const sb = admin();
  const logins = await authUsersByEmail(sb);
  const failures: { who: string; error: string }[] = [];
  let created = 0;
  let refreshed = 0;
  const started = Date.now();

  const createOne = async (p: Person, ctx: { gateIds: Map<string, string>; wardenIds: Map<string, string> }) => {
    const who = `${p.role} ${p.student?.roll ?? p.employeeId ?? ""} ${p.email}`;
    try {
      if (emails.has(p.email)) {
        if (UPDATE_STUDENTS && p.student) {
          const rec = roleRecord(p, ctx).student!.create;
          const { studentRoll: _roll, ...fields } = rec;
          await prisma.student.update({ where: { studentRoll: p.student.roll }, data: fields });
          refreshed++;
        }
        return;
      }
      let userId = logins.get(p.email);
      let madeLogin = false;
      if (!userId) {
        const { data, error } = await sb.auth.admin.createUser({
          email: p.email,
          password: pw[p.password]!,
          email_confirm: true,
          user_metadata: { name: p.name, full_name: p.name, display_name: p.name, phone: p.phone, must_change_password: p.mustChange },
        });
        if (error || !data.user) throw new Error("login: " + (error?.message ?? "no user"));
        userId = data.user.id;
        madeLogin = true;
      }
      try {
        await prisma.profile.create({
          data: {
            userId,
            role: p.role as any,
            name: p.name,
            email: p.email,
            phone: p.phone,
            ...(FACULTY_ROLES.has(p.role) || p.role === "STUDENT" ? {} : { designation: p.designation ?? null }),
            ...roleRecord(p, ctx),
          },
        });
      } catch (e) {
        if (madeLogin) await sb.auth.admin.deleteUser(userId).catch(() => {});
        throw e;
      }
      emails.add(p.email);
      created++;
    } catch (e: any) {
      failures.push({ who, error: String(e?.message ?? e).slice(0, 300) });
    }
  };

  // Staff first (wardens must exist before hostellers point at them), then students
  const staff = people.filter((p) => p.role !== "STUDENT");
  const studs = people.filter((p) => p.role === "STUDENT");
  const ctx = { gateIds, wardenIds: new Map<string, string>() };
  await pool(staff, CONCURRENCY, (p) => createOne(p, ctx));
  for (const w of await prisma.warden.findMany({ select: { id: true, employeeId: true } })) if (w.employeeId) ctx.wardenIds.set(w.employeeId, w.id);
  console.log(`Staff done: ${created} created, ${failures.length} failed`);
  await pool(studs, CONCURRENCY, async (p, i) => {
    await createOne(p, ctx);
    if ((i + 1) % 200 === 0) console.log(`  students ${i + 1}/${studs.length} · ${Math.round((Date.now() - started) / 1000)}s`);
  });

  console.log(`\nDone in ${Math.round((Date.now() - started) / 1000)}s: ${created} created, ${refreshed} refreshed, ${failures.length} failed`);
  if (failures.length) {
    // Outside the project: the list holds names and emails
    const file = join(tmpdir(), `gatepass-import-failures-${Date.now()}.json`);
    writeFileSync(file, JSON.stringify(failures, null, 2));
    console.log(`Failures written to ${file} (run again to retry: already-imported people are skipped)`);
  }
}

main()
  .catch((e) => {
    console.error(e.message ?? e);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
