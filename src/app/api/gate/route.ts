import { NextResponse } from "next/server";
import { decodeGateArgs } from "@/lib/gate-wire";
import { getAuthUser } from "@/lib/auth/helpers";
import { reviveIfNeeded } from "@/lib/auth/revive";
import { prisma } from "@/lib/db/prisma";
import { getNoPhonePasses, verifyQrScan, registerExit, registerEntry, prepareGatePhoto, getSecurityLogData } from "@/server/actions/security";
import {
  createRegisterEntry,
  completeRegisterEntry,
  securityEditRegisterEntry,
  updateRegisterField,
  addRegisterDetails,
  saveEstateDetails,
  attachBill,
  markBillPaid,
  startVehicle,
  markVehicleOut,
  pauseVehicle,
  resumeVehicle,
  addVehicleHourPhoto,
  markHourPhotoMissed,
  finishVehicleWork,
  markVehiclePaid,
  markCoolieOut,
  markCoolieIn,
  addGroupRows,
  closeCoolieEntry,
  markCooliesPaid,
  payAllCoolies,
  setCoolieAmount,
  verifyAllEstate,
  getCoolieDay,
  getCoolieReminders,
  getEstateReminders,
  getVehicleBoard,
  listEstateBills,
  getRegisterStaffOptions,
  getRegisterPeopleOptions,
  searchKeyStudents,
  getVehicleOptions,
  getCarBoard,
  setBoardVehicleHidden,
  getKeyBoard,
  addBoardKey,
  getEstateCounts,
  getFieldSuggestions,
  getRegisterCountsToday,
  listInsideRegisterEntries,
  getFacultyBook,
  getStudentBook,
  getVisitorsBook,
  getHostelOutingBook,
  getHomeOutingSummary,
  getHomeOutingDay,
  listOutingNotes,
  listOutingNotesPage,
  getMovementDetails,
  getVisitorDetails,
  getPassGatePhotos,
  markFacultyReturn,
} from "@/server/actions/registers";
import { registerOutsider, markOutsiderExited, getOutsiders } from "@/server/actions/outsiders";
import { uploadOutsiderPhoto, uploadRegisterPhoto, getRegisterPhotoUrl, getExitPhotoUrl } from "@/lib/storage/image-upload";
import { getVisitHostOptions, listMyVisits } from "@/server/actions/visits";
import { generateLiveQrToken } from "@/server/actions/permissions";
import { getUsers, getActivityData, getAccountSyncStatus } from "@/server/actions/admin";
import { getPassFullDetails } from "@/server/actions/pass-details";
import { undoOverstay } from "@/server/actions/overstay";
import { getGuardFormLookups, getGuardPinBook, getGateTabletInfo } from "@/server/actions/gate-tablet";
import { getReceptionFaculty, getReceptionStudents, getReceptionVisitorsToday } from "@/server/actions/reception-directory";
import { getVipAccess, getMyVipGuests, getVipRegister, getVipDay, saveVipGuest, markVipLeft, cancelVipGuest, getVipAccessList, searchVipCandidates, setVipAccess } from "@/server/actions/vip";
import { getReceptionInside, getReceptionAttended, receptionAttend } from "@/server/actions/reception";
import { listCourses, listStudentDepartments, getLastPromotion, listGraduates, listPromotionStudents, previewPromotion } from "@/server/actions/promotion";
import { getCampusActivity, getExecutiveFaculty, getExecutiveStudents } from "@/server/actions/executive";
import { getHodActivity } from "@/server/actions/hod-activity";
import { confirmHostelArrival, getHostelPassesToday, verifyHostelPass } from "@/server/actions/warden-scan";
import { listCustomRegisters } from "@/server/actions/custom-registers";
import { getAttendanceMonth } from "@/server/actions/attendance";
import { getSecurityDutyDay } from "@/server/actions/security-duty";
import { getSirosInside, getSirosPersonDetails, listSirosPeople } from "@/server/actions/siros-people";
import {
  getCheckInQr,
  listArrivals,
  countArrivals,
  acceptArrival,
  rejectArrival,
  getCheckInPhotoUrl,
  searchStudentParents,
} from "@/server/actions/visit-requests";

