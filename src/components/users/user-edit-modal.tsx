"use client";

import { useEffect, useRef, useState } from "react";
import { AlertTriangle } from "lucide-react";
import { Modal, Select } from "@/components/ui/primitives";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { actionErrorMessage } from "@/lib/deployment";
import { DEPARTMENTS, departmentLabel, getDepartmentCode } from "@/lib/constants";
import { useAppStore } from "@/stores/app-store";
import { updateStudentDetails, updateUserDetails, resetUserPassword, changeStaffRole } from "@/server/actions/admin";
import { useT } from "@/components/providers/language-provider";
import { Part, PasswordField, DeanOfField } from "./form-part";
import { ParentFields } from "./parent-fields";
import { MentorPicker, mentorIdsOf, mentorNameMap } from "./mentor-picker";
import { PARENT_FIELDS } from "@/lib/students/parents";
import { StudyFields } from "@/components/users/study-fields";
import { SetPinButton } from "@/components/registers/gate-tablet-panel";

const ROLE_NAME: Record<string, string> = {
  STUDENT: "Student",
  FACULTY: "Faculty",
  FACULTY_ADMIN: "HOD",
  DIRECTOR: "Director",
  DEAN: "Dean",
  WARDEN: "Warden",
  SECURITY: "Security",
  SECURITY_SUPERVISOR: "Campus Supervisor",
  GUARD_SUPERVISOR: "Security Supervisor",
  ESTATE_MANAGER: "Estate Manager",
  CIVIL_ENGINEER: "Civil Engineer",
  CIVIL_SUPERVISOR: "Civil Supervisor",
  RECEPTION: "Reception",
  ADMIN: "Admin",
};

const FACULTY_ROLES = ["FACULTY", "FACULTY_ADMIN", "DIRECTOR", "DEAN"];

type RolePreview = { name: string; from: string; to: string; stranded: number; strandedWho: string; approvedFacultyPasses: boolean; approverRole?: string; ownPending: number };

/** The department list's code for a stored department ("Computer Science…" → "CSE"); "OTHER" when not in the list */
function departmentCode(stored: string): { code: string; custom: string } {
  const v = stored.trim().toLowerCase();
  if (!v) return { code: "CSE", custom: "" };
  const d = DEPARTMENTS.find(
    (x) => x.code.toLowerCase() === v || x.name.toLowerCase() === v || x.aliases.some((a) => a.toLowerCase() === v)
  );
  return d ? { code: d.code, custom: "" } : { code: "OTHER", custom: stored };
}

type Props = {
  /** The person being edited (profile with student / faculty / warden / securityStaff), or null when closed */
  user: any | null;
  onClose: () => void;
  /** Saved: the message to show ("Details updated.") */
  onSaved: (message: string) => void;
  faculty: any[];
  wardens: any[];
  gates: any[];
  /** Show the "New password" box (the server checks the same rules) */
  canSetPassword: boolean;
  /** Who is editing (default: Admin). Other viewers see only what the server lets them change; the rest shows read-only. */
  viewer?: { role: string; profileId?: string; email?: string };
};

/**
 * The one Edit window for a person (Admin → Users, and the person's own page).
 * The details are split into numbered parts — Personal, Login, College / Job,
 * Stay, Approvals — each with a short hint, so the fields never blur together.
 */
export function UserEditModal({ user, onClose, onSaved, faculty, wardens, gates, canSetPassword, viewer }: Props) {
  const [busy, setBusy] = useState(false);
  return (
    <Modal
      open={!!user}
      onClose={() => !busy && onClose()}
      title={user ? `Edit ${ROLE_NAME[user.role] ?? "User"} — ${user.name}` : "Edit"}
      className="max-w-2xl"
    >
      {user && (
        <EditForm
          key={user.id}
          user={user}
          faculty={faculty}
          wardens={wardens}
          gates={gates}
          canSetPassword={canSetPassword}
          viewer={viewer}
          busy={busy}
          setBusy={setBusy}
          onCancel={onClose}
          onSaved={onSaved}
        />
      )}
    </Modal>
  );
}

