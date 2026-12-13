"use client";

import { useEffect, useState, type ReactNode } from "react";
import { Briefcase, Building2, CalendarDays, CheckCircle2, CalendarRange, ClipboardList, Check, Clock, Moon, SlidersHorizontal, Sun, LogIn, LogOut, Send, UserCheck } from "lucide-react";
import { useT } from "@/components/providers/language-provider";
import { Banner } from "@/components/ui/banner";
import { Button } from "@/components/ui/button";
import { DateField } from "@/components/ui/date-field";
import { Textarea } from "@/components/ui/primitives";
import { Time12Input } from "@/components/ui/time-field";
import { ThemedSelect } from "@/components/ui/themed-select";
import { createFacultyPermissionRequest } from "@/server/actions/faculty-permissions";
import { FACULTY_REQUEST_TYPES, facultyRequestDays } from "@/lib/registers/definitions";
import { istDateString } from "@/lib/time/ist";
import { nextIstTime } from "@/lib/time/parse-time";
import { PERMISSION_MINUTES, type HalfDayTimings } from "@/lib/passes/faculty-window";
import { useAppStore } from "@/stores/app-store";
import { cn } from "@/lib/utils";
import { Cell, type FacultyApproverOptions } from "./parts";

const LABEL = "mb-1.5 block text-[13px] font-medium text-zinc-500";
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
              "flex min-h-16 min-w-0 flex-col justify-center gap-0.5 rounded-2xl border bg-white px-4 py-3 transition-[border-color,box-shadow]",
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
export function ApplyForm({ onSubmitted, halfDay }: { onSubmitted: () => void; halfDay: HalfDayTimings }) {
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
  // Custom half day: within college hours, 9:00 AM – 5:00 PM
  const customOutside = !!customStart && !!customEnd && (customStart < "09:00" || customEnd > "17:00");
  const [odSeveral, setOdSeveral] = useState(false);
  const [loading, setLoading] = useState(false);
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
  const noReturn = type === "EXIT" && backByMinutes !== null && backByMinutes >= collegeEndMinutes;
  const backBy =
    backByMinutes === null || backByMinutes >= 24 * 60
      ? ""
      : clock12(`${String(Math.floor(backByMinutes / 60)).padStart(2, "0")}:${String(backByMinutes % 60).padStart(2, "0")}`);
  const sessions: { value: "MORNING" | "AFTERNOON" | "CUSTOM"; label: string; icon: ReactNode; range: string }[] = [
    { value: "MORNING" as const, label: t("Morning"), icon: <Sun className="h-5 w-5" />, range: `${clock12(halfDay.morningStart)} – ${clock12(halfDay.morningEnd)}` },
    { value: "AFTERNOON" as const, label: t("Afternoon"), icon: <Moon className="h-5 w-5" />, range: `${clock12(halfDay.afternoonStart)} – ${clock12(halfDay.afternoonEnd)}` },
    { value: "CUSTOM", label: t("Custom"), icon: <SlidersHorizontal className="h-5 w-5" />, range: customStart && customEnd ? `${clock12(customStart)} – ${clock12(customEnd)}` : "—" },
  ];
  // Pre-fill the next quarter hour once on the client (avoids a server / client mismatch)
  useEffect(() => {
    setStartTime((v) => v || nextIstTime(15));
  }, []);

  async function handleSubmit(formData: FormData) {
    setLoading(true);
    setError(null);
    try {
      const result = await createFacultyPermissionRequest(formData, type);
      if (result?.error) {
        setError(result.error);
      } else if (result?.success) {
        // Refresh the store so the new pass is loaded into myPasses
        useAppStore.getState().refresh(true);
        onSubmitted();
      }
    } catch {
      setError("Something went wrong. Please try again.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <form
      // Not a form action: React resets action forms after submit, which would
      // wipe what was typed when the request is refused.
      onSubmit={(e) => {
        e.preventDefault();
        void handleSubmit(new FormData(e.currentTarget));
      }}
      className="grid gap-4 sm:gap-5 lg:grid-cols-5"
    >
      {error && (
        <div className="lg:col-span-5">
          <Banner tone="error" onClose={() => setError(null)}>
            {t(error)}
          </Banner>
        </div>
      )}

      {/* Who is asking (from the profile) */}
      <section className="glass-card rounded-3xl p-4 sm:p-6 lg:col-span-2">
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

      {/* The request itself */}
      <section className="glass-card space-y-5 rounded-3xl p-4 sm:p-6 lg:col-span-3 lg:row-span-2">
        <SectionTitle icon={<ClipboardList />}>{t("Request details")}</SectionTitle>

        {/* Exit / Entry: the coral pill slides under the chosen side */}
        {!isHalfDay && (
        <div role="group" aria-label={t("Pass type")} className="relative isolate grid grid-cols-2 gap-1.5 rounded-full border border-orange-500/15 bg-white p-1.5 shadow-[inset_0_1px_2px_rgba(16,24,40,0.06)]">
          <span
            aria-hidden="true"
            className="pointer-events-none absolute bottom-1.5 left-1.5 top-1.5 -z-10 w-[calc((100%-18px)/2)] rounded-full bg-gradient-to-b from-[#ff6a55] to-[#d23420] shadow-[inset_0_1px_0_rgba(255,255,255,0.35),0_8px_18px_-10px_rgba(210,52,32,0.7)] transition-transform duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none"
            style={{ transform: type === "EXIT" ? "translateX(0)" : "translateX(calc(100% + 6px))" }}
          />
          {(
            [
              ["EXIT", t("Exit"), <LogOut key="o" className="h-4 w-4" />],
              ["ENTRY", t("Entry"), <LogIn key="i" className="h-4 w-4" />],
            ] as const
          ).map(([key, label, icon]) => (
            <button
              key={key}
              type="button"
              aria-pressed={type === key}
              onClick={() => setType(key)}
              className={cn("flex h-11 items-center justify-center gap-2 rounded-full text-[15px] font-semibold transition-colors", type === key ? "text-white" : "text-zinc-400 hover:text-zinc-100")}
            >
              {icon}
              {label}
            </button>
          ))}
        </div>
        )}

        <div>
          <label htmlFor="requestType" className={LABEL}>
            {t("Request Type")} *
          </label>
          <ThemedSelect id="requestType" name="requestType" value={requestType} onChange={(e) => setRequestType(e.target.value)} required className="h-12 rounded-2xl! px-4 text-[15px] font-semibold">
            {FACULTY_REQUEST_TYPES.map((o) => (
              <option key={o.value} value={o.value}>
                {t(o.label)}
              </option>
            ))}
          </ThemedSelect>
        </div>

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

        {/* Date (and for a Permission its time and back-by) on one line: no empty gaps */}
        <div
          className={cn(
            "grid grid-cols-1 gap-4",
            isHalfDay
              ? ""
              : isPermission
                ? // The time picker (hour · minute · AM/PM) gets the widest column so nothing is cut short
                  type === "EXIT"
                  ? "sm:grid-cols-2 xl:grid-cols-[minmax(0,1fr)_minmax(0,1.6fr)_minmax(0,1fr)]"
                  : "sm:grid-cols-[minmax(0,1fr)_minmax(0,1.6fr)]"
                : "sm:grid-cols-3"
          )}
        >
          <div className="min-w-0">
            <label htmlFor="startDate" className={LABEL}>
              {t("Start Date")} *
            </label>
            <DateField id="startDate" name="startDate" value={startDate} min={today} onChange={(e) => setStartDate(e.target.value)} required className={INPUT} />
          </div>
          {!isPermission && !isHalfDay && (
          <div className="min-w-0">
            <label htmlFor="endDate" className={LABEL}>
              {t("End Date")} {isMultiDay ? "*" : ""}
            </label>
            <DateField
              id="endDate"
              name="endDate"
              value={isMultiDay ? endDate : startDate}
              min={startDate || today}
              onChange={(e) => setEndDate(e.target.value)}
              readOnly={!isMultiDay}
              required={isMultiDay}
              className={cn(INPUT, !isMultiDay && "text-zinc-500")}
            />
          </div>
          )}
          {!isPermission && !isHalfDay && (
          <div className="min-w-0">
            <p className={LABEL}>{t("Number of Days")}</p>
            <div className="flex h-12 items-center gap-2 rounded-2xl bg-zinc-950 px-4 text-[15px] font-semibold text-zinc-100">
              <CalendarDays className="h-4 w-4 shrink-0 text-orange-500" aria-hidden="true" />
              {days === null ? "—" : days}
            </div>
          </div>
          )}
          {/* Permission: the time they go out (or come in); out = back by one hour later */}
          {isPermission && (
            <>
              <div className="min-w-0">
                <label htmlFor="startTime" className={LABEL}>
                  {type === "EXIT" ? t("Going out at") : t("Coming in at")} *
                </label>
                <Time12Input id="startTime" value={startTime} onChange={setStartTime} required />
                <input type="hidden" name="startTime" value={startTime} />
              </div>
              {type === "EXIT" && (
                <div className="min-w-0">
                  <p className={LABEL}>{t("Back by")}</p>
                  {noReturn ? (
                    // Ends after college hours: one exit scan, no return that day
                    <div className="flex min-h-12 items-center gap-2 rounded-2xl border border-emerald-500/25 bg-emerald-50 px-4 py-2 text-[14px] font-semibold text-emerald-800">
                      <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" aria-hidden="true" />
                      <span>
                        {t("No return needed")}
                        <span className="block text-xs font-medium text-emerald-700/80">
                          {t("Ends after college hours ({time}): one exit scan only", { time: clock12(halfDay.afternoonEnd) })}
                        </span>
                      </span>
                    </div>
                  ) : (
                    <div className="flex h-12 items-center gap-2 rounded-2xl bg-zinc-950 px-4 text-[15px] font-semibold text-zinc-100">
                      <Clock className="h-4 w-4 shrink-0 text-orange-500" aria-hidden="true" />
                      {backBy || "—"}
                    </div>
                  )}
                </div>
              )}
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
              <Time12Input id="startTime" value={startTime} onChange={setStartTime} required />
              <input type="hidden" name="startTime" value={startTime} />
            </div>
            <div className="min-w-0">
              <label htmlFor="endTime" className={LABEL}>
                {t("End time")} *
              </label>
              <Time12Input id="endTime" value={endTime} onChange={setEndTime} required />
              <input type="hidden" name="endTime" value={endTime} />
            </div>
          </div>
        )}

        {/* Half-Day CL: Morning, Afternoon or Custom times */}
        {isHalfDay && (
          <fieldset className="min-w-0 space-y-3">
            <legend className="sr-only">{t("Session")}</legend>
            {/* Morning and Afternoon side by side; Custom on its own line below them */}
            <div className="grid grid-cols-1 gap-2.5 min-[480px]:grid-cols-2">
              {sessions.map((o) => {
                const on = session === o.value;
                return (
                  <label
                    key={o.value}
                    className={cn(
                      o.value === "CUSTOM" && "min-[480px]:col-span-2",
                      "relative flex min-h-[68px] cursor-pointer items-center gap-3 rounded-2xl border-2 px-4 py-3 transition-[border-color,background-color,box-shadow]",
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
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div className="min-w-0">
                  <label htmlFor="customStart" className={LABEL}>
                    {t("Start time")} *
                  </label>
                  <Time12Input id="customStart" value={customStart} onChange={setCustomStart} required />
                  <input type="hidden" name="customStart" value={customStart} />
                </div>
                <div className="min-w-0">
                  <label htmlFor="customEnd" className={LABEL}>
                    {t("End time")} *
                  </label>
                  <Time12Input id="customEnd" value={customEnd} onChange={setCustomEnd} required />
                  <input type="hidden" name="customEnd" value={customEnd} />
                </div>
              </div>
              {customOutside && (
                <p role="alert" className="text-sm font-semibold text-red-600">
                  {t("Custom time must be between 9:00 AM and 5:00 PM")}
                </p>
              )}
              </>
            )}
          </fieldset>
        )}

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
      </section>

      {/* Who approves */}
      <section className="glass-card space-y-4 self-start rounded-3xl p-4 sm:p-6 lg:col-span-2">
        <SectionTitle icon={<UserCheck />}>{t("Approving authority")}</SectionTitle>
        <ApproverChoice options={approverOptions} />
      </section>

      <div className="lg:col-span-5 lg:flex lg:justify-end">
        <Button type="submit" size="lg" disabled={loading} className="h-14 w-full text-base font-semibold lg:w-auto lg:min-w-[340px]">
          {loading ? (
            t("Submitting…")
          ) : (
            <>
              {isHalfDay ? t("Submit request") : type === "EXIT" ? t("Submit exit request") : t("Submit entry request")} <Send className="h-4 w-4" aria-hidden="true" />
            </>
          )}
        </Button>
      </div>
    </form>
  );
}
