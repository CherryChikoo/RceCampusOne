/** Why a pass was raised for someone (Raise a pass) — shared by the screen and the server */
export const RAISE_REASONS = {
  MENTOR_AWAY: "Mentor not available",
  NO_PHONE: "No phone with them",
  IN_PERSON: "Asked in person",
  OTHER: "Other",
} as const;
export type RaiseReason = keyof typeof RAISE_REASONS;
export const isRaiseReason = (v: unknown): v is RaiseReason => typeof v === "string" && Object.hasOwn(RAISE_REASONS, v);
