import { createServerSupabaseClient } from "@/lib/supabase/server";
import { prisma } from "@/lib/db/prisma";
import { redirect } from "next/navigation";
import { Role } from "@prisma/client";
import { cache } from "react";
import { headers } from "next/headers";
import { USER_ID_HEADER, USER_EMAIL_HEADER, AUTH_GRACE_HEADER, AUTH_CHECKED_HEADER, AUTH_IAT_HEADER, AUTH_SESSION_HEADER } from "@/lib/supabase/middleware";
import { readSignOutMarker, isCutOff, type SignOutMarker } from "@/lib/auth/sign-out-all";

export type AuthUser = {
  id: string;
  userId: string;
  role: Role;
  name: string;
  email: string;
  profileId: string;
  /** Profile photo version (ms) — null when there is no photo */
  avatarVersion: number | null;
};

// In-memory profile cache with 20s TTL to prevent repeating DB profile queries across components & actions
// marker: the "sign out of all devices" marker, read together with the profile and refreshed more often
const profileCache = new Map<string, { profile: any; expiresAt: number; marker?: SignOutMarker | null; markerAt?: number }>();
/** The sign-out marker is looked at again after this long, so another server instance cuts a signed-out login off within seconds */
const MARKER_TTL_MS = 8_000;

function tokenClaim(token: string | undefined | null, name: string): unknown {
  try {
    const part = token?.split(".")[1];
    if (!part) return null;
    return JSON.parse(Buffer.from(part, "base64url").toString("utf-8"))?.[name] ?? null;
  } catch {
    return null;
  }
}
const tokenSessionId = (token: string | undefined | null): string | null => {
  const id = tokenClaim(token, "session_id");
  return typeof id === "string" ? id : null;
};

/** Issue time of an access token (epoch seconds), read without verifying (the token came from a verified session) */
function tokenIssuedAt(token: string | undefined | null): number | null {
  try {
    const part = token?.split(".")[1];
    if (!part) return null;
    const iat = JSON.parse(Buffer.from(part, "base64url").toString("utf-8"))?.iat;
    return typeof iat === "number" ? iat : null;
  } catch {
    return null;
  }
}

/** What the profile cache holds (also read by sign-in, which fills the cache) */
export const AUTH_PROFILE_SELECT = {
  id: true, userId: true, role: true, name: true, email: true, active: true, avatarUpdatedAt: true,
} as const;

/** Just signed in: the profile read there is reused, so the first page skips that lookup */
export function rememberProfile(profile: { userId: string }) {
  profileCache.set(profile.userId, { profile, expiresAt: Date.now() + 8_000 });
}

export function invalidateProfileCache(userId?: string) {
  if (userId) {
    profileCache.delete(userId);
  } else {
    profileCache.clear();
  }
}

/**
 * Get the currently authenticated user with their profile.
 * Returns null if not authenticated.
 */
