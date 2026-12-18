import { createHmac } from "node:crypto";
import { SignJWT, jwtVerify } from "jose";
import { cookies } from "next/headers";
import { prisma } from "@/lib/db/prisma";
import { getAuthUser } from "@/lib/auth/helpers";

/**
 * Gate tablets. A browser becomes a gate tablet when Admin / Head Security enrols it: a
 * SecurityDevice row is made and the browser gets a long-lived httpOnly cookie holding a signed
 * token naming that row. Every gate sign-in request checks the signature AND that the row is not
 * revoked. The signing key is derived from QR_JWT_SECRET with its own purpose, so no QR token can
 * ever pass as a device token (and the other way round).
 */
export const GATE_DEVICE_COOKIE = "gp_gate_device";
const DEVICE_TTL_S = 400 * 24 * 60 * 60;
const PURPOSE = "gate-device";

function key(): Uint8Array | null {
  const secret = process.env.QR_JWT_SECRET;
  if (!secret) return null;
  return new Uint8Array(createHmac("sha256", secret).update("gatepass:gate-device:v1").digest());
}

async function signDeviceToken(deviceId: string): Promise<string | null> {
  const k = key();
  if (!k) return null;
  return new SignJWT({ purpose: PURPOSE })
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(deviceId)
    .setIssuedAt()
    .setExpirationTime(`${DEVICE_TTL_S}s`)
    .sign(k);
}

/** The device id inside a cookie value when its signature is genuine (no database) */
export async function deviceIdFromToken(token: string | undefined | null): Promise<string | null> {
  const k = key();
  if (!k || !token) return null;
  try {
    const { payload } = await jwtVerify(token, k, { algorithms: ["HS256"] });
    return payload.purpose === PURPOSE && typeof payload.sub === "string" ? payload.sub : null;
  } catch {
    return null;
  }
}

export async function setDeviceCookie(deviceId: string): Promise<boolean> {
  const token = await signDeviceToken(deviceId);
  if (!token) return false;
  (await cookies()).set(GATE_DEVICE_COOKIE, token, {
    path: "/",
    maxAge: DEVICE_TTL_S,
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
  });
  return true;
}

export type GateDevice = {
  id: string;
  name: string;
  gateId: string;
  gateName: string;
  pausedUntil: Date | null;
};

/** This request's tablet: genuine token AND a row that is not revoked (one small read); else null */
export async function getGateDevice(): Promise<GateDevice | null> {
  const id = await deviceIdFromToken((await cookies()).get(GATE_DEVICE_COOKIE)?.value);
  if (!id) return null;
  try {
    const d = await prisma.securityDevice.findFirst({
      where: { id, revokedAt: null, gate: { active: true } },
      select: { id: true, name: true, gateId: true, pausedUntil: true, gate: { select: { name: true } } },
    });
    return d ? { id: d.id, name: d.name, gateId: d.gateId, gateName: d.gate.name, pausedUntil: d.pausedUntil } : null;
  } catch {
    // Table not created yet (SQL not run): no gate tablets
    return null;
  }
}

/**
 * Admin (any gate), Security Supervisor (any gate, guard accounts only) or Head Security (own gate):
 * who may enrol tablets and set PINs; null for other guards.
 * allGates: sees / manages the guards of every gate. supervisor: the Security Supervisor, who is not the
 * Main Admin: no tablet enrolment, and a Head Security account stays the Admin's to switch off.
 */
export async function gateManager() {
  const user = await getAuthUser();
  if (!user || (user.role !== "ADMIN" && user.role !== "SECURITY" && user.role !== "GUARD_SUPERVISOR")) return null;
  if (user.role === "ADMIN") return { user, isAdmin: true as const, allGates: true as const, supervisor: false as const, gateId: null as string | null };
  if (user.role === "GUARD_SUPERVISOR") return { user, isAdmin: false as const, allGates: true as const, supervisor: true as const, gateId: null as string | null };
  const me = await prisma.securityStaff.findUnique({ where: { profileId: user.profileId }, select: { isHead: true, gateId: true } });
  if (!me?.isHead) return null;
  return { user, isAdmin: false as const, allGates: false as const, supervisor: false as const, gateId: me.gateId };
}
