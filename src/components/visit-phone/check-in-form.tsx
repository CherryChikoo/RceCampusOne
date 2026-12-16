"use client";

/**
 * The check-in form on the visitor's own phone (opened by scanning the QR on
 * Security's screen), minus the photo (Security takes it when letting the
 * visitor in), the gate and the times (automatic).
 *
 * Visitors Book: "Coming for" comes first (src/lib/visits/visitor-categories.ts,
 * the same rules as Security's form and the server); the rest appears after it.
 * - Guest / Vendor / Worker: name, phone, address, purpose (pre-set from the
 *   category), "Who are you meeting?" (a faculty / staff member gives a 4-digit
 *   code the visitor tells Security when leaving), person to visit, department
 *   (workers), vehicle or on foot, remarks.
 * - Parent / Guardian: the student's roll number or name -> Find shows only
 *   the student's name / class (a few to pick from for a name) and which parents are saved (Father / Mother /
 *   Guardian buttons). The parent's own name, mobile and address are never sent
 *   to the phone: the server fills them in from the student's record. "Not
 *   listed? Type my details" shows the usual boxes instead.
 *
 * Admission Book: the same fields as Security's own form.
 *
 * After sending, the phone shows a confirmation kept on the phone (see
 * visit-sent.tsx): no more calls to the server.
 */
import { useEffect, useMemo, useState } from "react";
import { CheckCircle2, Clock, GraduationCap, KeyRound, Loader2, PencilLine, QrCode, RotateCcw, Search, Send, UserRound, Users, Car, MapPin, Phone, ArrowLeft, ArrowRight, Footprints } from "lucide-react";
import { useT } from "@/components/providers/language-provider";
import { showToast } from "@/lib/toast";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { ThemedSelect } from "@/components/ui/themed-select";
import { DepartmentSelect } from "@/components/ui/department-select";
import { REGISTER_BY_KEY, type EntryRegister, type FieldDef } from "@/lib/registers/definitions";
import { DEPARTMENTS, PATTERNS, departmentBadgeClass, departmentLabel, listedDepartmentCode } from "@/lib/constants";
import { cn, upperLatin } from "@/lib/utils";
import { QuickValueChips } from "@/components/registers/quick-values";
import {
  COMING_FOR,
  COMING_FOR_KEYS,
  comingForFields,
  isComingFor,
  missingComingForDetail,
} from "@/lib/visits/visitor-categories";
import {
  fetchVisitForm,
  findVisitStudent,
  submitVisit,
  visitMessage,
  type VisitFormOk,
  type VisitHost,
  type VisitStudentMatch,
} from "@/components/visit-phone/visit-api";
import {
  clearDraft,
  clearSentVisit,
  readDraft,
  readSentVisit,
  saveDraft,
  saveSentVisit,
  type CheckInRegister,
  type SentVisit,
} from "@/components/visit-phone/visit-store";
import { PhoneLoading, StateCard, bigButtonCls, plainButtonCls } from "@/components/visit-phone/parts";
import { VisitSent } from "@/components/visit-phone/visit-sent";
import { yearLabel } from "@/lib/students/study";

const ADMISSION = REGISTER_BY_KEY.ADMISSION as EntryRegister;
/** Admission Book fields typed on the phone (date and times are set when Security lets them in) */
const ADMISSION_FIELDS: FieldDef[] = ADMISSION.fields.filter((f) => f.type !== "date" && f.type !== "time");

type VisitorsValues = {
  name: string;
  phone: string;
  vehicleNumber: string;
  onFoot: boolean;
  /** "Coming for": "" until the visitor picks one (the rest of the form appears then) */
  comingFor: string;
  /** The one typed extra: what is delivered (Delivery) or the work (Other work) */
  detail: string;
  /** Address, or the company they come from */
  address: string;
};

const EMPTY_VISITORS: VisitorsValues = {
  name: "",
  phone: "",
  vehicleNumber: "",
  onFoot: false,
  comingFor: "",
  detail: "",
  address: "",
};

/** Who the visitor came for: a faculty / staff member (they give the exit code), or nobody specific */
type Meeting = {
  kind: "" | "HOST" | "NONE";
  hostGroup: string;
  hostId: string;
  /** "Don't know whom to meet": the department list is shown instead of the names, and `dept` (short code) is what was picked */
  byDept?: boolean;
  dept?: string;
};
const EMPTY_MEETING: Meeting = { kind: "", hostGroup: "", hostId: "", byDept: false, dept: "" };
/** A person or a department is chosen */
const meetingChosen = (m: Meeting) => !!m.hostId || (!!m.byDept && !!m.dept);

/** A parent: the student found by roll number or name (only what the server may tell the phone) */
type FoundStudent = VisitStudentMatch;
type ParentWho = "FATHER" | "MOTHER" | "GUARDIAN";
const PARENT_BUTTONS: { who: ParentWho; has: keyof FoundStudent["has"]; label: string }[] = [
  { who: "FATHER", has: "father", label: "Father" },
  { who: "MOTHER", has: "mother", label: "Mother" },
  { who: "GUARDIAN", has: "guardian", label: "Guardian" },
];
type ParentState = {
  /** The roll number or name as typed */
  roll: string;
  found: FoundStudent | null;
  /** A name matched several students: the parent picks theirs */
  matches?: FoundStudent[];
  /** The last Find found nobody (the parent can still type their details) */
  notFound: boolean;
  /** A saved parent picked, or "TYPED": "Not listed? Type my details" */
  who: "" | ParentWho | "TYPED";
};
const EMPTY_PARENT: ParentState = { roll: "", found: null, matches: [], notFound: false, who: "" };
/** Server answers for an unknown roll number / name (see src/lib/visits/requests.ts) */
const NO_STUDENT = "No student found with this roll number";
const NO_NAME = "No student found with this name. Check the spelling or type the roll number.";
/** A search with a digit is a roll number; otherwise a name */
const isRollSearch = (v: string) => /\d/.test(v);
/** What was typed, as sent: a roll number in CAPITALS without spaces, or the name with single spaces */
const searchText = (v: string) => (isRollSearch(v) ? v.replace(/\s+/g, "").toUpperCase() : v.trim().replace(/\s+/g, " "));

type Draft = { visitors: VisitorsValues; admission: Record<string, string>; meeting: Meeting; parent?: ParentState };

/** A parent part of a draft, if it still makes sense */
/** "Step 1 of 2": two bars, the done / current ones coral */
function StepBar({ step }: { step: 1 | 2 }) {
  const t = useT();
  return (
    <div className="space-y-2">
      <p className="text-xs font-semibold uppercase tracking-wider text-zinc-500">{t("Step {n} of 2", { n: step })}</p>
      <div className="grid grid-cols-2 gap-1.5" aria-hidden="true">
        {[1, 2].map((n) => (
          <span key={n} className={cn("h-1.5 rounded-full transition-colors duration-300", n <= step ? "bg-gradient-to-r from-[#ff6a55] to-[#d23420]" : "bg-zinc-800")} />
        ))}
      </div>
    </div>
  );
}

