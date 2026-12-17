import { SignJWT, jwtVerify } from "jose";
import { createHmac, timingSafeEqual } from "node:crypto";

if (!process.env.QR_JWT_SECRET) {
  throw new Error(
    "FATAL: QR_JWT_SECRET environment variable is required. " +
    "Generate one with: node -e \"console.log(require('crypto').randomBytes(64).toString('hex'))\""
  );
}

const QR_SECRET = new TextEncoder().encode(process.env.QR_JWT_SECRET);
const LIVE_TOKEN_TTL = "60s";

export interface QrPayload {
  permissionId: string;
  tokenId: string;
  studentId: string;
  expiresAt: string;
  /** true for the rotating 60-second tokens shown on screen */
  live: boolean;
}

/**
 * Generate the stored (server-side) QR credential token for a permission.
 * This token is never shown to users; screens display rotating live tokens.
 */
export async function generateQrToken(
  permissionId: string,
  studentId: string,
  expiresAt: Date
): Promise<{ token: string; tokenId: string }> {
  const tokenId = crypto.randomUUID();

  const token = await new SignJWT({
    permissionId,
    tokenId,
    studentId,
    expiresAt: expiresAt.toISOString(),
  })
    .setProtectedHeader({ alg: "HS256" })
    .setIssuedAt()
    .setExpirationTime(expiresAt)
    .setJti(tokenId)
    .sign(QR_SECRET);

  return { token, tokenId };
}

/**
 * Generate a rotating, 60-second QR token for display on the pass holder's screen.
 */
export async function generateLiveQrJwt(input: {
  permissionId: string;
  tokenId: string;
  ownerId: string;
  expiresAt: Date;
}): Promise<string> {
  return new SignJWT({
    permissionId: input.permissionId,
    tokenId: input.tokenId,
    studentId: input.ownerId,
    expiresAt: input.expiresAt.toISOString(),
    live: true,
  })
    .setProtectedHeader({ alg: "HS256" })
    .setIssuedAt()
    .setJti(crypto.randomUUID())
    .setExpirationTime(LIVE_TOKEN_TTL)
    .sign(QR_SECRET);
}

/**
 * Verify and decode a QR token (signature + JWT exp + embedded pass expiry).
 */
export async function verifyQrToken(
  token: string
): Promise<{ valid: boolean; payload?: QrPayload; error?: string }> {
  try {
    const { payload } = await jwtVerify(token, QR_SECRET, { algorithms: ["HS256"] });

    if (typeof payload.permissionId !== "string" || typeof payload.expiresAt !== "string") {
      return { valid: false, error: "Invalid QR code" };
    }

    const qrPayload: QrPayload = {
      permissionId: payload.permissionId,
      tokenId: String(payload.tokenId ?? ""),
      studentId: String(payload.studentId ?? ""),
      expiresAt: payload.expiresAt,
      live: payload.live === true,
    };

    const passExpiry = new Date(qrPayload.expiresAt);
    if (Number.isNaN(passExpiry.getTime()) || passExpiry < new Date()) {
      return { valid: false, error: "QR code has expired" };
    }

    return { valid: true, payload: qrPayload };
  } catch (error: any) {
    if (error?.code === "ERR_JWT_EXPIRED") {
      return { valid: false, error: "QR code has expired. Ask the pass holder to refresh their screen." };
    }
    return { valid: false, error: "Invalid or tampered QR code" };
  }
}

// ──────────────────────────────────────────────────────────────
// Compact live QR code
//
//   GP1.<pass id, 32 hex>.<QR credential id, 32 hex>.<expiry, base36 seconds>.<signature>
//
// About 110 characters instead of a ~360-character JWT, so the QR has far fewer
// dots and scans quickly from a phone screen. Signed with the same secret
// (HMAC-SHA256, 128-bit tag) and valid for 60 seconds.
// ──────────────────────────────────────────────────────────────

const COMPACT_PREFIX = "GP1";
const COMPACT_TTL_SECONDS = 60;
const HEX32 = /^[0-9a-f]{32}$/;

function compactSignature(body: string): string {
  return createHmac("sha256", QR_SECRET).update(body).digest().subarray(0, 16).toString("base64url");
}

