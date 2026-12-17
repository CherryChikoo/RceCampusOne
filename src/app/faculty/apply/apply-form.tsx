"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { ArrowLeft, ArrowRight, Briefcase, Building2, CalendarDays, CheckCircle2, CalendarRange, ClipboardList, Check, Clock, Moon, Pencil, ScanLine, SlidersHorizontal, Sun, LogIn, LogOut, MapPin, Home, Send, Siren, UserCheck } from "lucide-react";
import { useT } from "@/components/providers/language-provider";
import { Banner } from "@/components/ui/banner";
import { Button } from "@/components/ui/button";
import { DateField } from "@/components/ui/date-field";
import { Textarea } from "@/components/ui/primitives";
import { Time12Input } from "@/components/ui/time-field";
import { ThemedSelect } from "@/components/ui/themed-select";
import { createFacultyPermissionRequest } from "@/server/actions/faculty-permissions";
import { FACULTY_REQUEST_TYPES, facultyRequestDays } from "@/lib/registers/definitions";
import { istDateString, istDateTime, istDateToInstant } from "@/lib/time/ist";
import { overlappingPass, passWindow } from "@/lib/passes/faculty-trips";
import { facultyRequestTypeLabel } from "@/lib/registers/definitions";
import { facultyWindowText } from "@/lib/passes/faculty-window";
import { nextIstTime } from "@/lib/time/parse-time";
import { PERMISSION_MINUTES, type HalfDayTimings } from "@/lib/passes/faculty-window";
import { useAppStore } from "@/stores/app-store";
import { actionErrorMessage } from "@/lib/deployment";
import { cn } from "@/lib/utils";
import { Cell, type FacultyApproverOptions } from "./parts";

/** "HH:mm" → minutes since midnight */
function toMinutes(hm: string): number {
  return Number(hm.slice(0, 2)) * 60 + Number(hm.slice(3));
}