/** A numbered step of the visitor form: coral number, bold title */
function StepTitle({ n, title }: { n: number; title: string }) {
  return (
    <div className="flex items-center gap-2.5 border-b border-zinc-800/70 pb-2.5">
      <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-gradient-to-b from-[#ff6a55] to-[#d23420] text-sm font-bold text-white shadow-[0_6px_12px_-6px_rgba(210,52,32,0.7)]">
        {n}
      </span>
      <h2 className="text-base font-bold text-zinc-100">{title}</h2>
    </div>
  );
}

function restoreParent(p: unknown): ParentState {
  if (!p || typeof p !== "object") return EMPTY_PARENT;
  const v = p as Partial<ParentState>;
  const roll = typeof v.roll === "string" ? v.roll.slice(0, 60) : "";
  const f = v.found as Partial<FoundStudent> | null | undefined;
  const found: FoundStudent | null =
    f && typeof f === "object" && typeof f.studentName === "string" && typeof f.roll === "string" && f.has && typeof f.has === "object"
      ? {
          roll: f.roll,
          studentName: f.studentName,
          department: typeof f.department === "string" ? f.department : null,
          year: typeof f.year === "number" ? f.year : null,
          has: { father: f.has.father === true, mother: f.has.mother === true, guardian: f.has.guardian === true },
        }
      : null;
  const notFound = !found && v.notFound === true;
  let who: ParentState["who"] = v.who === "FATHER" || v.who === "MOTHER" || v.who === "GUARDIAN" || v.who === "TYPED" ? v.who : "";
  if (who === "TYPED" && !found && !notFound) who = "";
  if (who && who !== "TYPED" && !(found && found.has[who === "FATHER" ? "father" : who === "MOTHER" ? "mother" : "guardian"])) who = "";
  return { roll, found, matches: [], notFound, who };
}

/** Group of a faculty / staff member: their department ("CSE" and "Computer Science" are one), else their title */
const hostGroupKey = (h: { department: string | null; title: string }) =>
  (h.department && listedDepartmentCode(h.department)) || h.department || h.title;

const labelCls = "field-label block text-sm font-medium text-zinc-300";
const fieldCls =
  "flex h-12 w-full rounded-2xl border border-zinc-800 bg-zinc-900 px-4 text-base text-zinc-100 placeholder:text-zinc-500 outline-none transition-colors hover:border-zinc-700 focus:border-orange-500/50 focus:ring-4 focus:ring-orange-500/10";
const chipCls = (selected: boolean) =>
  cn(
    "flex min-h-14 items-center justify-center rounded-2xl border px-2 py-2 text-center text-sm font-medium leading-snug transition-colors",
    selected ? "border-orange-500/50 bg-orange-500/10 text-orange-500" : "border-zinc-800 bg-zinc-900 text-zinc-300 hover:bg-zinc-950"
  );
const Star = () => <span className="text-orange-500">*</span>;
/** Same phone rule as the server (src/lib/visits/requests.ts) */
const PHONE_RE = /^\+?[0-9][0-9\s-]{8,16}[0-9]$/;
/** Admission Book boxes that must be filled (as the server checks them) */
const ADMISSION_REQUIRED = ADMISSION_FIELDS.filter((f) => ADMISSION.required.includes(f.key));

/**
 * The box a server message is about, so it can be shown to the visitor
 * (the server checks the same things in the same order).
 */
const FIELD_OF_MESSAGE: [RegExp, string][] = [
  [/full name|your name|Visitor name/i, "v-name"],
  [/phone number/i, "v-phone"],
  [/address/i, "v-address"],
  [/vehicle/i, "v-vehicle"],
  [/faculty member|person you are meeting/i, "v-host"],
  [/the work/i, "v-detail"],
  [/roll number|Find the student/i, "v-roll"],
];

/** Brings the box into view and puts the cursor in it (the visitor sees what is missing) */
/** Boxes of step 1 (a problem in one of them shows step 1 again) */
const STEP1_FIELDS = ["v-coming", "v-detail", "v-host", "v-with-faculty", "v-roll", "v-parent-who"];

function showField(id: string | null) {
  if (!id) return;
  // After React has drawn the message
  requestAnimationFrame(() => {
    const el = document.getElementById(id);
    if (!el) return;
    el.scrollIntoView({ behavior: "smooth", block: "center" });
    if (el instanceof HTMLInputElement || el instanceof HTMLSelectElement || el instanceof HTMLTextAreaElement) {
      el.focus({ preventScroll: true });
    }
  });
}

export function CheckInForm({ token }: { token: string }) {
  const t = useT();
  // Anything that is not a check-in QR is not worth asking the server about
  const wellFormed = token.startsWith("GV1.");

  /** The confirmation of a form this phone sent (undefined: not read from the phone yet) */
  const [sent, setSent] = useState<SentVisit | null | undefined>(undefined);
  const [form, setForm] = useState<VisitFormOk | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [loadNo, setLoadNo] = useState(0);

  const [visitors, setVisitors] = useState<VisitorsValues>(EMPTY_VISITORS);
  const [admission, setAdmission] = useState<Record<string, string>>({});
  const [meeting, setMeeting] = useState<Meeting>(EMPTY_MEETING);
  const [parent, setParent] = useState<ParentState>(EMPTY_PARENT);
  /** A parent's Find in progress, and its problem */
  const [finding, setFinding] = useState(false);
  const [findError, setFindError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  // Other work: is it with a faculty member? "YES" → Department and faculty, like a meeting
  const [withFaculty, setWithFaculty] = useState<"" | "YES" | "NO">("");
  // Visitors Book: two steps — 1 why you are here, 2 your details (and vehicle)
  const [step, setStep] = useState<1 | 2>(1);
  // How the visitor came: "" until answered (a kept draft remembers it)
  const [cameBy, setCameBy] = useState<"" | "VEHICLE" | "FOOT">("");
  const [error, setError] = useState<string | null>(null);
  // A problem floats at the top of the screen (the box it is about is scrolled to and outlined)
  useEffect(() => {
    if (error) showToast({ id: "visit-form-error", message: error, tone: "error", durationMs: 6000 });
  }, [error]);
  /** The box the message above the button is about (outlined in red until it is changed) */
  const [badField, setBadField] = useState<string | null>(null);
  /** The QR is too old to send the form: scan again (what was typed is kept) */
  const [tooLate, setTooLate] = useState(false);

  // Already sent from this phone (a reload): show the confirmation, ask nothing
  useEffect(() => {
    setSent(readSentVisit());
  }, []);

  const showForm = sent === null;
  useEffect(() => {
    if (!showForm) return;
    if (!wellFormed) {
      setLoadError("invalid");
      return;
    }
    let cancelled = false;
    setLoadError(null);
    void fetchVisitForm(token).then((res) => {
      if (cancelled) return;
      if (!res.ok) {
        setLoadError(res.error);
        return;
      }
      // A reload, or the QR scanned again: bring back what was typed
      const draft = readDraft<Draft>(res.register);
      if (draft) {
        const v = { ...EMPTY_VISITORS, ...draft.visitors };
        // A choice no longer on the form is chosen again
        if (!isComingFor(v.comingFor)) v.comingFor = "";
        setVisitors(v);
        setAdmission(draft.admission ?? {});
        const m = { ...EMPTY_MEETING, ...draft.meeting };
        const gone =
          (m.kind !== "" && m.kind !== "HOST" && m.kind !== "NONE") ||
          (m.kind === "HOST" && !!m.hostId && !res.hosts.some((h) => h.id === m.hostId));
        const deptGone = !!m.dept && !res.hosts.some((h) => listedDepartmentCode(h.department) === m.dept);
        setMeeting(gone || deptGone ? EMPTY_MEETING : { kind: m.kind, hostGroup: m.hostGroup, hostId: m.hostId, byDept: !!m.byDept, dept: m.dept ?? "" });
        setParent(restoreParent(draft.parent));
      }
      setForm(res);
    });
    return () => {
      cancelled = true;
    };
  }, [token, wellFormed, loadNo, showForm]);

  // Keep a draft while typing (a page reload must not lose it)
  const register: CheckInRegister | null = form?.register ?? null;
  useEffect(() => {
    if (!register || sending || !showForm) return;
    saveDraft(register, { visitors, admission, meeting, parent } satisfies Draft);
  }, [register, visitors, admission, meeting, parent, sending, showForm]);

  const hosts = useMemo(() => form?.hosts ?? [], [form]);

  // Faculty / staff grouped by department (or their title when they have none):
  // college departments first, in the usual order, then the rest A–Z
  const hostGroups = useMemo(() => {
    const keys = Array.from(new Set(hosts.map(hostGroupKey)));
    const order = (k: string) => {
      const code = listedDepartmentCode(k);
      const i = code ? DEPARTMENTS.findIndex((d) => d.code === code) : -1;
      return i >= 0 ? i : DEPARTMENTS.length;
    };
    return keys.sort((a, b) => order(a) - order(b) || a.localeCompare(b));
  }, [hosts]);
  const groupLabel = (key: string) => {
    const code = listedDepartmentCode(key);
    const dept = code ? DEPARTMENTS.find((d) => d.code === code) : undefined;
    return dept ? departmentLabel(dept, t) : t(key);
  };
  // One list of every faculty / staff member, by name (no Department step); search finds a name fast
  const groupHosts = useMemo(() => [...hosts].sort((a, b) => a.name.localeCompare(b.name)), [hosts]);

  /** "Fill another form": forget the confirmation and open an empty form */
  function fillAnother() {
    clearSentVisit();
    setVisitors(EMPTY_VISITORS);
    setAdmission({});
    setMeeting(EMPTY_MEETING);
    setParent(EMPTY_PARENT);
    setFindError(null);
    setError(null);
    setTooLate(false);
    setForm(null);
    setLoadNo((n) => n + 1);
    setSent(null);
    window.scrollTo({ top: 0 });
  }

  if (sent === undefined) return <PhoneLoading />;
  if (sent) return <VisitSent sent={sent} onAnother={fillAnother} />;

  if (loadError) {
    if (loadError === "expired" || loadError === "invalid") {
      return (
        <StateCard tone="info" icon={<QrCode />} title={loadError === "expired" ? t("This QR has expired") : t("This QR is not valid")}>
          <p>{t("Please scan the QR shown by the security officer at the gate again.")}</p>
        </StateCard>
      );
    }
    return (
      <div className="space-y-4">
        <StateCard tone="bad" icon={<RotateCcw />} title={t("Could not open the form")}>
          <p>{visitMessage(t, loadError)}</p>
        </StateCard>
        <button type="button" className={bigButtonCls} onClick={() => setLoadNo((n) => n + 1)}>
          <RotateCcw className="h-5 w-5" aria-hidden="true" />
          {t("Try again")}
        </button>
      </div>
    );
  }

  if (!form) return <PhoneLoading label={t("Opening the form…")} />;

  if (tooLate) {
    return (
      <StateCard tone="info" icon={<Clock />} title={t("This QR has expired")}>
        <p>{t("Please scan the QR shown by the security officer at the gate again.")}</p>
        <p className="text-sm">{t("What you typed is kept on this phone.")}</p>
      </StateCard>
    );
  }

  const isVisitors = form.register === "VISITORS";
  const comingFor = isComingFor(visitors.comingFor) ? visitors.comingFor : null;
  const isParent = comingFor === "PARENT";
  const setV = (patch: Partial<VisitorsValues>) => setVisitors((v) => ({ ...v, ...patch }));
  const setA = (key: string, value: string) => setAdmission((a) => ({ ...a, [key]: value }));
  /** A parent picked from the record, or typing their own details */
  const parentTyping = parent.who === "TYPED" && (!!parent.found || parent.notFound);
  /** The vehicle question shows once the rest is known (a parent: after picking Father / Mother / Guardian or typing) */
  /** A faculty member is picked for this visit: Meeting, or Other work answered "Yes, with a faculty member" */
  const needsHost = comingFor === "MEETING" || (comingFor === "OTHER" && withFaculty === "YES");
  /** Other work: the Yes / No about a faculty member is answered */
  const otherAnswered = comingFor !== "OTHER" || withFaculty !== "";
  const showVehicle = !!comingFor && (!isParent || !!parent.who) && otherAnswered && (!needsHost || meetingChosen(meeting));

  /** The answer to "How did you come?" (a kept draft: on foot, or a number already typed) */
  const cameByNow: "" | "VEHICLE" | "FOOT" = cameBy || (visitors.onFoot ? "FOOT" : visitors.vehicleNumber.trim() ? "VEHICLE" : "");

  /** What step 1 still needs (message, its box), or null when Next can go on */
  const step1Problem = ((): [string, string] | null => {
    if (!comingFor) return ["Choose what you are coming for", "v-coming"];
    const hostBox = "v-host";
    if (comingFor === "MEETING" && !meetingChosen(meeting)) return [meeting.byDept ? "Choose the department" : "Select the faculty member", hostBox];
    if (comingFor === "OTHER") {
      if (!visitors.detail.trim()) return ["Type the work", "v-detail"];
      if (!withFaculty) return ["Tell us if the work is with a faculty member", "v-with-faculty"];
      if (withFaculty === "YES" && !meetingChosen(meeting)) return [meeting.byDept ? "Choose the department" : "Select the faculty member", hostBox];
    }
    if (isParent) {
      if (!parent.found && !parentTyping) return ["Enter the student's roll number or name and tap Find", "v-roll"];
      if (!parent.who) return ["Tap Father, Mother or Guardian, or type your details", "v-parent-who"];
    }
    return null;
  })();
  function goNext() {
    setError(null);
    setBadField(null);
    if (step1Problem) {
      setError(t(step1Problem[0]));
      setBadField(step1Problem[1]);
      showField(step1Problem[1]);
      return;
    }
    setStep(2);
    requestAnimationFrame(() => window.scrollTo({ top: 0, behavior: "smooth" }));
  }

  /** "Coming for": the extra box of the other choice is cleared */
  function pickComingFor(value: string) {
    setError(null);
    setWithFaculty("");
    setStep(1);
    setVisitors((v) => (v.comingFor === value ? v : { ...v, comingFor: value, detail: "" }));
  }

  /** A parent's Find: the student by exact roll number, or by name (a few to pick from); one call per tap */
  async function findStudent() {
    if (finding) return;
    const q = searchText(parent.roll);
    setFindError(null);
    setError(null);
    if (isRollSearch(q) ? !PATTERNS.STUDENT_ROLL.test(q) : q.replace(/[^\p{L}\p{M}]/gu, "").length < 3) {
      setFindError(t(isRollSearch(q) ? "Enter a valid roll number" : "Type at least 3 letters of the student's name"));
      return;
    }
    setFinding(true);
    const res = await findVisitStudent(token, q);
    setFinding(false);
    if (res.ok) {
      const keepTyped = (p: ParentState): ParentState["who"] => (p.who === "TYPED" ? "TYPED" : "");
      if (res.students.length === 1) {
        setParent((p) => ({ roll: q, found: res.students[0], matches: [], notFound: false, who: keepTyped(p) }));
      } else {
        setParent((p) => ({ roll: q, found: null, matches: res.students, notFound: false, who: keepTyped(p) }));
      }
      return;
    }
    if (res.error === "expired" || res.error === "invalid") {
      setTooLate(true);
      return;
    }
    if (res.error === NO_STUDENT || res.error === NO_NAME) {
      setParent((p) => ({ roll: q, found: null, matches: [], notFound: true, who: p.who === "TYPED" ? "TYPED" : "" }));
    }
    setFindError(visitMessage(t, res.error));
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (sending || !form) return;
    setError(null);
    setBadField(null);
    // The message above the button, and the box it is about outlined in red and brought into view
    const fail = (message: string, field: string | null = null) => {
      if (field && STEP1_FIELDS.includes(field)) setStep(1);
      setError(t(message));
      setBadField(field);
      showField(field);
      return;
    };

    let data: Record<string, unknown>;
    let typedName: string;
    let host: VisitHost | undefined;
    let dept = "";
    if (isVisitors) {
      if (!comingFor) return fail("Choose what you are coming for", "v-coming");
      if (!cameByNow) return fail("Tell us how you came", "v-came-by");
      // (A parent found on the record: an empty number uses their saved usual vehicle)
      if (cameByNow === "VEHICLE" && !visitors.vehicleNumber.trim() && !(isParent && parent.found)) return fail("Enter the vehicle number", "v-vehicle");
      const vehicle = { vehicleNumber: visitors.onFoot ? "" : visitors.vehicleNumber.trim().toUpperCase(), onFoot: visitors.onFoot };
      const typed = { name: visitors.name.trim(), phone: visitors.phone.trim(), address: visitors.address.trim() };
      const detail = visitors.detail.trim();
      const checkTyped = (): [string, string] | null => {
        if (typed.name.length < 2) return ["Enter the full name", "v-name"];
        if (!typed.phone) return ["Enter the phone number", "v-phone"];
        if (!PHONE_RE.test(typed.phone)) return ["Enter a valid phone number (10–15 digits)", "v-phone"];
        return null;
      };
      if (isParent) {
        // The parent's details are filled in by the server from the student's record
        const typing = parentTyping;
        if (!parent.found && !typing) return fail("Enter the student's roll number or name and tap Find", "v-roll");
        if (!parent.who) return fail("Tap Father, Mother or Guardian, or type your details", "v-parent-who");
        if (typing) {
          const missing = checkTyped();
          if (missing) return fail(...missing);
        }
        const student = parent.found ? `${parent.found.studentName} (${parent.found.roll})` : searchText(parent.roll);
        const missing = missingComingForDetail(comingFor, { student });
        if (missing) return fail(missing, "v-roll");
        data = {
          comingFor,
          ...vehicle,
          ...(parent.found ? { studentRoll: parent.found.roll } : { detail: searchText(parent.roll) }),
          ...(typing ? typed : { parentWho: parent.who }),
        };
        typedName = typing ? typed.name : parent.found?.studentName ?? "";
      } else {
        host = needsHost && !meeting.byDept ? hosts.find((h) => h.id === meeting.hostId) : undefined;
        dept = needsHost && meeting.byDept ? meeting.dept ?? "" : "";
        if (comingFor === "OTHER" && !withFaculty) return fail("Tell us if the work is with a faculty member", "v-with-faculty");
        if (comingFor === "OTHER" && withFaculty === "YES" && !host && !dept) return fail(meeting.byDept ? "Choose the department" : "Select the faculty member", "v-host");
        const typedMissing = checkTyped();
        if (typedMissing) return fail(...typedMissing);
        const missing = missingComingForDetail(comingFor, { detail, hostProfileId: host?.id, hostDepartment: dept });
        if (missing) return fail(missing, comingFor === "MEETING" ? ("v-host") : "v-detail");
        const f = comingForFields(comingFor, { detail, hostProfileId: host?.id });
        data = { comingFor, detail, hostProfileId: f.hostProfileId, ...typed, ...vehicle };
        typedName = typed.name;
      }
    } else {
      for (const f of ADMISSION_REQUIRED) {
        if (!(admission[f.key] ?? "").trim()) return fail(t("{field} is required", { field: t(f.label) }), `a-${f.key}`);
      }
      for (const f of ADMISSION_FIELDS) {
        const v = (admission[f.key] ?? "").trim();
        if (f.type === "phone" && v && !PHONE_RE.test(v)) return fail(`${t(f.label)}: ${t("Enter a valid phone number (10–15 digits)")}`, `a-${f.key}`);
      }
      if (!meeting.kind && hosts.length > 0) return fail("Choose who you are meeting", "v-meeting");
      host = meeting.kind === "HOST" && !meeting.byDept ? hosts.find((h) => h.id === meeting.hostId) : undefined;
      dept = meeting.kind === "HOST" && meeting.byDept ? meeting.dept ?? "" : "";
      if (meeting.kind === "HOST" && !host && !dept) return fail(meeting.byDept ? "Choose the department" : "Choose the person you are meeting from the list", "v-host");
      data = Object.fromEntries(ADMISSION_FIELDS.map((f) => [f.key, (admission[f.key] ?? "").trim()]));
      typedName = (admission.parentName ?? "").trim();
    }

    setSending(true);
    const res = await submitVisit({ t: token, data, ...(host ? { hostProfileId: host.id } : dept ? { department: dept } : {}) });
    setSending(false);
    if (res.ok) {
      const confirmation: SentVisit = {
        register: form.register,
        // A parent found by roll number: the server answers with the student's name
        name: (typeof res.name === "string" && res.name.trim()) || typedName,
        at: typeof res.at === "string" && !Number.isNaN(Date.parse(res.at)) ? res.at : new Date().toISOString(),
        hostName: host?.name ?? (dept ? `${dept} department` : null),
        forStudent: res.forStudent === true,
      };
      saveSentVisit(confirmation);
      clearDraft(form.register);
      setSent(confirmation);
      window.scrollTo({ top: 0 });
      return;
    }
    if (res.error === "expired" || res.error === "invalid") {
      setTooLate(true);
      return;
    }
    // The server's message, with its box shown when it names one
    let field: string | null = null;
    if (!isVisitors) {
      const named = ADMISSION_FIELDS.find((f) => res.error.startsWith(f.label));
      if (named) field = `a-${named.key}`;
    } else {
      field = FIELD_OF_MESSAGE.find(([re]) => re.test(res.error))?.[1] ?? null;
      // A parent picked from the record has no name / phone / address boxes
      if (isParent && !parentTyping && field && ["v-name", "v-phone", "v-address"].includes(field)) field = null;
    }
    if (field && STEP1_FIELDS.includes(field)) setStep(1);
    setError(visitMessage(t, res.error));
    setBadField(field);
    showField(field);
  }

  /** Full name, phone and address boxes (everyone except a parent picked from the record) */
  const contactFields = (
    <div className="space-y-4">
      <StepTitle n={2} title={t("Your details")} />
      <div className="space-y-1.5">
        <label htmlFor="v-name" className={labelCls}>
          {t("Full Name")} <Star />
        </label>
        <Input
          id="v-name"
          required
          minLength={2}
          maxLength={100}
          autoComplete="name"
          autoCapitalize="words"
          icon={<UserRound className="h-4 w-4" />}
          value={visitors.name}
          onChange={(e) => setV({ name: e.target.value })}
          className="text-base"
        />
      </div>
      <div className="space-y-1.5">
        <label htmlFor="v-phone" className={labelCls}>
          {t("Phone Number")} <Star />
        </label>
        <Input
          id="v-phone"
          required
          type="tel"
          inputMode="tel"
          autoComplete="tel"
          maxLength={15}
          icon={<Phone className="h-4 w-4" />}
          value={visitors.phone}
          onChange={(e) => setV({ phone: e.target.value })}
          className="text-base"
        />
      </div>
      <div className="space-y-1.5">
        <label htmlFor="v-address" className={labelCls}>
          {t("Address / Company")}
        </label>
        <Input
          id="v-address"
          maxLength={300}
          autoComplete="street-address"
          icon={<MapPin className="h-4 w-4" />}
          value={visitors.address}
          onChange={(e) => setV({ address: e.target.value })}
          className="text-base"
        />
      </div>
    </div>
  );

  return (
    <div className="space-y-4">
      <div className="px-1">
        <h1 className="text-2xl font-semibold tracking-tight text-zinc-100">{t("Fill in your details")}</h1>
        <p className="mt-2 text-sm leading-relaxed text-zinc-400">
          {isVisitors
            ? t("Send this form. The security officer will check it at the gate.")
            : t("Send this form. The security officer will check it and take your photo at the gate.")}
        </p>
      </div>

      <Card>
        <CardContent className="p-5">
          <form
            data-look="clear"
            data-visitor=""
            noValidate
            onSubmit={handleSubmit}
            // Typing or choosing in the box that was missing clears its red outline
            onInput={(e) => badField && (e.target as HTMLElement).id === badField && setBadField(null)}
            onChange={(e) => badField && (e.target as HTMLElement).id === badField && setBadField(null)}
            className="space-y-6"
          >
            {/* The box that is missing: red outline (found by its id) */}
            {badField && (
              <style>{`#${CSS.escape(badField)}{border-color:#10b981!important;background-color:#ecfdf5!important;box-shadow:0 0 0 3px rgba(16,185,129,.3)!important}`}</style>
            )}
            {isVisitors && <StepBar step={step} />}
            {isVisitors ? (
              <>
                {step === 1 && (
                <>
                {/* "Coming for" first: the rest of the form follows from it */}
                <StepTitle n={1} title={t("Why you are here")} />
                {/* "Coming for" first: the rest of the form follows from it (the list opens right under the box) */}
                <div className="space-y-1.5">
                  <label htmlFor="v-coming" className={labelCls}>
                    {t("Coming for")} <Star />
                  </label>
                  <ThemedSelect id="v-coming" value={comingFor ?? ""} onChange={(e) => pickComingFor(e.target.value)} className={fieldCls}>
                    <option value="">{t("— Select —")}</option>
                    {COMING_FOR_KEYS.map((k) => (
                      <option key={k} value={k}>
                        {t(COMING_FOR[k].label)}
                      </option>
                    ))}
                  </ThemedSelect>
                </div>

                {isParent ? (
                  <ParentPart
                    parent={parent}
                    setParent={setParent}
                    finding={finding}
                    findError={findError}
                    onRollTyped={() => setFindError(null)}
                    onFind={() => void findStudent()}
                    contactFields={contactFields}
                  />
                ) : comingFor ? (
                  <>
                    {/* Meeting: Department, then the faculty member, and only then the visitor's own details */}
                    {comingFor === "MEETING" && (
                      <HostPicker
                        meeting={meeting}
                        setMeeting={setMeeting}
                        hostGroups={hostGroups}
                        groupLabel={groupLabel}
                        groupHosts={groupHosts}
                      />
                    )}
                    {(comingFor === "DELIVERY" || comingFor === "OTHER") && (
                      <div className="space-y-1.5">
                        <label htmlFor="v-detail" className={labelCls}>
                          {t(COMING_FOR[comingFor].detailLabel)} {comingFor === "OTHER" && <Star />}
                        </label>
                        <Input
                          id="v-detail"
                          required={comingFor === "OTHER"}
                          maxLength={150}
                          value={visitors.detail}
                          onChange={(e) => setV({ detail: e.target.value })}
                          className="text-base"
                        />
                      </div>
                    )}
                    {/* Other work: with a faculty member? Yes → Department and faculty (they are told, like a meeting) */}
                    {comingFor === "OTHER" && (
                      <div className="space-y-1.5">
                        <p className={labelCls}>
                          {t("Is the work with a faculty member?")} <Star />
                        </p>
                        <div id="v-with-faculty" role="radiogroup" tabIndex={-1} className="grid grid-cols-2 gap-2 rounded-2xl outline-none">
                          {(["YES", "NO"] as const).map((v) => {
                            const on = withFaculty === v;
                            return (
                              <button
                                key={v}
                                type="button"
                                role="radio"
                                aria-checked={on}
                                onClick={() => {
                                  setError(null);
                                  setWithFaculty(v);
                                  if (v === "NO") setMeeting((m) => ({ ...m, hostGroup: "", hostId: "", byDept: false, dept: "" }));
                                }}
                                className={cn(
                                  "h-12 rounded-2xl border-[1.5px] text-base font-semibold transition-colors",
                                  on
                                    ? // Chosen answer in blue (coral is kept for Next / Send)
                                      "border-transparent bg-gradient-to-b from-[#4f7cf0] to-[#2448c4] text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.3),0_8px_16px_-10px_rgba(36,72,196,0.75)]"
                                    : "border-zinc-500 bg-white text-zinc-200 hover:border-orange-500/60"
                                )}
                              >
                                {on ? "✓ " : ""}
                                {t(v === "YES" ? "Yes" : "No")}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    )}
                    {comingFor === "OTHER" && withFaculty === "YES" && (
                      <HostPicker meeting={meeting} setMeeting={setMeeting} hostGroups={hostGroups} groupLabel={groupLabel} groupHosts={groupHosts} />
                    )}
                  </>
                ) : null}
                </>
                )}

                {/* Step 2: the visitor's own details (a parent picked from the record has none to type) */}
                {step === 2 && !isParent && contactFields}

                {showVehicle && step === 2 && (
                  /* How they came: two answers; the number box only "With a vehicle" */
                  <div className="space-y-2.5">
                    <p className={labelCls}>
                      {t("How did you come?")} <Star />
                    </p>
                    <div id="v-came-by" role="radiogroup" tabIndex={-1} className="grid grid-cols-2 gap-2 rounded-2xl outline-none">
                      {(["VEHICLE", "FOOT"] as const).map((m) => {
                        const on = cameByNow === m;
                        const Icon = m === "VEHICLE" ? Car : Footprints;
                        return (
                          <button
                            key={m}
                            type="button"
                            role="radio"
                            aria-checked={on}
                            onClick={() => {
                              setError(null);
                              setCameBy(m);
                              setV(m === "FOOT" ? { onFoot: true } : { onFoot: false });
                            }}
                            className={cn(
                              "flex h-14 items-center justify-center gap-2 rounded-2xl border-[1.5px] px-3 text-[15px] font-semibold transition-colors",
                              on
                                ? "border-transparent bg-gradient-to-b from-[#4f7cf0] to-[#2448c4] text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.3),0_8px_16px_-10px_rgba(36,72,196,0.75)]"
                                : "border-zinc-500 bg-white text-zinc-200 hover:border-orange-500/60"
                            )}
                          >
                            <Icon className="h-5 w-5 shrink-0" aria-hidden="true" />
                            {t(m === "VEHICLE" ? "With a vehicle" : "On foot")}
                          </button>
                        );
                      })}
                    </div>
                    {cameByNow === "VEHICLE" && (
                      <div className="space-y-1.5">
                        <label htmlFor="v-vehicle" className={labelCls}>
                          {t("Vehicle Number")} <Star />
                        </label>
                        <Input
                          id="v-vehicle"
                          maxLength={30}
                          autoComplete="off"
                          autoCapitalize="characters"
                          placeholder={t("e.g. AP 39 AB 1234")}
                          icon={<Car className="h-4 w-4" />}
                          value={visitors.vehicleNumber}
                          onChange={(e) => setV({ vehicleNumber: upperLatin(e.target.value) })}
                          className="text-base"
                        />
                      </div>
                    )}
                  </div>
                )}
              </>
            ) : (
              <>
                <div className="space-y-4">
                  {ADMISSION_FIELDS.map((f) => (
                    <AdmissionField
                      key={f.key}
                      f={f}
                      value={admission[f.key] ?? ""}
                      onChange={(v) => setA(f.key, v)}
                      required={ADMISSION.required.includes(f.key)}
                    />
                  ))}
                  {/* Referral Name: the college's people as suggestions (any name can be typed) */}
                  <datalist id="v-people">
                    {hosts.map((h) => (
                      <option key={h.id} value={h.name} />
                    ))}
                  </datalist>
                </div>

                <MeetingChoice
                  meeting={meeting}
                  setMeeting={setMeeting}
                  hostGroups={hostGroups}
                  groupLabel={groupLabel}
                  groupHosts={groupHosts}
                  hasHosts={hosts.length > 0}
                />
              </>
            )}


            {isVisitors && step === 1 && !!comingFor && (
              <button type="button" className={bigButtonCls} onClick={goNext}>
                {t("Next")}
                <ArrowRight className="h-5 w-5" aria-hidden="true" />
              </button>
            )}

            {(!isVisitors || (showVehicle && step === 2)) && (
              <button type="submit" className={bigButtonCls} disabled={sending || finding}>
                {sending ? <Loader2 className="h-5 w-5 animate-spin" aria-hidden="true" /> : <Send className="h-5 w-5" aria-hidden="true" />}
                {sending ? t("Sending…") : t("Send to security")}
              </button>
            )}
            {isVisitors && step === 2 && (
              <button
                type="button"
                className={plainButtonCls}
                onClick={() => {
                  setError(null);
                  setBadField(null);
                  setStep(1);
                  requestAnimationFrame(() => window.scrollTo({ top: 0, behavior: "smooth" }));
                }}
              >
                <ArrowLeft className="h-5 w-5" aria-hidden="true" />
                {t("Back")}
              </button>
            )}
          </form>
        </CardContent>
      </Card>
    </div>
  );
}

/**
 * Parent / Guardian: the student by roll number, then which parent came. Only
 * the student's name / class and which parents are saved reach the phone.
 */
function ParentPart({
  parent,
  setParent,
  finding,
  findError,
  onRollTyped,
  onFind,
  contactFields,
}: {
  parent: ParentState;
  setParent: React.Dispatch<React.SetStateAction<ParentState>>;
  finding: boolean;
  findError: string | null;
  onRollTyped: () => void;
  onFind: () => void;
  contactFields: React.ReactNode;
}) {
  const t = useT();
  const { found } = parent;
  const typing = parent.who === "TYPED" && (!!found || parent.notFound);
  const deptCode = found?.department ? listedDepartmentCode(found.department) || found.department : null;
  const classLine = found ? [deptCode, found.year ? yearLabel(found.year, t) : null, found.roll].filter(Boolean).join(" · ") : "";
  // Father / Mother when saved; Guardian always (whoever came types their own details)
  const saved = found ? PARENT_BUTTONS.filter((b) => b.who === "GUARDIAN" || found.has[b.has]) : [];

  return (
    <div className="space-y-4">
      <div className="space-y-3 rounded-3xl border border-zinc-800 bg-zinc-950/60 p-4">
        {found ? (
          <div className="flex items-start gap-3">
            <GraduationCap className="mt-0.5 h-5 w-5 shrink-0 text-orange-500" aria-hidden="true" />
            <div className="min-w-0 flex-1">
              <p className="break-words text-base font-semibold text-zinc-100">{found.studentName}</p>
              <p className="break-words text-sm text-zinc-500">{classLine}</p>
            </div>
            <button
              type="button"
              onClick={() => setParent((p) => ({ ...p, found: null, matches: [], notFound: false, who: "" }))}
              className="h-11 shrink-0 rounded-full border border-zinc-800 bg-zinc-900 px-4 text-sm font-medium text-orange-500 hover:bg-zinc-950"
            >
              {t("Change")}
            </button>
          </div>
        ) : (
          <div className="space-y-1.5">
            <label htmlFor="v-roll" className={labelCls}>
              {t("Student's roll number or name")} <Star />
            </label>
            <div className="flex gap-2">
              <Input
                id="v-roll"
                maxLength={30}
                autoComplete="off"
                autoCapitalize="off"
                spellCheck={false}
                enterKeyHint="search"
                value={parent.roll}
                onChange={(e) => {
                  onRollTyped();
                  const v = e.target.value;
                  // Roll numbers in CAPITALS as typed; names as typed. A new search hides the old list
                  setParent((p) => ({ ...p, roll: isRollSearch(v) ? upperLatin(v) : v, matches: [] }));
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    onFind();
                  }
                }}
                className="min-w-0 flex-1 text-base"
              />
              <button
                type="button"
                onClick={onFind}
                disabled={finding}
                className="inline-flex h-12 shrink-0 items-center gap-2 rounded-2xl bg-orange-600 px-4 text-base font-medium text-white transition-colors hover:bg-orange-700 disabled:opacity-50"
              >
                {finding ? <Loader2 className="h-5 w-5 animate-spin" aria-hidden="true" /> : <Search className="h-5 w-5" aria-hidden="true" />}
                {t("Find")}
              </button>
            </div>
            {findError && (
              <p role="alert" className="rounded-2xl border-2 border-red-500 bg-red-50 px-3 py-2.5 text-base font-bold leading-snug text-red-700">
                {findError}
              </p>
            )}
            {/* A name matched several students: tap yours */}
            {!!parent.matches?.length && (
              <div className="space-y-2 pt-1">
                <p className="text-sm font-semibold text-zinc-300">{t("Tap your child's name")}</p>
                <ul className="space-y-2">
                  {parent.matches.map((m) => {
                    const dept = m.department ? listedDepartmentCode(m.department) || m.department : null;
                    const line = [dept, m.year ? yearLabel(m.year, t) : null, m.roll].filter(Boolean).join(" · ");
                    return (
                      <li key={m.roll}>
                        <button
                          type="button"
                          onClick={() => setParent((p) => ({ ...p, found: m, matches: [], notFound: false }))}
                          className="flex min-h-14 w-full items-start gap-3 rounded-2xl border-[1.5px] border-zinc-700 bg-zinc-900 px-4 py-3 text-left transition-colors hover:border-orange-500/60 active:bg-orange-500/10"
                        >
                          <GraduationCap className="mt-0.5 h-5 w-5 shrink-0 text-orange-500" aria-hidden="true" />
                          <span className="min-w-0 flex-1">
                            <span className="block break-words text-base font-semibold text-zinc-100">{m.studentName}</span>
                            <span className="block break-words text-sm text-zinc-500">{line}</span>
                          </span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              </div>
            )}
          </div>
        )}

        {found && (
          <>
            <p id="v-parent-who" className={labelCls}>
              {t("Who are you?")} <Star />
            </p>
            {saved.length > 0 && (
              <div role="radiogroup" aria-labelledby="v-parent-who" className="grid grid-cols-3 gap-2">
                {saved.map(({ who, label }) => (
                  <button
                    key={who}
                    type="button"
                    role="radio"
                    aria-checked={who === "GUARDIAN" ? typing : parent.who === who}
                    onClick={() => setParent((p) => ({ ...p, who: who === "GUARDIAN" ? "TYPED" : who }))}
                    className={chipCls(who === "GUARDIAN" ? typing : parent.who === who)}
                  >
                    {t(label)}
                  </button>
                ))}
              </div>
            )}
            {saved.length === 0 && (
              <p className="text-sm leading-relaxed text-zinc-500">{t("Your details are not saved for this student. Please type them.")}</p>
            )}
            {parent.who && parent.who !== "TYPED" && (
              <p className="text-xs leading-relaxed text-zinc-500">
                {t("Your name, mobile number and address are filled in from the student's record.")}
              </p>
            )}
          </>
        )}

        {(found || parent.notFound) && (
          <button
            type="button"
            aria-pressed={typing}
            onClick={() => setParent((p) => ({ ...p, who: "TYPED" }))}
            className={cn(
              "flex min-h-14 w-full items-center justify-center gap-2.5 rounded-2xl border-2 px-4 py-2 text-center text-base font-bold leading-snug transition-colors",
              typing
                ? "border-orange-600 bg-orange-600 text-white"
                : "border-dashed border-orange-500 bg-orange-50 text-orange-700 hover:bg-orange-100"
            )}
          >
            {typing ? <CheckCircle2 className="h-5 w-5 shrink-0" aria-hidden="true" /> : <PencilLine className="h-5 w-5 shrink-0" aria-hidden="true" />}
            {t("Not listed? Type my details")}
          </button>
        )}
      </div>

      {typing && contactFields}
    </div>
  );
}

/** One Admission Book field, as on Security's form */
function AdmissionField({
  f,
  value,
  onChange,
  required,
}: {
  f: FieldDef;
  value: string;
  onChange: (v: string) => void;
  required: boolean;
}) {
  const t = useT();
  const id = `a-${f.key}`;
  let input: React.ReactNode;
  switch (f.type) {
    case "department":
      input = <DepartmentSelect id={id} value={value} onChange={onChange} required={required} allowOther />;
      break;
    case "select":
      input = (
        <ThemedSelect id={id} value={value} required={required} onChange={(e) => onChange(e.target.value)} className={fieldCls}>
          <option value="">{t("— Select —")}</option>
          {(f.options ?? []).map((o) => (
            <option key={o} value={o}>
              {t(o)}
            </option>
          ))}
        </ThemedSelect>
      );
      break;
    case "textarea":
      input = (
        <textarea
          id={id}
          value={value}
          maxLength={1000}
          rows={3}
          required={required}
          onChange={(e) => onChange(e.target.value)}
          className={cn(fieldCls, "h-auto min-h-[96px] resize-none py-3")}
        />
      );
      break;
    case "phone":
      input = (
        <input
          id={id}
          type="tel"
          inputMode="tel"
          autoComplete={f.key === "parentMobile" ? "tel" : "off"}
          maxLength={15}
          value={value}
          required={required}
          onChange={(e) => onChange(e.target.value)}
          className={fieldCls}
        />
      );
      break;
    default:
      input = (
        <input
          id={id}
          type="text"
          maxLength={200}
          value={value}
          list={f.type === "person" ? "v-people" : undefined}
          autoComplete={f.key === "parentName" ? "name" : "off"}
          autoCapitalize={f.type === "person" || f.key === "parentName" ? "words" : undefined}
          required={required}
          onChange={(e) => onChange(e.target.value)}
          className={fieldCls}
        />
      );
  }
  return (
    <div className="space-y-1.5">
      <label htmlFor={id} className={labelCls}>
        {t(f.label)} {required && <span className="text-orange-500">*</span>}
      </label>
      {input}
      {f.quickValues?.length ? <QuickValueChips values={f.quickValues} value={value} onChange={onChange} /> : null}
      {f.hint && <p className="text-xs text-zinc-500">{t(f.hint)}</p>}
    </div>
  );
}

/** Meeting a faculty member (Visitors Book): Department → name */
function HostPicker({
  meeting,
  setMeeting,
  hostGroups,
  groupLabel,
  groupHosts,
}: {
  meeting: Meeting;
  setMeeting: React.Dispatch<React.SetStateAction<Meeting>>;
  hostGroups: string[];
  groupLabel: (key: string) => string;
  groupHosts: VisitHost[];
}) {
  const t = useT();
  void hostGroups;
  void groupLabel;
  return (
    <div className="space-y-1.5">
      <label htmlFor="v-host" className={labelCls}>
        {t("Select faculty")} <Star />
      </label>
      <HostSelect meeting={meeting} setMeeting={setMeeting} hosts={groupHosts} kindHost />
    </div>
  );
}

/** The faculty / staff member: one searchable list of names (name — designation) */
function HostSelect({
  meeting,
  setMeeting,
  hosts,
  kindHost = false,
  allowDept = true,
}: {
  meeting: Meeting;
  setMeeting: React.Dispatch<React.SetStateAction<Meeting>>;
  hosts: VisitHost[];
  kindHost?: boolean;
  /** Offer "Don't know whom to meet? Choose the department" */
  allowDept?: boolean;
}) {
  const t = useT();
  // Departments that have at least one person to meet, in the usual order
  const depts = useMemo(() => {
    const codes = new Set(hosts.map((h) => listedDepartmentCode(h.department)).filter(Boolean));
    return DEPARTMENTS.filter((d) => codes.has(d.code));
  }, [hosts]);

  if (meeting.byDept && allowDept) {
    return (
      <div className="space-y-2">
        <ThemedSelect
          id="v-host"
          value={meeting.dept ?? ""}
          clearable
          onChange={(e) => setMeeting((m) => ({ ...m, ...(kindHost ? { kind: "HOST" as const } : {}), hostGroup: "", hostId: "", byDept: true, dept: e.target.value }))}
          className={fieldCls}
        >
          <option value="">{t("— Select —")}</option>
          {depts.map((d) => (
            <option key={d.code} value={d.code} data-badge={d.code} data-badge-class={departmentBadgeClass(d.code)}>
              {departmentLabel(d, t)}
            </option>
          ))}
        </ThemedSelect>
        <button
          type="button"
          onClick={() => setMeeting((m) => ({ ...m, byDept: false, dept: "" }))}
          className="min-h-11 text-left text-sm font-semibold text-orange-500 underline-offset-2 hover:underline"
        >
          {t("Choose a person instead")}
        </button>
      </div>
    );
  }
  return (
    <div className="space-y-2">
      <ThemedSelect
        id="v-host"
        value={meeting.hostId}
        clearable
        onChange={(e) => {
          const h = hosts.find((x) => x.id === e.target.value);
          setMeeting((m) => ({ ...m, ...(kindHost ? { kind: "HOST" as const } : {}), hostGroup: h ? hostGroupKey(h) : "", hostId: e.target.value, byDept: false, dept: "" }));
        }}
        className={fieldCls}
      >
        <option value="">{t("— Select —")}</option>
        {hosts.map((h) => {
          const code = listedDepartmentCode(h.department);
          return (
            <option key={h.id} value={h.id} {...(code ? { "data-badge": code, "data-badge-class": departmentBadgeClass(code) } : {})}>
              {h.title ? `${h.name} — ${t(h.title)}` : h.name}
            </option>
          );
        })}
      </ThemedSelect>
      {allowDept && depts.length > 0 && (
        <button
          type="button"
          onClick={() => setMeeting((m) => ({ ...m, ...(kindHost ? { kind: "HOST" as const } : {}), hostGroup: "", hostId: "", byDept: true, dept: "" }))}
          className="min-h-11 text-left text-sm font-semibold text-orange-500 underline-offset-2 hover:underline"
        >
          {t("Don't know whom to meet? Choose the department")}
        </button>
      )}
    </div>
  );
}

/** "Who are you meeting?": faculty / staff (Department → name) or nobody specific */
function MeetingChoice({
  meeting,
  setMeeting,
  hostGroups,
  groupLabel,
  groupHosts,
  hasHosts,
}: {
  meeting: Meeting;
  setMeeting: React.Dispatch<React.SetStateAction<Meeting>>;
  hostGroups: string[];
  groupLabel: (key: string) => string;
  groupHosts: VisitHost[];
  hasHosts: boolean;
}) {
  const t = useT();
  const choices = [
    hasHosts && { kind: "HOST" as const, icon: UserRound, label: t("Faculty / staff") },
    { kind: "NONE" as const, icon: Users, label: t("Nobody specific") },
  ].filter(Boolean) as { kind: Meeting["kind"]; icon: typeof Users; label: string }[];

  return (
    <div className="space-y-3 rounded-3xl border border-zinc-800 bg-zinc-950/60 p-4">
      <p id="v-meeting" className={cn(labelCls, "flex items-center gap-1.5")}>
        <KeyRound className="h-4 w-4 text-orange-500" aria-hidden="true" />
        {t("Who are you meeting?")} {hasHosts && <span className="text-orange-500">*</span>}
      </p>
      <div role="radiogroup" aria-labelledby="v-meeting" className="grid grid-cols-1 gap-2">
        {choices.map(({ kind, icon: Icon, label }) => (
          <button
            key={kind}
            type="button"
            role="radio"
            aria-checked={meeting.kind === kind}
            onClick={() => setMeeting((m) => ({ ...m, kind }))}
            className={cn(chipCls(meeting.kind === kind), "justify-start gap-3 px-4 text-left text-base")}
          >
            <Icon className="h-5 w-5 shrink-0" aria-hidden="true" />
            {label}
          </button>
        ))}
      </div>

      {meeting.kind === "HOST" && (
        <div className="space-y-1.5 pt-1">
          <label htmlFor="v-host" className={labelCls}>
            {t("Name")}
          </label>
          <HostSelect meeting={meeting} setMeeting={setMeeting} hosts={groupHosts} />
        </div>
      )}

      {meeting.kind === "NONE" && (
        <p className="text-xs leading-relaxed text-zinc-500">{t("When you leave, the security officer will mark your exit.")}</p>
      )}
    </div>
  );
}
