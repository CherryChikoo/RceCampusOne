/**
 * The faculty pass form's fields → the pass's dates and times (server only). One set of rules for
 * the faculty member's own request (createFacultyPermissionRequest) and for a pass raised for them by
 * their HOD, the Dean or the Principal (raise-pass.ts).
 */
import { facultyRequestSchema } from "@/lib/validation/schemas";
import { istDateString, istDateTime, istDateToInstant, istDayRange, istStartOfDay, parseDateParam } from "@/lib/time/ist";
import { PERMISSION_MINUTES, addMinutes } from "@/lib/passes/faculty-window";
import { getHalfDayTimings } from "@/lib/passes/half-day-config";
import { facultyRequestDays } from "@/lib/registers/definitions";

const MAX_DAYS_AHEAD = 30;
const MAX_FACULTY_DAYS = 31;

/** "16:50" -> "4:50 PM" */
const hm12 = (hm: string) => {
  const [h, m] = hm.split(":").map(Number);
  return `${h % 12 || 12}:${String(m).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}`;
};

export type FacultyPassFields = {
  requestType: "ONE_HOUR" | "HALF_DAY_CL" | "FULL_DAY_CL" | "MULTI_DAY_CL" | "OD";
  passType: "EXIT" | "ENTRY";
  reason: string;
  note: string | null;
  exitDate: Date;
  endDate: Date;
  numberOfDays: number;
  expectedExit: Date | null;
  expectedReturn: Date | null;
  /** "Morning" / "Afternoon" / "Custom" for a half-day CL (kept in destination) */
  sessionLabel: string | null;
  /** Full / several-day CL starting today: "IN_COLLEGE" | "AWAY" (kept in passKind) */
  leaveWhere: string | null;
};

/**
 * Reads and checks the form. `type` is the direction asked for (going out / coming in); some types
 * decide it themselves (a CL is an exit pass; a Morning half day is an entry pass).
 * `who` words the messages: "you" for their own form, "they" when raised for them.
 */
