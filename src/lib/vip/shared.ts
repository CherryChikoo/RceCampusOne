/** VIP Protocol: the guest shape and small helpers shared by the server and the screens. */

export type VipStatus = "EXPECTED" | "INSIDE" | "OVERTIME" | "LEFT" | "CANCELLED";

export type VipGuest = {
  id: string;
  ref: number;
  guestName: string;
  designation: string;
  organisation: string | null;
  phone: string | null;
  people: number;
  purpose: string;
  vehicleNo: string | null;
  notes: string | null;
  /** ISO times */
  visitAt: string;
  durationMin: number;
  leftAt: string | null;
  cancelledAt: string | null;
  host: { id: string; name: string; title: string; phone: string | null };
};

/** What the guest form sends (date "YYYY-MM-DD", time "HH:mm", both IST) */
export type VipGuestInput = {
  guestName: string;
  designation: string;
  organisation?: string;
  phone?: string;
  people: number;
  purpose: string;
  vehicleNo?: string;
  notes?: string;
  date: string;
  time: string;
  durationMin: number;
  /** COMING = expected later, INSIDE = came and is here now, MET = meeting over and gone out */
  stage?: VipStage;
};

export type VipStage = "COMING" | "INSIDE" | "MET";

/** Directors, Deans and Admin can always add VIP guests; Admin can allow other staff logins */
export const VIP_ALWAYS_ROLES = ["DIRECTOR", "DEAN", "ADMIN"] as const;
export const VIP_GRANTABLE_ROLES = ["FACULTY", "FACULTY_ADMIN", "WARDEN", "SECURITY_SUPERVISOR", "GUARD_SUPERVISOR"] as const;

/** Where each login's VIP guests page is */
export const VIP_PAGE: Record<string, string> = {
  ADMIN: "/admin/vip-guests",
  DIRECTOR: "/director/vip-guests",
  DEAN: "/dean/vip-guests",
  FACULTY: "/faculty/vip-guests",
  FACULTY_ADMIN: "/faculty-admin/vip-guests",
  WARDEN: "/warden/vip-guests",
  SECURITY_SUPERVISOR: "/supervisor/vip-guests",
  GUARD_SUPERVISOR: "/supervisor/vip-guests",
};

/** Live topic: the guards' VIP register refreshes when this is pinged */
export const VIP_TOPIC = "vip";

export const vipRef = (n: number) => `VIP-${String(n).padStart(4, "0")}`;

export const vipEndsAt = (g: Pick<VipGuest, "visitAt" | "durationMin">) => new Date(g.visitAt).getTime() + g.durationMin * 60_000;

export function vipStatus(g: VipGuest, now = Date.now()): VipStatus {
  if (g.cancelledAt) return "CANCELLED";
  if (g.leftAt) return "LEFT";
  if (new Date(g.visitAt).getTime() > now) return "EXPECTED";
  return vipEndsAt(g) < now ? "OVERTIME" : "INSIDE";
}

/** Duration choices (minutes); anything else is "Custom" */
export const VIP_DURATIONS = [30, 60, 120, 180, 240] as const;

/** Longest visit: 30 days (Multiple days) */
export const VIP_MAX_MINUTES = 30 * 1440;

export function durationLabel(min: number): string {
  if (min === 240) return "Half day";
  if (min >= 1440) {
    const d = Math.floor(min / 1440);
    const h = Math.round((min % 1440) / 60);
    return `${d} ${d === 1 ? "day" : "days"}${h ? ` ${h} hr` : ""}`;
  }
  const h = Math.floor(min / 60);
  const m = min % 60;
  if (!h) return `${m} min`;
  return m ? `${h} hr ${m} min` : `${h} hr`;
}