/**
 * Gate calls (Security screens) as plain requests instead of server actions.
 *
 * The browser runs a page's server actions (and page refreshes) one at a
 * time, and a stalled one cannot be cancelled — on a weak gate network one
 * stuck call froze every later save and load on the screen. Through this
 * route each call is its own request: calls run side by side, and the
 * screen cancels a call that takes too long (callGate, src/lib/gate-call.ts),
 * so "Try again" really sends a new one.
 *
 * Only the functions listed here can be called; each still checks the
 * signed-in user's role itself, exactly as when used as a server action.
 *
 * POST { fn: "<name>", args: [...] }  ->  the function's result (JSON)
 */
export const dynamic = "force-dynamic";

/**
 * Sent when a form opens: starts a sleeping server copy and its database link
 * while the guard is still typing, so the Save that follows answers quickly
 * (not after a cold start). One tiny query; at most once a minute per tablet.
 */
async function warmUp() {
  await prisma.$queryRaw`SELECT 1`;
  return { ok: true };
}

const GATE_FUNCTIONS = {
  warmUp,
  verifyQrScan,
  getNoPhonePasses,
  registerExit,
  registerEntry,
  prepareGatePhoto,
  createRegisterEntry,
  completeRegisterEntry,
  securityEditRegisterEntry,
  updateRegisterField,
  addRegisterDetails,
  saveEstateDetails,
  attachBill,
  markBillPaid,
  startVehicle,
  markVehicleOut,
  pauseVehicle,
  resumeVehicle,
  addVehicleHourPhoto,
  markHourPhotoMissed,
  finishVehicleWork,
  markVehiclePaid,
  markCoolieOut,
  markCoolieIn,
  addGroupRows,
  closeCoolieEntry,
  markCooliesPaid,
  payAllCoolies,
  setCoolieAmount,
  verifyAllEstate,
  getCoolieDay,
  getCoolieReminders,
  getEstateReminders,
  getVehicleBoard,
  listEstateBills,
  getRegisterStaffOptions,
  getRegisterPeopleOptions,
  searchKeyStudents,
  getVehicleOptions,
  getCarBoard,
  setBoardVehicleHidden,
  getKeyBoard,
  addBoardKey,
  getEstateCounts,
  getFieldSuggestions,
  getRegisterCountsToday,
  registerOutsider,
  markOutsiderExited,
  uploadOutsiderPhoto,
  uploadRegisterPhoto,
  getRegisterPhotoUrl,
  getExitPhotoUrl,
  getVisitHostOptions,
  // Screen data (read only)
  getOutsiders,
  listInsideRegisterEntries,
  getSecurityLogData,
  getFacultyBook,
  getStudentBook,
  getVisitorsBook,
  getHostelOutingBook,
  getHomeOutingSummary,
  getHomeOutingDay,
  listOutingNotes,
  listOutingNotesPage,
  getMovementDetails,
  getVisitorDetails,
  getPassGatePhotos,
  markFacultyReturn,
  // Pass holder's rotating QR code (students, faculty)
  generateLiveQrToken,
  // Admin → Users list (role tabs and pages switch without a page load)
  getUsers,
  // Admin → Activity (one day), staff → My Visitors (one day / page)
  getActivityData,
  listMyVisits,
  // Director / Dean / Supervisor student directory (one page at a time)
  getExecutiveStudents,
  getExecutiveFaculty,
  // Director / Dean / Supervisor activity (one day)
  getCampusActivity,
  getHodActivity,
  // Warden's hostel scan
  getHostelPassesToday,
  verifyHostelPass,
  confirmHostelArrival,
  // Register builder list, attendance sheet
  listCustomRegisters,
  getAttendanceMonth,
  getSecurityDutyDay,
  listSirosPeople,
  getSirosPersonDetails,
  getSirosInside,
  // Visitor self check-in: Show QR, arrivals, Accept / Reject, parent search
  getCheckInQr,
  listArrivals,
  countArrivals,
  acceptArrival,
  rejectArrival,
  getCheckInPhotoUrl,
  searchStudentParents,
  // Reads that used to be server actions: the browser runs those one at a time, so one slow load
  // (e.g. the account check) held up every other load on the screen. Here they run side by side.
  getAccountSyncStatus,
  getPassFullDetails,
  // Over time on a 1-Hour Permission: the HOD undoes it (with a reason)
  undoOverstay,
  listCourses,
  listStudentDepartments,
  getLastPromotion,
  listGraduates,
  listPromotionStudents,
  previewPromotion,
  // Add security guard: names and emails for the instant checks
  getGuardFormLookups,
  getGuardPinBook,
  getGateTabletInfo,
  // Reception: faculty, student and today's visitor lookups (read only)
  getReceptionFaculty,
  getVipAccess,
  getMyVipGuests,
  getVipRegister,
  getVipDay,
  saveVipGuest,
  markVipLeft,
  cancelVipGuest,
  getVipAccessList,
  searchVipCandidates,
  setVipAccess,
  getReceptionStudents,
  getReceptionVisitorsToday,
  // Reception: visitors inside, attend (outcome + note, then the exit code), attended list
  getReceptionInside,
  getReceptionAttended,
  receptionAttend,
} as const;