const toHex32 = (uuid: string) => uuid.replace(/-/g, "").toLowerCase();
const fromHex32 = (h: string) => `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;

/** Rotating 60-second code shown on the pass holder's screen. */
export function generateCompactLiveQr(input: { permissionId: string; tokenId: string; expiresAt: Date }): string {
  const passEnd = Math.floor(input.expiresAt.getTime() / 1000);
  const exp = Math.min(Math.floor(Date.now() / 1000) + COMPACT_TTL_SECONDS, passEnd);
  const body = `${COMPACT_PREFIX}.${toHex32(input.permissionId)}.${toHex32(input.tokenId)}.${exp.toString(36)}`;
  return `${body}.${compactSignature(body)}`;
}

// ──────────────────────────────────────────────────────────────
// Phone-made rotating code (no server call per rotation)
//
//   GP2.<pass id, 32 hex>.<QR credential id, 32 hex>.<time step, base36>.<signature>
//
// When the QR first opens, the holder's phone gets a key for that one pass
// (HMAC of the pass + credential with the server secret). The phone then signs
// the current 20-second time step itself, so the code keeps rotating with no
// network at the gate. The gate recomputes the key and accepts steps within
// ±1 minute of its own clock (the phone corrects its clock with the server's
// time when it gets the key). A key only ever opens its own pass, and the pass
// itself is still checked at the scan (approved, not used, not cancelled).
// ──────────────────────────────────────────────────────────────

const OFFLINE_PREFIX = "GP2";
export const OFFLINE_STEP_SECONDS = 20;
/** Steps either side of the gate's clock that are accepted (3 × 20 s = 1 minute) */
const OFFLINE_SKEW_STEPS = 3;

function offlineKeyBytes(permissionHex: string, qrHex: string): Buffer {
  return createHmac("sha256", QR_SECRET).update(`${OFFLINE_PREFIX}key.${permissionHex}.${qrHex}`).digest().subarray(0, 16);
}

/** What the holder's phone needs to make its own rotating code for this pass */
export function offlineQrSeed(input: { permissionId: string; tokenId: string; until: Date | null }) {
  const perm = toHex32(input.permissionId);
  const tok = toHex32(input.tokenId);
  return {
    prefix: `${OFFLINE_PREFIX}.${perm}.${tok}`,
    key: offlineKeyBytes(perm, tok).toString("base64url"),
    stepSeconds: OFFLINE_STEP_SECONDS,
    serverNow: Date.now(),
    until: input.until ? input.until.toISOString() : null,
  };
}

/**
 * Verifies a scanned code: the compact format above, or a legacy JWT.
 * Returns the pass id and the QR credential id it was issued for.
 */
export async function verifyScannedQr(
  value: string
): Promise<{ valid: boolean; payload?: Pick<QrPayload, "permissionId" | "tokenId" | "live">; error?: string }> {
  const v = value.trim();
  if (v.startsWith(`${COMPACT_PREFIX}.`)) {
    const parts = v.split(".");
    if (parts.length !== 5) return { valid: false, error: "Invalid QR code" };
    const [, perm, tok, exp36, sig] = parts;
    if (!HEX32.test(perm) || !HEX32.test(tok) || !/^[0-9a-z]{1,10}$/.test(exp36)) return { valid: false, error: "Invalid QR code" };
    const expected = Buffer.from(compactSignature(`${COMPACT_PREFIX}.${perm}.${tok}.${exp36}`));
    const given = Buffer.from(sig);
    if (given.length !== expected.length || !timingSafeEqual(given, expected)) {
      return { valid: false, error: "Invalid or tampered QR code" };
    }
    if (parseInt(exp36, 36) * 1000 < Date.now()) {
      return { valid: false, error: "QR code has expired. Ask the pass holder to refresh their screen." };
    }
    return { valid: true, payload: { permissionId: fromHex32(perm), tokenId: fromHex32(tok), live: true } };
  }
  if (v.startsWith(`${OFFLINE_PREFIX}.`)) {
    const parts = v.split(".");
    if (parts.length !== 5) return { valid: false, error: "Invalid QR code" };
    const [, perm, tok, step36, sig] = parts;
    if (!HEX32.test(perm) || !HEX32.test(tok) || !/^[0-9a-z]{1,10}$/.test(step36)) return { valid: false, error: "Invalid QR code" };
    const body = `${OFFLINE_PREFIX}.${perm}.${tok}.${step36}`;
    const expected = Buffer.from(createHmac("sha256", offlineKeyBytes(perm, tok)).update(body).digest().subarray(0, 16).toString("base64url"));
    const given = Buffer.from(sig);
    if (given.length !== expected.length || !timingSafeEqual(given, expected)) {
      return { valid: false, error: "Invalid or tampered QR code" };
    }
    const nowStep = Math.floor(Date.now() / 1000 / OFFLINE_STEP_SECONDS);
    if (Math.abs(parseInt(step36, 36) - nowStep) > OFFLINE_SKEW_STEPS) {
      return { valid: false, error: "QR code has expired. Ask the pass holder to open the pass again (with internet)." };
    }
    return { valid: true, payload: { permissionId: fromHex32(perm), tokenId: fromHex32(tok), live: true } };
  }
  if (v.split(".").length === 3) {
    const r = await verifyQrToken(v);
    return r.valid && r.payload
      ? { valid: true, payload: { permissionId: r.payload.permissionId, tokenId: r.payload.tokenId, live: r.payload.live } }
      : { valid: false, error: r.error };
  }
  return { valid: false, error: "Not a Gate Pass QR code" };
}

// ──────────────────────────────────────────────────────────────
// Visitor self check-in codes (src/lib/visits/requests.ts)
//
//   GV1.<V|A>.<guard's profile id, 32 hex>.<expiry, base36 seconds>.<signature>
//     Check-in QR on Security's Show QR screen (V = Visitors Book, A = Admission
//     Book), shown as <site>/v/<token>. Valid 15 minutes; the screen refreshes it.
//
// Same secret and signature as GP1; the different prefix keeps a check-in QR
// from ever being accepted as a pass (or a pass as a check-in QR).
// ──────────────────────────────────────────────────────────────

const CHECKIN_PREFIX = "GV1";
const CHECKIN_TTL_SECONDS = 15 * 60;
const EXP36 = /^[0-9a-z]{1,10}$/;

export type CheckInRegister = "VISITORS" | "ADMISSION";
const REGISTER_LETTER: Record<CheckInRegister, string> = { VISITORS: "V", ADMISSION: "A" };

function signedCompact(body: string): string {
  return `${body}.${compactSignature(body)}`;
}

/** The signature part matches the body (timing-safe). */
function compactSignatureOk(body: string, sig: string): boolean {
  const expected = Buffer.from(compactSignature(body));
  const given = Buffer.from(sig);
  return given.length === expected.length && timingSafeEqual(given, expected);
}

/** Check-in QR for one register, issued to the guard showing it. */
export function generateCheckInToken(register: CheckInRegister, guardProfileId: string): { token: string; expiresAt: Date } {
  const exp = Math.floor(Date.now() / 1000) + CHECKIN_TTL_SECONDS;
  const token = signedCompact(`${CHECKIN_PREFIX}.${REGISTER_LETTER[register]}.${toHex32(guardProfileId)}.${exp.toString(36)}`);
  return { token, expiresAt: new Date(exp * 1000) };
}

/**
 * Reads a check-in token. `graceMs` keeps an expired token usable a little
 * longer (sending the form: time to fill it in after opening it).
 */
export function verifyCheckInToken(
  value: unknown,
  graceMs = 0
): { ok: true; register: CheckInRegister; guardProfileId: string; expiresAt: Date } | { ok: false; error: "invalid" | "expired" } {
  if (typeof value !== "string" || value.length > 200) return { ok: false, error: "invalid" };
  const parts = value.trim().split(".");
  if (parts.length !== 5 || parts[0] !== CHECKIN_PREFIX) return { ok: false, error: "invalid" };
  const [, letter, guard, exp36, sig] = parts;
  const register = letter === "V" ? "VISITORS" : letter === "A" ? "ADMISSION" : null;
  if (!register || !HEX32.test(guard) || !EXP36.test(exp36)) return { ok: false, error: "invalid" };
  if (!compactSignatureOk(`${CHECKIN_PREFIX}.${letter}.${guard}.${exp36}`, sig)) return { ok: false, error: "invalid" };
  const expiresAt = new Date(parseInt(exp36, 36) * 1000);
  if (expiresAt.getTime() + graceMs < Date.now()) return { ok: false, error: "expired" };
  return { ok: true, register, guardProfileId: fromHex32(guard), expiresAt };
}