function EditForm({
  user,
  faculty,
  wardens,
  gates,
  canSetPassword,
  viewer,
  busy,
  setBusy,
  onCancel,
  onSaved,
}: {
  user: any;
  faculty: any[];
  wardens: any[];
  gates: any[];
  canSetPassword: boolean;
  viewer?: Props["viewer"];
  busy: boolean;
  setBusy: (v: boolean) => void;
  onCancel: () => void;
  onSaved: (message: string) => void;
}) {
  const isStudent = user.role === "STUDENT";
  const isFacultyType = FACULTY_ROLES.includes(user.role);
  // What this viewer may change (the same rules as updateStudentDetails on the server):
  // Admin and Warden: the whole record (Warden's mentors stay as they are); an HOD of the student's department: the
  // whole record except login email and department; everyone else (faculty, an HOD who only mentors): contact + cohort.
  const viewerRole = viewer?.role ?? "ADMIN";
  const storeUsers = useAppStore((s) => s.data.allUsers);
  let hodDept: string | null = null;
  if (viewerRole === "FACULTY_ADMIN") {
    const me = (Array.isArray(storeUsers) ? storeUsers : []).find(
      (u: any) => (viewer?.profileId && u.id === viewer.profileId) || (viewer?.email && u.email === viewer.email)
    );
    hodDept = me?.faculty?.department ?? null;
  }
  const studentDept = user.student?.department as string | null | undefined;
  const hodOwn = !!hodDept && !!studentDept && getDepartmentCode(hodDept).toLowerCase() === getDepartmentCode(studentDept).toLowerCase();
  const limited = isStudent && !(viewerRole === "ADMIN" || viewerRole === "WARDEN" || (viewerRole === "FACULTY_ADMIN" && hodOwn));
  // Login email and department: Admin only (HODs and wardens see them read-only)
  const emailLocked = isStudent && (limited || viewerRole === "FACULTY_ADMIN" || viewerRole === "WARDEN");
  const deptLocked = emailLocked;
  const mentorsLocked = limited || (isStudent && viewerRole === "WARDEN");
  const initialDept = departmentCode((isStudent ? user.student?.department : user.faculty?.department) || "");
  const [dept, setDept] = useState(initialDept.code);
  const customDept = initialDept.custom;
  const [studentType, setStudentType] = useState<string>(user.student?.studentType || "DAY_SCHOLAR");
  const [error, setError] = useState<string | null>(null);
  const t = useT();
  // Role swap (Admin): choose, read what it affects, confirm
  const [newRole, setNewRole] = useState("");
  // After a move: the new role (the Job part below follows it) and where they came from
  const [movedFrom, setMovedFrom] = useState<string | null>(null);
  const [movedTo, setMovedTo] = useState<string | null>(null);
  const role = movedTo ?? user.role;
  const jobRef = useRef<HTMLDivElement>(null);
  const [rolePreview, setRolePreview] = useState<RolePreview | null>(null);
  const [roleBusy, setRoleBusy] = useState(false);
  const [roleError, setRoleError] = useState<string | null>(null);
  const [mentorIds, setMentorIds] = useState<string[]>(() => mentorIdsOf(user.student));
  // What the form held when it opened (or was last saved): Save with nothing different says so
  const formRef = useRef<HTMLFormElement>(null);
  const savedSnap = useRef<string | null>(null);
  const snapshot = (form: HTMLFormElement, mentors: string[]) =>
    JSON.stringify([
      [...new FormData(form).entries()].filter(([k]) => k !== "newPassword").map(([k, v]) => [k, typeof v === "string" ? v.trim() : ""]),
      [...mentors].sort(),
    ]);
  useEffect(() => {
    if (formRef.current && savedSnap.current === null) savedSnap.current = snapshot(formRef.current, mentorIdsOf(user.student));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  let part = 0;
  const next = () => ++part;

  async function save(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const formData = new FormData(form);
    const get = (k: string) => (formData.get(k) as string | null) ?? "";
    const newPassword = get("newPassword");
    const snapNow = snapshot(form, mentorIds);
    if (!newPassword && savedSnap.current !== null && snapNow === savedSnap.current) {
      setError("Nothing has changed.");
      return;
    }
    if (newPassword && newPassword.length < 8) {
      setError("The new password must be at least 8 characters");
      return;
    }
    const department = dept === "OTHER" ? customDept.trim() : dept;
    setBusy(true);
    setError(null);
    try {
      let res: any;
      if (isStudent) {
        if (!user.student?.id) {
          setError("Student record ID is missing");
          return;
        }
        const parents = Object.fromEntries(PARENT_FIELDS.map((k) => [k, get(k)]));
        const year = get("year") ? Number(get("year")) : null;
        res = await updateStudentDetails(
          user.student.id,
          limited
            ? {
                // Contact and cohort only (what the server lets this viewer change)
                name: get("name"),
                phone: get("phone"),
                year,
                section: get("section"),
                ...(studentType === "HOSTELLER" ? { roomNumber: get("roomNumber") || null, hostelBlock: get("hostelBlock") || null } : {}),
                ...parents,
              }
            : {
                name: get("name"),
                ...(emailLocked ? {} : { email: get("email") }),
                phone: get("phone"),
                studentRoll: get("studentRoll"),
                ...(deptLocked ? {} : { department }),
                course: get("course"),
                year,
                section: get("section"),
                studentType: get("studentType"),
                hostelType: get("studentType") === "HOSTELLER" ? get("hostelType") || null : null,
                ...(mentorsLocked ? {} : { mentorIds }),
                wardenId: get("wardenId") || null,
                roomNumber: get("roomNumber") || null,
                hostelBlock: get("hostelBlock") || null,
                ...parents,
              }
        );
      } else {
        res = await updateUserDetails(user.id, {
          name: get("name"),
          email: get("email"),
          phone: get("phone"),
          employeeId: get("employeeId"),
          ...(isFacultyType ? { department } : {}),
          // Deans are saved as "Dean of <area>"
          designation:
            role === "DEAN" ? `Dean of ${get("deanOf").trim().replace(/^dean\s+of\s+/i, "")}` : get("designation"),
          hostelBlock: get("hostelBlock"),
          gateId: get("gateId"),
          ...(role === "DEAN" || role === "DIRECTOR" ? { approvesFacultyPasses: formData.get("approvesFacultyPasses") === "on" } : {}),
          ...(user.role === "SECURITY" ? { isHeadSecurity: formData.get("isHeadSecurity") === "on" } : {}),
        });
      }
      if (res?.error) {
        setError(res.error);
        return;
      }
      if (newPassword) {
        const pw: any = await resetUserPassword(user.id, newPassword);
        if (pw?.error) {
          setError(`Details saved, but the password was not changed: ${pw.error}`);
          return;
        }
      }
      // Saved: this is now the "unchanged" state
      savedSnap.current = snapNow;
      // Saved: the window stays open where it was; a new password is not left in the box
      const pwBox = form.elements.namedItem("newPassword");
      if (pwBox instanceof HTMLInputElement) pwBox.value = "";
      onSaved(newPassword ? "Details and password updated." : "Details updated.");
    } catch (err) {
      setError(actionErrorMessage(err, "Could not save the changes. Please try again."));
    } finally {
      setBusy(false);
    }
  }

  async function roleStep(confirmed: boolean) {
    if (!newRole) return;
    setRoleBusy(true);
    setRoleError(null);
    try {
      const res: any = await changeStaffRole(user.id, newRole, confirmed);
      if (res?.error) {
        setRoleError(res.error);
        return;
      }
      if (res?.preview) {
        setRolePreview(res.preview);
        return;
      }
      const notes: string[] = [];
      if (res.stranded > 0) notes.push(t("{n} pending passes have nobody to decide them yet.", { n: res.stranded }));
      if (res.approvedFacultyPasses) notes.push(res.approverRole === "Principal" ? t("No Principal approves faculty passes now: turn it on for another Director.") : t("No Dean approves faculty passes now: turn it on for another Dean."));
      if (res.noApprovingDean) notes.push(t("Their own pending passes wait: no Dean approves faculty passes."));
      const from = ROLE_NAME[role] ?? role;
      setMovedFrom(from);
      setMovedTo(newRole);
      setNewRole("");
      setRolePreview(null);
      onSaved([t("Moved from {from} to {to}.", { from, to: ROLE_NAME[newRole] ?? newRole }), ...notes].join(" "));
      // The Job details usually need updating too (e.g. "Dean of …"): glide there and put the cursor in
      setTimeout(() => {
        jobRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
        const box = jobRef.current?.querySelector<HTMLInputElement>("#edit-dean-of, input[name=designation]");
        setTimeout(() => box?.focus({ preventScroll: true }), 400);
      }, 150);
    } catch (err) {
      setRoleError(actionErrorMessage(err, t("Could not change the role. Please try again.")));
    } finally {
      setRoleBusy(false);
    }
  }

  const departmentSelect = (
    <Select label="Department" name="department" value={dept} onChange={(e) => setDept(e.target.value)}>
      {DEPARTMENTS.map((d) => (
        <option key={d.code} value={d.code}>
          {departmentLabel(d)}
        </option>
      ))}
      {dept === "OTHER" && customDept && <option value="OTHER">{customDept} (current)</option>}
    </Select>
  );

  return (
    <form ref={formRef} onSubmit={save} className="space-y-4">
      {error && (
        <div role="alert" className="flex items-start gap-2.5 rounded-2xl border border-red-500/20 bg-red-500/10 px-4 py-3 text-sm text-red-500">
          <AlertTriangle className="h-4 w-4 mt-0.5 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      <Part no={next()} title="Personal" hint="Who they are">
        <Input label="Full name" name="name" defaultValue={user.name} required />
        <Input label="Phone number" name="phone" defaultValue={user.phone || ""} placeholder="+91-9876543210" />
      </Part>

      <Part no={next()} title="Login" hint="How they sign in">
        {emailLocked ? (
          <Input label="Email" value={user.email} disabled readOnly />
        ) : (
          <Input label="Email" name="email" type="email" defaultValue={user.email} required />
        )}
        {canSetPassword && (
          <PasswordField
            id="edit-new-password"
            name="newPassword"
            label="New password"
            placeholder="Empty = keep the current one"
            help="At least 8 characters. They are told it was changed."
          />
        )}
      </Part>

      {isStudent && (
        <>
          <Part no={next()} title="College" hint="Class details">
            {limited ? (
              <Input label="Roll number" value={user.student?.studentRoll || ""} disabled readOnly className="font-mono" />
            ) : (
              <Input label="Roll number" name="studentRoll" defaultValue={user.student?.studentRoll || ""} required className="font-mono" />
            )}
            {deptLocked ? <Input label="Department" value={studentDept ? getDepartmentCode(studentDept) : ""} disabled readOnly /> : departmentSelect}
            <StudyFields course={user.student?.course} year={user.student?.year} courseLocked={limited} />
            <Input label="Section" name="section" defaultValue={user.student?.section ?? ""} />
          </Part>

          <Part no={next()} title="Stay" hint="Day scholar or hosteller">
            {limited ? (
              <Input label="Student type" value={studentType === "HOSTELLER" ? "Hosteller" : "Day Scholar"} disabled readOnly />
            ) : (
              <Select label="Student type" name="studentType" value={studentType} onChange={(e) => setStudentType(e.target.value)}>
                <option value="DAY_SCHOLAR">Day Scholar</option>
                <option value="HOSTELLER">Hosteller</option>
              </Select>
            )}
            {studentType === "HOSTELLER" && (
              <>
                {limited ? (
                  <Input label="Hostel" value={user.student?.hostelType === "BOYS" ? "Boys Hostel" : user.student?.hostelType === "LADIES" ? "Ladies Hostel" : "Not set"} disabled readOnly />
                ) : (
                  <Select label="Hostel" name="hostelType" defaultValue={user.student?.hostelType || ""}>
                    <option value="">-- Not set --</option>
                    <option value="BOYS">Boys Hostel</option>
                    <option value="LADIES">Ladies Hostel</option>
                  </Select>
                )}
                <Input label="Hostel block" name="hostelBlock" defaultValue={user.student?.hostelBlock || ""} placeholder="e.g. Block A" />
                <Input label="Room number" name="roomNumber" defaultValue={user.student?.roomNumber || ""} placeholder="e.g. 204" />
              </>
            )}
          </Part>

          <Part no={next()} title="Parents" hint="Fills the Visitors Book at the gate">
            <ParentFields defaults={user.student ?? undefined} isNew={false} />
          </Part>

          <Part no={next()} title="Approvals" hint="Who approves their passes">
            {mentorsLocked ? (
              <div className="sm:col-span-2">
                <Input
                  label="Mentors"
                  value={mentorIds.map((id) => faculty.find((f: any) => f.id === id)?.profile?.name || mentorNameMap(user.student)[id] || "").filter(Boolean).join(", ") || "None"}
                  disabled
                  readOnly
                />
              </div>
            ) : (
              <MentorPicker faculty={faculty} value={mentorIds} onChange={setMentorIds} known={mentorNameMap(user.student)} />
            )}
            {studentType === "HOSTELLER" &&
              (limited ? (
                <Input
                  label="Warden"
                  value={wardens.find((w: any) => w.id === user.student?.wardenId)?.profile?.name || user.student?.warden?.profile?.name || "None"}
                  disabled
                  readOnly
                />
              ) : (
                <Select label="Warden" name="wardenId" defaultValue={user.student?.wardenId || ""}>
                  <option value="">-- None --</option>
                  {wardens.map((w: any) => (
                    <option key={w.id} value={w.id}>
                      {w.profile?.name} (Block {w.hostelBlock || "N/A"})
                    </option>
                  ))}
                </Select>
              ))}
          </Part>
        </>
      )}

      {isFacultyType && (
        <div ref={jobRef} className="scroll-mt-24">
        <Part no={next()} title="Job" hint="Role in the college">
          {movedTo && (
            <div role="status" className="flex items-start gap-2.5 rounded-2xl border border-amber-400/60 bg-amber-50 px-4 py-3 text-sm font-medium text-amber-900 sm:col-span-2">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
              <span>
                {t("Moved from {from} to {to}. Update these details for the new role, then Save.", { from: movedFrom ?? "", to: ROLE_NAME[movedTo] ?? movedTo })}
              </span>
            </div>
          )}
          <Input label="Employee ID" name="employeeId" defaultValue={user.faculty?.employeeId || ""} className="font-mono" />
          {departmentSelect}
          {role === "DEAN" ? (
            <>
              <DeanOfField id="edit-dean-of" defaultValue={movedTo ? "" : (user.faculty?.designation || "").replace(/^dean(\s+of)?\s*/i, "")} />
              <label className="flex items-start gap-3 rounded-2xl border border-zinc-800 bg-zinc-900 px-4 py-3 cursor-pointer sm:col-span-2 hover:border-zinc-700 transition-colors">
                <input type="checkbox" name="approvesFacultyPasses" defaultChecked={(user.faculty?.maxApprovals ?? 0) > 0} className="mt-0.5 h-4 w-4 accent-orange-500" />
                <span>
                  <span className="block text-sm font-medium text-zinc-200">Approves faculty passes</span>
                  <span className="block text-xs text-zinc-500">Only one Dean can. Turning this on takes it away from the Dean who has it now; the other Deans can still view faculty passes.</span>
                </span>
              </label>
            </>
          ) : (
            <>
              <Input
                label={role === "DIRECTOR" ? "Title *" : "Designation"}
                name="designation"
                required={role === "DIRECTOR"}
                maxLength={100}
                placeholder={role === "DIRECTOR" ? "e.g. Managing Director" : "e.g. Assistant Professor"}
                defaultValue={user.faculty?.designation || ""}
                wrapperClassName="sm:col-span-2"
              />
              {role === "DIRECTOR" && (
                <label className="flex items-start gap-3 rounded-2xl border border-zinc-800 bg-zinc-900 px-4 py-3 cursor-pointer sm:col-span-2 hover:border-zinc-700 transition-colors">
                  <input type="checkbox" name="approvesFacultyPasses" defaultChecked={user.faculty?.maxApprovals === 1000} className="mt-0.5 h-4 w-4 accent-orange-500" />
                  <span>
                    <span className="block text-sm font-medium text-zinc-200">{t("Approves faculty passes as Principal")}</span>
                    <span className="block text-xs text-zinc-500">{t("Only one Director can. Turning this on takes it away from the Director who has it now; faculty choose “Principal” on their pass and this Director decides it.")}</span>
                  </span>
                </label>
              )}
            </>
          )}
        </Part>
        </div>
      )}

      {isFacultyType && canSetPassword && (
        <Part no={next()} title={t("Role")} hint={t("Move them between Faculty, HOD, Dean and Director")} oneColumn>
          {movedTo && (
            <p role="status" className="rounded-2xl border border-emerald-500/30 bg-emerald-50 px-4 py-3 text-sm font-semibold text-emerald-800">
              {t("Now {to} (moved from {from}). Their screens and approvals are the {to}'s from their next sign-in.", { to: ROLE_NAME[movedTo] ?? movedTo, from: movedFrom ?? "" })}
            </p>
          )}
          {roleError && (
            <div role="alert" className="flex items-start gap-2.5 rounded-2xl border border-red-500/20 bg-red-500/10 px-4 py-3 text-sm text-red-500">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{roleError}</span>
            </div>
          )}
          <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
            <div className="min-w-0 flex-1">
              <Select
                label={t("New role")}
                // The current role is a real choice (dark text), picking it again means "no change"
                value={newRole || role}
                onChange={(e) => {
                  setNewRole(e.target.value === role ? "" : e.target.value);
                  setRolePreview(null);
                  setRoleError(null);
                }}
              >
                <option value={role}>{`${ROLE_NAME[role] ?? ""} (${t("current")})`}</option>
                {FACULTY_ROLES.filter((r) => r !== role).map((r) => (
                  <option key={r} value={r}>
                    {ROLE_NAME[r]}
                  </option>
                ))}
              </Select>
            </div>
            {!rolePreview && (
              <Button type="button" variant="outline" className="h-12 font-semibold sm:w-auto disabled:opacity-70" disabled={!newRole || roleBusy} loading={roleBusy} onClick={() => void roleStep(false)}>
                {t("Change role")}
              </Button>
            )}
          </div>
          {rolePreview && (
            <div className="space-y-3 rounded-2xl border border-orange-500/30 bg-orange-500/[0.06] p-4 text-sm text-zinc-200">
              <p className="font-semibold">{t("Change {name} from {from} to {to}?", { name: rolePreview.name, from: rolePreview.from, to: rolePreview.to })}</p>
              <ul className="list-disc space-y-1 pl-5 text-zinc-300">
                <li>{t("They move from {from} to {to}: their screens, rights and approvals become the {to}'s.", { from: rolePreview.from, to: rolePreview.to })}</li>
                <li>{t("Department, title and mentor links stay as they are; update the Job details after the move. They are signed out of every device and sign in again.")}</li>
                {rolePreview.approvedFacultyPasses && <li>{rolePreview.approverRole === "Principal" ? t("They approve faculty passes as Principal now: that stops until you turn it on for another Director.") : t("They approve faculty passes now: that stops until you turn it on for another Dean.")}</li>}
                {rolePreview.stranded > 0 && (
                  <li className="font-semibold text-red-600">
                    {t("{n} pending passes would have nobody to decide them. {why}.", { n: rolePreview.stranded, why: rolePreview.strandedWho })}
                  </li>
                )}
                {rolePreview.ownPending > 0 && <li>{t("Their own {n} pending pass(es) go to the approving Dean.", { n: rolePreview.ownPending })}</li>}
              </ul>
              <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
                <Button type="button" variant="outline" disabled={roleBusy} onClick={() => setRolePreview(null)}>
                  {t("Cancel")}
                </Button>
                <Button type="button" loading={roleBusy} onClick={() => void roleStep(true)}>
                  {t("Yes, change role")}
                </Button>
              </div>
            </div>
          )}
        </Part>
      )}

      {user.role === "WARDEN" && (
        <Part no={next()} title="Job" hint="Hostel duties">
          <Input label="Employee ID" name="employeeId" defaultValue={user.warden?.employeeId || ""} className="font-mono" />
          <Input label="Hostel block" name="hostelBlock" defaultValue={user.warden?.hostelBlock || ""} />
          <Input label="Designation" name="designation" maxLength={100} defaultValue={user.designation || ""} placeholder="e.g. Chief Warden" wrapperClassName="sm:col-span-2" />
        </Part>
      )}

      {user.role === "SECURITY" && (
        <Part no={next()} title="Job" hint="Gate duties">
          <Input label="Employee ID" name="employeeId" defaultValue={user.securityStaff?.employeeId || ""} className="font-mono" />
          <Select label="Assigned gate" name="gateId" defaultValue={user.securityStaff?.gate?.id || ""}>
            <option value="">-- None --</option>
            {gates?.map((g: any) => (
              <option key={g.id} value={g.id}>{g.name}</option>
            ))}
          </Select>
          <Input label="Designation" name="designation" maxLength={100} defaultValue={user.designation || ""} placeholder="e.g. Gate In-charge" wrapperClassName="sm:col-span-2" />
          {user.securityStaff?.id && (
            <div className="flex items-center justify-between gap-3 rounded-2xl border border-zinc-800 bg-zinc-900 px-4 py-3 sm:col-span-2">
              <span className="text-sm font-medium text-zinc-200">Gate tablet PIN</span>
              <SetPinButton staffId={user.securityStaff.id} name={user.name} />
            </div>
          )}
          <label className="flex items-start gap-3 rounded-2xl border border-zinc-800 bg-zinc-900 px-4 py-3 cursor-pointer sm:col-span-2 hover:border-zinc-700 transition-colors">
            <input type="checkbox" name="isHeadSecurity" defaultChecked={!!user.securityStaff?.isHead} className="mt-0.5 h-4 w-4 accent-orange-500" />
            <span>
              <span className="block text-sm font-medium text-zinc-200">Head Security</span>
              <span className="block text-xs text-zinc-500">Can see and take the staff attendance register. Everything else is the same as Security.</span>
            </span>
          </label>
        </Part>
      )}

      {(user.role === "SECURITY_SUPERVISOR" || user.role === "GUARD_SUPERVISOR" || user.role === "ESTATE_MANAGER" || user.role === "CIVIL_ENGINEER" || user.role === "CIVIL_SUPERVISOR") && (
        <Part no={next()} title="Job" hint="Shown under “CampusOne”">
          <Input label="Designation" name="designation" maxLength={100} defaultValue={user.designation || ""} placeholder="e.g. Chief Security Officer" wrapperClassName="sm:col-span-2" />
        </Part>
      )}

      <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-3 pt-4 border-t border-zinc-800">
        <Button type="button" variant="outline" className="w-full sm:w-auto" onClick={onCancel} disabled={busy}>
          Cancel
        </Button>
        <Button type="submit" loading={busy} className="w-full sm:w-auto">
          Save changes
        </Button>
      </div>
    </form>
  );
}
