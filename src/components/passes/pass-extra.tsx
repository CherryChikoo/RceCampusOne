import { facultyRequestTypeLabel } from "@/lib/registers/definitions";
import { facultyWindowText, halfDaySession } from "@/lib/passes/faculty-window";
import { formatDate } from "@/lib/utils";

type PassLike = {
  facultyId?: string | null;
  passKind?: string | null;
  requestType?: string | null;
  destination?: string | null;
  type?: string | null;
  expectedExit?: string | Date | null;
  expectedReturn?: string | Date | null;
  exitDate?: string | Date | null;
  endDate?: string | Date | null;
  numberOfDays?: number | null;
  parentInformed?: boolean | null;
  videoCallNumber?: string | null;
  guardianName?: string | null;
  guardianRelation?: string | null;
  hostelInchargeDetails?: string | null;
};

/**
 * Faculty Book request type + dates, or hostel outing details, for approver
 * and oversight cards. Renders nothing for passes that have neither.
 */
export function PassExtraDetails({ pass, className = "" }: { pass: PassLike; className?: string }) {
  const range =
    pass.exitDate && pass.endDate && formatDate(pass.endDate) !== formatDate(pass.exitDate)
      ? `${formatDate(pass.exitDate)} – ${formatDate(pass.endDate)}`
      : pass.exitDate
      ? formatDate(pass.exitDate)
      : null;

  if (pass.passKind === "HOSTEL") {
    return (
      <p className={`text-xs text-zinc-300 ${className}`}>
        <span className="font-semibold text-sky-300">Hostel pass</span> • going from college to the hostel; the hostel warden scans the QR on arrival
      </p>
    );
  }

  if (pass.requestType) {
    return (
      <p className={`text-xs text-zinc-300 ${className}`}>
        <span className="font-semibold text-orange-300">{facultyRequestTypeLabel(pass.requestType)}</span>
        {halfDaySession(pass) && <> • {halfDaySession(pass) === "MORNING" ? "Morning" : halfDaySession(pass) === "AFTERNOON" ? "Afternoon" : "Custom"}</>}
        {range && !(pass.requestType === "OD" && facultyWindowText(pass)) && <> • {range}</>}
        {facultyWindowText(pass) && <> • {facultyWindowText(pass)}</>}
        {typeof pass.numberOfDays === "number" && pass.numberOfDays > 0 && (
          <> • {pass.numberOfDays} day{pass.numberOfDays === 1 ? "" : "s"}</>
        )}
        {pass.passKind === "IN_COLLEGE" && <> • <span className="font-semibold text-emerald-300">In college, leaving with this pass</span></>}
        {pass.passKind === "AWAY" && <> • <span className="font-semibold text-zinc-200">Not in college today</span></>}
      </p>
    );
  }

  if (pass.parentInformed !== null && pass.parentInformed !== undefined) {
    const guardian = [pass.guardianName, pass.guardianRelation && `(${pass.guardianRelation})`].filter(Boolean).join(" ");
    return (
      <div className={`text-xs text-zinc-300 space-y-0.5 ${className}`}>
        <p>
          <span className="font-semibold text-sky-300">Outing</span>
          {range && <> • {range}</>}
        </p>
        <p>
          Parent informed: <span className={pass.parentInformed ? "text-emerald-300" : "text-amber-300"}>{pass.parentInformed ? "Yes" : "No"}</span>
          {guardian && <> • {guardian}</>}
          {pass.videoCallNumber && <> • Video call: {pass.videoCallNumber}</>}
        </p>
        {pass.hostelInchargeDetails && <p>Hostel in-charge: {pass.hostelInchargeDetails}</p>}
      </div>
    );
  }
  return null;
}