export const getAuthUser = cache(async (): Promise<AuthUser | null> => {
  let userId: string | null = null;
  let userEmail: string | null = null;
  // Let in on an expired token while Supabase was unreachable: Security only
  let graceOnly = false;
  let proxyChecked = false;
  // When this login's access token was issued (compared with the sign-out-everywhere marker)
  let issuedAt: number | null = null;
  let sessionId: string | null = null;

  // These headers are trustworthy: src/proxy.ts strips any client-supplied
  // values and only sets them after verifying the session JWT signature.
  try {
    const reqHeaders = await headers();
    userId = reqHeaders.get(USER_ID_HEADER);
    userEmail = reqHeaders.get(USER_EMAIL_HEADER);
    graceOnly = reqHeaders.get(AUTH_GRACE_HEADER) === "1";
    proxyChecked = reqHeaders.get(AUTH_CHECKED_HEADER) === "1";
    const iatHeader = Number(reqHeaders.get(AUTH_IAT_HEADER));
    if (userId && Number.isFinite(iatHeader) && iatHeader > 0) issuedAt = iatHeader;
    if (userId) sessionId = reqHeaders.get(AUTH_SESSION_HEADER);
  } catch {
    // headers() might throw in certain non-request contexts
  }

  // The proxy checked this request and found no session: not signed in
  if (!userId && proxyChecked) return null;

  // Fallback (requests the proxy did not see): verify with Supabase Auth directly
  if (!userId) {
    const supabase = await createServerSupabaseClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();

    if (!user) return null;
    userId = user.id;
    userEmail = user.email || null;
    const { data: sessionData } = await supabase.auth.getSession();
    issuedAt = tokenIssuedAt(sessionData.session?.access_token);
    sessionId = tokenSessionId(sessionData.session?.access_token);
  }

  // Check in-memory profile cache
  const cached = profileCache.get(userId);
  if (cached && cached.expiresAt > Date.now()) {
    const profile = cached.profile;
    if (!profile || !profile.active) return null;
    if (graceOnly && profile.role !== "SECURITY") return null;
    if (cached.marker === undefined || Date.now() - (cached.markerAt ?? 0) > MARKER_TTL_MS) {
      cached.marker = await readSignOutMarker(userId);
      cached.markerAt = Date.now();
    }
    if (isCutOff(cached.marker, issuedAt, sessionId)) return null;
    return {
      id: profile.id,
      userId: profile.userId,
      role: profile.role,
      name: profile.name,
      email: profile.email || userEmail || "",
      profileId: profile.id,
      avatarVersion: profile.avatarUpdatedAt ? new Date(profile.avatarUpdatedAt).getTime() : null,
    };
  }

  const [profile, marker] = await Promise.all([
    prisma.profile.findUnique({
      where: { userId },
      select: AUTH_PROFILE_SELECT,
    }),
    readSignOutMarker(userId),
  ]);

  if (!profile || !profile.active) return null;
  if (graceOnly && profile.role !== "SECURITY") return null;

  profileCache.set(userId, {
    profile,
    expiresAt: Date.now() + 8_000,
    marker,
    markerAt: Date.now(),
  });
  if (isCutOff(marker, issuedAt, sessionId)) return null;

  return {
    id: profile.id,
    userId: profile.userId,
    role: profile.role,
    name: profile.name,
    email: profile.email || userEmail || "",
    profileId: profile.id,
    avatarVersion: profile.avatarUpdatedAt ? new Date(profile.avatarUpdatedAt).getTime() : null,
  };
});


/**
 * Require authentication. Redirects to login if not authenticated.
 */
export async function requireAuth(): Promise<AuthUser> {
  const user = await getAuthUser();
  // Signed in, but the login is no longer accepted: the sign-in page says it ended
  if (!user) redirect("/login?ended=1");
  return user;
}

/**
 * Require a specific role. Redirects to login or unauthorized page.
 */
export async function requireRole(...roles: Role[]): Promise<AuthUser> {
  const user = await requireAuth();
  if (!roles.includes(user.role)) {
    redirect("/unauthorized");
  }
  return user;
}

/**
 * Get the role-specific home page for a user
 */
export function getRoleDashboardPath(role: Role): string {
  switch (role) {
    case "ADMIN":
      return "/admin";
    case "STUDENT":
      return "/student";
    case "FACULTY":
      return "/faculty";
    case "FACULTY_ADMIN":
      return "/faculty-admin";
    case "WARDEN":
      return "/warden";
    case "SECURITY":
      return "/security";
    case "DIRECTOR":
      return "/director";
    case "DEAN":
      return "/dean";
    case "SECURITY_SUPERVISOR":
      return "/supervisor";
    case "GUARD_SUPERVISOR":
      // Only the guards' side: the registers open first
      return "/supervisor/registers";
    case "ESTATE_MANAGER":
    case "CIVIL_ENGINEER":
    case "CIVIL_SUPERVISOR":
      return "/estate";
    case "RECEPTION":
      return "/reception";
    default:
      return "/login";
  }
}

/** Address of a person's profile photo (versioned, so browsers keep it until it changes). */
export function avatarUrlFor(user: { profileId: string; avatarVersion: number | null }): string | null {
  return user.avatarVersion ? `/avatar/${user.profileId}?v=${user.avatarVersion}` : null;
}