export type GateFunctions = typeof GATE_FUNCTIONS;


const NO_STORE = { "Cache-Control": "private, no-store" };

export async function POST(req: Request) {
  // Quick answer for a signed-out phone (each function checks its own role too)
  const authUser = await getAuthUser();
  if (!authUser) return NextResponse.json({ error: "Please sign in again." }, { status: 401, headers: NO_STORE });
  // Security tablet on its old login: a fresh one comes back with this answer
  await reviveIfNeeded(authUser);

  const body = (await req.json().catch(() => null)) as { fn?: unknown; args?: unknown } | null;
  const name = typeof body?.fn === "string" ? body.fn : "";
  const fn = Object.prototype.hasOwnProperty.call(GATE_FUNCTIONS, name) ? (GATE_FUNCTIONS as Record<string, (...a: unknown[]) => Promise<unknown>>)[name] : null;
  if (!fn) return NextResponse.json({ error: "Unknown request" }, { status: 400, headers: NO_STORE });
  // Left-out optional arguments arrive as markers (JSON has no undefined): restore them
  const args = Array.isArray(body?.args) ? decodeGateArgs(body.args) : [];

  try {
    const started = Date.now();
    const result = await fn(...args);
    const ms = Date.now() - started;
    if (ms > 3000) console.warn(`[gate] slow ${name}: ${ms} ms`);
    return NextResponse.json(result ?? null, { headers: NO_STORE });
  } catch (err: any) {
    // requireRole sends a signed-out / wrong-role user away with a redirect
    const redirectTo = String(err?.digest ?? err?.message ?? "");
    if (redirectTo.includes("NEXT_REDIRECT")) {
      // Signed in, but this login may not do it (sent to /unauthorized): a plain "no access" answer.
      // Never 401 — that means "signed out" and would send a working login to the sign-in page.
      if (redirectTo.includes("/unauthorized")) {
        console.warn(`[gate] ${name}: not allowed for this login`);
        return NextResponse.json({ error: "You do not have access to this." }, { status: 403, headers: NO_STORE });
      }
      return NextResponse.json({ error: "Please sign in again." }, { status: 401, headers: NO_STORE });
    }
    console.error(`[gate] ${name} failed:`, err?.message);
    return NextResponse.json({ error: "Something went wrong. Please try again." }, { status: 500, headers: NO_STORE });
  }
}