/** "HH:mm" moved by n minutes, kept inside the day */
function addHm(hm: string, n: number): string {
  const m = Math.max(0, Math.min(23 * 60 + 59, Number(hm.slice(0, 2)) * 60 + Number(hm.slice(3)) + n));
  return `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
}

const LABEL = "mb-1.5 block text-[14px] font-semibold text-zinc-200";
const INPUT = "h-12 sm:h-12 w-full rounded-2xl! text-[15px] font-semibold text-zinc-100";

function SectionTitle({ icon, children }: { icon: ReactNode; children: ReactNode }) {
  return (
    <h2 className="flex items-center gap-2.5 text-base font-semibold text-zinc-100">
      <span className="icon-tile flex h-8 w-8 shrink-0 items-center justify-center rounded-xl [&>svg]:h-4 [&>svg]:w-4">{icon}</span>
      {children}
    </h2>
  );
}

/**
 * Faculty choose who approves their pass: their department HOD, the Dean,
 * Both (both must approve) or the Principal. An HOD's own pass always goes to the Dean.
 */
function ApproverChoice({ options }: { options: FacultyApproverOptions | undefined }) {
  const t = useT();
  const choices = options?.canChoose
    ? [
        { value: "HOD", label: t("Head of the Department (HOD)"), detail: options.hod?.name ?? t("Not assigned"), available: !!options.hod },
        { value: "DEAN", label: t("Dean"), detail: options.dean?.name ?? t("Not assigned"), available: !!options.dean },
        {
          value: "BOTH",
          label: t("HOD and Dean"),
          detail: options.hod && options.dean ? `${options.hod.name} and ${options.dean.name} · ${t("approval from both required")}` : t("Not assigned"),
          available: !!options.hod && !!options.dean,
        },
        { value: "PRINCIPAL", label: t("Principal"), detail: options.principal?.name ?? t("Not assigned"), available: !!options.principal },
      ]
    : [];
  const firstAvailable = choices.find((c) => c.available)?.value ?? "";
  const [choice, setChoice] = useState<string>(firstAvailable);

  useEffect(() => {
    if (!choices.some((c) => c.value === choice && c.available)) setChoice(firstAvailable);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [firstAvailable]);

  if (!options) return null;

  if (!options.canChoose) {
    return (
      <div className="flex min-h-14 items-center justify-between gap-3 rounded-2xl bg-zinc-950 px-4 py-3">
        <span className="min-w-0 truncate text-[15px] font-semibold text-zinc-100">{options.dean?.name ?? t("No Dean available")}</span>
        <span className="shrink-0 rounded-full bg-orange-500/10 px-3 py-1 text-[13px] font-semibold text-orange-700">{t("Dean")}</span>
      </div>
    );
  }

  return (
    <fieldset className="min-w-0">
      <legend className="sr-only">{t("Request approval from")}</legend>
      <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-1">
        {choices.map((c) => (
          <label
            key={c.value}
            className={cn(
              "flex min-h-16 min-w-0 flex-col justify-center gap-0.5 rounded-2xl border bg-white px-4 py-3 transition-[border-color]",
              !c.available
                ? "cursor-not-allowed border-zinc-800 opacity-50"
                : choice === c.value
                ? "cursor-pointer border-orange-500/70 shadow-[0_0_0_3px_rgba(255,99,74,0.16),0_10px_22px_-16px_rgba(207,62,37,0.6)]"
                : "cursor-pointer border-orange-500/15 hover:border-orange-500/40"
            )}
          >
            <span className="flex items-center gap-2.5">
              <input
                type="radio"
                name="approverChoice"
                value={c.value}
                checked={choice === c.value}
                disabled={!c.available}
                onChange={() => setChoice(c.value)}
                required
                className="h-4 w-4 shrink-0 accent-[#f2492f]"
              />
              <span className="text-[15px] font-semibold text-zinc-100">{c.label}</span>
            </span>
            <span className="break-words pl-[26px] text-[14px] font-medium leading-snug text-zinc-500">{c.detail}</span>
          </label>
        ))}
      </div>
      {!firstAvailable && <p className="mt-2 text-sm font-medium text-red-600">{t("No HOD, Dean or Principal is available. Contact the administrator.")}</p>}
    </fieldset>
  );
}

/** The request form: Exit / Entry switch, request type, dates, approver, reason, note. Calls onSubmitted after the server accepts it. */
export function ApplyForm({ onSubmitted, halfDay }: { onSubmitted: (r: { permissionId?: string; emergency?: boolean }) => void; halfDay: HalfDayTimings }) {
  const t = useT();
  const approverOptions = useAppStore((s) => s.data.approverOptions) as FacultyApproverOptions | undefined;
  const userName = useAppStore((s) => s.user?.name) ?? "";
  const facultyInfo = useAppStore((s) => (s.data.dashboard as any)?.faculty) as { designation?: string | null; department?: string | null } | undefined;

  const [type, setType] = useState<"EXIT" | "ENTRY">("EXIT");
  const [requestType, setRequestType] = useState<string>("ONE_HOUR");
  const [startDate, setStartDate] = useState<string>(() => istDateString());
  const [endDate, setEndDate] = useState<string>("");
  // Permission: the time they go out / come in. Half-Day CL: which half. OD: one day or several.
  const [startTime, setStartTime] = useState<string>("");
  const [session, setSession] = useState<"MORNING" | "AFTERNOON" | "CUSTOM">("AFTERNOON");
  // OD end time (last day), and Custom half-day start / end
  const [endTime, setEndTime] = useState<string>("17:00");
  const [customStart, setCustomStart] = useState<string>(halfDay.afternoonStart);
  const [customEnd, setCustomEnd] = useState<string>(halfDay.afternoonEnd);
  // College hours (Admin's timings): the Morning start to the Afternoon end
  const collegeOpen = halfDay.morningStart;
  const collegeClose = halfDay.afternoonEnd;
  // Custom half day out: back after a full half day (Admin's afternoon length), or not at all if that passes college close
  const halfDayBack = (leave: string) => {
    const len = toMinutes(halfDay.afternoonEnd) - toMinutes(halfDay.afternoonStart);
    const back = addHm(leave, len > 0 ? len : 240);
    return back >= collegeClose ? collegeClose : back;
  };
  const [odSeveral, setOdSeveral] = useState(false);
  // Two steps: 1 = the request (type, dates, times) · 2 = reason, note and approver
  const [step, setStep] = useState<1 | 2>(1);
  const [stepDir, setStepDir] = useState<"next" | "back" | null>(null);
  const formRef = useRef<HTMLFormElement>(null);
  const step1Ref = useRef<HTMLDivElement>(null);
  // Full / Multiple-Day CL starting today: in college now (leaving with the pass) or not coming in
  const [whereNow, setWhereNow] = useState<"" | "IN_COLLEGE" | "AWAY">("");
  const [loading, setLoading] = useState(false);
  // Emergency: the same pass, no approval — the QR is made at once and the HOD, Dean and Principal are told
  const [emergency, setEmergency] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Campus date (IST): the same on server and client
  const [today, setToday] = useState(() => istDateString());
  useEffect(() => {
    const interval = setInterval(() => setToday(istDateString()), 60000);
    return () => clearInterval(interval);
  }, []);

  const isOd = requestType === "OD";
  const isPermission = requestType === "ONE_HOUR";
  const isHalfDay = requestType === "HALF_DAY_CL";
  // Full-Day / Multiple-Day CL: leave, not a trip (always an Exit pass, no Exit / Entry switch)
  const isLeave = requestType === "FULL_DAY_CL" || requestType === "MULTI_DAY_CL";
  const direction: "EXIT" | "ENTRY" = isLeave ? "EXIT" : type;
  const askWhere = isLeave && startDate === today;
  // Half-Day CL custom: Entry = arrival time only; Exit = leave time and back time, inside college hours
  const customOutside =
    isHalfDay &&
    session === "CUSTOM" &&
    (type === "ENTRY"
      ? !!customEnd && (customEnd <= collegeOpen || customEnd >= collegeClose)
      : !!customStart && !!customEnd && (customStart < collegeOpen || customEnd > collegeClose));
  // Custom half day going out: Back by must come after Leave at
  const customOrder = isHalfDay && session === "CUSTOM" && type === "EXIT" && !!customStart && !!customEnd && customEnd <= customStart;
  const isMultiDay = requestType === "MULTI_DAY_CL" || (isOd && odSeveral);
  const days = facultyRequestDays(requestType, startDate, isMultiDay ? endDate || startDate : startDate);
  // The time shown to the faculty: Permission window, or the chosen half of the day
  const clock12 = (hhmm: string) => {
    const [h, m] = hhmm.split(":").map(Number);
    return `${h % 12 || 12}:${String(m).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}`;
  };
  const backByMinutes = startTime ? Number(startTime.slice(0, 2)) * 60 + Number(startTime.slice(3)) + PERMISSION_MINUTES : null;
  // The hour ends at / after the college end time (Admin's afternoon end): no return needed that day
  const collegeEndMinutes = Number(halfDay.afternoonEnd.slice(0, 2)) * 60 + Number(halfDay.afternoonEnd.slice(3));
  const collegeStartMinutes = Number(collegeOpen.slice(0, 2)) * 60 + Number(collegeOpen.slice(3));
  const noReturn = type === "EXIT" && backByMinutes !== null && (backByMinutes >= collegeEndMinutes || backByMinutes < collegeStartMinutes);
  const backBy =
    backByMinutes === null || backByMinutes >= 24 * 60
      ? ""
      : clock12(`${String(Math.floor(backByMinutes / 60)).padStart(2, "0")}:${String(backByMinutes % 60).padStart(2, "0")}`);
  // Half-Day CL follows the switch: Entry = the morning off (come in later), Exit = the afternoon off (leave early)
  const sessions: { value: "MORNING" | "AFTERNOON" | "CUSTOM"; label: string; icon: ReactNode; range: string }[] =
    type === "ENTRY"
      ? [
          { value: "MORNING", label: t("Morning off"), icon: <Sun className="h-5 w-5" />, range: t("Come in at {time}", { time: clock12(halfDay.morningEnd) }) },
          { value: "CUSTOM", label: t("Custom"), icon: <SlidersHorizontal className="h-5 w-5" />, range: customEnd ? t("Come in at {time}", { time: clock12(customEnd) }) : "—" },
        ]
      : [
          { value: "AFTERNOON", label: t("Afternoon off"), icon: <Moon className="h-5 w-5" />, range: t("Leave at {time}", { time: clock12(halfDay.afternoonStart) }) },
          { value: "CUSTOM", label: t("Custom"), icon: <SlidersHorizontal className="h-5 w-5" />, range: customStart && customEnd ? `${clock12(customStart)} – ${clock12(customEnd)}` : "—" },
        ];
  // The switch moved: a Morning / Afternoon choice follows it (Custom stays Custom)
  const [sessionFor, setSessionFor] = useState(type);
  if (sessionFor !== type) {
    setSessionFor(type);
    if (session !== "CUSTOM") setSession(type === "ENTRY" ? "MORNING" : "AFTERNOON");
    if (type === "ENTRY" && customEnd >= collegeClose) setCustomEnd(halfDay.morningEnd);
    // Back to going out: an end at or before the leave time (left from Coming in late) goes back to the afternoon end
    if (type === "EXIT" && (!customEnd || customEnd <= customStart)) setCustomEnd(halfDay.afternoonEnd);
  }
  // What happens at the gate for the request as filled in now (the same rule as the server: see facultyNeedsReturn)
  const toMin = (hm: string) => (hm ? Number(hm.slice(0, 2)) * 60 + Number(hm.slice(3)) : NaN);
  const insideHours = (min: number) => min >= collegeStartMinutes && min < collegeEndMinutes;
  const closeText = clock12(collegeClose);
  const twoScans = (leaveAt: string, back: string): ScanPlan => ({
    kind: "TWO",
    title: t("Two scans: exit and return"),
    detail: t("Show your QR at the gate when you leave, and again when you come back."),
    steps: [
      { icon: "OUT", text: leaveAt ? t("Exit scan at {time}", { time: leaveAt }) : t("Exit scan when you leave") },
      { icon: "IN", text: t("Return scan by {time}", { time: back }) },
    ],
  });
  const oneExit = (detail: string): ScanPlan => ({ kind: "ONE_EXIT", title: t("One exit scan only"), detail, steps: [] });
  const oneEntry = (at: string): ScanPlan => ({
    kind: "ENTRY",
    title: t("One entry scan"),
    detail: at ? t("Come in at {time} and show your QR at the gate. Nothing else to scan.", { time: at }) : t("Show your QR at the gate when you come in. Nothing else to scan."),
    steps: [],
  });
  let scanPlan: ScanPlan | null = null;
  if (isLeave && askWhere && whereNow === "IN_COLLEGE") {
    scanPlan = { kind: "LEAVE", title: t("One exit scan only"), detail: t("Show your QR at the gate as you leave. No return scan."), steps: [] };
  } else if (isLeave && askWhere && whereNow === "AWAY") {
    scanPlan = { kind: "LEAVE", title: t("No scan needed"), detail: t("You are not in college today, so there is nothing to scan at the gate."), steps: [] };
  } else if (isLeave) {
    scanPlan = {
      kind: "LEAVE",
      title: t("No return scan"),
      detail: t("If you are in college when your leave starts, show your QR at the gate as you leave (one scan). Not coming in? No scan is needed."),
      steps: [],
    };
  } else if (isPermission) {
    if (type === "ENTRY") scanPlan = oneEntry(startTime ? clock12(startTime) : "");
    else if (backByMinutes !== null)
      scanPlan = noReturn
        ? oneExit(
            backBy
              ? t("Your hour ends at {back}, after college closes at {close}. No return scan needed.", { back: backBy, close: closeText })
              : t("Your hour ends after college closes at {close}. No return scan needed.", { close: closeText })
          )
        : { ...twoScans(startTime ? clock12(startTime) : "", backBy), detail: t("Your 1 hour counts from the exit scan.") };
  } else if (isHalfDay) {
    if (type === "ENTRY") scanPlan = oneEntry(clock12(session === "CUSTOM" ? customEnd || halfDay.morningEnd : halfDay.morningEnd));
    else if (session === "CUSTOM" && customStart && customEnd && insideHours(toMin(customEnd)))
      scanPlan = twoScans(clock12(customStart), clock12(customEnd));
    else
      scanPlan = oneExit(
        t("You leave at {time} and are off until college closes at {close}. No return scan needed.", {
          time: clock12(session === "CUSTOM" && customStart ? customStart : halfDay.afternoonStart),
          close: closeText,
        })
      );
  } else if (isOd && startTime && endTime) {
    if (type === "ENTRY") scanPlan = oneEntry(clock12(endTime));
    else if (insideHours(toMin(endTime))) scanPlan = twoScans(clock12(startTime), isMultiDay && endDate ? `${clock12(endTime)} · ${endDate.split("-").reverse().slice(0, 2).join("/")}` : clock12(endTime));
    else scanPlan = oneExit(t("You come back at {back}, after college closes at {close}. No return scan needed.", { back: clock12(endTime), close: closeText }));
  }

  // Pre-fill the time. Permission going out: the next quarter hour. Coming in late: one hour after
  // college opens (or the next quarter hour if that has already passed today); they can change it.
  function prefillTime(): string {
    if (!isPermission) return startTime || nextIstTime(15);
    if (type === "EXIT") return nextIstTime(15);
    const [h, m] = collegeOpen.split(":").map(Number);
    const lateMin = Math.min(h * 60 + m + PERMISSION_MINUTES, 23 * 60 + 45);
    const late = `${String(Math.floor(lateMin / 60)).padStart(2, "0")}:${String(lateMin % 60).padStart(2, "0")}`;
    return startDate === istDateString() && late <= nextIstTime(1) ? nextIstTime(15) : late;
  }
  // Only when the request / direction / date changes. The first fill waits for the browser (the
  // server's clock would not match); later changes fill in the SAME render as the switch, so the
  // Back by box and the gate card change once (an effect drew them with the old time first: a flash)
  const prefillKey = `${isPermission}|${type}|${startDate}`;
  const [prefilledFor, setPrefilledFor] = useState<string | null>(null);
  if (prefilledFor !== null && prefilledFor !== prefillKey) {
    setPrefilledFor(prefillKey);
    setStartTime(prefillTime());
  }
  useEffect(() => {
    setPrefilledFor(prefillKey);
    setStartTime(prefillTime());
    // First fill only (on the browser)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Step 2 recap of step 1, as small labelled cells
  const shortDate = (d: string) => (d ? new Date(`${d}T00:00:00`).toLocaleDateString("en-IN", { day: "numeric", month: "short" }) : "");
  const recapTime = isPermission
    ? startTime
      ? type === "ENTRY"
        ? clock12(startTime)
        : noReturn || !backBy
          ? `${clock12(startTime)} · ${t("No return")}`
          : `${clock12(startTime)} – ${backBy}`
      : ""
    : isHalfDay
      ? (() => {
          const o = sessions.find((x) => x.value === session);
          return o ? `${o.label} · ${o.range}` : "";
        })()
      : isOd && startTime && endTime
        ? `${clock12(startTime)} – ${clock12(endTime)}`
        : "";
  const recap: { key: string; icon: ReactNode; label: string; value: string }[] = [
    { key: "type", icon: <ClipboardList />, label: t("Request Type"), value: t(FACULTY_REQUEST_TYPES.find((o) => o.value === requestType)?.label ?? requestType) },
    { key: "date", icon: <CalendarDays />, label: isMultiDay ? t("Dates") : t("Date"), value: isMultiDay && endDate ? `${shortDate(startDate)} – ${shortDate(endDate)}` : shortDate(startDate) },
    { key: "time", icon: <Clock />, label: t("Time"), value: recapTime },
    isLeave
      ? { key: "where", icon: <MapPin />, label: t("Where now"), value: whereNow === "IN_COLLEGE" ? t("In college") : whereNow === "AWAY" ? t("Not in college") : "" }
      : { key: "dir", icon: type === "EXIT" ? <LogOut /> : <LogIn />, label: t("Direction"), value: type === "EXIT" ? t("Going out") : t("Coming in late") },
  ].filter((x) => x.value);

  // Problems the server would refuse, caught on step 1 (so nobody finds out only after step 2)
  const nowHm = nextIstTime(1);
  const odOrder = isOd && !isMultiDay && !!startTime && !!endTime && endTime <= startTime;
  const permPast = isPermission && startDate === today && !!startTime && startTime < addHm(nowHm, -6);
  const permLate = isPermission && type === "EXIT" && !!startTime && startTime > "23:00";
  // Coming in late: the arrival is within college hours (before it opens needs no pass; after it closes is not "late")
  const permArriveOutside = isPermission && type === "ENTRY" && !!startTime && (startTime <= collegeOpen || startTime > collegeClose);
  const step1Hint =
    askWhere && !whereNow
      ? t("Choose where you are now to continue.")
      : isMultiDay && !endDate
        ? t("Choose the end date to continue.")
        : odOrder
          ? t("The end time must be after the start time.")
          : permPast
            ? t("That time has already passed. Choose a later time.")
            : permLate
              ? t("The hour must end within the day. Choose 11:00 PM or earlier.")
              : permArriveOutside
                ? t("Choose an arrival time within college hours ({open} – {close}).", { open: clock12(collegeOpen), close: clock12(collegeClose) })
                : "";
  // Step 1 filled: only then can they go to step 2 (Back is always open)
  // Inside the time of a pass they already have (waiting, approved or out on) — not allowed; starting when it ends is fine
  const myPasses = useAppStore((s) => s.data.myPasses) as any[] | undefined;
  const coveredBy = (() => {
    if (!startDate || !myPasses?.length) return null;
    const at = (d: string, hm: string) => (hm ? istDateTime(d, hm) : null);
    let exit: Date | null = null;
    let back: Date | null = null;
    if (isPermission) exit = at(startDate, startTime);
    else if (isHalfDay) {
      if (session === "MORNING") [exit, back] = [at(startDate, halfDay.morningStart), at(startDate, halfDay.morningEnd)];
      else if (session === "AFTERNOON") [exit, back] = [at(startDate, halfDay.afternoonStart), at(startDate, halfDay.afternoonEnd)];
      else [exit, back] = type === "ENTRY" ? [at(startDate, collegeOpen), at(startDate, customEnd)] : [at(startDate, customStart), at(startDate, customEnd)];
    } else if (isOd) [exit, back] = [at(startDate, startTime), at(isMultiDay ? endDate || startDate : startDate, endTime)];
    const win = passWindow({
      id: "new",
      requestType,
      type: direction,
      exitDate: istDateToInstant(startDate),
      endDate: isMultiDay && endDate ? istDateToInstant(endDate) : null,
      expectedExit: exit,
      expectedReturn: back,
    });
    if (!win) return null;
    const open = myPasses.filter(
      (p) => p.facultyId !== null && (p.status === "PENDING" || p.status === "APPROVED" || (p.status === "EXITED" && !(p.movements ?? []).some((m: any) => m.type === "ENTRY")))
    );
    return overlappingPass(open, win);
  })();
  const coveredText = coveredBy
    ? t("Your {type} ({when}) already covers part of this time. Start at or after it ends.", { type: t(facultyRequestTypeLabel(coveredBy.requestType) || "Pass"), when: facultyWindowText(coveredBy) || "" })
    : null;

  const step1Ready =
    !coveredBy &&
    !odOrder &&
    !permPast &&
    !permLate &&
    !permArriveOutside &&
    !!requestType &&
    !!startDate &&
    (!isPermission || !!startTime) &&
    (!isMultiDay || (!!endDate && (requestType === "MULTI_DAY_CL" ? endDate > startDate : endDate >= startDate))) &&
    (!isOd || (!!startTime && !!endTime)) &&
    (!isHalfDay || session !== "CUSTOM" || (!!customEnd && (type === "ENTRY" || !!customStart) && !customOutside && !customOrder)) &&
    (!askWhere || !!whereNow);

  // Move between the steps; Next checks step 1 first (its fields stay in the form, only hidden)
  function goStep(n: 1 | 2) {
    if (n === 2) {
      if (!step1Ready && !(askWhere && !whereNow)) return;
      if (askWhere && !whereNow) {
        setError("Choose where you are now: in college or not in college today.");
        return;
      }
      if (customOutside || customOrder) return;
      const bad = step1Ref.current?.querySelector<HTMLInputElement>(":invalid");
      if (bad) {
        bad.reportValidity();
        return;
      }
    }
    setError(null);
    if (n !== step) {
      setStepDir(n === 2 ? "next" : "back");
      setStep(n);
    }
    if ((formRef.current?.getBoundingClientRect().top ?? 0) < 0) formRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  async function handleSubmit(formData: FormData) {
    if (askWhere && !whereNow) {
      setError("Choose where you are now: in college or not in college today.");
      goStep(1);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const result = await createFacultyPermissionRequest(formData, direction);
      if (result?.error) {
        setError(result.error);
        // Reload so the screen does not keep stale data
        useAppStore.getState().refresh(true);
      } else if (result?.success) {
        // Refresh the store so the new pass is loaded into myPasses
        useAppStore.getState().refresh(true);
        onSubmitted({ permissionId: "permissionId" in result ? (result.permissionId as string) : undefined, emergency: "emergency" in result && !!result.emergency });
      }
    } catch (err) {
      setError(actionErrorMessage(err, t("Something went wrong. Please try again.")));
    } finally {
      setLoading(false);
    }
  }

  return (
    <form
      // Not a form action: React resets action forms after submit, which would
      // wipe what was typed when the request is refused.
      ref={formRef}
      onSubmit={(e) => {
        e.preventDefault();
        if (step === 1) goStep(2);
        else void handleSubmit(new FormData(e.currentTarget));
      }}
      className="scroll-mt-24 space-y-4 sm:space-y-5"
    >
      <StepBar step={step} onPick={goStep} nextReady={step1Ready} />

      {error && (
        <Banner tone="error" onClose={() => setError(null)}>
          {t(error)}
        </Banner>
      )}

      <div className="grid grid-cols-1 gap-4 sm:gap-5 lg:grid-flow-row-dense lg:grid-cols-5 lg:grid-rows-[auto_1fr]">
      {/* Step 1: the request. Hidden (not removed) on step 2 so its fields still submit */}
      <div ref={step1Ref} className={step === 1 ? "contents" : "hidden"}>

      {/* Left column on laptops: who is asking, then what happens at the gate */}
      <div className={cn("hidden self-start space-y-5 sm:block lg:col-span-2", stepDir === "back" && "step-enter-back")}>
      <section className="glass-card rounded-3xl p-4 sm:p-6">
        <SectionTitle icon={<Briefcase />}>{t("Faculty")}</SectionTitle>
        <div className="mt-4 flex items-center gap-3.5">
          <span className="icon-tile flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl text-xl font-semibold">{(userName || "F").charAt(0).toUpperCase()}</span>
          <p className="min-w-0 break-words text-xl font-semibold leading-snug text-zinc-100">{userName || "—"}</p>
        </div>
        <dl className="mt-4 grid grid-cols-2 gap-2 sm:gap-3">
          <Cell icon={<UserCheck />} label={t("Designation")} value={facultyInfo?.designation ?? ""} />
          <Cell icon={<Building2 />} label={t("Department")} value={facultyInfo?.department ?? ""} />
        </dl>
      </section>
      <div className="hidden lg:block">
        <ScanPlanCard plan={scanPlan} />
      </div>
      </div>

      {/* The request itself */}
      <section className={cn("glass-card space-y-5 rounded-3xl p-4 sm:p-6 lg:col-span-3 lg:row-span-2", stepDir === "back" && "step-enter-back step-delay")}>
        <SectionTitle icon={<ClipboardList />}>{t("Request details")}</SectionTitle>

        {/* Type and start date side by side: a shorter card */}
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div className="min-w-0">
          <label htmlFor="requestType" className={LABEL}>
            {t("Request Type")} *
          </label>
          <ThemedSelect id="requestType" name="requestType" value={requestType} onChange={(e) => setRequestType(e.target.value)} required className="h-12 rounded-2xl! border-[1.5px]! border-[#ff9a88]! bg-[#fff1ed]! px-4 text-[15px] font-semibold text-[#b8321f]! shadow-[0_8px_18px_-14px_rgba(210,52,32,0.55)] hover:border-[#ff634a]!">
            {FACULTY_REQUEST_TYPES.map((o) => (
              <option key={o.value} value={o.value}>
                {t(o.label)}
              </option>
            ))}
          </ThemedSelect>
        </div>
          <div className="min-w-0">
            <label htmlFor="startDate" className={LABEL}>
              {t("Start Date")} *
            </label>
            <DateField id="startDate" name="startDate" value={startDate} min={today} onChange={(e) => setStartDate(e.target.value)} required className={INPUT} />
          </div>
        </div>

        {/* After the type: going out or coming in late (only where both make sense) */}
        {isLeave && askWhere ? (
          <div role="radiogroup" aria-label={t("Where are you now?")}>
            <p className={LABEL}>{t("Where are you now?")} *</p>
            <input type="hidden" name="whereNow" value={whereNow} />
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 sm:gap-3">
              <ChoiceCard on={whereNow === "IN_COLLEGE"} onClick={() => setWhereNow("IN_COLLEGE")} icon={<MapPin className="h-5 w-5" />} title={t("In college")} sub={t("Leaving with this pass")} />
              <ChoiceCard on={whereNow === "AWAY"} onClick={() => setWhereNow("AWAY")} icon={<Home className="h-5 w-5" />} title={t("Not in college")} sub={t("Not coming in today")} />
            </div>
          </div>
        ) : isLeave ? (
          <div className="flex items-start gap-3 rounded-2xl bg-sky-50 p-4 ring-1 ring-inset ring-sky-200">
            <CalendarDays className="mt-0.5 h-5 w-5 shrink-0 text-sky-600" />
            <p className="text-sm leading-relaxed text-sky-800">
              <span className="font-semibold">{t("Leave for the whole day.")}</span> {t("No going out or coming in to choose. If you leave from college that day, one exit scan at the gate.")}
            </p>
          </div>
        ) : (
          <div role="radiogroup" aria-label={t("Going out or coming in late")}>
            <p className={LABEL}>{t("Going out or coming in late?")} *</p>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 sm:gap-3">
              {(
                [
                  {
                    key: "EXIT",
                    title: t("Going out"),
                    sub: requestType === "HALF_DAY_CL" ? t("Leave college for part of the day") : isOd ? t("Leave college for the duty") : t("Leave college and come back"),
                    icon: <LogOut className="h-5 w-5" />,
                  },
                  {
                    key: "ENTRY",
                    title: t("Coming in late"),
                    sub: requestType === "HALF_DAY_CL" ? t("Morning off, come in later") : isOd ? t("On duty first, then come in") : t("Arrive up to an hour late"),
                    icon: <LogIn className="h-5 w-5" />,
                  },
                ] as const
              ).map((o) => (
                <ChoiceCard key={o.key} on={type === o.key} onClick={() => setType(o.key)} icon={o.icon} title={o.title} sub={o.sub} />
              ))}
            </div>
          </div>
        )}

        {isOd && (
          <div role="group" aria-label={t("Duration")} className="grid grid-cols-2 gap-1.5 rounded-full border border-orange-500/15 bg-white p-1.5 shadow-[inset_0_1px_2px_rgba(16,24,40,0.06)]">
            {(
              [
                [false, t("One day"), <CalendarDays key="d" className="h-4 w-4" />],
                [true, t("Several days"), <CalendarRange key="r" className="h-4 w-4" />],
              ] as const
            ).map(([several, label, icon]) => (
              <button
                key={String(several)}
                type="button"
                aria-pressed={odSeveral === several}
                onClick={() => setOdSeveral(several)}
                className={cn(
                  "flex h-11 items-center justify-center gap-2 rounded-full text-[15px] font-semibold transition-colors",
                  odSeveral === several ? "bg-gradient-to-b from-[#ff6a55] to-[#d23420] text-white shadow-[0_8px_18px_-10px_rgba(210,52,32,0.7)]" : "text-zinc-400 hover:text-zinc-100"
                )}
              >
                {icon}
                {label}
              </button>
            ))}
          </div>
        )}

        {/* Permission: time and back-by · several days: end date and day count */}
        <div
          className={cn(
            "grid grid-cols-1 gap-4",
            isPermission
              ? // The time picker (hour · minute · AM/PM) gets the widest column so nothing is cut short
                "sm:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]"
              : isMultiDay
                ? "sm:grid-cols-2"
                : // Single day: the start date above is all it needs
                  "hidden"
          )}
        >
          {isMultiDay && (
          <div className="min-w-0">
            <label htmlFor="endDate" className={LABEL}>
              {t("End Date")} *
            </label>
            <DateField
              id="endDate"
              name="endDate"
              value={endDate}
              min={startDate || today}
              onChange={(e) => setEndDate(e.target.value)}
              required
              className={INPUT}
            />
          </div>
          )}
          {isMultiDay && (
          <div className="min-w-0">
            <p className={LABEL}>{t("Number of Days")}</p>
            <div className="flex h-12 items-center gap-2 rounded-2xl bg-zinc-950 px-4 text-[15px] font-semibold text-zinc-100">
              <CalendarDays className="h-4 w-4 shrink-0 text-orange-500" aria-hidden="true" />
              {days === null || (isMultiDay && !endDate) ? "—" : days}
            </div>
          </div>
          )}
          {/* Permission: the time they go out (or come in); out = back by one hour later */}
          {isPermission && (
            <>
              <div className="min-w-0">
                <label htmlFor="startTime" className={LABEL}>
                  {type === "EXIT" ? t("Going out at") : t("Will arrive at")} *
                </label>
                <Time12Input
                  id="startTime"
                  value={startTime}
                  onChange={setStartTime}
                  // Today: not a time that has passed · going out: the hour must end within the day
                  // Coming in late: within college hours
                  min={type === "ENTRY" ? (startDate === today && nowHm > collegeOpen ? nowHm : addHm(collegeOpen, 1)) : startDate === today ? nowHm : undefined}
                  max={type === "EXIT" ? "23:00" : collegeClose}
                  required
                />
                <input type="hidden" name="startTime" value={startTime} />
              </div>
              {/* Same box for both: Going out = back by, Coming in late = when college opens. Its height never
                  changes, so switching only fades the words (no fold: a height animation re-lays out the whole form
                  every frame and lagged on phones) */}
              <div className="min-w-0">
                  <p key={type} className={cn(LABEL, "soft-swap")}>{type === "EXIT" ? t("Back by") : t("College opens")}</p>
                  {type !== "EXIT" ? (
                    <div key="open" className="soft-swap flex h-12 items-center gap-2 rounded-2xl bg-zinc-950 px-4 text-[15px] font-semibold text-zinc-100">
                      <Clock className="h-4 w-4 shrink-0 text-orange-500" aria-hidden="true" />
                      {clock12(collegeOpen)}
                    </div>
                  ) : noReturn ? (
                    // After college hours: no return (the scan card below explains)
                    <div key="none" className="soft-swap flex h-12 items-center gap-2 rounded-2xl border border-emerald-500/25 bg-emerald-50 px-4 text-[15px] font-semibold text-emerald-800">
                      <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" aria-hidden="true" />
                      {t("Not needed")}
                    </div>
                  ) : (
                    <div key="time" className="soft-swap flex h-12 items-center gap-2 rounded-2xl bg-zinc-950 px-4 text-[15px] font-semibold text-zinc-100">
                      <Clock className="h-4 w-4 shrink-0 text-orange-500" aria-hidden="true" />
                      {backBy || "—"}
                    </div>
                  )}
              </div>
            </>
          )}
        </div>

        {/* OD: start time on the first day, end time on the last day */}
        {isOd && (
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="min-w-0">
              <label htmlFor="startTime" className={LABEL}>
                {t("Start time")} *
              </label>
              <Time12Input id="startTime" value={startTime} onChange={setStartTime} min={startDate === today ? nowHm : undefined} required />
              <input type="hidden" name="startTime" value={startTime} />
            </div>
            <div className="min-w-0">
              <label htmlFor="endTime" className={LABEL}>
                {type === "ENTRY" ? t("Coming in at") : t("End time")} *
              </label>
              <Time12Input id="endTime" value={endTime} onChange={setEndTime} min={!isMultiDay && startTime ? addHm(startTime, 5) : undefined} required />
              <input type="hidden" name="endTime" value={endTime} />
            </div>
          </div>
        )}

        {/* Half-Day CL: Morning, Afternoon or Custom times */}
        {isHalfDay && (
          <fieldset className="min-w-0 space-y-3">
            <legend className="sr-only">{t("Session")}</legend>
            {/* The half (Morning off / Afternoon off) and Custom side by side */}
            <div className="grid grid-cols-1 gap-2.5 min-[480px]:grid-cols-2">
              {sessions.map((o) => {
                const on = session === o.value;
                return (
                  <label
                    key={o.value}
                    className={cn(
                      "relative flex min-h-[68px] cursor-pointer items-center gap-3 rounded-2xl border-2 px-4 py-3 transition-[border-color,background-color]",
                      on ? "border-[#f2492f] bg-orange-500/[0.09] shadow-[0_10px_22px_-16px_rgba(207,62,37,0.6)]" : "border-zinc-800 bg-white hover:border-orange-500/40"
                    )}
                  >
                    <input type="radio" name="session" value={o.value} checked={on} onChange={() => setSession(o.value)} className="sr-only" />
                    <span
                      className={cn(
                        "flex h-11 w-11 shrink-0 items-center justify-center rounded-xl transition-colors",
                        on ? "bg-gradient-to-b from-[#ff6a55] to-[#d23420] text-white shadow-[0_8px_16px_-10px_rgba(210,52,32,0.7)]" : "border border-zinc-300 bg-white text-zinc-500"
                      )}
                    >
                      {o.icon}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block text-[16px] font-semibold text-zinc-100">{o.label}</span>
                      <span className="block text-[14px] font-semibold tabular-nums text-zinc-300">{o.range}</span>
                    </span>
                    {on && (
                      <span className="absolute right-2.5 top-2.5 flex h-5 w-5 items-center justify-center rounded-full bg-[#f2492f] text-white" aria-hidden="true">
                        <Check className="h-3 w-3" strokeWidth={3} />
                      </span>
                    )}
                  </label>
                );
              })}
            </div>
            {session === "CUSTOM" && (
              <>
              <div className={cn("grid grid-cols-1 gap-4", type === "EXIT" && "sm:grid-cols-2")}>
                {type === "EXIT" && (
                  <div className="min-w-0">
                    <label htmlFor="customStart" className={LABEL}>
                      {t("Leave at")} *
                    </label>
                    <Time12Input
                      id="customStart"
                      value={customStart}
                      min={collegeOpen}
                      max={addHm(collegeClose, -10)}
                      onChange={(v) => {
                        setCustomStart(v);
                        // Back by follows: a full half day from Leave at; past college close = not coming back
                        if (v) setCustomEnd(halfDayBack(v));
                      }}
                      required
                    />
                    <input type="hidden" name="customStart" value={customStart} />
                  </div>
                )}
                {type === "EXIT" && customEnd >= collegeClose ? (
                  // Off until college closes: no Back by, no return scan
                  <div className="min-w-0">
                    <p className={LABEL}>{t("Back by")}</p>
                    <div className="flex h-12 items-center gap-2 rounded-2xl border border-emerald-500/25 bg-emerald-50 px-4 text-[15px] font-semibold text-emerald-800">
                      <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" aria-hidden="true" />
                      <span className="min-w-0 flex-1 truncate">{t("Not needed")}</span>
                    </div>
                    {/* Under the box: never squeezed on a small phone */}
                    <button
                      type="button"
                      onClick={() => setCustomEnd(addHm(collegeClose, -5) > addHm(customStart, 60) ? addHm(customStart, 60) : addHm(collegeClose, -5))}
                      className="mt-1.5 whitespace-nowrap rounded-full px-2 py-1 text-sm font-semibold text-[#d23420] transition-colors hover:bg-orange-500/10"
                    >
                      {t("Coming back? Set time")}
                    </button>
                    <input type="hidden" name="customEnd" value={customEnd} />
                  </div>
                ) : (
                <div className="min-w-0">
                  <div className="flex items-baseline justify-between gap-2">
                    <label htmlFor="customEnd" className={LABEL}>
                      {type === "EXIT" ? t("Back by") : t("Coming in at")} *
                    </label>
                    {type === "EXIT" && (
                      <button type="button" onClick={() => setCustomEnd(collegeClose)} className="mb-1.5 text-[13px] font-semibold text-[#d23420] hover:underline">
                        {t("Not coming back")}
                      </button>
                    )}
                  </div>
                  <Time12Input
                    id="customEnd"
                    value={customEnd}
                    onChange={setCustomEnd}
                    // Going out: after Leave at, up to college close · Coming in: inside college hours
                    min={type === "EXIT" ? addHm(customStart || collegeOpen, 5) : addHm(collegeOpen, 5)}
                    max={addHm(collegeClose, -5)}
                    required
                  />
                  <input type="hidden" name="customEnd" value={customEnd} />
                </div>
                )}
              </div>
              {customOrder && !customOutside && (
                <p role="alert" className="text-sm font-semibold text-red-600">
                  {t("Back by must be after Leave at")}
                </p>
              )}
              {customOutside && (
                <p role="alert" className="text-sm font-semibold text-red-600">
                  {t("Custom time must be within college hours ({start} – {end})", { start: clock12(collegeOpen), end: clock12(collegeClose) })}
                </p>
              )}
              </>
            )}
          </fieldset>
        )}

        {/* What happens at the gate: one scan or two (on laptops it sits in the left column) */}
        <div className="lg:hidden">
          <ScanPlanCard plan={scanPlan} />
        </div>

        <div className="flex flex-col gap-3 border-t border-zinc-800 pt-5 sm:flex-row sm:items-center sm:justify-end">
          {/* Why Next is not ready yet */}
          {coveredText ? (
            <p role="alert" className="rounded-2xl bg-red-50 px-4 py-2.5 text-[14px] font-semibold text-red-700 ring-1 ring-inset ring-red-200 sm:mr-auto">{coveredText}</p>
          ) : (
            !step1Ready && step1Hint && <p className="text-sm font-semibold text-amber-700 sm:mr-auto">{step1Hint}</p>
          )}
          <Button type="button" size="lg" onClick={() => goStep(2)} disabled={!step1Ready} className="h-14 w-full text-base font-semibold sm:w-auto sm:min-w-[260px]">
            {t("Next")} <ArrowRight className="h-4 w-4" aria-hidden="true" />
          </Button>
        </div>
      </section>
      </div>

      {/* Step 2: why, and who approves */}
      <div className={step === 2 ? "contents" : "hidden"}>
      {/* Who approves */}
      <section className={cn("glass-card space-y-4 self-start rounded-3xl p-4 sm:p-6 lg:col-span-2 lg:col-start-1", stepDir === "next" && "step-enter-next")}>
        <SectionTitle icon={<UserCheck />}>{t("Approving authority")}</SectionTitle>
        {/* Emergency switch: no approval, QR at once (the details still go to the HOD, Dean and Principal) */}
        <button
          type="button"
          role="switch"
          aria-checked={emergency}
          onClick={() => setEmergency((v) => !v)}
          className={cn(
            "flex w-full items-center gap-3 rounded-2xl border-[1.5px] p-3.5 text-left transition-[background-color,border-color] sm:p-4",
            emergency
              ? "border-red-500/60 bg-gradient-to-b from-red-50 to-[#fff1ef] shadow-[0_10px_24px_-16px_rgba(220,38,38,0.6)]"
              : "border-zinc-700/70 bg-white hover:border-red-500/40"
          )}
        >
          <span className={cn("flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl", emergency ? "bg-gradient-to-b from-red-500 to-red-600 text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.35)]" : "bg-red-500/10 text-red-600")}>
            <Siren className="h-5 w-5" aria-hidden="true" />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block text-[15px] font-bold text-zinc-100">{t("Emergency")}</span>
            <span className="block text-[13px] font-medium leading-snug text-zinc-500">{t("No approval needed — your QR is ready at once")}</span>
          </span>
          <span className={cn("relative h-7 w-12 shrink-0 rounded-full transition-colors", emergency ? "bg-red-600" : "bg-zinc-700")} aria-hidden="true">
            <span className={cn("absolute top-0.5 h-6 w-6 rounded-full bg-white shadow transition-[left]", emergency ? "left-[22px]" : "left-0.5")} />
          </span>
        </button>
        {emergency ? (
          <div className="space-y-1.5 rounded-2xl border-[1.5px] border-red-500/30 bg-red-50/70 px-4 py-3">
            <input type="hidden" name="emergency" value="1" />
            <p className="text-[15px] font-bold text-red-700">{t("Your QR will be made right away")}</p>
            <p className="text-[14px] font-medium leading-snug text-zinc-600">{t("Your HOD, the Dean and the Principal get all the details of this pass at once. Use it only for a real emergency.")}</p>
          </div>
        ) : (
          <ApproverChoice options={approverOptions} />
        )}
      </section>

      <section className={cn("glass-card space-y-5 self-start rounded-3xl p-4 sm:p-6 lg:col-span-3 lg:col-start-3", stepDir === "next" && "step-enter-next step-delay")}>
        <SectionTitle icon={<ClipboardList />}>{t("Reason")}</SectionTitle>
        {/* What they asked for in step 1, with a way back to change it */}
        <div className="rounded-2xl border border-zinc-800 bg-white p-3 sm:p-4">
          <div className="mb-2.5 flex items-center justify-between gap-2">
            <p className="text-[13px] font-semibold uppercase tracking-wide text-zinc-500">{t("Your request")}</p>
            <button type="button" onClick={() => goStep(1)} className="inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-sm font-semibold text-[#d23420] transition-colors hover:bg-orange-500/10">
              <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
              {t("Change")}
            </button>
          </div>
          <dl className={cn("grid grid-cols-2 gap-2 sm:gap-3", recap.length >= 4 ? "xl:grid-cols-4" : "xl:grid-cols-3")}>
            {recap.map((x) => (
              <Cell key={x.key} icon={x.icon} label={x.label} value={x.value} />
            ))}
          </dl>
        </div>

        <div>
          <label htmlFor="reason" className={LABEL}>
            {t("Reason")} *
          </label>
          <Textarea id="reason" name="reason" rows={2} required maxLength={500} className="min-h-24 rounded-2xl px-4 py-3 text-[15px] font-medium" />
        </div>

        <div>
          <label htmlFor="note" className={LABEL}>
            {t("Note")}
          </label>
          <Textarea id="note" name="note" rows={2} maxLength={500} className="min-h-24 rounded-2xl px-4 py-3 text-[15px] font-medium" />
        </div>
        <div className="flex gap-3 border-t border-zinc-800 pt-5 sm:justify-end">
          {/* Phones: just the arrow, so the Submit button gets the room (side by side they were wider than the screen) */}
          <Button type="button" variant="outline" size="lg" onClick={() => goStep(1)} disabled={loading} aria-label={t("Go back")} className="h-14 w-14 shrink-0 px-0 text-base font-semibold sm:w-auto sm:min-w-[140px] sm:px-6">
            <ArrowLeft className="h-5 w-5 sm:h-4 sm:w-4" aria-hidden="true" /> <span className="max-sm:hidden">{t("Go back")}</span>
          </Button>
          <Button
            type="submit"
            size="lg"
            disabled={loading}
            className={cn("h-14 min-w-0 flex-1 text-base font-semibold sm:min-w-[260px] sm:flex-none", emergency && "!bg-gradient-to-b !from-red-500 !to-red-700")}
          >
            {loading ? (
              t("Submitting…")
            ) : emergency ? (
              <>
                <Siren className="h-4 w-4 shrink-0" aria-hidden="true" /> <span className="truncate">{t("Get QR now")}</span>
              </>
            ) : (
              <>
                <span className="truncate">{isLeave ? t("Submit request") : type === "EXIT" ? t("Submit exit request") : t("Submit entry request")}</span> <Send className="h-4 w-4 shrink-0" aria-hidden="true" />
              </>
            )}
          </Button>
        </div>
      </section>

      </div>
      </div>

    </form>
  );
}

type ScanPlan = {
  /** TWO: exit + return · ONE_EXIT: the exit scan closes it · ENTRY: one scan coming in · LEAVE: CL, scan only if leaving from college */
  kind: "TWO" | "ONE_EXIT" | "ENTRY" | "LEAVE";
  title: string;
  detail: string;
  steps: { icon: "OUT" | "IN"; text: string }[];
};

/** Step 1 / Step 2 switch: a charcoal pill (coral number) slides to the current step — apart from the coral choice cards below; a done step shows a green tick */
function StepBar({ step, onPick, nextReady }: { step: 1 | 2; onPick: (n: 1 | 2) => void; nextReady: boolean }) {
  const t = useT();
  const items = [
    { n: 1 as const, title: t("Request"), short: t("Request"), sub: t("Type, date and time") },
    { n: 2 as const, title: t("Reason & approval"), short: t("Reason"), sub: t("Why, and who approves") },
  ];
  return (
    <nav aria-label={t("Steps")} className="glass-card rounded-3xl p-1.5 sm:p-2">
      <ol className="relative grid grid-cols-2">
        <span
          aria-hidden="true"
          className="absolute inset-y-0 left-0 w-1/2 rounded-[1.25rem] bg-gradient-to-b from-[#3d3533] to-[#1f1a19] shadow-[inset_0_1px_0_rgba(255,255,255,0.14),0_10px_22px_-14px_rgba(31,26,25,0.9)] transition-transform duration-[400ms] ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none"
          style={{ transform: step === 2 ? "translateX(100%)" : "translateX(0)" }}
        />
        {items.map((it) => {
          const on = step === it.n;
          const done = it.n < step;
          const locked = it.n === 2 && step === 1 && !nextReady;
          return (
            <li key={it.n} className="relative">
              <button
                type="button"
                onClick={() => onPick(it.n)}
                disabled={locked}
                aria-current={on ? "step" : undefined}
                className="flex min-h-12 w-full items-center justify-center gap-2.5 rounded-[1.25rem] px-3 py-2 text-left sm:justify-start transition-opacity duration-300 disabled:cursor-not-allowed disabled:opacity-50 sm:min-h-14 sm:px-4"
              >
                <span
                  className={cn(
                    "flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-sm font-semibold transition-colors duration-300",
                    on ? "bg-gradient-to-b from-[#ff6a55] to-[#d23420] text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.35)]" : done ? "bg-emerald-500 text-white" : "border-2 border-[#cdc2b8] bg-white text-zinc-400"
                  )}
                >
                  {done ? <Check className="h-4 w-4" strokeWidth={3} aria-hidden="true" /> : it.n}
                </span>
                <span className="min-w-0">
                  <span className={cn("block truncate text-[15px] font-semibold transition-colors duration-300", on ? "text-white" : "text-zinc-100")}>
                    {/* Phones: the short name, so it never gets cut */}
                    <span className="sm:hidden">{it.short}</span>
                    <span className="hidden sm:inline">{it.title}</span>
                  </span>
                  <span className={cn("hidden truncate text-xs transition-colors duration-300 sm:block", on ? "text-white/80" : "text-zinc-400")}>{it.sub}</span>
                </span>
              </button>
            </li>
          );
        })}
      </ol>
    </nav>
  );
}

/** A big two-way choice card: solid coral with a white tick when chosen; white with a warm-grey border otherwise */
function ChoiceCard({ on, onClick, icon, title, sub }: { on: boolean; onClick: () => void; icon: ReactNode; title: string; sub: string }) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={on}
      onClick={onClick}
      className={cn(
        "relative isolate flex min-h-[4.5rem] flex-col sm:min-h-[5.25rem] items-start justify-center gap-1.5 overflow-hidden rounded-2xl border-[1.5px] bg-gradient-to-b from-white to-[#fcfaf8] p-3.5 pr-10 text-left transition-[border-color,color,transform] duration-150 active:scale-[0.99] sm:p-4 sm:pr-11",
        on
          ? "border-[#d23420] text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.3),0_10px_20px_-14px_rgba(210,52,32,0.85)]"
          : "border-[#cdc2b8] text-zinc-100 shadow-card hover:border-[#ffb4a6]"
      )}
    >
      {/* The coral fill fades in and out (opacity only: the phone's graphics chip does it, no redraw) */}
      <span
        aria-hidden="true"
        className={cn("absolute inset-0 -z-10 bg-gradient-to-b from-[#ff6a55] to-[#d23420] transition-opacity duration-150", on ? "opacity-100" : "opacity-0")}
      />
      {/* Round marker: ticked when chosen, an empty circle otherwise */}
      <span
        aria-hidden="true"
        className={cn(
          "absolute right-3 top-3 flex h-6 w-6 items-center justify-center rounded-full transition-colors",
          on ? "bg-white text-[#d23420]" : "border-2 border-[#cdc2b8] bg-white"
        )}
      >
        {on && <Check className="h-3.5 w-3.5" strokeWidth={3} />}
      </span>
      <span className="flex items-center gap-2.5 text-[15px] font-semibold">
        <span className={cn("flex h-9 w-9 shrink-0 items-center justify-center rounded-xl transition-colors", on ? "bg-white/20 text-white" : "bg-zinc-950 text-zinc-400")}>{icon}</span>
        <span className={on ? "text-white" : "text-zinc-100"}>{title}</span>
      </span>
      <span className={cn("text-[13px] leading-snug", on ? "text-white/85" : "text-zinc-400")}>{sub}</span>
    </button>
  );
}

/** What happens at the gate for this request: one scan or two, in plain words */
/** Its height follows the content with a glide (no jump when the words below change length) */
function AutoHeight({ children }: { children: ReactNode }) {
  const inner = useRef<HTMLDivElement>(null);
  const [h, setH] = useState<number | null>(null);
  useEffect(() => {
    const el = inner.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => setH(el.offsetHeight));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return (
    <div className="overflow-hidden transition-[height] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none" style={{ height: h ?? undefined }}>
      <div ref={inner}>{children}</div>
    </div>
  );
}

function ScanPlanCard({ plan }: { plan: ScanPlan | null }) {
  const t = useT();
  if (!plan) return null;
  const calm = plan.kind !== "TWO";
  // Green (one scan) and coral (two scans) looks are both drawn; switching cross-fades them
  const layer = "pointer-events-none absolute inset-0 transition-opacity duration-300 motion-reduce:transition-none";
  return (
    <div
      aria-live="polite"
      className={cn(
        "relative isolate overflow-hidden rounded-3xl border p-4 transition-[border-color] duration-300 sm:p-5",
        calm ? "border-emerald-500/25" : "border-orange-500/25"
      )}
    >
      <span aria-hidden="true" className={cn(layer, "-z-10 bg-gradient-to-br from-emerald-50 to-white", calm ? "opacity-100" : "opacity-0")} />
      <span aria-hidden="true" className={cn(layer, "-z-10 bg-gradient-to-br from-orange-50 to-white", calm ? "opacity-0" : "opacity-100")} />
      <p className={cn("mb-3 flex items-center gap-2 text-xs font-semibold uppercase tracking-wider transition-colors duration-300", calm ? "text-emerald-700" : "text-orange-700")}>
        <ScanLine className="h-4 w-4" aria-hidden="true" />
        {t("At the gate")}
      </p>
      {/* New words fade in where they stand; the card's height glides to fit them */}
      <AutoHeight>
      <div key={plan.kind + plan.title} className="soft-swap">
      <div className="flex items-start gap-3.5">
        <span
          className={cn(
            "relative isolate flex h-12 w-12 shrink-0 items-center justify-center overflow-hidden rounded-2xl text-white",
            calm ? "shadow-[0_10px_20px_-12px_rgba(5,150,105,0.8)]" : "shadow-[0_10px_20px_-12px_rgba(210,52,32,0.8)]"
          )}
          aria-hidden="true"
        >
          <span className={cn(layer, "-z-10 bg-gradient-to-b from-emerald-500 to-emerald-600", calm ? "opacity-100" : "opacity-0")} />
          <span className={cn(layer, "-z-10 bg-gradient-to-b from-[#ff6a55] to-[#d23420]", calm ? "opacity-0" : "opacity-100")} />
          {plan.kind === "ENTRY" ? <LogIn className="h-6 w-6" /> : plan.kind === "TWO" ? <ScanLine className="h-6 w-6" /> : <CheckCircle2 className="h-6 w-6" />}
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-[17px] font-semibold leading-snug text-zinc-100">{plan.title}</p>
          <p className="mt-1 text-[14px] leading-relaxed text-zinc-300">{plan.detail}</p>
        </div>
      </div>
      {plan.steps.length > 0 && (
        <ol className="mt-4 grid grid-cols-1 gap-2 sm:grid-cols-2">
          {plan.steps.map((step, i) => (
            <li key={i} className="flex min-h-12 items-center gap-3 rounded-2xl border border-orange-500/15 bg-white px-3.5 py-2.5">
              <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-orange-500/10 text-sm font-semibold text-orange-700">{i + 1}</span>
              {step.icon === "OUT" ? <LogOut className="h-4 w-4 shrink-0 text-orange-500" aria-hidden="true" /> : <LogIn className="h-4 w-4 shrink-0 text-orange-500" aria-hidden="true" />}
              <span className="min-w-0 text-[15px] font-semibold text-zinc-100">{step.text}</span>
            </li>
          ))}
        </ol>
      )}
      </div>
      </AutoHeight>
    </div>
  );
}