export async function parseFacultyPassInput(formData: FormData, type: "EXIT" | "ENTRY", who: "you" | "they" = "you"): Promise<{ error: string } | FacultyPassFields> {
  const parsed = facultyRequestSchema.safeParse({
    requestType: (formData.get("requestType") as string) || "",
    startDate: (formData.get("startDate") as string) || "",
    endDate: (formData.get("endDate") as string) || "",
    startTime: (formData.get("startTime") as string) || "",
    endTime: (formData.get("endTime") as string) || "",
    session: (formData.get("session") as string) || "",
    customStart: (formData.get("customStart") as string) || "",
    customEnd: (formData.get("customEnd") as string) || "",
    reason: (formData.get("reason") as string) || "",
    note: (formData.get("note") as string) || "",
  });
  if (!parsed.success) return { error: parsed.error.issues[0].message };
  const input = parsed.data;
  if (type !== "EXIT" && type !== "ENTRY") return { error: "Invalid pass type" };

  // Single-day types end on the start date; multi-day CL needs an end date; OD may be one day
  // (no end date) or a range
  const multiDay = input.requestType === "MULTI_DAY_CL" || input.requestType === "OD";
  const endDateStr = multiDay ? input.endDate || (input.requestType === "OD" ? input.startDate : "") : input.startDate;
  if (multiDay && !parseDateParam(endDateStr)) return { error: "End date is required" };
  if (endDateStr < input.startDate) return { error: "End date cannot be before the start date" };
  if (input.requestType === "MULTI_DAY_CL" && endDateStr === input.startDate) {
    return { error: "A multiple-day CL must end after the start date" };
  }
  // Full / Multiple-Day CL starting today: in college now (one exit scan expected) or not coming in
  const isCl = input.requestType === "FULL_DAY_CL" || input.requestType === "MULTI_DAY_CL";
  const whereNow = String(formData.get("whereNow") || "");
  if (isCl && input.startDate === istDateString() && whereNow !== "IN_COLLEGE" && whereNow !== "AWAY") {
    return { error: who === "you" ? "Choose where you are now: in college or not in college today." : "Choose where they are now: in college or not in college today." };
  }
  const leaveWhere = isCl && input.startDate === istDateString() ? whereNow : null;
  const numberOfDays = facultyRequestDays(input.requestType, input.startDate, endDateStr);
  if (numberOfDays === null) return { error: "Invalid dates" };
  if (numberOfDays > MAX_FACULTY_DAYS) return { error: `A request can cover at most ${MAX_FACULTY_DAYS} days` };

  // Dates are IST calendar days
  const exitDate = istDateToInstant(input.startDate);
  const today = istStartOfDay();
  const nowMs = Date.now();

  // Planned times on the pass. Permission: the time they go out + 1 hour. Half-Day CL: the
  // session (Admin's timings): Morning = they come IN when it ends (an Entry pass), Afternoon =
  // they go OUT when it starts (an Exit pass); one gate scan and the pass is closed.
  // Full-Day / Multiple-Day CL is leave: an Exit pass (scanned only if they leave from college)
  let passType: "EXIT" | "ENTRY" = isCl ? "EXIT" : type;
  let expectedExit: Date | null = null;
  let expectedReturn: Date | null = null;
  let sessionLabel: string | null = null;
  if (input.requestType === "ONE_HOUR") {
    const start = input.startTime ? istDateTime(input.startDate, input.startTime) : null;
    if (!start) return { error: type === "ENTRY" ? (who === "you" ? "Choose the time you will arrive" : "Choose the time they will arrive") : who === "you" ? "Choose the time you are going out" : "Choose the time they are going out" };
    if (input.startDate === istDateString() && start.getTime() < nowMs - 5 * 60_000) return { error: "That time has already passed. Choose a later time." };
    expectedExit = start;
    if (type === "ENTRY") {
      // Coming in late: the arrival is within college hours (Admin's timings)
      const timings = await getHalfDayTimings();
      if (!input.startTime || input.startTime <= timings.morningStart || input.startTime > timings.afternoonEnd) {
        return { error: `Choose an arrival time within college hours (${hm12(timings.morningStart)} – ${hm12(timings.afternoonEnd)})` };
      }
    }
    if (type === "EXIT") {
      // Going out: back by start + 1 hour (counted from the gate scan if they leave later)
      const end = addMinutes(start, PERMISSION_MINUTES);
      if (end.getTime() > istDayRange(start).end.getTime()) return { error: "The hour must end within the day. Choose an earlier time." };
      expectedReturn = end;
    }
  } else if (input.requestType === "OD") {
    // On Duty: starts at the start time of the first day, ends at the end time of the last day
    if (!input.startTime || !input.endTime) return { error: "Choose the start and end time" };
    const start = istDateTime(input.startDate, input.startTime);
    const end = istDateTime(endDateStr, input.endTime);
    if (!start || !end) return { error: "Invalid dates" };
    if (end.getTime() <= start.getTime()) return { error: "The end time must be after the start time" };
    expectedExit = start;
    expectedReturn = end;
  } else if (input.requestType === "HALF_DAY_CL") {
    if (input.session !== "MORNING" && input.session !== "AFTERNOON" && input.session !== "CUSTOM") return { error: "Choose Morning, Afternoon or Custom" };
    const timings = await getHalfDayTimings();
    let startHm: string;
    let endHm: string;
    if (input.session === "CUSTOM") {
      // Own times within college hours (Admin's timings). Entry: away from the start of the day,
      // they come IN at the arrival time (one scan). Exit: they go OUT at the leave time and come
      // back by the back time (a return scan only if that is before college ends).
      const open = timings.morningStart;
      const close = timings.afternoonEnd;
      const outside = `Custom time must be within college hours (${hm12(open)} – ${hm12(close)})`;
      if (type === "ENTRY") {
        if (!input.customEnd) return { error: who === "you" ? "Choose the time you are coming in" : "Choose the time they are coming in" };
        if (input.customEnd <= open || input.customEnd >= close) return { error: outside };
        startHm = open;
        endHm = input.customEnd;
      } else {
        if (!input.customStart || !input.customEnd) return { error: "Choose the leave time and the back time" };
        if (input.customEnd <= input.customStart) return { error: "The back time must be after the leave time" };
        if (input.customStart < open || input.customEnd > close) return { error: outside };
        startHm = input.customStart;
        endHm = input.customEnd;
      }
      passType = type;
    } else {
      const morning = input.session === "MORNING";
      startHm = morning ? timings.morningStart : timings.afternoonStart;
      endHm = morning ? timings.morningEnd : timings.afternoonEnd;
      passType = morning ? "ENTRY" : "EXIT";
    }
    expectedExit = istDateTime(input.startDate, startHm);
    expectedReturn = istDateTime(input.startDate, endHm);
    if (!expectedExit || !expectedReturn) return { error: "Invalid dates" };
    if (passType === "EXIT" && expectedReturn.getTime() < nowMs) return { error: "This half of the day has already ended." };
    // Morning / Custom arrival: the arrival time must still be ahead (it ends the half-day)
    if (passType === "ENTRY" && expectedReturn.getTime() < nowMs - 5 * 60_000) return { error: "That arrival time has already passed. Choose a later time." };
    sessionLabel = input.session === "MORNING" ? "Morning" : input.session === "AFTERNOON" ? "Afternoon" : "Custom";
  }
  if (exitDate < today) return { error: "Start date cannot be in the past." };
  if (exitDate.getTime() > today.getTime() + MAX_DAYS_AHEAD * 86_400_000) {
    return { error: `Requests can be made at most ${MAX_DAYS_AHEAD} days in advance.` };
  }

  return {
    requestType: input.requestType,
    passType,
    reason: input.reason,
    note: input.note || null,
    exitDate,
    endDate: istDateToInstant(endDateStr),
    numberOfDays,
    expectedExit,
    expectedReturn,
    sessionLabel,
    leaveWhere,
  };
}
